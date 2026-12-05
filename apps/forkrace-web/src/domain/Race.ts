/**
 * What one race reports, as Schemas: the wire format between the page, the worker and the guest engine
 * (`src/guest/race.guest.ts`, which builds a `RaceReport` inside the ForkScript VM), and the data the server renders
 * and the client adopts.
 *
 * A report holds every schedule `Fx.explorePromisesReport` explored, grouped into cameras: one camera per
 * distinct final page, clean cameras first. Each schedule keeps the scheduler's own choices (`schedule`) and the
 * step-by-step trace of what the PR did under them, with a snapshot of the page after every step. VM branches whose
 * observable traces are identical, step for step and page for page, are grouped as one trace: the report keeps the
 * first and counts every branch in `branches`. A capped trace is never grouped.
 */
import { Schema } from "effect"

import { ScenarioId, Variant } from "./Scenarios.ts"

export const Widget = Schema.Literals(["loading", "ok", "unauthorized", "error"])
export type Widget = typeof Widget.Type

export const CheckoutSnapshot = Schema.Struct({
  _tag: Schema.Literal("checkout"),
  /** Every charge the card took, in dollars, in the order the payment provider took them. */
  charges: Schema.Array(Schema.Finite),
  /** The dollars charged in all. */
  charged: Schema.Finite,
  confirmations: Schema.Int,
  orderConfirmed: Schema.Boolean,
  /** Requests in flight: the button shows "Processing…". */
  busy: Schema.Int,
  ignored: Schema.Int,
  /** Charges the payment provider refused: an amount that isn't a positive, finite number of dollars. */
  invalid: Schema.Int,
})
export type CheckoutSnapshot = typeof CheckoutSnapshot.Type

export const SearchSnapshot = Schema.Struct({
  _tag: Schema.Literal("search"),
  input: Schema.String,
  /** The query whose suggestions the dropdown lists. */
  resultsFor: Schema.NullOr(Schema.String),
  items: Schema.Array(Schema.String),
  loading: Schema.Int,
  dropped: Schema.Int,
})
export type SearchSnapshot = typeof SearchSnapshot.Type

export const CartSnapshot = Schema.Struct({
  _tag: Schema.Literal("cart"),
  /** What the stepper shows. */
  qty: Schema.Finite,
  serverQty: Schema.Finite,
  /** Whether the PR has sent at least one PATCH to the cart server. */
  patched: Schema.Boolean,
  expected: Schema.Int,
  price: Schema.Finite,
  syncing: Schema.Int,
  dropped: Schema.Int,
})
export type CartSnapshot = typeof CartSnapshot.Type

export const AuthSnapshot = Schema.Struct({
  _tag: Schema.Literal("auth"),
  session: Schema.Literals(["active", "revoked"]),
  accessToken: Schema.String,
  /** Whether the server currently accepts `accessToken`. */
  accessValid: Schema.Boolean,
  refreshToken: Schema.String,
  /** The spent refresh token whose reuse revoked the session, or `null`. */
  reusedToken: Schema.NullOr(Schema.String),
  refreshes: Schema.Int,
  billing: Widget,
  profile: Widget,
})
export type AuthSnapshot = typeof AuthSnapshot.Type

/** The scenario's page at one step: what the camera's miniature screen draws. */
export const Snapshot = Schema.Union([CheckoutSnapshot, SearchSnapshot, CartSnapshot, AuthSnapshot])
export type Snapshot = typeof Snapshot.Type

/**
 * Canonical key for the visible mini-screen fields of a snapshot (excluding hidden bookkeeping counters such as
 * `ignored`, `confirmations`, or `dropped` that never render on the page). Used to group and count distinct final pages.
 */
export const visiblePageKey = (s: Snapshot): string => {
  switch (s._tag) {
    case "checkout":
      return JSON.stringify({
        _tag: s._tag,
        chargesHead: s.charges.slice(0, 4),
        chargeCount: s.charges.length,
        charged: s.charged,
        orderConfirmed: s.orderConfirmed,
        busy: !s.orderConfirmed && s.busy > 0,
        invalid: s.invalid > 0,
      })
    case "search":
      return JSON.stringify({
        _tag: s._tag,
        input: s.input,
        resultsFor: s.resultsFor,
        items: s.items,
        loading: s.loading > 0,
      })
    case "cart":
      return JSON.stringify({
        _tag: s._tag,
        qty: s.qty,
        serverQty: s.serverQty,
        patched: s.patched,
        expected: s.expected,
        price: s.price,
        syncing: s.syncing > 0,
      })
    case "auth":
      return JSON.stringify({
        _tag: s._tag,
        session: s.session,
        accessToken: s.accessToken,
        accessValid: s.accessValid,
        reusedToken: s.reusedToken,
        refreshes: s.refreshes,
        billing: s.billing,
        profile: s.profile,
      })
  }
}

