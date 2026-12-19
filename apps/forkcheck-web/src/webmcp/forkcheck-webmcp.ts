import { Mount } from "@effect/ui"
import { defineWebMcpTool, registerWebMcpToolsScoped, textResult } from "@forkscript-website/forkscript-runtime/webmcp"
import type { WebMcpEffectToolDefinition } from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Option, Queue, Schema, Stream, SubscriptionRef } from "effect"

import { eventLabel } from "#components/swimlane-view"
import { walkthroughOf } from "#domain/guide-content"
import { scenarioNames, scenarioOf, Tab, TreeMode, Variant, watchedFields } from "#domain/studio-state"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { Studio } from "../app-state.ts"

const State = Schema.Struct({
  scenario: Schema.Struct({ id: Schema.String, title: Schema.String, blurb: Schema.String }),
  variant: Variant,
  variantSummary: Schema.String,
  tab: Tab,
  treeMode: TreeMode,
  code: Schema.Boolean,
  findAll: Schema.Boolean,
  live: Schema.Boolean,
  source: Schema.String,
  edited: Schema.Boolean,
  guide: Schema.Boolean,
  checkId: Schema.Int,
  check: Schema.Struct({
    status: Schema.String,
    running: Schema.Boolean,
    stale: Schema.Boolean,
    error: Schema.NullOr(Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) })),
    branchesExplored: Schema.Int,
    completedPaths: Schema.Int,
    assumptionsPruned: Schema.Int,
    maxDepthReached: Schema.Int,
    counterexamplesFound: Schema.Int,
    truncationReasons: Schema.Array(Schema.String),
  }),
  counterexample: Schema.NullOr(
    Schema.Struct({ failingAssertion: Schema.String, decisions: Schema.Array(Schema.Int) })
  ),
  trace: Schema.Struct({
    events: Schema.Int,
    selectedStep: Schema.Int,
    outcome: Schema.NullOr(Schema.String),
    selectedEvent: Schema.NullOr(Schema.String),
    selectedLine: Schema.NullOr(Schema.Int),
    watchedState: Schema.Array(
      Schema.Struct({ key: Schema.String, value: Schema.String, previous: Schema.NullOr(Schema.String) })
    ),
  }),
})

type Snapshot = typeof State.Type

const statusOf = ({ failure, busy, run, stale }: Studio) => {
  if (failure !== null) {
    return "ERROR"
  }

  if (stale && !busy) {
    return "UNCHECKED"
  }

  return busy ? "checking" : (run?.result.status ?? "checking")
}

const checkOf = (studio: Studio) => {
  const { run, failure, stale, busy } = studio
  const result = run?.result
  const metrics = result?.metrics

  return {
    status: statusOf(studio),
    running: busy,
    stale,
    error: failure,
    branchesExplored: metrics?.branches ?? 0,
    completedPaths: metrics?.completed ?? 0,
    assumptionsPruned: metrics?.assumptionsPruned ?? 0,
    maxDepthReached: metrics?.maxDepthReached ?? 0,
    counterexamplesFound: result?.counterexamples.length ?? 0,
    truncationReasons: result?.reasons ?? [],
  }
}

export const snapshotOf = (studio: Studio): Snapshot => {
  const { model, search, trace, edited } = studio
  const scenario = scenarioOf(search.model)
  const { id, name, blurb } = scenario.meta
  const terminal = trace.spine?.terminal

  return {
    scenario: { id, title: name, blurb },
    variant: search.variant,
    variantSummary: scenario[search.variant].summary,
    tab: search.tab,
    treeMode: search.treeMode,
    code: search.code,
    findAll: search.findAll,
    live: model.live,
    source: model.source,
    edited,
    guide: model.guide !== null,
    checkId: model.checkId,
    check: checkOf(studio),
    counterexample:
      terminal?.kind === "fail" ? { failingAssertion: terminal.message, decisions: terminal.decisions } : null,
    trace: {
      events: trace.trace.length,
      selectedStep: trace.index,
      outcome: terminal?.kind ?? null,
      selectedEvent: trace.event === undefined ? null : eventLabel(trace.event),
      selectedLine: trace.event?.line ?? null,
      watchedState: watchedFields(trace).map(({ key, changed, after, before }) => ({
        key,
        value: after,
        previous: changed ? before : null,
      })),
    },
  }
}

type Reached = (state: Snapshot) => boolean

interface Bridge {
  readonly read: Effect.Effect<Snapshot>
  readonly send: (message: AppMessage, reached: Reached) => Effect.Effect<Snapshot>
}

const describe = (state: Snapshot) =>
  textResult({ state, scenarios: scenarioNames, walkthrough: walkthroughOf(state.scenario.id) })

