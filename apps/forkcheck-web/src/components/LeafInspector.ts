import type { Html } from "@effect/ui/html"
/**
 * The inspector, docked under the swimlane and the tree in two columns. On the swimlane it shows the watched state at
 * the selected event, with each changed field's previous value, beside the actor stacks recorded there, both
 * headed with the step they describe. On the tree its first
 * column is the selected fork or leaf: its kind, path, model line and subtree paths, buttons to open it in the
 * swimlane, expand or probe it, probe results, and behind a "Path details" disclosure the steps that led to it and its
 * branches (or, for a leaf, the path to it); the second is the state there and the actor stacks.
 *
 * While the editor holds an edit nothing has checked yet (`stale`), the shown run's line numbers belong to other
 * text, so the inspector offers no jump to a line.
 *
 * The actor stacks follow the selected trace event, in lockstep with the editor's pins, except a fork's in the tree:
 * those are taken at the fork's own event, like the watched state beside them. One line per spawned
 * actor with its lane color, what it is doing, a jump to the line it is on while it still runs, and the locals it
 * holds across its suspension.
 */
import {
  compareSnapshotFields,
  type EncodedTree,
  EncodedTreeJson,
  type ExpansionNode,
  formatSnapshotValue,
  type SnapshotField,
  type SnapshotDiff,
  type TraceEvent,
} from "@forkscript-website/forkcheck-core"
import { Option, Schema } from "effect"

import { EXPLAIN_INSPECTOR } from "#domain/ExplainContent"
import {
  childrenOf,
  type Exploration,
  findSourceLine,
  isCollapsedNode,
  isLeafKind,
  keyOfPath,
  laneToneOf,
  liveFramesAt,
  numberedStepsOf,
  scheduledActorAt,
  type StudioFrame,
} from "#domain/StudioState"

import { ExplainPopover } from "./Explain.ts"
import { StatBadges } from "./StatBadges.ts"

const decodeTree = Schema.decodeUnknownOption(EncodedTreeJson)

/** The actor stacks at the selected trace event, and where a click on an actor's line goes. */
export interface ActorStacksOptions<M> {
  readonly frames: ReadonlyArray<StudioFrame>
  /** The lane order stacks are colored by, as the swimlane colors its lanes. */
  readonly actors: ReadonlyArray<string>
  readonly onGotoLine: (line: number) => M
  /** The editor's text isn't the text these frames ran: their lines are shown, but not offered as jumps. */
  readonly stale?: boolean
  /**
   * The trace event these frames were recorded at, as `EVENT n / total` (every event, not only logged steps): the
   * swimlane's heading names it, beside the watched state at the same event, in place of the frame count the tree's
   * heading shows.
   */
  readonly position?: string
  /**
   * The actor a scheduler pick resumes at this step, marked `next` beside the status the guest recorded for it: the
   * frames are taken just before it resumes, so its recorded status is kept as it was.
   */
  readonly scheduledActorId?: number | null
}

const SectionHeading = <M>(h: Html.H<M>, title: string, position: string | undefined, count?: number) =>
  h.div.class("insp-section").children(
    position !== undefined
      ? // The dot parts the step from the title on one line; a short window stacks the two and drops it.
        [`${title} `, h.span.class("muted").children(h.span.class("insp-section-dot").children("· "), position)]
      : count !== undefined
        ? `${title} (${count})`
        : title
  )

/**
 * One line per spawned actor, in lane order: its colored name, its status, a jump to its line while it hasn't
 * finished (a finished actor's last line is history, not where it is), and its captured locals.
 */
