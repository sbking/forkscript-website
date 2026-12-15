import { Mount } from "@effect/ui"
import { registerWebMcpToolsScoped, textResult } from "@forkscript-website/forkscript-runtime/webmcp"
import type {
  WebMcpJsonSchema,
  WebMcpRealm,
  WebMcpToolDefinition,
  WebMcpToolInput,
  WebMcpToolResult,
} from "@forkscript-website/forkscript-runtime/webmcp"
import { Duration, Effect, Option, Queue, Schema, Stream, SubscriptionRef } from "effect"

import { gateCaption, gateOf, gateText, toneOf } from "#components/view-format"
import type { Shown } from "#components/view-format"
import { explainCopyFor } from "#domain/guide-content"

import { AppMessage, ExplainTopicSchema } from "../app-message.ts"
import type { ConsoleMessage, ExplainTopic } from "../app-message.ts"
import { domainMeta, policyTemplates, sourceOf } from "../domain/domains.ts"
import {
  CandidateSchema,
  DomainIdSchema,
  domainIds,
  RuleVariantSchema,
  ScenarioResultSchema,
  SimFailureReasonSchema,
  VmEngineSchema,
  VmKindSchema,
} from "../domain/sim.ts"
import type { AutotuneReport, StressReport, DomainId, RuleVariant, VmEngine } from "../domain/sim.ts"

export const ForksimPanel = Schema.Literals(["scenarios", "autotune"])

export const ForksimGateStatus = Schema.Literals(["Running", "Confined", "Fault", "Blocked", "Allowed"])

export const ForksimCell = Schema.Struct({
  index: Schema.Int,
  id: Schema.String,
  label: Schema.String,
  kind: Schema.Literals(["nominal", "edge"]),
  tone: Schema.Literals(["pass", "near", "fail"]),
})

type Cell = typeof ForksimCell.Type

export const ForksimRan = Schema.Struct({
  source: Schema.String,
  param: Schema.Finite,
  vmKind: VmKindSchema,
  elapsedMs: Schema.Finite,
})

export const ForksimFailure = Schema.Struct({
  reason: SimFailureReasonSchema,
  message: Schema.String,
  line: Schema.NullOr(Schema.Int),
})

export const ForksimSweep = Schema.Struct({
  running: Schema.Boolean,
  optimal: Schema.NullOr(Schema.Finite),
  candidates: Schema.Array(CandidateSchema),
})

export const ForksimSnapshot = Schema.Struct({
  domain: DomainIdSchema,
  engine: VmEngineSchema,
  variant: RuleVariantSchema,
  edited: Schema.Boolean,
  source: Schema.String,
  draft: Schema.NullOr(Schema.String),
  param: Schema.Finite,
  panel: ForksimPanel,
  running: Schema.Boolean,
  gate: Schema.Struct({ status: ForksimGateStatus, text: Schema.String, caption: Schema.String }),
  ran: Schema.NullOr(ForksimRan),
  failure: Schema.NullOr(ForksimFailure),
  objective: Schema.NullOr(Schema.Finite),
  cells: Schema.Array(ForksimCell),
  selected: Schema.Int,
  scenario: Schema.NullOr(ScenarioResultSchema),
  sweep: Schema.NullOr(ForksimSweep),
  explainMode: Schema.Boolean,
  activeExplain: Schema.NullOr(ExplainTopicSchema),
})

type Snapshot = typeof ForksimSnapshot.Type

export interface ForksimView {
  readonly domain: DomainId
  readonly engine: VmEngine
  readonly variant: RuleVariant
  readonly sourceOverride: string | null
  readonly draft: string | null
  readonly param: number
  readonly panel: typeof ForksimPanel.Type
  readonly sweeping: boolean
  readonly shown: Shown
  readonly sweep: Shown
  readonly selected: number
  readonly explainMode: boolean
  readonly activeExplain: ExplainTopic | null
}

