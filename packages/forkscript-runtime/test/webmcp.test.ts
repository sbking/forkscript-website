import { assert, describe, expectTypeOf, it } from "@effect/vitest"
import { Context, Deferred, Effect, Exit, Fiber, Schema, Scope } from "effect"

import {
  defineWebMcpTool,
  registerWebMcpTools,
  registerWebMcpToolsScoped,
  textResult,
  WebMcpInputError,
  webMcpInspector,
} from "../src/webmcp.ts"
import type {
  WebMcpInspector,
  WebMcpModelContext,
  WebMcpNativeRegistration,
  WebMcpNativeTool,
  WebMcpRealm,
  WebMcpRegisterToolOptions,
  WebMcpToolDefinition,
  WebMcpToolResult,
} from "../src/webmcp.ts"

interface SignalModelContext extends WebMcpModelContext {
  readonly tools: Map<string, WebMcpNativeTool>
  readonly signals: Map<string, AbortSignal>
}

interface UnregisteringModelContext extends WebMcpModelContext {
  readonly tools: Map<string, WebMcpNativeTool>
  readonly unregistered: string[]
}

interface HandleModelContext extends UnregisteringModelContext {
  readonly handleReleased: string[]
}

const makeSignalModelContext = (): SignalModelContext => {
  const tools = new Map<string, WebMcpNativeTool>()
  const signals = new Map<string, AbortSignal>()

  const registerTool = (tool: WebMcpNativeTool, options: WebMcpRegisterToolOptions): undefined => {
    if (tools.has(tool.name)) {
      throw new Error(`A tool named ${tool.name} is already registered`)
    }

    tools.set(tool.name, tool)
    signals.set(tool.name, options.signal)

    options.signal.addEventListener(
      "abort",
      () => {
        if (tools.get(tool.name) === tool) {
          tools.delete(tool.name)
        }
      },
      { once: true }
    )
  }

  return { tools, signals, registerTool }
}

const makeUnregisteringModelContext = (): UnregisteringModelContext => {
  const tools = new Map<string, WebMcpNativeTool>()
  const unregistered: string[] = []

  const registerTool = (tool: WebMcpNativeTool): undefined => {
    tools.set(tool.name, tool)
  }

  const unregisterTool = (name: string): void => {
    unregistered.push(name)
    tools.delete(name)
  }

  return { tools, unregistered, registerTool, unregisterTool }
}

const makeHandleModelContext = (): HandleModelContext => {
  const tools = new Map<string, WebMcpNativeTool>()
  const unregistered: string[] = []
  const handleReleased: string[] = []

  const registerTool = (tool: WebMcpNativeTool): WebMcpNativeRegistration => {
    tools.set(tool.name, tool)

    return {
      unregister: () => {
        handleReleased.push(tool.name)
        tools.delete(tool.name)
      },
    }
  }

  const unregisterTool = (name: string): void => {
    unregistered.push(name)
  }

  return { tools, unregistered, handleReleased, registerTool, unregisterTool }
}

const counter: WebMcpToolDefinition = {
  name: "read_counter",
  title: "Read counter",
  description: "Reads the counter",
  inputSchema: {
    type: "object",
    properties: { offset: { type: "integer", description: "Added to the counter" } },
  },
  annotations: { readOnlyHint: true },
  execute: (input) => textResult({ value: 41 + (input.offset === 1 ? 1 : 0) }),
}

const failing: WebMcpToolDefinition = {
  name: "explode",
  description: "Always throws",
  execute: () => {
    throw new Error("The reactor is offline")
  },
}

const rejecting: WebMcpToolDefinition = {
  name: "reject",
  description: "Always rejects",
  execute: () => Promise.reject(new Error("The queue is closed")),
}

const echoing = (name: string, text: string): WebMcpToolDefinition => ({
  name,
  description: `Answers ${text}`,
  execute: () => textResult(text),
})

const inspectorOf = (realm: WebMcpRealm): Effect.Effect<WebMcpInspector> => {
  const inspector = webMcpInspector(realm)

  return inspector === undefined
    ? Effect.die(new Error("No WebMCP inspector was installed"))
    : Effect.succeed(inspector)
}

