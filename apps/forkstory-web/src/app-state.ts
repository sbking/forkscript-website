import { UiStruct } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema, Predicate } from "effect"

import { SealTokenSchema, SessionIdSchema, StoryIdSchema } from "#domain/seal-token"
import { StoryNodeSchema, StoryNodeIdSchema, StoryProofSchema } from "#domain/story-types"
import type { InitialStage } from "#queries/initial-stage"
import { LoadInitialStage } from "#queries/initial-stage"

import { ExplainIdSchema, AppMessageSchema, BookmarkNoticeSchema, ScriptProblemSchema } from "./app-message.ts"
import { AppRouteSchema, bookmarkOfRoute, ModeSchema, modeOfRoute, storyOfRoute } from "./routes.ts"
import type { AppRoute } from "./routes.ts"

export const AppToastSchema = Schema.Struct({
  message: Schema.String,
  kind: Schema.Literals(["good", "bad"]),
  seq: Schema.Int,
})

export type AppToast = typeof AppToastSchema.Type

export const LedgerModelSchema = Schema.Struct({
  sessionId: SessionIdSchema,
  story: StoryIdSchema,
  source: Schema.NullOr(Schema.String),
  token: Schema.NullOr(SealTokenSchema),
  edited: Schema.Boolean,
  nodes: Schema.Array(StoryNodeSchema),
  activeId: StoryNodeIdSchema,
})

export type LedgerModel = typeof LedgerModelSchema.Type

export const LostSessionSchema = Schema.Struct({
  story: StoryIdSchema,
  message: Schema.String,
  source: Schema.NullOr(Schema.String),
  token: Schema.NullOr(SealTokenSchema),
  edited: Schema.Boolean,
})

export type LostSession = typeof LostSessionSchema.Type

export const SeedSchema = Schema.Struct({
  story: StoryIdSchema,
  mode: ModeSchema,
  save: Schema.NullOr(SealTokenSchema),
})

export type Seed = typeof SeedSchema.Type

export const AppPropsSchema = Schema.Struct({ route: AppRouteSchema })

export type AppProps = typeof AppPropsSchema.Type

export const AppModelSchema = Schema.Struct({
  route: AppRouteSchema,
  story: StoryIdSchema,
  mode: ModeSchema,
  live: Schema.Boolean,
  narrow: Schema.Boolean,
  seed: Schema.NullOr(SeedSchema),
  requestSeq: Schema.Int,
  completions: Schema.Int,
  sourceOpen: Schema.Boolean,
  handlerOpen: Schema.Boolean,
  muted: Schema.Boolean,
  opening: Schema.NullOr(StoryNodeSchema),
  explainAll: Schema.Boolean,
  openExplain: Schema.NullOr(ExplainIdSchema),
  ledger: Schema.NullOr(LedgerModelSchema),
  ledgerOpening: Schema.NullOr(Schema.Int),
  ledgerBusy: Schema.Boolean,
  queuedChoice: Schema.NullOr(Schema.Int),
  queuedLedgerSeal: Schema.Boolean,
  editorSource: Schema.NullOr(Schema.String),
  draftNonce: Schema.Int,
  proof: Schema.NullOr(
    Schema.Struct({ story: StoryIdSchema, source: Schema.NullOr(Schema.String), report: StoryProofSchema })
  ),
  proving: Schema.NullOr(Schema.Int),
  problem: Schema.NullOr(ScriptProblemSchema),
  ending: Schema.NullOr(Schema.String),
  bookmarkOpen: Schema.Boolean,
  glassBookmark: Schema.NullOr(BookmarkNoticeSchema),
  roomBookmark: Schema.NullOr(BookmarkNoticeSchema),
  ledgerSealing: Schema.Boolean,
  lost: Schema.NullOr(LostSessionSchema),
  wakeError: Schema.NullOr(Schema.String),
  wakes: Schema.Int,
  toast: Schema.NullOr(AppToastSchema),
  toastSeq: Schema.Int,
})

export type AppModel = typeof AppModelSchema.Type

export const seedOf = (route: AppRoute): Seed => ({
  story: storyOfRoute(route),
  mode: modeOfRoute(route),
  save: bookmarkOfRoute(route)?.token ?? null,
})

export const AppDef = Html.component({
  name: "App",
  props: AppPropsSchema,
  model: AppModelSchema,
  message: AppMessageSchema,
  queries: {
    initial: {
      query: LoadInitialStage,
      args: ({ model }: { readonly model: AppModel }) =>
        Predicate.isTagged(model.route, "NotFound") ? undefined : (model.seed ?? undefined),
    },
  },
  restore: (model) =>
    UiStruct.evolve(model, {
      seed: null,
      opening: null,
      explainAll: false,
      ledger: null,
      ledgerOpening: null,
      ledgerBusy: false,
      queuedChoice: null,
      queuedLedgerSeal: false,
      proving: null,
      bookmarkOpen: false,
      ledgerSealing: false,
      openExplain: null,
      lost: null,
      toast: null,
    }),
})

export type Timeline = Pick<LedgerModel, "nodes" | "activeId">

export const openingNode = (initial: InitialStage) => ({
  id: StoryNodeIdSchema.make(0),
  parentId: null,
  choice: null,
  label: null,
  view: initial.view,
  askLine: initial.askLine ?? undefined,
  returnLine: initial.returnLine ?? undefined,
})

export const timelineOf = (model: AppModel, initial: InitialStage | null = null): Timeline | null => {
  if (model.ledger?.story === model.story) {
    return model.ledger
  }

  const opening = model.opening ?? (initial?.story === model.story ? openingNode(initial) : null)

  if (opening === null) {
    return null
  }

  return { nodes: [opening], activeId: opening.id }
}

export const activeNode = (ledger: Timeline) => ledger.nodes.find((node) => node.id === ledger.activeId)

export const storyViewOf = (model: AppModel, initial: InitialStage | null) => {
  const timeline = timelineOf(model)

  if (timeline !== null) {
    return activeNode(timeline)?.view ?? null
  }

  return initial?.story === model.story ? initial.view : null
}
