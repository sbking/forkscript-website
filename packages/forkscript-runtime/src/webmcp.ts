import { Effect, Predicate } from "effect"
import type { Scope } from "effect"

export type WebMcpJsonValue = string | number | boolean | null | readonly WebMcpJsonValue[] | WebMcpJsonObject

export interface WebMcpJsonObject {
  readonly [key: string]: WebMcpJsonValue
}

export type WebMcpToolInput = WebMcpJsonObject

export type WebMcpJsonSchemaType = "array" | "boolean" | "integer" | "null" | "number" | "object" | "string"

export interface WebMcpJsonSchema {
  readonly type?: WebMcpJsonSchemaType | readonly WebMcpJsonSchemaType[]
  readonly title?: string
  readonly description?: string
  readonly properties?: Readonly<Record<string, WebMcpJsonSchema>>
  readonly required?: readonly string[]
  readonly additionalProperties?: boolean | WebMcpJsonSchema
  readonly items?: WebMcpJsonSchema
  readonly enum?: readonly WebMcpJsonValue[]
  readonly const?: WebMcpJsonValue
  readonly default?: WebMcpJsonValue
  readonly examples?: readonly WebMcpJsonValue[]
  readonly oneOf?: readonly WebMcpJsonSchema[]
  readonly anyOf?: readonly WebMcpJsonSchema[]
  readonly minimum?: number
  readonly maximum?: number
  readonly minLength?: number
  readonly maxLength?: number
  readonly minItems?: number
  readonly maxItems?: number
  readonly pattern?: string
  readonly format?: string
}

export interface WebMcpAnnotations {
  readonly readOnlyHint?: boolean
  readonly destructiveHint?: boolean
  readonly idempotentHint?: boolean
}

export interface WebMcpTextContent {
  readonly type: "text"
  readonly text: string
}

export interface WebMcpToolResult<Structured = unknown> {
  readonly content: readonly WebMcpTextContent[]
  readonly structuredContent?: Structured
  readonly isError?: boolean
}

export interface WebMcpClient {
  readonly requestUserInteraction: <A>(interaction: () => Promise<A>) => Promise<A>
}

export interface WebMcpToolDefinition {
  readonly name: string
  readonly title?: string | undefined
  readonly description: string
  readonly inputSchema?: WebMcpJsonSchema | undefined
  readonly annotations?: WebMcpAnnotations | undefined
  readonly execute: (input: WebMcpToolInput, client: WebMcpClient) => WebMcpToolResult | PromiseLike<WebMcpToolResult>
}

export interface WebMcpToolSummary {
  readonly name: string
  readonly title?: string | undefined
  readonly description: string
  readonly inputSchema: WebMcpJsonSchema
  readonly annotations?: WebMcpAnnotations | undefined
}

export interface WebMcpInspector {
  readonly listTools: () => readonly WebMcpToolSummary[]
  readonly callTool: (name: string, input?: WebMcpToolInput) => Promise<WebMcpToolResult>
}

export interface WebMcpRegistrationHandle {
  readonly dispose: () => void
}

export interface WebMcpRealm {
  readonly document?: object | undefined
  readonly navigator?: object | undefined
  readonly __forkscriptWebMcp?: WebMcpInspector | undefined
}

export interface WebMcpNativeTool {
  readonly name: string
  readonly title?: string | undefined
  readonly description: string
  readonly inputSchema: WebMcpJsonSchema
  readonly annotations?: WebMcpAnnotations | undefined
  readonly execute: (input?: WebMcpJsonValue, client?: WebMcpClient) => Promise<WebMcpToolResult>
}

export interface WebMcpRegisterToolOptions {
  readonly signal: AbortSignal
}

export interface WebMcpNativeRegistration {
  readonly unregister?: (() => void) | undefined
}

export interface WebMcpModelContext {
  readonly registerTool: (
    tool: WebMcpNativeTool,
    options: WebMcpRegisterToolOptions
  ) => WebMcpNativeRegistration | undefined
  readonly unregisterTool?: ((name: string) => void) | undefined
}