const nativeTool = (tools: ReadonlyMap<string, WebMcpNativeTool>, name: string): Effect.Effect<WebMcpNativeTool> => {
  const tool = tools.get(name)

  return tool === undefined ? Effect.die(new Error(`No native tool named ${name}`)) : Effect.succeed(tool)
}

const call = (inspector: WebMcpInspector, name: string, offset?: number): Effect.Effect<WebMcpToolResult> =>
  Effect.promise(() => (offset === undefined ? inspector.callTool(name) : inspector.callTool(name, { offset })))

const execute = (tool: WebMcpNativeTool): Effect.Effect<WebMcpToolResult> => Effect.promise(() => tool.execute())

const textOf = (result: WebMcpToolResult): string => result.content.map((part) => part.text).join("")

const toolNames = (inspector: WebMcpInspector): readonly string[] => inspector.listTools().map((tool) => tool.name)

class RouteName extends Context.Service<RouteName, string>()("test/RouteName") {}

const readInputError = Schema.decodeUnknownEffect(WebMcpInputError)

describe("defineWebMcpTool", () => {
  it.effect(
    "advertises the encoded schema, rejects invalid inputs on both paths and executes only decoded inputs",
    () =>
      Effect.gen(function* pairsContract() {
        const context = makeSignalModelContext()
        const realm: WebMcpRealm = { document: { modelContext: context } }
        const calls: number[] = []

        const tool = defineWebMcpTool({
          name: "read_value",
          description: "Reads a numeric input",
          schema: Schema.Struct({ offset: Schema.FiniteFromString }),
          execute: ({ offset }) => {
            expectTypeOf(offset).toEqualTypeOf<number>()
            calls.push(offset)

            return textResult({ value: offset + 1 })
          },
        })

        const handle = registerWebMcpTools([tool], realm)
        const inspector = yield* inspectorOf(realm)
        const native = yield* nativeTool(context.tools, tool.name)

        assert.deepStrictEqual(native.inputSchema, inspector.listTools()[0]?.inputSchema)
        assert.strictEqual(native.inputSchema.properties?.offset?.type, "string")
        assert.deepStrictEqual(native.inputSchema.required, ["offset"])
        assert.strictEqual(native.inputSchema.additionalProperties, false)

        for (const result of [
          yield* Effect.promise(() => native.execute({ offset: 42 })),
          yield* Effect.promise(() => inspector.callTool(tool.name, {})),
          yield* Effect.promise(() => inspector.callTool(tool.name, { offset: "1", extra: true })),
          yield* Effect.promise(() => native.execute([])),
        ]) {
          assert.isTrue(result.isError)
          const error = yield* readInputError(result.structuredContent)

          assert.strictEqual(error.tool, tool.name)
          assert.isNotEmpty(error.issues)
        }

        assert.deepStrictEqual(calls, [])
        const first = yield* Effect.promise(() => native.execute({ offset: "11" }))
        const second = yield* Effect.promise(() => inspector.callTool(tool.name, { offset: "13" }))

        assert.deepStrictEqual(first.structuredContent, { value: 12 })
        assert.deepStrictEqual(second.structuredContent, { value: 14 })
        assert.deepStrictEqual(calls, [11, 13])
        handle.dispose()
      })
  )

  it.effect("executes native and inspected Effect tools using the services captured at registration", () =>
    Effect.gen(function* capturesServices() {
      const context = makeSignalModelContext()
      const realm: WebMcpRealm = { document: { modelContext: context } }

      const tool = defineWebMcpTool({
        name: "current_route",
        description: "Reads the registered route",
        schema: Schema.Struct({}),
        execute: () => RouteName.pipe(Effect.map((name) => textResult({ name }))),
      })

      const registration = registerWebMcpToolsScoped([counter, tool], realm)

      expectTypeOf<Effect.Services<typeof registration>>().toEqualTypeOf<Scope.Scope | RouteName>()
      yield* registration.pipe(Effect.provideService(RouteName, "route A"))
      const inspector = yield* inspectorOf(realm)
      const native = yield* nativeTool(context.tools, tool.name)
      const inspected = yield* call(inspector, tool.name).pipe(Effect.provideService(RouteName, "route B"))

      assert.deepStrictEqual(inspected.structuredContent, { name: "route A" })
      assert.deepStrictEqual((yield* execute(native)).structuredContent, { name: "route A" })
    })
  )

  it.effect("interrupts active Effect handlers on route disposal and retires their native handles", () =>
    Effect.gen(function* interruptsRoute() {
      const context = makeSignalModelContext()
      const realm: WebMcpRealm = { document: { modelContext: context } }
      const entered = yield* Deferred.make<null>()
      const stopped = yield* Deferred.make<null>()
      const scope = yield* Scope.make()

      const tool = defineWebMcpTool({
        name: "wait_for_route",
        description: "Waits for the route to finish",
        schema: Schema.Struct({}),
        execute: () =>
          Deferred.succeed(entered, null).pipe(
            Effect.andThen(Effect.never),
            Effect.onInterrupt(() => Deferred.succeed(stopped, null))
          ),
      })

      yield* registerWebMcpToolsScoped([tool], realm).pipe(Scope.provide(scope))
      const native = yield* nativeTool(context.tools, tool.name)
      const inspector = yield* inspectorOf(realm)
      const pending = yield* Effect.forkChild(call(inspector, tool.name))

      yield* Deferred.await(entered)
      yield* Scope.close(scope, Exit.void)
      yield* Deferred.await(stopped)
      assert.include(textOf(yield* Fiber.join(pending)), "no longer registered")
      assert.isTrue((yield* execute(native)).isError)
      assert.isTrue((yield* call(inspector, tool.name)).isError)
      assert.isEmpty(toolNames(inspector))
      assert.strictEqual(context.tools.size, 0)
      yield* registerWebMcpToolsScoped([echoing(tool.name, "B")], realm)
      assert.strictEqual(textOf(yield* call(inspector, tool.name)), "B")
      assert.isTrue((yield* execute(native)).isError)
    })
  )

  it.effect("retires route A without unregistering route B or its replacement of a shared name", () =>
    Effect.gen(function* changesRoutes() {
      const context = makeUnregisteringModelContext()
      const realm: WebMcpRealm = { document: { modelContext: context } }
      const a = yield* Scope.make()
      const b = yield* Scope.make()

      yield* registerWebMcpToolsScoped([echoing("a", "A"), echoing("route", "A")], realm).pipe(Scope.provide(a))
      const inspector = yield* inspectorOf(realm)
      const stale = yield* nativeTool(context.tools, "a")
      const replaced = yield* nativeTool(context.tools, "route")

      yield* registerWebMcpToolsScoped([echoing("b", "B"), echoing("route", "B")], realm).pipe(Scope.provide(b))
      yield* Scope.close(a, Exit.void)
      assert.deepStrictEqual(context.unregistered, ["route", "a"])
      assert.deepStrictEqual(toolNames(inspector), ["b", "route"])
      assert.deepStrictEqual([...context.tools.keys()], ["b", "route"])
      assert.include(textOf(yield* execute(stale)), "no longer registered")
      assert.isTrue((yield* execute(replaced)).isError)
      assert.isTrue((yield* call(inspector, "a")).isError)
      assert.strictEqual(textOf(yield* call(inspector, "route")), "B")
      assert.strictEqual(textOf(yield* execute(yield* nativeTool(context.tools, "b"))), "B")
      yield* Scope.close(b, Exit.void)
      assert.isEmpty(toolNames(inspector))
      assert.strictEqual(context.tools.size, 0)
    })
  )
})