/**
 * What a step was: a request the lane awaits, the response it resumed on, a write to the page, a guard it read or
 * passed, a fault the world caught (a second charge, a stale write, a revoked session), or the final page of a
 * schedule whose trace hit its step cap.
 */
export const TraceKind = Schema.Literals(["request", "response", "state", "guard", "fault", "cap"])
export type TraceKind = typeof TraceKind.Type

export const TraceEvent = Schema.Struct({
  /** 1-based: step `t` of the schedule. */
  tick: Schema.Int,
  /** Which of the two concurrent calls made it. */
  lane: Schema.Int,
  kind: TraceKind,
  label: Schema.String,
  /** The step in a sentence. */
  detail: Schema.String,
  /** The PR line it was made on, when the VM knows it. */
  line: Schema.NullOr(Schema.Int),
  /** The call a request and its response belong to: a lane can have several calls in flight. */
  call: Schema.NullOr(Schema.Int),
  /** The page after the step. */
  snapshot: Snapshot,
})
export type TraceEvent = typeof TraceEvent.Type

/** One interleaving: the scheduler's pick at each point where two jobs were ready, and what happened under it. */
export const ScheduleRun = Schema.Struct({
  schedule: Schema.Array(Schema.Int),
  trace: Schema.Array(TraceEvent),
  /** The trace hit its step cap: its last step is the schedule's final page, not a step the PR took. */
  traceCapped: Schema.Boolean,
  /** The verdict summary for this exact timing (so distinct causes sharing a final page stay accurate). */
  summary: Schema.String,
})
export type ScheduleRun = typeof ScheduleRun.Type

export const Verdict = Schema.Literals(["clean", "incident"])
export type Verdict = typeof Verdict.Type

/** Every schedule that ended on the same page. */
export const Camera = Schema.Struct({
  id: Schema.String,
  verdict: Verdict,
  verdictLabel: Schema.String,
  summary: Schema.String,
  /** The final page every schedule in this camera ends on. */
  snapshot: Snapshot,
  schedules: Schema.Array(ScheduleRun),
})
export type Camera = typeof Camera.Type

export const Lane = Schema.Struct({ label: Schema.String, arg: Schema.String })
export type Lane = typeof Lane.Type

export const RaceReport = Schema.Struct({
  scenario: ScenarioId,
  /** Distinct observable traces the exploration found: the schedules the cameras hold. */
  explored: Schema.Int,
  /** Every VM branch `explorePromisesReport` ran, and whether its `maxBranches` cut the search short. */
  branches: Schema.Int,
  truncated: Schema.Boolean,
  maxBranches: Schema.Int,
  clean: Schema.Int,
  incidents: Schema.Int,
  /** Some schedule's trace hit its step cap. */
  capped: Schema.Boolean,
  lanes: Schema.Array(Lane),
  /** The page before either call ran. */
  initial: Snapshot,
  cameras: Schema.Array(Camera),
})
export type RaceReport = typeof RaceReport.Type

/** A report with how long the run took on the host's clock. */
export const RaceRun = Schema.Struct({
  scenario: ScenarioId,
  variant: Variant,
  /** Whether the run used the bundled PR or the user's edited TypeScript. */
  edited: Schema.Boolean,
  /** The exact TypeScript the run explored: a run belongs to the source on screen only when this matches it. */
  source: Schema.String,
  report: RaceReport,
  elapsedMs: Schema.Finite,
})
export type RaceRun = typeof RaceRun.Type

/** A race that couldn't finish: a PR that doesn't compile, throws, or runs past its budget. */
export class RaceFailed extends Schema.TaggedError<RaceFailed, { readonly brand: unique symbol }>()("RaceFailed", {
  message: Schema.String,
  /** The 1-based PR line the failure points at, when it points at one. */
  line: Schema.NullOr(Schema.Int),
}) {}

/**
 * One race: the tape, the PR variant, the user's edited TypeScript (`null` for the bundled PR), and which run of it
 * this is. The page bumps `attempt` each time the user asks to run an edit, so running the same failed draft again
 * is a fresh race rather than the cached failure; the bundled PRs always run as attempt 0.
 */
export const RaceRequest = Schema.Struct({
  scenario: ScenarioId,
  variant: Variant,
  source: Schema.NullOr(Schema.String),
  attempt: Schema.Int,
})
export type RaceRequest = typeof RaceRequest.Type