export const ActorStacks = <M>(h: Html.H<M>, options: ActorStacksOptions<M>) => {
  if (options.frames.length === 0) {
    return [
      SectionHeading(h, "ACTOR STACKS", options.position),
      h.div.class("insp-empty").children("No actor has started yet."),
    ]
  }
  const rank = (frame: StudioFrame) => Math.max(0, options.actors.indexOf(frame.actor))
  const frames = [...options.frames].sort((a, b) => rank(a) - rank(b))
  return [
    SectionHeading(h, "ACTOR STACKS", options.position, frames.length),
    h.div
      .class("insp-stacks")
      .attr("id", "insp-stacks")
      .children(
        frames.map((frame) => {
          const locals = frame.locals ?? []
          const next =
            options.scheduledActorId !== undefined &&
            options.scheduledActorId !== null &&
            frame.actorId === options.scheduledActorId
          return h.div
            .key(String(frame.actorId))
            .class("stack-card", laneToneOf(options.actors, frame.actor), `is-${frame.status}`, next && "is-next")
            .attrs({
              "data-actor": frame.actor,
              "data-actor-id": String(frame.actorId),
              "data-status": frame.status,
              "data-scheduled": next ? "true" : undefined,
            })
            .children(
              h.span.class("stack-actor").children(h.i.class("lane-dot"), frame.actor),
              h.span.class("stack-status").children(frame.status),
              next &&
                h.span
                  .class("stack-next")
                  .attr("title", "The scheduler resumes this actor at this step")
                  .children("next"),
              frame.line > 0 &&
                frame.status !== "done" &&
                options.stale !== true &&
                h.button
                  .class("tag", "tag-link", "stack-line")
                  .attrs({ type: "button", title: `Show line ${frame.line} in the editor` })
                  .on("click", options.onGotoLine(frame.line))
                  .children(`Ln ${frame.line}`),
              locals.map((local) =>
                h.span
                  .key(local.name)
                  .class("stack-local")
                  .children(
                    h.span.class("stack-local-name").children(`${local.name}:`),
                    " ",
                    h.code.class("stack-local-value").children(local.value)
                  )
              )
            )
        })
      ),
  ]
}

const parseSnapshot = (snapshot: SnapshotDiff | undefined | null): Option.Option<EncodedTree> =>
  snapshot === undefined || snapshot === null ? Option.none() : decodeTree(snapshot.canonical)

/**
 * The watched fields at a point, each compared structurally with the previous snapshot: `compareSnapshotFields`
 * from the core, which the trace's diffs read too. A field the step removed is listed, with its old value. `null`
 * when there is no snapshot at this point.
 */
export const snapshotFields = (
  current: SnapshotDiff | undefined | null,
  previous: SnapshotDiff | undefined | null
): ReadonlyArray<SnapshotField> | null =>
  Option.match(parseSnapshot(current), {
    onNone: () => null,
    onSome: (tree) => compareSnapshotFields(parseSnapshot(previous), tree),
  })

const Fields = <M>(h: Html.H<M>, fields: ReadonlyArray<SnapshotField> | null) =>
  fields === null
    ? h.div
        .class("insp-empty")
        .children("Add ", h.code.children("check.watch(() => ({ ... }))"), " to inspect watched state.")
    : fields.map((field) => {
        const moved = field.change === "changed" || field.change === "added" || field.change === "removed"
        return h.div
          .key(field.key)
          .class("insp-field", moved && "is-changed", field.change === "removed" && "is-removed")
          .attr("data-change", field.change)
          .children(
            h.span.class("insp-key").children(field.key),
            h.span
              .class("insp-val")
              .children(
                moved && h.small.class("insp-was").children(`${formatSnapshotValue(field.before)} →`),
                h.code.children(formatSnapshotValue(field.after))
              )
          )
      })

const snapshotOf = (event: TraceEvent): SnapshotDiff | undefined =>
  event.kind === "step" || event.kind === "assert" ? event.snapshot : undefined

export interface StepInspectorOptions<M> {
  readonly trace: ReadonlyArray<TraceEvent>
  readonly selectedStep: number
  readonly stacks: ActorStacksOptions<M>
  /**
   * The watched state where the path ended, after its last step ran. With no logged step it is the only state there
   * is, shown as the final watched state; on the last step of a path, when it equals that step's own snapshot, the
   * step shows it without counting changes, so nothing reads as having changed after the path ended.
   */
  readonly terminalSnapshot?: SnapshotDiff | null
  readonly explainOpen?: boolean
  readonly onOpenExplain?: M
  readonly onCloseExplain?: M
}

