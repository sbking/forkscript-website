import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { registerWebMcpTools, registerWebMcpToolsScoped, textResult, webMcpInspector } from "../src/webmcp.ts"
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
