/**
 * Shared internal types for forksim's guest simulation engine modules.
 *
 * Uses canonical VM types from `@forkscript-website/forkscript-runtime` rather than hand-copied
 * `SharedCell`, `Continuation`, `HandlerLayer`, `Fx.define`, or `FxGlobal` declarations.
 */
import type { FxNamespace, HandlerImpl, Json } from "@forkscript-website/forkscript-runtime"

export type { Json }

export type JsonObject = { [key: string]: Json }

export type ReadonlyJsonObject = { readonly [key: string]: Json }

export type ParamValues = { [key: string]: number }

export type Row = { readonly key: string; readonly value: string | number | boolean }

export interface Telemetry {
  readonly setupRuns: number
  readonly worldsForked: number
  readonly aborts: number
  readonly finallyRuns: number
  readonly catchRuns: number
  readonly ops: number
  readonly cowLeaks: number
}

export type Domain = "pricing" | "order-risk" | "rate-limiter" | "cloud-sla"

export interface SimRequestBinding {
  readonly domain: Domain
  readonly mode: "stress" | "autotune"
  readonly paramName: string
  readonly paramValue: number
  readonly candidates: ReadonlyArray<number>
}

export interface Scenario {
  readonly index: number
  readonly id: string
  readonly label: string
  readonly kind: "nominal" | "edge"
  readonly input: JsonObject
}

export interface Check {
  readonly name: string
  readonly op: ">=" | "<="
  readonly unit: "%" | "$" | "x"
  readonly actual: number
  readonly limit: number
  /** Headroom past the limit (positive) or the deficit (negative), in the check's unit. */
  readonly margin: number
  /** Headroom under this reads as a near miss. */
  readonly tolerance: number
  readonly pass: boolean
}

export interface Assessment {
  readonly output: Array<Row>
  readonly checks: Array<Check>
  readonly objective: number
  readonly summary: string
}

export interface WorldResult {
  readonly aborted: boolean
  readonly index: number
  readonly candidate: number
  readonly pass: boolean
  readonly near: boolean
  readonly output: Array<Row>
  readonly checks: Array<Check>
  readonly objective: number
  readonly error: string | null
  /** The ledger's write count this world saw before its own write: 0 in an isolated copy-on-write world. */
  readonly ledgerSeen: number
  readonly trace: Array<string>
  /** The canonical scenario's title, kind and input rows, read before the policy ran (rows only in a stress pass). */
  readonly label: string
  readonly kind: "nominal" | "edge"
  readonly input: Array<Row>
}

export type SimSpec = {
  readonly choose: (label: string, options: ReadonlyArray<number>) => number
  readonly guard: (ok: boolean, label: string, detail: WorldResult) => void
  readonly trace: (line: string) => void
}

export type SimEffect = FxNamespace<"Sim", SimSpec>

export type SimClauses = HandlerImpl<SimSpec, WorldResult, Array<WorldResult>>

export type Policy = (input: Json, params: ParamValues) => unknown

export type PolicyFactory = () => Policy