const InspectorExplain = <M>(h: Html.H<M>, open: boolean | undefined, onOpen: M | undefined, onClose: M | undefined) =>
  onOpen !== undefined &&
  onClose !== undefined &&
  ExplainPopover(h, {
    key: "explain-inspector",
    id: "explain-inspector",
    open: open === true,
    ariaLabel: "Explain the state and stack inspector",
    content: EXPLAIN_INSPECTOR,
    side: "top",
    align: "end",
    compact: true,
    onOpen,
    onClose,
  })

const StepInspector = <M>(h: Html.H<M>, options: StepInspectorOptions<M>) => {
  const terminal = options.terminalSnapshot ?? null
  if (options.trace.length === 0) {
    // A model may watch state without logging a step: the state it ended with is all there is to show.
    const fields = snapshotFields(terminal, null)
    return [
      h.div
        .class("insp-col", "insp-col-state")
        .children(
          h.div
            .class("insp-section", "insp-section-row")
            .children(
              h.span.children(fields !== null ? "FINAL WATCHED STATE" : "WATCHED STATE"),
              InspectorExplain(h, options.explainOpen, options.onOpenExplain, options.onCloseExplain)
            ),
          fields !== null
            ? h.div.class("insp-fields").children(Fields(h, fields))
            : h.div.class("insp-empty").children("No watched state captured yet.")
        ),
    ]
  }
  const index = Math.max(0, Math.min(options.selectedStep, options.trace.length - 1))
  let current: SnapshotDiff | undefined
  let previous: SnapshotDiff | undefined
  for (let i = index; i >= 0; i--) {
    const snapshot = snapshotOf(options.trace[i]!)
    if (snapshot === undefined) continue
    if (current === undefined) current = snapshot
    else {
      previous = snapshot
      break
    }
  }
  // Both columns describe the selected step: its watched state and the frames the guest recorded there. On a path's
  // last step, the state it ended with stands in when the step logged none, and when it equals the step's own
  // snapshot the step counts no changes: the path ended there, and the swimlane's verdict shows that final state.
  const last = index === options.trace.length - 1 && terminal !== null
  if (last && current === undefined) current = terminal
  if (last && current !== undefined && current.canonical === terminal.canonical) previous = current
  const position = `EVENT ${index + 1} / ${options.trace.length}`
  return [
    h.div
      .class("insp-col", "insp-col-state")
      .children(
        h.div
          .class("insp-section", "insp-section-row")
          .children(
            h.span.children(
              "WATCHED STATE ",
              h.span.class("muted").children(h.span.class("insp-section-dot").children("· "), position)
            ),
            InspectorExplain(h, options.explainOpen, options.onOpenExplain, options.onCloseExplain)
          ),
        h.div.class("insp-fields").children(Fields(h, snapshotFields(current, previous)))
      ),
    h.div.class("insp-col", "insp-col-stacks").children(ActorStacks(h, { ...options.stacks, position })),
  ]
}

const kindLabel = (kind: ExpansionNode["kind"]): string => {
  switch (kind) {
    case "fail":
      return "violation"
    case "pass":
      return "passed branch"
    case "choice":
      return "choice"
    case "async":
      return "async schedule"
    case "schedule":
      return "scheduler fork"
    default:
      return kind
  }
}

const kindTone = (kind: ExpansionNode["kind"]): string | false => {
  switch (kind) {
    case "fail":
      return "tag-red"
    case "pass":
      return "tag-green"
    case "choice":
      return "tag-amber"
    case "schedule":
    case "async":
      return "tag-blue"
    default:
      return false
  }
}

/**
 * The model line of a failing leaf: the line the guest recorded on the path's failure event (the failing `m.assert`,
 * or the call whose check failed), preferring the event whose message is the leaf's. `0` when the trace has none, so
 * the caller falls back to a text match.
 */