const stressReportOf = (shown: Shown): StressReport | null =>
  shown.run?.report.mode === "stress" ? shown.run.report : null

const sweepReportOf = (shown: Shown): AutotuneReport | null =>
  shown.failure === null && shown.run?.report.mode === "autotune" ? shown.run.report : null

export const forksimSnapshotOf = (view: ForksimView): Snapshot => {
  const source = sourceOf(view.domain, view.variant, view.sourceOverride)
  const stress = stressReportOf(view.shown)
  const gate = gateOf(view.shown)
  const { run } = view.shown
  const failure = view.shown.waiting ? null : view.shown.failure
  const sweep = sweepReportOf(view.sweep)

  return {
    domain: view.domain,
    engine: view.engine,
    variant: view.variant,
    edited: view.sourceOverride !== null,
    source,
    draft: view.draft === null || view.draft === source ? null : view.draft,
    param: view.param,
    panel: view.panel,
    running: view.shown.waiting,
    gate: { status: gate._tag, text: gateText(gate), caption: gateCaption(gate) },
    ran:
      run === null
        ? null
        : {
            source: sourceOf(run.request.domain, run.request.variant, run.request.source),
            param: run.request.param,
            vmKind: run.vmKind,
            elapsedMs: run.elapsedMs,
          },
    failure: failure === null ? null : { reason: failure.reason, message: failure.message, line: failure.line },
    objective: stress === null ? null : stress.objective,
    cells:
      stress === null
        ? []
        : stress.scenarios.map((scenario) => ({
            index: scenario.index,
            id: scenario.id,
            label: scenario.label,
            kind: scenario.kind,
            tone: toneOf(scenario),
          })),
    selected: view.selected,
    scenario: stress?.scenarios.find((scenario) => scenario.index === view.selected) ?? null,
    sweep: view.sweeping
      ? {
          running: view.sweep.waiting,
          optimal: sweep === null ? null : sweep.optimal,
          candidates: sweep === null ? [] : sweep.candidates,
        }
      : null,
    explainMode: view.explainMode || view.activeExplain !== null,
    activeExplain: view.activeExplain,
  }
}

interface Settled {
  readonly settled: boolean
  readonly snapshot: Snapshot
}

export interface ForksimLab {
  readonly current: Effect.Effect<Snapshot>
  readonly send: (message: ConsoleMessage) => Effect.Effect<void>
  readonly settle: (done: (snapshot: Snapshot) => boolean) => Effect.Effect<Settled>
}

export const defaultSettleTimeout = Duration.seconds(20)

export const makeForksimLab = (
  state: SubscriptionRef.SubscriptionRef<Snapshot>,
  send: (message: ConsoleMessage) => Effect.Effect<void>,
  timeout: Duration.Input = defaultSettleTimeout
): ForksimLab => ({
  current: SubscriptionRef.get(state),
  send,
  settle: (done) =>
    SubscriptionRef.changes(state).pipe(
      Stream.filter(done),
      Stream.runHead,
      Effect.timeoutOption(timeout),
      Effect.map(Option.flatten),
      Effect.flatMap(
        Option.match({
          onNone: (): Effect.Effect<Settled> =>
            SubscriptionRef.get(state).pipe(Effect.map((snapshot) => ({ settled: false, snapshot }))),
          onSome: (snapshot): Effect.Effect<Settled> => Effect.succeed({ settled: true, snapshot }),
        })
      )
    ),
})

const passCount = (snapshot: Snapshot): number => snapshot.cells.filter((cell) => cell.tone !== "fail").length

const indexesWith = (snapshot: Snapshot, tone: Cell["tone"]): readonly number[] =>
  snapshot.cells.flatMap((cell) => (cell.tone === tone ? [cell.index] : []))

const parameterOf = (snapshot: Snapshot) => {
  const meta = domainMeta[snapshot.domain]

  return {
    name: meta.paramName,
    label: meta.paramLabel,
    unit: meta.paramUnit,
    value: snapshot.param,
    defaultValue: meta.defaultParam,
    candidates: meta.candidates,
  }
}