interface RegisteredTool {
  readonly summary: WebMcpToolSummary
  readonly invoke: (input: WebMcpToolInput, client: WebMcpClient) => Promise<WebMcpToolResult>
  readonly release: () => void
}

type Registry = Map<string, RegisteredTool>

const inspectorKey = "__forkscriptWebMcp"

const registryKey = Symbol.for("@forkscript-website/forkscript-runtime/webmcp/registry")

const emptyInputSchema: WebMcpJsonSchema = { type: "object", properties: {} }

const inspectionClient: WebMcpClient = {
  requestUserInteraction: (interaction) => interaction(),
}

export const textResult = <const Payload extends object>(
  payload: string | Payload,
  isError?: boolean
): WebMcpToolResult<Payload> => {
  if (Predicate.isString(payload)) {
    const content = [{ type: "text", text: payload }] as const

    return isError === true ? { content, isError: true } : { content }
  }

  const content = [{ type: "text", text: JSON.stringify(payload) }] as const

  return isError === true
    ? { content, structuredContent: payload, isError: true }
    : { content, structuredContent: payload }
}

const failureOf = (cause: unknown): WebMcpToolResult =>
  textResult(cause instanceof Error ? cause.message : String(cause), true)

const hasMethod = <Key extends PropertyKey>(
  value: unknown,
  key: Key
): value is Record<Key, (...args: never[]) => void> =>
  Predicate.hasProperty(value, key) && Predicate.isFunction(value[key])

const isModelContext = (value: unknown): value is WebMcpModelContext => hasMethod(value, "registerTool")

const isRegistry = (value: unknown): value is Registry => value instanceof Map

const modelContextIn = (realm: WebMcpRealm, host: "document" | "navigator"): WebMcpModelContext | undefined => {
  const owner = realm[host]
  const context = Predicate.hasProperty(owner, "modelContext") ? owner.modelContext : undefined

  return isModelContext(context) ? context : undefined
}

const modelContextOf = (realm: WebMcpRealm): WebMcpModelContext | undefined =>
  modelContextIn(realm, "document") ?? modelContextIn(realm, "navigator")

const summaryOf = (tool: WebMcpToolDefinition): WebMcpToolSummary => ({
  name: tool.name,
  title: tool.title,
  description: tool.description,
  inputSchema: tool.inputSchema ?? emptyInputSchema,
  annotations: tool.annotations,
})

const invokerOf =
  (tool: WebMcpToolDefinition): RegisteredTool["invoke"] =>
  (input, client) =>
    Effect.runPromise(
      Effect.tryPromise({
        try: () => Promise.resolve(tool.execute(input, client)),
        catch: failureOf,
      }).pipe(
        Effect.match({
          onFailure: (failure) => failure,
          onSuccess: (result) => result,
        })
      )
    )

const isToolInput = (input: WebMcpJsonValue | undefined): input is WebMcpToolInput =>
  Predicate.isObject(input) && !Array.isArray(input)

const invalidObjectInput = (name: string): WebMcpToolResult =>
  textResult(`Invalid input for ${name}: expected a JSON object.`, true)

const releaseNative = (
  context: WebMcpModelContext,
  name: string,
  registration: WebMcpNativeRegistration | undefined
): boolean => {
  try {
    if (Predicate.isFunction(registration?.unregister)) {
      registration.unregister()

      return true
    }

    if (Predicate.isFunction(context.unregisterTool)) {
      context.unregisterTool(name)

      return true
    }

    return false
  } catch {
    return false
  }
}

const retiredResult = (name: string): WebMcpToolResult =>
  textResult(`The WebMCP tool "${name}" is no longer registered.`, true)