export const failingLineOf = (trace: ReadonlyArray<TraceEvent>, message: string): number => {
  let fallback = 0
  for (let i = trace.length - 1; i >= 0; i--) {
    const event = trace[i]!
    if (event.kind !== "assert" || event.line === undefined || event.line <= 0) continue
    if (event.message === message) return event.line
    if (fallback === 0) fallback = event.line
  }
  return fallback
}

export interface NodeInspectorOptions<M> {
  readonly source: string
  readonly exploration: Exploration
  readonly node: ExpansionNode | undefined
  readonly actors: ReadonlyArray<string>
  readonly probing: boolean
  readonly onOpenInSwimlane: (key: string) => M
  readonly onGotoLine: (line: number) => M
  readonly onToggleExpansion: (key: string) => M
  readonly onProbe: M
  readonly onJumpToViolation: M
  readonly onPickBranch: (key: string) => M
  /** The editor holds an unchecked edit: the leaf's model line belongs to the run's text, so it isn't a jump. */
  readonly stale?: boolean
  /**
   * The actor stacks at the playhead, as a leaf shows them: the path's last event once its replay lands, and each step
   * the tree's playback reaches. A fork shows the frames at its own event instead, the moment its watched state was
   * taken, with these colors and line jumps.
   */
  readonly stacks: ActorStacksOptions<M>
  /**
   * The selected node's replay: still on its way, or failed with `error`. A failed replay is said as such, even for a
   * fork the shown path runs through. Until the shown path is a leaf's own, or passes through a fork, it is another
   * branch's, so the inspector shows none of its decisions, steps, state or stacks, and offers no swimlane; while the
   * replay is on its way it offers none either, since the replay will replace the shown path when it lands.
   */
  readonly replay?: { readonly pending: boolean; readonly error: string | null }
  readonly explainOpen?: boolean
  readonly onOpenExplain?: M
  readonly onCloseExplain?: M
}

/** Whether two branch paths are the same path: the same decision at every depth. */
export const pathsEqual = (a: ReadonlyArray<number>, b: ReadonlyArray<number>): boolean =>
  a.length === b.length && a.every((decision, depth) => decision === b[depth])

/**
 * Whether the shown path is node `node`'s: a leaf's own path, or for a fork (the root included) a path through it.
 * Anything the inspector reads off the shown path, and the swimlane it opens, is only this node's when it is.
 */
export const replayShowsNode = (exploration: Exploration, node: ExpansionNode): boolean => {
  const shownPath = exploration.spine?.terminal.branchPath
  if (shownPath === undefined) return false
  return isLeafKind(node.kind)
    ? pathsEqual(shownPath, node.branchPath)
    : node.branchPath.every((decision, depth) => shownPath[depth] === decision)
}

/**
 * What the inspector says while the selected node's path isn't the one shown: `null` once it is (a leaf's own path,
 * or a path through a fork). Until then the shown path is another branch's, so its decisions, state and stacks aren't
 * this node's. A failed replay comes first: even a fork the shown path runs through says its replay failed, rather
 * than read as settled on a path its own replay never produced.
 */
export const replayNoteOf = (
  exploration: Exploration,
  node: ExpansionNode,
  replay: NodeInspectorOptions<unknown>["replay"]
): { readonly state: "loading" | "failed"; readonly text: string } | null => {
  if (replay?.error != null) return { state: "failed", text: `Replay unavailable: ${replay.error}` }
  if (replayShowsNode(exploration, node)) return null
  if (replay?.pending === true) return { state: "loading", text: "Loading path…" }
  return { state: "failed", text: `Replay unavailable for this ${isLeafKind(node.kind) ? "leaf" : "fork"}.` }
}

/**
 * Whether the inspector offers to open node `node` in the swimlane: only once its own replay has settled and the shown
 * path is its own. While a replay is on its way, the path it lands with replaces the shown one, so a swimlane opened
 * now would move under the reader.
 */