const gateOfSnapshot = (snapshot: Snapshot) => ({
  ...snapshot.gate,
  mergeAllowed: snapshot.gate.status === "Allowed",
  passed: passCount(snapshot),
  violations: indexesWith(snapshot, "fail").length,
  near: indexesWith(snapshot, "near").length,
  total: snapshot.cells.length,
})

const briefOf = (snapshot: Snapshot) => ({
  domain: snapshot.domain,
  running: snapshot.running,
  gate: gateOfSnapshot(snapshot),
  parameter: { name: domainMeta[snapshot.domain].paramName, value: snapshot.param },
  failingCells: indexesWith(snapshot, "fail"),
  failure: snapshot.failure,
  selected: snapshot.selected,
})

const fullStateOf = (snapshot: Snapshot) => {
  const meta = domainMeta[snapshot.domain]

  return {
    domain: snapshot.domain,
    domains: domainIds,
    title: meta.title,
    summary: meta.summary,
    invariants: meta.invariants,
    objective: meta.objective,
    engine: snapshot.engine,
    parameter: parameterOf(snapshot),
    policy: {
      file: meta.file,
      template: snapshot.variant,
      edited: snapshot.edited,
      source: snapshot.source,
      unrunDraft: snapshot.draft,
    },
    running: snapshot.running,
    gate: gateOfSnapshot(snapshot),
    failure: snapshot.failure,
    lastRun: snapshot.ran,
    objectiveTotal: snapshot.objective,
    failingCells: indexesWith(snapshot, "fail"),
    nearCells: indexesWith(snapshot, "near"),
    cells: snapshot.cells,
    selectedCell: { index: snapshot.selected, scenario: snapshot.scenario },
    panel: snapshot.panel,
    autoTune: snapshot.sweep,
    explain: { guideOpen: snapshot.explainMode, topic: snapshot.activeExplain },
  }
}

const explainContextOf = (snapshot: Snapshot) => ({
  domain: snapshot.domain,
  panel: snapshot.panel,
  paramValue: snapshot.param,
})

const settledResult = <const Extra extends object>(outcome: Settled, extra: Extra) =>
  textResult({ settled: outcome.settled, ...extra, state: briefOf(outcome.snapshot) })

const fail = (message: string): Effect.Effect<WebMcpToolResult> => Effect.succeed(textResult(message, true))

const ranSettled = (source: string) => (snapshot: Snapshot) =>
  !snapshot.running && snapshot.source === source && (snapshot.ran?.source === source || snapshot.failure !== null)

const sweepSettled = (snapshot: Snapshot) => !snapshot.running && snapshot.sweep !== null && !snapshot.sweep.running

const objectSchema = (
  properties: Readonly<Record<string, WebMcpJsonSchema>>,
  required: readonly string[] = []
): WebMcpJsonSchema => ({ type: "object", properties, required, additionalProperties: false })

const GetStateInput = Schema.Struct({})

const SelectDomainInput = Schema.Struct({ domain: DomainIdSchema })

const SetParamInput = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  value: Schema.optionalKey(Schema.Finite),
  reset: Schema.optionalKey(Schema.Boolean),
})

const EditPolicyInput = Schema.Struct({
  source: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  template: Schema.optionalKey(RuleVariantSchema),
  autoTune: Schema.optionalKey(Schema.Boolean),
})

const AutoTuneInput = Schema.Struct({
  cell: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 49 }))),
  applyOptimal: Schema.optionalKey(Schema.Boolean),
})

const ExplainInput = Schema.Struct({
  topic: Schema.optionalKey(ExplainTopicSchema),
  open: Schema.optionalKey(Schema.Boolean),
})

