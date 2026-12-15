import { Predicate } from "effect"

import { activeNodeOf, factsOf, lineOf } from "#components/desk-facts"
import { forkflowWebMcpStateOf } from "#components/forkflow-webmcp"
import type { WebMcpState } from "#components/forkflow-webmcp"
import type { AuditReport, NodeId } from "#domain/flow"
import { nodeOf } from "#domain/timeline"
import type { Session } from "#domain/timeline"

import { auditOf, initialOf, shownSession } from "./app-state.ts"
import type { AppModel, InitialResult } from "./app-state.ts"

export const workspaceCueOf = (
  model: AppModel,
  session: Session | undefined,
  audit: AuditReport | null = null
): string | null => {
  const node = model.mode === "run" ? activeNodeOf(model, session) : undefined
  const line = session !== undefined && node !== undefined ? lineOf(session.workflowId, node) : 0

  if (line > 0) {
    const compareCue =
      model.split !== null &&
      (model.split.forkId !== node?.id || model.split.a !== node?.id || model.split.b !== node?.id)
        ? "Fork & Compare to reopen your split"
        : "Fork & Compare to branch from here"

    return `Pick a choice to resume line ${line} · ${compareCue} · Verify Rules to prove every path`
  }

  if (model.mode === "split") {
    const state = splitState(model, session)

    const cues = {
      "both-done": "Both branches finished · Rewind either trail to the fork · Verify Rules to prove every path",
      "one-done": "Step the paused branch · Freeze it to a URL · Rewind to the fork to try another path",
      "both-live": "Step either branch · Freeze a paused branch to a URL · Rewind to the fork to try another path",
    }

    return cues[state]
  }

  if (model.mode === "audit") {
    return audit === null
      ? null
      : "Every reachable path verified · Click Open in Run on any row · Compare Best vs. Worst"
  }

  if (node !== undefined && factsOf(node).summary !== null) {
    return "Click any step in the trail to rewind without replaying intake · Verify Rules to prove every path"
  }

  return "Fork & Compare to branch without replaying intake · Freeze to URL to share a paused step · Verify Rules to prove every path"
}

const splitState = (model: AppModel, session: Session | undefined): "both-live" | "one-done" | "both-done" => {
  if (model.split === null || session === undefined) {
    return "both-live"
  }

  const finished = (id: NodeId) => {
    const node = nodeOf(session, id)

    return node !== undefined && Predicate.isTagged(node.view, "Finished")
  }

  const doneA = finished(model.split.a)
  const doneB = finished(model.split.b)

  if (doneA && doneB) {
    return "both-done"
  }

  return doneA || doneB ? "one-done" : "both-live"
}

export const webMcpStateAt = (model: AppModel, result: InitialResult): WebMcpState => {
  const initial = initialOf(result)
  const session = shownSession(model, initial)
  const flow = Predicate.isTagged(model.route, "Flow")
  const audit = flow ? auditOf(model, initial) : null

  return forkflowWebMcpStateOf({
    found: flow,
    workflowId: model.workflowId,
    mode: model.mode,
    session,
    live: model.session !== null,
    runId: model.runId,
    trailEnd: model.trailEnd,
    split: model.split,
    scenario: model.scenario,
    audit,
    auditFilter: model.auditFilter,
    opening: model.opening !== null,
    stepping: model.stepping > 0,
    walking: model.walking,
    auditing: model.auditing,
    sealing: model.sealing !== null,
    waking: model.waking !== null,
    requestSeq: model.requestSeq,
    sealOpen: model.sealOpen,
    seal: model.seal,
    dialogNotice: model.dialogNotice?.text ?? null,
    notice: model.notice,
    cue: flow ? workspaceCueOf(model, session, model.mode === "audit" ? audit : null) : null,
    fullSource: model.fullSource,
    guideOpen: model.guideOpen,
    guideTopic: model.guideTopic,
  })
}