const registerNative = (
  context: WebMcpModelContext,
  summary: WebMcpToolSummary,
  invoke: RegisteredTool["invoke"],
  signal: AbortSignal
): (() => boolean) => {
  const tool: WebMcpNativeTool = {
    ...summary,
    execute: (input, client) => {
      if (signal.aborted) {
        return Promise.resolve(retiredResult(summary.name))
      }

      if (input !== undefined && !isToolInput(input)) {
        return Promise.resolve(invalidObjectInput(summary.name))
      }

      return invoke(input ?? {}, client ?? inspectionClient)
    },
  }

  try {
    // oxlint-disable-next-line rat-stack-boundaries/no-hand-rolled-surface -- This module is the workspace's single WebMCP projection; the rule's sanctioned packages/capability/src/to-web-mcp.ts does not exist in forkscript-website.
    const registration = context.registerTool(tool, { signal })

    return () => releaseNative(context, summary.name, registration)
  } catch {
    return () => false
  }
}

const registryOf = (realm: WebMcpRealm): Registry => {
  const existing: unknown = Object.getOwnPropertyDescriptor(realm, registryKey)?.value

  if (isRegistry(existing)) {
    return existing
  }

  const registry: Registry = new Map()

  Object.defineProperty(realm, registryKey, { value: registry, configurable: true })

  return registry
}

const inspectorOver = (registry: Registry): WebMcpInspector => ({
  listTools: () => Object.freeze(Array.from(registry.values(), (entry) => entry.summary)),
  callTool: (name, input = {}) => {
    const entry = registry.get(name)

    if (entry === undefined) {
      return Promise.resolve(textResult(`No WebMCP tool named "${name}" is registered.`, true))
    }

    if (!isToolInput(input)) {
      return Promise.resolve(invalidObjectInput(name))
    }

    return entry.invoke(input, inspectionClient)
  },
})

const installInspector = (realm: WebMcpRealm, registry: Registry): void => {
  if (Object.hasOwn(realm, inspectorKey)) {
    return
  }

  Object.defineProperty(realm, inspectorKey, {
    value: Object.freeze(inspectorOver(registry)),
    configurable: true,
  })
}

export const webMcpInspector = (realm: WebMcpRealm = globalThis): WebMcpInspector | undefined =>
  realm.__forkscriptWebMcp

export const registerWebMcpTools = (
  tools: readonly WebMcpToolDefinition[],
  realm: WebMcpRealm = globalThis
): WebMcpRegistrationHandle => {
  const context = modelContextOf(realm)
  const inspectable = realm.document !== undefined
  const batch = new AbortController()

  if (context === undefined && !inspectable) {
    return {
      dispose: () => {
        batch.abort()
      },
    }
  }

  const registry = registryOf(realm)
  const owned: [string, RegisteredTool][] = []

  if (inspectable) {
    installInspector(realm, registry)
  }

  for (const tool of tools) {
    registry.get(tool.name)?.release()
    registry.delete(tool.name)

    const summary = summaryOf(tool)
    const invoke = invokerOf(tool)
    const own = new AbortController()

    batch.signal.addEventListener(
      "abort",
      () => {
        own.abort()
      },
      { once: true }
    )

    const unregister = context === undefined ? undefined : registerNative(context, summary, invoke, own.signal)

    const entry: RegisteredTool = {
      summary,
      invoke,
      release: () => {
        own.abort()
        unregister?.()
      },
    }

    registry.set(tool.name, entry)
    owned.push([tool.name, entry])
  }

  return {
    dispose: () => {
      if (batch.signal.aborted) {
        return
      }

      batch.abort()

      for (const [name, entry] of owned) {
        if (registry.get(name) === entry) {
          registry.delete(name)
          entry.release()
        }
      }
    },
  }
}

export const registerWebMcpToolsScoped = (
  tools: readonly WebMcpToolDefinition[],
  realm: WebMcpRealm = globalThis
): Effect.Effect<WebMcpRegistrationHandle, never, Scope.Scope> =>
  Effect.acquireRelease(
    Effect.sync(() => registerWebMcpTools(tools, realm)),
    (handle) =>
      Effect.sync(() => {
        handle.dispose()
      })
  )