const toolOf = <A>(name: string, input: Schema.Decoder<A>, handle: (value: A) => Effect.Effect<WebMcpToolResult>) =>
  Effect.fn(name)(function* decodeAndHandle(raw: WebMcpToolInput) {
    return yield* Schema.decodeEffect(input)(raw).pipe(
      Effect.matchEffect({
        onFailure: (error) => fail(`Invalid input for ${name}: ${error.message}`),
        onSuccess: handle,
      })
    )
  })

const selectDomain = (lab: ForksimLab) => (input: typeof SelectDomainInput.Type) =>
  Effect.gen(function* switchDomain() {
    const before = yield* lab.current

    if (before.domain !== input.domain) {
      yield* lab.send(AppMessage.SelectedDomainTab({ value: input.domain }))
    }

    const outcome = yield* lab.settle((snapshot) => snapshot.domain === input.domain && !snapshot.running)

    return settledResult(outcome, { changed: before.domain !== input.domain, title: domainMeta[input.domain].title })
  })

const setParam = (lab: ForksimLab) => (input: typeof SetParamInput.Type) =>
  Effect.gen(function* tuneParam() {
    const before = yield* lab.current
    const meta = domainMeta[before.domain]
    const wanted = input.reset === true ? meta.defaultParam : input.value
    const names = [meta.paramName, meta.paramLabel].map((name) => name.toLowerCase())

    if (input.name !== undefined && !names.includes(input.name.toLowerCase())) {
      return yield* fail(
        `The ${before.domain} policy tunes "${meta.paramName}" (${meta.paramLabel}), not "${input.name}".`
      )
    }

    if (wanted === undefined) {
      return yield* fail(`Pass a value from [${meta.candidates.join(", ")}] or reset: true.`)
    }

    if (!meta.candidates.includes(wanted)) {
      return yield* fail(`${meta.paramLabel} must be one of [${meta.candidates.join(", ")}]${meta.paramUnit}.`)
    }

    if (wanted !== before.param) {
      yield* lab.send(AppMessage.ClickedCandidate({ value: wanted }))
    }

    const outcome = yield* lab.settle(
      (snapshot) =>
        snapshot.param === wanted && !snapshot.running && (snapshot.ran?.param === wanted || snapshot.failure !== null)
    )

    return settledResult(outcome, { changed: wanted !== before.param, parameter: parameterOf(outcome.snapshot) })
  })

const editPolicy = (lab: ForksimLab) => (input: typeof EditPolicyInput.Type) =>
  Effect.gen(function* runPolicyEdit() {
    if ((input.source === undefined) === (input.template === undefined)) {
      return yield* fail("Pass exactly one of source (TypeScript policy code) or template (buggy | fixed).")
    }

    const before = yield* lab.current
    const autoTune = input.autoTune === true

    if (input.template !== undefined) {
      const template = policyTemplates[before.domain][input.template]

      yield* lab.send(AppMessage.PickedPolicyRule({ variant: input.template }))

      const restored = yield* lab.settle(
        (snapshot) => snapshot.variant === input.template && !snapshot.edited && ranSettled(template)(snapshot)
      )

      return settledResult(restored, { template: input.template, source: template })
    }

    const source = input.source ?? before.source

    const message = autoTune
      ? AppMessage.RequestedAutoTunePolicy({ source })
      : AppMessage.RequestedRunPolicy({ source })

    yield* lab.send(message)

    const outcome = yield* lab.settle(
      (snapshot) => ranSettled(source)(snapshot) && (!autoTune || snapshot.failure !== null || sweepSettled(snapshot))
    )

    return settledResult(outcome, { ran: "50 scenarios", autoTune: outcome.snapshot.sweep })
  })