const toolsOf = ({ read, send }: Bridge): readonly WebMcpEffectToolDefinition[] => [
  defineWebMcpTool({
    name: "forkcheck_get_state",
    description: "Read the current model, check, selected step and watched state.",
    schema: Schema.Struct({}),
    annotations: { readOnlyHint: true, idempotentHint: true },
    execute: () => read.pipe(Effect.map(describe)),
  }),
  defineWebMcpTool({
    name: "forkcheck_select_scenario",
    description: "Open a bundled scenario by id on its buggy variant.",
    schema: Schema.Struct({ id: Schema.Literals(scenarioNames.map(({ id }) => String(id))) }),
    execute: ({ id }) =>
      send(Messages.SelectedModel({ id }), (s) => s.scenario.id === id && s.variant === "buggy").pipe(
        Effect.map(describe)
      ),
  }),
  defineWebMcpTool({
    name: "forkcheck_set_variant",
    description: "Check the buggy or fixed variant of the selected scenario.",
    schema: Schema.Struct({ variant: Variant }),
    execute: ({ variant }) =>
      send(Messages.SelectedVariant({ variant }), (s) => s.variant === variant).pipe(Effect.map(describe)),
  }),
  defineWebMcpTool({
    name: "forkcheck_set_view",
    description: "Show the actor swimlane, schedule tree, timeline or model code.",
    schema: Schema.Struct({
      tab: Schema.Literals(["swimlane", "tree", "code"]),
      treeMode: Schema.optionalKey(TreeMode),
    }),
    execute: ({ tab, treeMode }) =>
      Effect.gen(function* setView() {
        const state = yield* read
        const view = tab === "code" ? state.tab : tab
        const mode = treeMode ?? state.treeMode
        const code = tab === "code"

        const next = yield* send(
          Messages.SelectedView({ tab: view, treeMode: mode, code }),
          (s) => s.tab === view && s.code === code && s.treeMode === mode
        )

        return describe(next)
      }),
  }),
  defineWebMcpTool({
    name: "forkcheck_toggle_find_all",
    description: "Explore beyond the first counterexample and count failures.",
    schema: Schema.Struct({ findAll: Schema.optionalKey(Schema.Boolean) }),
    execute: ({ findAll }) =>
      Effect.gen(function* findAllPaths() {
        const state = yield* read

        if (findAll === state.findAll) {
          return describe(state)
        }

        return describe(yield* send(Messages.ToggledFindAll(), (s) => s.findAll !== state.findAll))
      }),
  }),
  defineWebMcpTool({
    name: "forkcheck_edit_code",
    description: "Replace the complete TypeScript model source and run the checker.",
    schema: Schema.Struct({ source: Schema.NonEmptyString }),
    annotations: { destructiveHint: true },
    execute: ({ source }) =>
      Effect.gen(function* editCode() {
        const state = yield* read

        return describe(
          yield* send(
            Messages.EditedSource({ source, run: true }),
            (s) => s.checkId > state.checkId && s.source === source
          )
        )
      }),
  }),
  defineWebMcpTool({
    name: "forkcheck_reset_code",
    description: "Restore the active bundled source and check it.",
    schema: Schema.Struct({}),
    annotations: { destructiveHint: true },
    execute: () =>
      Effect.gen(function* resetCode() {
        const state = yield* read

        return describe(yield* send(Messages.ResetSource(), (s) => !s.edited && s.checkId > state.checkId))
      }),
  }),
  defineWebMcpTool({
    name: "forkcheck_toggle_explain",
    description: "Open or close How ForkCheck Explores Schedules.",
    schema: Schema.Struct({
      open: Schema.optionalKey(Schema.Boolean),
      topic: Schema.optionalKey(
        Schema.Literals(["xray", "editor", "verdict", "tree", "swimlane", "inspector", "walkthrough"])
      ),
    }),
    execute: ({ open }) =>
      Effect.gen(function* toggleGuide() {
        const state = yield* read

        if (open === state.guide) {
          return describe(state)
        }

        const section = state.guide ? null : "schedule"

        return describe(yield* send(Messages.SelectedGuide({ section }), (s) => s.guide !== state.guide))
      }),
  }),
]

export const ForkCheckWebMcp = Mount.makeStream(
  "ForkCheckWebMcp",
  { args: { state: State } },
  (_node: HTMLElement, { state }, changes) =>
    Stream.unwrap(
      Effect.gen(function* registerTools() {
        const latest = yield* SubscriptionRef.make(state)
        const messages = yield* Queue.unbounded<AppMessage>()
        const read = SubscriptionRef.get(latest)

        yield* Effect.forkScoped(Stream.runForEach(changes, (next) => SubscriptionRef.set(latest, next.state)))

        const send = (message: AppMessage, reached: Reached) =>
          Effect.andThen(
            Queue.offer(messages, message),
            SubscriptionRef.changes(latest).pipe(
              Stream.filter((next) => !next.check.running && !next.check.stale && reached(next)),
              Stream.runHead,
              Effect.timeoutOption("20 seconds"),
              Effect.flatMap((result) =>
                Option.match(Option.flatten(result), { onNone: () => read, onSome: Effect.succeed })
              )
            )
          )

        yield* registerWebMcpToolsScoped(toolsOf({ read, send }))

        return Stream.fromQueue(messages)
      })
    )
)