describe("textResult", () => {
  it("wraps text without structured content", () => {
    assert.deepStrictEqual(textResult("ready"), { content: [{ type: "text", text: "ready" }] })
  })

  it("serializes a payload and keeps it as structured content", () => {
    assert.deepStrictEqual(textResult({ moves: 3 }), {
      content: [{ type: "text", text: '{"moves":3}' }],
      structuredContent: { moves: 3 },
    })
  })

  it("marks errors", () => {
    assert.deepStrictEqual(textResult("bad input", true), {
      content: [{ type: "text", text: "bad input" }],
      isError: true,
    })
  })
})

describe("registerWebMcpTools", () => {
  it.effect("registers on document.modelContext and unregisters through the AbortSignal", () =>
    Effect.gen(function* registersOnDocument() {
      const context = makeSignalModelContext()
      const handle = registerWebMcpTools([counter, failing], { document: { modelContext: context } })

      assert.deepStrictEqual([...context.tools.keys()], ["read_counter", "explode"])

      const read = yield* nativeTool(context.tools, "read_counter")

      assert.strictEqual(read.title, "Read counter")
      assert.deepStrictEqual(read.annotations, { readOnlyHint: true })
      assert.strictEqual(textOf(yield* execute(read)), '{"value":41}')
      assert.isTrue((yield* Effect.promise(() => read.execute(["not", "an", "object"]))).isError)
      assert.isTrue((yield* Effect.promise(() => read.execute([]))).isError)
      assert.deepStrictEqual((yield* nativeTool(context.tools, "explode")).inputSchema, {
        type: "object",
        properties: {},
      })

      const signals = [...context.signals.values()]

      handle.dispose()

      assert.isTrue(signals.every((signal) => signal.aborted))
      assert.strictEqual(context.tools.size, 0)
      assert.isTrue((yield* execute(read)).isError)

      handle.dispose()
    })
  )

  it("registers once when document and navigator share one model context", () => {
    const context = makeSignalModelContext()
    const fallback = makeUnregisteringModelContext()

    registerWebMcpTools([counter], {
      document: { modelContext: context },
      navigator: { modelContext: context },
    }).dispose()

    registerWebMcpTools([counter], {
      document: { modelContext: context },
      navigator: { modelContext: fallback },
    })

    assert.deepStrictEqual([...context.tools.keys()], ["read_counter"])
    assert.strictEqual(fallback.tools.size, 0)
  })

  it.effect("falls back to navigator.modelContext and calls unregisterTool on dispose", () =>
    Effect.gen(function* fallsBackToNavigator() {
      const context = makeUnregisteringModelContext()

      const handle = registerWebMcpTools([counter, echoing("status", "idle")], {
        document: {},
        navigator: { modelContext: context },
      })

      assert.deepStrictEqual([...context.tools.keys()], ["read_counter", "status"])
      assert.strictEqual(textOf(yield* execute(yield* nativeTool(context.tools, "status"))), "idle")

      handle.dispose()
      handle.dispose()

      assert.deepStrictEqual(context.unregistered, ["read_counter", "status"])
      assert.strictEqual(context.tools.size, 0)
    })
  )

  it("prefers the handle registerTool returns over unregisterTool", () => {
    const context = makeHandleModelContext()

    registerWebMcpTools([counter], { navigator: { modelContext: context } }).dispose()

    assert.deepStrictEqual(context.handleReleased, ["read_counter"])
    assert.deepStrictEqual(context.unregistered, [])
    assert.strictEqual(context.tools.size, 0)
  })

  it("does nothing where neither model context nor document exists", () => {
    const server: WebMcpRealm = {}
    const node: WebMcpRealm = { navigator: { userAgent: "Node.js" } }

    registerWebMcpTools([counter], server).dispose()
    registerWebMcpTools([counter], node).dispose()

    assert.isUndefined(webMcpInspector(server))
    assert.isUndefined(webMcpInspector(node))
    assert.deepStrictEqual(Reflect.ownKeys(server), [])
    assert.deepStrictEqual(Reflect.ownKeys(node), ["navigator"])
  })

  it("keeps the remaining tools when the browser rejects one registration", () => {
    const context = makeSignalModelContext()
    const realm: WebMcpRealm = { document: { modelContext: context } }

    context.tools.set("status", {
      ...counter,
      name: "status",
      inputSchema: {},
      execute: () => Promise.resolve(textResult("")),
    })

    registerWebMcpTools([echoing("status", "busy"), counter], realm)

    assert.deepStrictEqual([...context.tools.keys()], ["status", "read_counter"])
    assert.deepStrictEqual(
      webMcpInspector(realm)
        ?.listTools()
        .map((tool) => tool.name),
      ["status", "read_counter"]
    )
  })

  it.effect("lets the newest registration of a name win across remounts", () =>
    Effect.gen(function* newestWins() {
      const context = makeSignalModelContext()
      const realm: WebMcpRealm = { document: { modelContext: context } }
      const first = registerWebMcpTools([echoing("status", "first"), counter], realm)
      const second = registerWebMcpTools([echoing("status", "second")], realm)
      const inspector = yield* inspectorOf(realm)

      assert.deepStrictEqual(toolNames(inspector), ["read_counter", "status"])
      assert.strictEqual(textOf(yield* execute(yield* nativeTool(context.tools, "status"))), "second")

      first.dispose()

      assert.deepStrictEqual(toolNames(inspector), ["status"])
      assert.deepStrictEqual([...context.tools.keys()], ["status"])
      assert.strictEqual(textOf(yield* call(inspector, "status")), "second")

      second.dispose()

      assert.deepStrictEqual(toolNames(inspector), [])
      assert.strictEqual(context.tools.size, 0)
    })
  )
})

