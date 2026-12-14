import { openingFromLine, verdictOf } from "#domain/analysis"
import type { Analysis } from "#domain/analysis"
import { activeNode } from "#domain/timeline"
import type { HandCard, InitialState, SolveReport, SolveStep, TurnView } from "#domain/turn"

import { reportFor, root, shownReport } from "./app-state.ts"
import type { AppModel } from "./app-state.ts"
import { forkDeckSnapshot } from "./webmcp/forkdeck-snapshot.ts"

const currentReport = (model: AppModel, initial: InitialState | undefined, preview: boolean) => {
  const nodeId = model.timeline?.activeId ?? root

  return preview ? reportFor(model, initial, nodeId) : shownReport(model, initial, nodeId)
}

const follows = (model: AppModel, report: SolveReport | undefined) => {
  const { plan } = model

  if (plan === null) {
    return report
  }

  return {
    ...plan.report,
    lines: plan.report.lines.map((line, index) => (index === plan.index ? { ...line, steps: plan.steps } : line)),
  }
}

const upToDraw = (steps: readonly SolveStep[]) => {
  const firstDraw = steps.findIndex((step) => step.kind === "draw")

  return firstDraw === -1 ? steps : steps.slice(0, firstDraw)
}

const selectedOpening = (
  view: TurnView,
  report: SolveReport | undefined,
  held: HandCard | undefined,
  selected: number
) => {
  const preview = held !== undefined && view.phase === "choose"

  if (view.outcome !== null) {
    return openingFromLine({ steps: [], outcome: view.outcome }, 0)
  } else if (preview) {
    return report?.openings.find((entry) => entry.choice === held?.uid)
  } else if (report?.mode === "optimal" && selected > 0) {
    const line = report.lines[selected]

    if (line !== undefined) {
      return openingFromLine(line, report.stats.worldsForked)
    }
  }

  return report?.openings[0]
}

export const analysisOf = (model: AppModel, initial: InitialState | undefined, view: TurnView): Analysis => {
  const uid = model.hovering ?? model.focused
  const held = view.hand.find((card) => card.uid === uid)
  const preview = held !== undefined && view.phase === "choose"
  const selected = model.plan?.index ?? model.line
  const live = currentReport(model, initial, preview)
  const report = preview ? live : follows(model, live)
  const pending = report === undefined && (model.mode !== "hand" || model.proving !== null || preview)
  const opening = selectedOpening(view, report, held, selected)
  const steps = upToDraw(opening?.branches[0]?.steps ?? [])
  const unavailable = preview && !held.playable ? held.card : undefined

  return { preview, selected, report, opening, pending, steps, unavailable }
}

export const tableSnapshot = (model: AppModel, raw: InitialState | undefined, failed: boolean) => {
  const initial = raw?.puzzleId === model.puzzleId ? raw : undefined
  const view = model.timeline === null ? initial?.root : activeNode(model.timeline).view
  const report = follows(model, currentReport(model, initial, false))
  const selected = model.plan?.index ?? model.line

  if (view === undefined) {
    return forkDeckSnapshot(
      model,
      undefined,
      undefined,
      0,
      failed ? "ForkScript couldn't deal this puzzle." : "Dealing the turn…"
    )
  }

  return forkDeckSnapshot(model, view, report, selected, verdictOf(view, report, selected))
}
