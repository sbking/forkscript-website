import {
  CheckResult,
  ExpansionNode,
  PrefixStats,
  SpineData,
  Strategy,
  Variant,
  compareSnapshotFields,
  EncodedTreeJson,
  findScenario,
  formatSnapshotValue,
  scenarios,
  variantOf,
} from "@forkscript-website/forkcheck-core"
import type { ActorFrame, Scenario, SnapshotDiff, TraceEvent } from "@forkscript-website/forkcheck-core"
import { Option, Schema } from "effect"

export { Strategy, Variant }

export const Tab = Schema.Literals(["swimlane", "tree"])

export const TreeMode = Schema.Literals(["tree", "timeline"])

export const ScenarioId = Schema.String.check(
  Schema.makeFilter((id) => Option.isSome(findScenario(id)) || `No scenario named "${id}"`)
)

export const defaultScenario = Option.getOrThrow(findScenario("fencing-lock"))

export const scenarioOf = (id: string): Scenario => Option.getOrElse(findScenario(id), () => defaultScenario)

export const cleanModelSource = (text: string) =>
  text.replace(/^(?:import\s+type\s*\{[^}]*\}\s*from\s*["'][^"']+["'];?\s*)+/u, "")

export const bundledSource = (id: string, variant: Variant) =>
  cleanModelSource(variantOf(scenarioOf(id), variant).source)

export const changedLines = (scenario: Scenario, variant: Variant) => {
  const raw = variantOf(scenario, variant).source
  const offset = raw.split("\n").length - cleanModelSource(raw).split("\n").length
  const lines = variant === "buggy" ? scenario.diff.buggyLines : scenario.diff.fixedLines

  return new Set(lines.map((line) => line - offset))
}

export const SearchOptions = Schema.Struct({
  strategy: Strategy,
  replayPath: Schema.optionalKey(Schema.Array(Schema.Natural)),
  maxBranches: Schema.Int,
  maxDepth: Schema.Int,
  findAll: Schema.Boolean,
})

export type SearchBudget = typeof SearchOptions.Type

export const defaultOptions: SearchBudget = { strategy: "bfs", maxBranches: 4096, maxDepth: 48, findAll: false }

export class CheckFailed extends Schema.TaggedError<CheckFailed, { readonly brand: unique symbol }>()("CheckFailed", {
  message: Schema.String,
  line: Schema.NullOr(Schema.Int),
  cause: Schema.optionalKey(Schema.Unknown),
}) {}

export const StudioRun = Schema.Struct({
  source: Schema.String,
  options: SearchOptions,
  result: CheckResult,
  spine: Schema.NullOr(SpineData),
  nodes: Schema.Array(ExpansionNode),
})

export type Run = typeof StudioRun.Type

export const Exploration = Schema.Struct({
  step: Schema.NullOr(Schema.Int),
  focus: Schema.NullOr(Schema.String),
  spine: Schema.NullOr(SpineData),
  extra: Schema.Array(ExpansionNode),
  expanded: Schema.Array(Schema.String),
  stats: PrefixStats,
  zoom: Schema.Finite,
  fit: Schema.Boolean,
})

export type Selection = typeof Exploration.Type

export const openingSelection: Selection = {
  fit: false,
  focus: null,
  step: null,
  spine: null,
  extra: [],
  expanded: [],
  stats: {},
  zoom: 1,
}

export const keyOf = (path: readonly number[]) => path.join(",")

export const pathOf = (key: string) => (key === "" ? [] : key.split(",").map(Number))

export const isAncestor = (parent: string, key: string) =>
  parent === "" || parent === key || key.startsWith(`${parent},`)

const activeFork = (spine: SpineData | null, index: number, last: number) => {
  const fork = spine?.spine.findLast((item) => item.traceIndex <= index)
  const terminal = index === last
  const active = terminal ? spine?.terminal.branchPath : fork?.prefixBefore

  return keyOf(active ?? [])
}

export const traceOf = (run: Run | null, selection: Selection) => {
  const spine = selection.spine ?? run?.spine ?? null
  const trace = spine?.trace ?? run?.result.counterexamples[0]?.trace ?? []
  const last = Math.max(0, trace.length - 1)
  const index = Math.min(last, Math.max(0, selection.step ?? last))
  const event = trace[index]

  return {
    trace,
    spine,
    index,
    event,
    frames: event?.frames ?? [],
    actors: spine?.actors ?? run?.result.actors ?? [],
    activeKey: selection.focus ?? activeFork(spine, index, last),
    line: event?.line ?? 0,
  }
}

export type Trace = ReturnType<typeof traceOf>

export const failingPathOf = (run: Run | null, selection: Selection) => {
  const terminal = (selection.spine ?? run?.spine)?.terminal

  if (terminal === undefined) {
    return run?.result.counterexamples[0]?.branchPath
  }

  return terminal.kind === "fail" ? terminal.branchPath : undefined
}

export const stepAt = (spine: SpineData, key: string) =>
  spine.spine.find((fork) => keyOf(fork.prefixBefore) === key)?.traceIndex ?? Math.max(0, spine.trace.length - 1)

export const actorOf = (event: TraceEvent) => {
  if (event.kind === "step" || event.kind === "schedule") {
    return event.actor
  }

  return event.frames?.find((frame) => frame.status === "running")?.actor
}

export const channelOf = (actors: readonly string[], name: string) => `ch-${Math.max(0, actors.indexOf(name)) % 5}`

export const frameLabel = (frame: ActorFrame) =>
  frame.locals?.map(({ name, value }) => `${name} = ${value}`).join(" · ") ?? ""

const decodeSnapshot = Schema.decodeOption(EncodedTreeJson)

const snapshotAt = (event: TraceEvent | undefined) =>
  event?.kind === "step" || event?.kind === "assert" ? event.snapshot : undefined

const readSnapshot = (snapshot: SnapshotDiff | undefined) =>
  snapshot === undefined ? Option.none() : decodeSnapshot(snapshot.canonical)

export const watchedFields = ({ trace, index, spine, activeKey }: Trace) => {
  let previous: SnapshotDiff | undefined
  let current: SnapshotDiff | undefined

  for (const [step, event] of trace.slice(0, index + 1).entries()) {
    const snapshot = snapshotAt(event) ?? spine?.spine.find((node) => node.traceIndex === step)?.snapshotBefore

    if (snapshot !== undefined) {
      previous = current
      current = snapshot
    }
  }

  if (
    (trace.length === 0 || index === trace.length - 1) &&
    spine?.terminal.snapshot !== undefined &&
    activeKey === keyOf(spine.terminal.branchPath) &&
    spine.terminal.snapshot.canonical !== current?.canonical
  ) {
    previous = current
    current = spine.terminal.snapshot
  }

  const value = readSnapshot(current)

  return Option.isNone(value)
    ? []
    : compareSnapshotFields(readSnapshot(previous), value.value).map((field) => ({
        key: field.key,
        changed: field.change !== "initial" && field.change !== "unchanged",
        before: formatSnapshotValue(field.before),
        after: formatSnapshotValue(field.after),
      }))
}

export const scenarioNames = scenarios.map(({ meta }) => meta)