describe("__forkscriptWebMcp", () => {
  it.effect("lists and calls tools without a native model context", () =>
    Effect.gen(function* inspectsTools() {
      const realm: WebMcpRealm = { document: {} }
      const handle = registerWebMcpTools([counter, failing, rejecting], realm)
      const inspector = yield* inspectorOf(realm)

      assert.strictEqual(realm.__forkscriptWebMcp, inspector)
      assert.isTrue(Object.isFrozen(inspector))
      assert.deepStrictEqual(inspector.listTools()[0], {
        name: "read_counter",
        title: "Read counter",
        description: "Reads the counter",
        inputSchema: counter.inputSchema ?? {},
        annotations: { readOnlyHint: true },
      })

      assert.deepStrictEqual(yield* call(inspector, "read_counter", 1), {
        content: [{ type: "text", text: '{"value":42}' }],
        structuredContent: { value: 42 },
      })

      assert.deepStrictEqual(yield* call(inspector, "explode"), {
        content: [{ type: "text", text: "The reactor is offline" }],
        isError: true,
      })

      assert.deepStrictEqual(yield* call(inspector, "reject"), {
        content: [{ type: "text", text: "The queue is closed" }],
        isError: true,
      })

      const missing = yield* call(inspector, "missing")

      assert.isTrue(missing.isError)
      assert.strictEqual(textOf(missing), 'No WebMCP tool named "missing" is registered.')

      handle.dispose()

      assert.deepStrictEqual(inspector.listTools(), [])
      assert.isTrue((yield* call(inspector, "read_counter")).isError)
    })
  )

  it.effect("mirrors native registrations and shares one inspector across batches", () =>
    Effect.gen(function* mirrorsNative() {
      const context = makeSignalModelContext()
      const realm: WebMcpRealm = { document: { modelContext: context } }

      registerWebMcpTools([counter], realm)

      const inspector = yield* inspectorOf(realm)

      registerWebMcpTools([echoing("status", "ready")], realm)

      assert.strictEqual(webMcpInspector(realm), inspector)
      assert.deepStrictEqual(toolNames(inspector), ["read_counter", "status"])
      assert.strictEqual(textOf(yield* call(inspector, "status")), "ready")
    })
  )
})

describe("registerWebMcpToolsScoped", () => {
  it.effect("unregisters every tool when the scope closes", () =>
    Effect.gen(function* releasesWithScope() {
      const context = makeSignalModelContext()
      const realm: WebMcpRealm = { document: { modelContext: context } }

      yield* Effect.scoped(
        Effect.gen(function* registersInScope() {
          yield* registerWebMcpToolsScoped([counter, echoing("status", "ready")], realm)

          assert.deepStrictEqual([...context.tools.keys()], ["read_counter", "status"])
          assert.deepStrictEqual(toolNames(yield* inspectorOf(realm)), ["read_counter", "status"])
        })
      )

      assert.strictEqual(context.tools.size, 0)
      assert.deepStrictEqual(toolNames(yield* inspectorOf(realm)), [])
    })
  )
})