const runAutoTune = (lab: ForksimLab) => (input: typeof AutoTuneInput.Type) =>
  Effect.gen(function* sweepOrSelect() {
    const before = yield* lab.current

    const { cell } = input

    if (cell !== undefined) {
      yield* lab.send(AppMessage.ClickedScenarioCell({ index: cell }))

      const picked = yield* lab.settle((snapshot) => snapshot.selected === cell)

      return settledResult(picked, { selectedCell: picked.snapshot.scenario })
    }

    yield* lab.send(AppMessage.RequestedAutoTunePolicy({ source: before.draft ?? before.source }))

    const swept = yield* lab.settle(sweepSettled)
    const optimal = swept.snapshot.sweep?.optimal ?? null

    if (input.applyOptimal !== true || optimal === null) {
      return settledResult(swept, { autoTune: swept.snapshot.sweep, applied: false })
    }

    yield* lab.send(AppMessage.ClickedApplyOptimal())

    const applied = yield* lab.settle(
      (snapshot) => snapshot.param === optimal && !snapshot.running && snapshot.ran?.param === optimal
    )

    return settledResult(applied, { autoTune: applied.snapshot.sweep, applied: true, optimal })
  })

const toggleExplain = (lab: ForksimLab) => (input: typeof ExplainInput.Type) =>
  Effect.gen(function* showExplain() {
    const before = yield* lab.current
    const { topic } = input

    if (topic === undefined) {
      const open = input.open ?? !before.explainMode

      if (open !== before.explainMode) {
        yield* lab.send(AppMessage.ToggledExplainMode())
      }

      const outcome = yield* lab.settle((snapshot) => snapshot.explainMode === open)
      const context = explainContextOf(outcome.snapshot)

      return settledResult(outcome, {
        guideOpen: open,
        guide: ExplainTopicSchema.literals.map((each) => {
          const copy = explainCopyFor(each, context)

          return { topic: each, label: copy.label, summary: copy.summary }
        }),
      })
    }

    const open = input.open ?? true

    if (open && before.activeExplain !== topic) {
      yield* lab.send(AppMessage.SelectedGuideTopic({ topic }))
    }

    if (!open && before.explainMode) {
      yield* lab.send(AppMessage.DismissedExplain())
    }

    const outcome = yield* lab.settle((snapshot) => snapshot.activeExplain === (open ? topic : null))
    const copy = explainCopyFor(topic, explainContextOf(outcome.snapshot))

    return settledResult(outcome, {
      topic,
      open,
      title: copy.title,
      whatYouSee: copy.whatYouSee,
      forkScriptRole: copy.forkScriptRole,
      tryThis: copy.tryThis,
    })
  })

