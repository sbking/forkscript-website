import { Match, Schema } from "effect"

import { ScenarioIdSchema, VariantSchema } from "./scenario-catalog.ts"

export const WidgetSchema = Schema.Literals(["loading", "ok", "unauthorized", "error"])

export type Widget = typeof WidgetSchema.Type

export const CheckoutSnapshotSchema = Schema.TaggedStruct("checkout", {
  charges: Schema.Array(Schema.Finite),
  charged: Schema.Finite,
  confirmations: Schema.Int,
  orderConfirmed: Schema.Boolean,
  busy: Schema.Int,
  ignored: Schema.Int,
  invalid: Schema.Int,
})

export type CheckoutSnapshot = typeof CheckoutSnapshotSchema.Type

export const SearchSnapshotSchema = Schema.TaggedStruct("search", {
  input: Schema.String,
  resultsFor: Schema.NullOr(Schema.String),
  items: Schema.Array(Schema.String),
  loading: Schema.Int,
  dropped: Schema.Int,
})

export type SearchSnapshot = typeof SearchSnapshotSchema.Type

export const CartSnapshotSchema = Schema.TaggedStruct("cart", {
  qty: Schema.Finite,
  serverQty: Schema.Finite,
  patched: Schema.Boolean,
  expected: Schema.Int,
  price: Schema.Finite,
  syncing: Schema.Int,
  dropped: Schema.Int,
})

export type CartSnapshot = typeof CartSnapshotSchema.Type

export const AuthSnapshotSchema = Schema.TaggedStruct("auth", {
  session: Schema.Literals(["active", "revoked"]),
  accessToken: Schema.String,
  accessValid: Schema.Boolean,
  refreshToken: Schema.String,
  reusedToken: Schema.NullOr(Schema.String),
  refreshes: Schema.Int,
  billing: WidgetSchema,
  profile: WidgetSchema,
})

export type AuthSnapshot = typeof AuthSnapshotSchema.Type

export const SnapshotSchema = Schema.Union([
  CheckoutSnapshotSchema,
  SearchSnapshotSchema,
  CartSnapshotSchema,
  AuthSnapshotSchema,
])

export type Snapshot = typeof SnapshotSchema.Type

export const visiblePageKey = (s: Snapshot): string =>
  Match.value(s).pipe(
    Match.tagsExhaustive({
      checkout: (page) =>
        JSON.stringify({
          _tag: page._tag,
          chargesHead: page.charges.slice(0, 4),
          chargeCount: page.charges.length,
          charged: page.charged,
          orderConfirmed: page.orderConfirmed,
          busy: !page.orderConfirmed && page.busy > 0,
          invalid: page.invalid > 0,
        }),
      search: (page) =>
        JSON.stringify({
          _tag: page._tag,
          input: page.input,
          resultsFor: page.resultsFor,
          items: page.items,
          loading: page.loading > 0,
        }),
      cart: (page) =>
        JSON.stringify({
          _tag: page._tag,
          qty: page.qty,
          serverQty: page.serverQty,
          patched: page.patched,
          expected: page.expected,
          price: page.price,
          syncing: page.syncing > 0,
        }),
      auth: (page) =>
        JSON.stringify({
          _tag: page._tag,
          session: page.session,
          accessToken: page.accessToken,
          accessValid: page.accessValid,
          reusedToken: page.reusedToken,
          refreshes: page.refreshes,
          billing: page.billing,
          profile: page.profile,
        }),
    })
  )

export const TraceKindSchema = Schema.Literals(["request", "response", "state", "guard", "fault", "cap"])

export type TraceKind = typeof TraceKindSchema.Type

export const TraceEventSchema = Schema.Struct({
  tick: Schema.Int,
  lane: Schema.Int,
  kind: TraceKindSchema,
  label: Schema.String,
  detail: Schema.String,
  line: Schema.NullOr(Schema.Int),
  call: Schema.NullOr(Schema.Int),
  snapshot: SnapshotSchema,
})

export type TraceEvent = typeof TraceEventSchema.Type

export const ScheduleRunSchema = Schema.Struct({
  schedule: Schema.Array(Schema.Int),
  trace: Schema.Array(TraceEventSchema),
  traceCapped: Schema.Boolean,
  summary: Schema.String,
})

export type ScheduleRun = typeof ScheduleRunSchema.Type

export const VerdictSchema = Schema.Literals(["clean", "incident"])

export type Verdict = typeof VerdictSchema.Type

export const CameraSchema = Schema.Struct({
  id: Schema.String,
  verdict: VerdictSchema,
  verdictLabel: Schema.String,
  summary: Schema.String,
  snapshot: SnapshotSchema,
  schedules: Schema.Array(ScheduleRunSchema),
})

export type Camera = typeof CameraSchema.Type

export const LaneSchema = Schema.Struct({ label: Schema.String, arg: Schema.String })

export type Lane = typeof LaneSchema.Type

export const RaceReportSchema = Schema.Struct({
  scenario: ScenarioIdSchema,
  explored: Schema.Int,
  branches: Schema.Int,
  truncated: Schema.Boolean,
  maxBranches: Schema.Int,
  clean: Schema.Int,
  incidents: Schema.Int,
  capped: Schema.Boolean,
  lanes: Schema.Array(LaneSchema),
  initial: SnapshotSchema,
  cameras: Schema.Array(CameraSchema),
})

export type RaceReport = typeof RaceReportSchema.Type

export const RaceRunSchema = Schema.Struct({
  scenario: ScenarioIdSchema,
  variant: VariantSchema,
  edited: Schema.Boolean,
  source: Schema.String,
  report: RaceReportSchema,
  elapsedMs: Schema.Finite,
})

export type RaceRun = typeof RaceRunSchema.Type

export class RaceFailed extends Schema.TaggedError<RaceFailed, { readonly brand: unique symbol }>()("RaceFailed", {
  message: Schema.String,
  line: Schema.NullOr(Schema.Int),
}) {}

export const RaceRequestSchema = Schema.Struct({
  scenario: ScenarioIdSchema,
  variant: VariantSchema,
  source: Schema.NullOr(Schema.String),
  attempt: Schema.Int,
})

export type RaceRequest = typeof RaceRequestSchema.Type
