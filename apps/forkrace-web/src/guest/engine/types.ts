import type { ScenarioId } from "../../domain/Scenarios.ts"

/** What the host binds as `request`. */
export interface RaceGuestRequest {
  readonly scenario: ScenarioId
  /** The PR's TypeScript, as the user sees it: how many lines it has. */
  readonly source: string
  /** How many program lines precede the PR's line 1: a VM stack line minus this is the PR's line. */
  readonly lineOffset: number
  readonly maxBranches: number
}

/** The PR's default export, as the compiled factory returns it. */
export type Entry = (ctx: object, arg: string | number) => unknown

export type Widget = "loading" | "ok" | "unauthorized" | "error"

export interface CheckoutSnapshot {
  readonly _tag: "checkout"
  /** Every charge the card took, in dollars, in the order the provider took them. */
  readonly charges: ReadonlyArray<number>
  readonly charged: number
  readonly confirmations: number
  readonly orderConfirmed: boolean
  readonly busy: number
  readonly ignored: number
  /** Charges the provider refused: an amount that isn't a positive, finite number of dollars. */
  readonly invalid: number
}

export interface SearchSnapshot {
  readonly _tag: "search"
  readonly input: string
  readonly resultsFor: string | null
  readonly items: ReadonlyArray<string>
  readonly loading: number
  readonly dropped: number
}

export interface CartSnapshot {
  readonly _tag: "cart"
  readonly qty: number
  readonly serverQty: number
  readonly patched: boolean
  readonly expected: number
  readonly price: number
  readonly syncing: number
  readonly dropped: number
}

export interface AuthSnapshot {
  readonly _tag: "auth"
  readonly session: "active" | "revoked"
  readonly accessToken: string
  readonly accessValid: boolean
  readonly refreshToken: string
  readonly reusedToken: string | null
  readonly refreshes: number
  readonly billing: Widget
  readonly profile: Widget
}

export type Snapshot = CheckoutSnapshot | SearchSnapshot | CartSnapshot | AuthSnapshot

export type TraceKind = "request" | "response" | "state" | "guard" | "fault" | "cap"

export interface TraceEvent {
  readonly tick: number
  readonly lane: number
  readonly kind: TraceKind
  readonly label: string
  readonly detail: string
  readonly line: number | null
  /** The call a request or its response belongs to, else `null`. */
  readonly call: number | null
  readonly snapshot: Snapshot
}

export interface Verdict {
  readonly verdict: "clean" | "incident"
  readonly verdictLabel: string
  readonly summary: string
}

export interface LaneSpec {
  readonly label: string
  readonly arg: string | number
}

export interface BranchRecord {
  readonly trace: Array<TraceEvent>
  readonly snapshot: Snapshot
  readonly verdict: Verdict
  readonly capped: boolean
  /** The first error a lane's call of the PR rejected with in this branch, or `null`. */
  readonly failure: { readonly reason: unknown } | null
  /** How many lanes' calls of the PR returned: fewer than the lanes, and one is still suspended on its own await. */
  readonly completed: number
}

export interface Call {
  readonly id: number
  readonly lane: number
  readonly label: string
  readonly detail: string
  readonly line: number | null
  open: boolean
  settled: boolean
  syncResolved: boolean
  readonly onClose?: () => void
}

export interface Recorder {
  consume(lane: number, call: number): void
  flush(lane: number): void
  finish(lane: number): void
  flushAll(): void
  settle(call: number): void
  markSyncResolved(call: number): void
  emit(lane: number, kind: TraceKind, label: string, detail: string, line: number | null): void
  fault(lane: number, label: string, detail: string, line: number | null): void
  request(
    lane: number,
    line: number | null,
    label: string,
    detail: string,
    response: { readonly label: string; readonly detail: string },
    onClose?: () => void,
  ): number
  read(lane: number, label: string, detail: string): void
  readonly trace: Array<TraceEvent>
  capped(): boolean
}

/** A lane's `ctx` method: the line it was called on (or `null` when it wasn't instrumented), then its arguments. */
export type Method = (line: number | null, args: ReadonlyArray<unknown>) => unknown

export interface World {
  readonly lanes: ReadonlyArray<LaneSpec>
  /** One of the lane's open requests just answered. */
  readonly settled: (lane: number) => void
  readonly snapshot: () => Snapshot
  readonly verdict: () => Verdict
  /** Each lane's context, recording into `rec`. */
  readonly contexts: (rec: Recorder) => ReadonlyArray<object>
}