export const canOpenNode = (
  exploration: Exploration,
  node: ExpansionNode,
  replay: NodeInspectorOptions<unknown>["replay"]
): boolean => replayNoteOf(exploration, node, replay) === null && replay?.pending !== true

/**
 * The trace event a fork's inspector reads its actor stacks at, on the shown path: the fork's own, where its watched
 * state was taken, wherever the playhead stands. `null` for a leaf, whose stacks follow the playhead (its path's last
 * event once its replay lands, and each step the tree's playback reaches), and for a fork the shown path has no event
 * for.
 */
export const forkTraceIndexOf = (exploration: Exploration, node: ExpansionNode): number | null => {
  const shown = exploration.spine
  if (shown === null || shown.trace.length === 0 || isLeafKind(node.kind) || !replayShowsNode(exploration, node)) {
    return null
  }
  const fork = shown.spine[node.depth]
  return fork !== undefined && keyOfPath(fork.prefixBefore) === node.key
    ? Math.max(0, Math.min(shown.trace.length - 1, fork.traceIndex))
    : null
}

const NodeInspector = <M>(h: Html.H<M>, options: NodeInspectorOptions<M>) => {
  const node = options.node
  if (node === undefined) {
    return [
      h.div
        .class("insp-col")
        .children(
          h.div.class("insp-head").children(h.span.children("NODE INSPECTOR")),
          h.div.class("insp-empty").children("Run a model to explore its decision tree.")
        ),
    ]
  }
  const exploration = options.exploration
  const replayNote = replayNoteOf(exploration, node, options.replay)
  const openable = canOpenNode(exploration, node, options.replay)
  // A node whose own path isn't shown yet reads nothing from the shown path: it is another branch's.
  const shownSpine = replayNote === null ? exploration.spine : null
  const spine = shownSpine?.spine ?? []
  const terminal = shownSpine?.terminal ?? null
  const leaf = isLeafKind(node.kind)
  const fork =
    spine[node.depth] !== undefined && keyOfPath(spine[node.depth]!.prefixBefore) === node.key
      ? spine[node.depth]!
      : null
  const leafHere = terminal !== null && keyOfPath(terminal.branchPath) === node.key ? terminal : null
  const stat = exploration.prefixStats[node.key]
  const text = node.prompt || node.message || fork?.prompt || leafHere?.message || "Root of explored execution tree"
  const recorded = leafHere !== null && shownSpine !== null ? failingLineOf(shownSpine.trace, leafHere.message) : 0
  const line = recorded > 0 ? recorded : findSourceLine(options.source, node.kind, text)
  const previousFork = node.depth > 0 ? spine[node.depth - 1] : undefined
  const current = leafHere?.snapshot ?? fork?.snapshotBefore ?? previousFork?.snapshotBefore ?? null
  const previous =
    leafHere !== null ? (spine[spine.length - 1]?.snapshotBefore ?? null) : (previousFork?.snapshotBefore ?? null)
  // The steps that led here, counted as the swimlane numbers them: a leaf's whole path, a fork's path up to it. A
  // spine fork's own `stepsBefore` holds only the steps since the fork above, so it would undercount the path.
  const pathTrace = shownSpine?.trace ?? []
  // A fork's stacks are taken at the same moment as the state beside them: its own event, not the playhead's.
  const at = replayNote === null ? forkTraceIndexOf(exploration, node) : null
  const stacks =
    at === null
      ? options.stacks
      : { ...options.stacks, frames: liveFramesAt(pathTrace, at), scheduledActorId: scheduledActorAt(pathTrace, at) }
  const steps =
    leafHere !== null ? numberedStepsOf(pathTrace) : fork !== null ? numberedStepsOf(pathTrace, fork.traceIndex) : []
  const children = childrenOf(exploration.nodes, node.key)
  const collapsed = isCollapsedNode(exploration, node)
  const probe = exploration.probe !== null && exploration.probe.key === node.key ? exploration.probe.result : null
  const probeFailed = probe !== null && probe.counterexamples.length > 0

  // The drill-down lists, behind a disclosure: the dock shows the node itself whole, and these on request.
  const more = [
    // The raw branch path, for a reader who wants it, out of the tags at the top.
    ...(node.branchPath.length > 0
      ? [
          h.div
            .class("insp-path")
            .attr("id", "insp-path")
            .children(h.span.class("muted").children("path "), h.code.children(`[${node.branchPath.join(",")}]`)),
        ]
      : []),
    ...(steps.length > 0
      ? [
          h.div.class("insp-section", "insp-section-gap").children(`STEPS LEADING HERE (${steps.length})`),
          h.div.class("insp-steps").children(
            steps.map((step, index) =>
              h.div
                .key(String(index))
                .class("insp-step")
                .children(
                  h.span
                    .class("auto-actor", laneToneOf(options.actors, step.actor))
                    .children(h.i.class("lane-dot"), step.actor),
                  h.span.children(step.event)
                )
            )
          ),
        ]
      : []),
    ...(!leaf && children.length > 0
      ? [
          h.div.class("insp-section", "insp-section-gap").children(`BRANCHES OUT (${children.length})`),
          h.div.class("insp-children").children(
            children.map((child) =>
              h.button
                .key(child.key)
                .class("insp-child")
                .attrs({ type: "button", "data-insp-child": child.key })
                .on("click", options.onPickBranch(child.key))
                .children(
                  h.span.children(child.edgeLabel || child.kind),
                  h.span.class("insp-child-badges").children(StatBadges(h, exploration.prefixStats[child.key], true))
                )
            )
          ),
        ]
      : []),
    ...(leaf && spine.length > 0
      ? [
          h.div.class("insp-section", "insp-section-gap").children(`PATH TO THIS LEAF (${spine.length})`),
          h.div.class("insp-decs").children(
            spine.map((step) => {
              const option = step.options[step.chosenIndex]
              const key = keyOfPath(step.prefixBefore)
              return h.button
                .key(key)
                .class("insp-dec-btn", option?.isTrue === true && "is-true")
                .attrs({ type: "button", "data-insp-child": key })
                .on("click", options.onPickBranch(key))
                .children(
                  h.span.children(option?.label ?? String(step.chosenIndex)),
                  step.kind === "choice" && ` · ${step.prompt}`
                )
            })
          ),
        ]
      : []),
  ]
  const moreSummary = [
    steps.length > 0 && `${steps.length} ${steps.length === 1 ? "step" : "steps"}`,
    !leaf && children.length > 0 && `${children.length} ${children.length === 1 ? "branch" : "branches"}`,
    leaf && spine.length > 0 && `${spine.length} ${spine.length === 1 ? "decision" : "decisions"}`,
  ].filter((part): part is string => typeof part === "string")

  const about = [
    h.div
      .class("insp-head")
      .children(
        h.span.children(leaf ? "LEAF INSPECTOR" : "FORK INSPECTOR"),
        h.span
          .class("insp-head-right")
          .children(
            h.span.class("muted").children(`depth ${node.depth}`),
            InspectorExplain(h, options.explainOpen, options.onOpenExplain, options.onCloseExplain)
          )
      ),
    h.div.class("insp-tags").children(
      h.span.class("tag", kindTone(node.kind)).children(kindLabel(node.kind)),
      node.branchPath.length === 0 && h.span.class("tag").children("root"),
      line > 0 &&
        options.stale !== true &&
        h.button
          .class("tag", "tag-link")
          .attrs({ id: "insp-goto-line", type: "button", title: "Jump to source line in editor" })
          .on("click", options.onGotoLine(line))
          .children(`Ln ${line}`),
      // A leaf is its own one path, so a subtree count says nothing its tag doesn't: forks alone sum their children.
      stat !== undefined &&
        !leaf &&
        h.span
          .class("insp-substat")
          .attrs({ id: "insp-substat", title: "Paths in this subtree" })
          .children(h.span.class("muted").children("subtree"), StatBadges(h, stat, false))
    ),
    h.div.class("insp-event").attr("title", text).children(text),
    h.div.class("insp-actions").children(
      // The swimlane shows the shown path: until it is this node's, opening it would show another branch's trace.
      h.button
        .class("insp-open")
        .attrs({
          id: "insp-open-swim",
          type: "button",
          title: openable ? undefined : "Available once this path's replay is shown",
        })
        .disabled(!openable)
        .on("click", options.onOpenInSwimlane(node.key))
        .children(
          h.span.class("label-desktop").children("Open in Swimlane →"),
          // A phone's view switch calls the swimlane Trace.
          h.span.class("label-mobile").children("Open in Trace →")
        ),
      !leaf &&
        node.key !== "" &&
        h.button
          .class("insp-probe-btn")
          .attrs({ id: "insp-toggle-exp", type: "button" })
          .on("click", options.onToggleExpansion(node.key))
          .children(collapsed ? "Expand" : "Collapse"),
      !leaf &&
        h.button
          .class("insp-probe-btn")
          .attrs({ id: "insp-run-probe", type: "button" })
          .disabled(options.probing)
          .on("click", options.onProbe)
          .children(options.probing ? "Probing…" : "Probe")
    ),
    probe !== null &&
      h.div
        .class("insp-probe", probeFailed ? "is-fail" : "is-pass")
        .children(
          h.div
            .class("insp-probe-msg")
            .children(
              "Probed ",
              h.b.children(String(probe.metrics.branches)),
              ` branches in ${probe.metrics.elapsedMs}ms: `,
              probeFailed
                ? h.b.children(`${probe.counterexamples.length} violation(s) found`)
                : [
                    h.b.children(`${probe.metrics.completed} passed`),
                    `, 0 failures${probe.truncated ? " (more deeper)" : " (exhaustive)"}`,
                  ]
            ),
          probeFailed &&
            h.button
              .class("copy-btn")
              .attrs({ id: "insp-jump-probe-fail", type: "button" })
              .on("click", options.onJumpToViolation)
              .children("Jump to violation →")
        ),
    // A leaf whose replay isn't shown yet has no steps or decisions to count: its details wait for the replay. A
    // fork's branches are the tree's own, so they stay; its steps wait for a path through it.
    more.length > 0 &&
      (replayNote === null || !leaf) &&
      h.details
        .class("insp-more")
        .attr("id", "insp-more")
        .children(h.summary.class("insp-more-summary").children(`Path details (${moreSummary.join(" · ")})`), more),
  ]
  return [
    h.div.class("insp-col", "insp-col-node").children(about),
    h.div
      .class("insp-col", "insp-col-state")
      .children(
        h.div.class("insp-section").children(`WATCHED STATE ${leaf ? "(FINAL)" : "AT THIS FORK"}`),
        ...(replayNote !== null
          ? [
              h.div
                .class("insp-empty", "insp-replay-note")
                .attrs({ id: "insp-replay-note", "data-replay": replayNote.state, role: "status" })
                .children(replayNote.text),
            ]
          : [
              h.div.class("insp-fields").children(Fields(h, snapshotFields(current, previous))),
              h.div.class("insp-gap"),
              ...ActorStacks(h, stacks),
            ])
      ),
  ]
}

export type LeafInspectorOptions<M> =
  | ({ readonly tab: "swimlane" } & StepInspectorOptions<M>)
  | ({ readonly tab: "tree" } & NodeInspectorOptions<M>)

export const LeafInspector = <M>(h: Html.H<M>, options: LeafInspectorOptions<M>) =>
  h.aside
    .key("inspector")
    .class("inspector")
    .attrs({
      id: "inspector",
      "data-tab": options.tab,
      "data-rhythm-surface": "scroll",
      "data-rhythm-label": "inspector",
      "aria-label": "State inspector",
    })
    .children(options.tab === "tree" ? NodeInspector(h, options) : StepInspector(h, options))