export const forksimTools = (
  lab: ForksimLab,
  run: (effect: Effect.Effect<WebMcpToolResult>) => Promise<WebMcpToolResult>
): readonly WebMcpToolDefinition[] => {
  const getState = toolOf("forksim_get_state", GetStateInput, () =>
    lab.current.pipe(Effect.map((snapshot) => textResult(fullStateOf(snapshot))))
  )

  const domain = toolOf("forksim_select_domain", SelectDomainInput, selectDomain(lab))
  const param = toolOf("forksim_set_param", SetParamInput, setParam(lab))
  const policy = toolOf("forksim_edit_policy_code", EditPolicyInput, editPolicy(lab))
  const autoTune = toolOf("forksim_run_autotune", AutoTuneInput, runAutoTune(lab))
  const explain = toolOf("forksim_toggle_explain", ExplainInput, toggleExplain(lab))

  return [
    {
      name: "forksim_get_state",
      title: "Read the forksim policy lab",
      description:
        "Reads the live forksim lab: the active domain and its guardrails, the tunable parameter and its allowed values, the policy's TypeScript source, the merge gate (pass/fail counts across the 50 forked scenarios), every cell's tone, the selected cell's inputs, outputs, checks and trace, the Auto-Tune sweep, and which Explain guide is open. Start here before teaching or changing anything.",
      inputSchema: objectSchema({}),
      annotations: { readOnlyHint: true, idempotentHint: true },
      execute: (input) => run(getState(input)),
    },
    {
      name: "forksim_select_domain",
      title: "Switch policy domain",
      description:
        "Switches the lab to another policy domain (pricing, order-risk, rate-limiter or cloud-sla) and waits for its 50-scenario run to land.",
      inputSchema: objectSchema({ domain: { type: "string", enum: domainIds } }, ["domain"]),
      annotations: { idempotentHint: true },
      execute: (input) => run(domain(input)),
    },
    {
      name: "forksim_set_param",
      title: "Tune the policy parameter",
      description:
        "Sets the active domain's tunable parameter to one of its allowed values (see forksim_get_state parameter.candidates), or resets it to the default, then waits for the 50 scenarios to re-run under it. name is optional and must match the parameter's name or label.",
      inputSchema: objectSchema({
        name: { type: "string", description: "The parameter's name or label, e.g. maxDiscountPct or Discount cap." },
        value: { type: "number", description: "One of the parameter's allowed candidate values." },
        reset: { type: "boolean", description: "Put the parameter back to its default." },
      }),
      annotations: { idempotentHint: true },
      execute: (input) => run(param(input)),
    },
    {
      name: "forksim_edit_policy_code",
      title: "Edit and run the policy code",
      description:
        "Replaces the active domain's policy with new TypeScript source (an `export default function policy(...)`) or restores the buggy or fixed template, re-runs the 50-scenario ForkScript matrix, and returns the new merge gate, failing cells and any compile or runtime fault. Set autoTune to also sweep the parameter for the new code.",
      inputSchema: objectSchema({
        source: { type: "string", minLength: 1, description: "The full TypeScript policy source to run." },
        template: {
          type: "string",
          enum: RuleVariantSchema.literals,
          description: "Restore a bundled template instead.",
        },
        autoTune: { type: "boolean", description: "Also run the Auto-Tune sweep on the new code." },
      }),
      annotations: { destructiveHint: true },
      execute: (input) => run(policy(input)),
    },
    {
      name: "forksim_run_autotune",
      title: "Run Auto-Tune or select a cell",
      description:
        "Without cell: runs Auto-Tune, which forks every candidate parameter value across the 50 scenarios and reports which values pass and the optimal one; set applyOptimal to apply it. With cell (0-49): selects that scenario cell and returns its inputs, outputs, checks and trace.",
      inputSchema: objectSchema({
        cell: { type: "integer", minimum: 0, maximum: 49, description: "Scenario cell index to select." },
        applyOptimal: { type: "boolean", description: "Apply the optimal parameter once the sweep lands." },
      }),
      execute: (input) => run(autoTune(input)),
    },
    {
      name: "forksim_toggle_explain",
      title: "Open the Wind Tunnel Guide",
      description:
        "Toggle the Wind Tunnel Guide or select a topic. Returns the active lesson or an overview of the five topics.",
      inputSchema: objectSchema({
        topic: { type: "string", enum: ExplainTopicSchema.literals },
        open: { type: "boolean", description: "Open (true) or close (false); toggles when omitted." },
      }),
      annotations: { idempotentHint: true },
      execute: (input) => run(explain(input)),
    },
  ]
}

export const serveForksimWebMcp = (
  snapshot: Snapshot,
  changes: Stream.Stream<{ readonly snapshot: Snapshot }>,
  send: (message: ConsoleMessage) => Effect.Effect<void>,
  realm: WebMcpRealm = globalThis
) =>
  Effect.gen(function* serve() {
    const state = yield* SubscriptionRef.make(snapshot)

    yield* Effect.forkScoped(Stream.runForEach(changes, (next) => SubscriptionRef.set(state, next.snapshot)))

    const context = yield* Effect.context()

    return yield* registerWebMcpToolsScoped(
      forksimTools(makeForksimLab(state, send), Effect.runPromiseWith(context)),
      realm
    )
  })

export const ForksimWebMcp = Mount.makeStream(
  "ForksimWebMcp",
  { args: { snapshot: ForksimSnapshot } },
  (_node: HTMLElement, { snapshot }, changes) =>
    Stream.callback<ConsoleMessage>((queue) =>
      serveForksimWebMcp(snapshot, changes, (message) => Effect.asVoid(Queue.offer(queue, message)))
    )
)
