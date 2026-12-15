import { Tabs } from "@effect/ui-kit"
import { Predicate } from "effect"
import { AsyncResult } from "effect/reactivity"

import { Workflows } from "#domain/catalog"
import { WorkflowIds } from "#domain/flow"
import type { Session } from "#domain/timeline"

import { AppMessage } from "../app-message.ts"
import { AppDef, auditOf, initialOf, shownSession } from "../app-state.ts"
import type { AppModel, InitialResult } from "../app-state.ts"
import { AppRoute, hasMalformedSave, saveTokenOf } from "../routes.ts"
import { ClearingStrip } from "./clearing-strip.ts"
import { SplitFolio } from "./compare.ts"
import { Premise, Prompt, Terminal, Trail } from "./decision.ts"
import { isPlainClick } from "./demos-link.ts"
import { activeNodeOf, factsOf, modeLabels } from "./desk-facts.ts"
import type { H } from "./desk-facts.ts"
import { LedgerTable } from "./ledger.ts"
import { Brand, ModeGroup, Utilities } from "./masthead.ts"
import { SealDialog } from "./seal-dialog.ts"
import { SourceDialog } from "./source-dialog.ts"
import { SourceFolio } from "./source-inspector.ts"
import { Verification } from "./verify.ts"

export const restoreFailed = "That saved link couldn't be restored — showing a fresh workflow instead."

export const restoreKept = "That saved link couldn't be restored — keeping your current workflow."

export const restoreNoticeOf = (model: AppModel): string | undefined => {
  if (model.brokenSave === "kept") {
    return restoreKept
  }

  return model.brokenSave === "fresh" || hasMalformedSave(model.route) ? restoreFailed : undefined
}

const RunFolio = (h: H, model: AppModel, session: Session) => {
  const node = activeNodeOf(model, session)

  if (node === undefined) {
    return h.p.class("notice").attr("role", "status").children("Preparing workflow…")
  }

  const { frame, summary, ledger } = factsOf(node)

  return h.div
    .class("run-folio")
    .children(
      h.div
        .class("decision-folio")
        .children(
          Premise(h, session.workflowId),
          Trail(h, model, session, node, "run"),
          frame && Prompt(h, model, session, node, "run", frame),
          summary && Terminal(h, summary, "run"),
          LedgerTable(h, ledger)
        ),
      SourceFolio(h, session.workflowId, node)
    )
}

const FailedWorkflow = (h: H, model: AppModel, failure: string) =>
  h.section
    .class("audit-pending", "audit-failed")
    .attr("role", "alert")
    .children(
      h.p.class("eyebrow").children(Workflows[model.workflowId].title),
      h.h2.children(model.mode === "audit" ? "Couldn't verify policy rules" : "Couldn't open this workflow."),
      h.p.class("audit-failed-reason").children(failure),
      h.a
        .class("btn", "btn-primary", "start-fresh")
        .attr("href", AppRoute.Flow.href({ search: { wf: model.workflowId, mode: model.mode } }))
        .on("click", (click) => (isPlainClick(click) ? AppMessage.ClickedStartFresh() : undefined), {
          preventDefault: true,
        })
        .children("Start fresh")
    )

const FailureOf = (model: AppModel, result: InitialResult) => {
  if (AsyncResult.isFailure(result) && !result.waiting && model.session === null && model.previewAudit !== null) {
    return (
      model.notice ??
      (saveTokenOf(model.route) === null
        ? "Couldn't open this workflow."
        : "Couldn't restore this saved link, so there is no workflow to verify.")
    )
  }

  const pending = model.auditing || model.opening !== null || (model.mode !== "audit" && model.session !== null)

  return pending ? undefined : (model.notice ?? undefined)
}

const NotFoundPage = (h: H) =>
  h.main.class("workspace", "missing").children(
    h.section.class("missing-card").children(
      h.p.class("eyebrow").children("404 · Page not found"),
      h.h1.children("This workflow page doesn't exist"),
      h.p.children("Pick a workflow to run step-by-step, compare branches, or verify every path."),
      h.a
        .class("btn", "btn-primary")
        .attr("href", AppRoute.Flow.href({ search: {} }))
        .children("Open Tax Return")
    )
  )

export const Desk = AppDef.fragment((h, model: AppModel, result: InitialResult) => {
  const flow = Predicate.isTagged(model.route, "Flow")
  const initial = initialOf(result)
  const session = shownSession(model, initial)
  const report = model.mode === "audit" ? auditOf(model, initial) : null
  const failure = report === null ? FailureOf(model, result) : undefined
  const restoreNotice = restoreNoticeOf(model)

  const panel = () => {
    if (failure !== undefined) {
      return FailedWorkflow(h, model, failure)
    }

    if (report !== null) {
      return Verification(h, model, session, report)
    }

    if (model.mode === "audit" || session === undefined) {
      const status = model.mode === "audit" ? "Exploring every reachable path…" : "Preparing workflow…"

      return h.section.class("audit-pending").attr("role", "status").children(h.h2.children(status))
    }

    return model.mode === "split" ? SplitFolio(h, model, session) : RunFolio(h, model, session)
  }

  return Tabs(h, {
    key: "workflows",
    props: { value: flow ? model.workflowId : null, tabs: WorkflowIds.map((value) => ({ value })) },
    onEmit: { Selected: ({ value }) => AppMessage.SelectedWorkflowTab({ value }) },
    view: (tabs) =>
      tabs.root(h.div.class("frame")).children(
        h.header.class("masthead").children(
          Brand(h),
          tabs.list(h.nav.class("workflow-tabs").attr("aria-label", "Workflows")).children(
            WorkflowIds.map((id, position) =>
              tabs
                .tab({
                  element: h.button.key(id).attrs({ "data-workflow": id, "aria-keyshortcuts": String(position + 1) }),
                  value: id,
                })
                .children(
                  h.span.class("tab-no").children(Workflows[id].numeral),
                  " ",
                  h.span.class("tab-title").children(Workflows[id].title)
                )
            )
          ),
          ModeGroup(h, model),
          Utilities(h, model)
        ),
        flow
          ? h.main.class("workspace").children(
              h.h1.class("sr-only").children(`${Workflows[model.workflowId].title} · ${modeLabels[model.mode]}`),
              h.div
                .class("workspace-sheet")
                .attr("data-mode", model.mode)
                .children(
                  ClearingStrip(h, model, session),
                  restoreNotice !== undefined &&
                    h.p.class("notice", "tone-error").attr("role", "alert").children(restoreNotice),
                  model.notice !== null &&
                    model.notice !== failure &&
                    h.p.class("notice").attr("role", "status").children(model.notice),
                  tabs.panel({ element: h.div.class("workspace-panel"), value: model.workflowId })?.children(panel())
                ),
              h.footer
                .class("workspace-colophon")
                .attr("data-disclaimer", "forkflow-colophon")
                .children(
                  "Fictional clearing scenarios demonstrating resumable ForkScript workflows — not tax, financial, or legal advice."
                )
            )
          : NotFoundPage(h),
        SourceDialog(h, model, session),
        SealDialog(h, {
          key: `seal-${model.wakes}`,
          props: {
            open: model.sealOpen,
            seal: model.seal,
            sealing: model.sealing !== null,
            waking: model.waking !== null,
            notice: model.dialogNotice,
          },
          onEmit: {
            RequestedCopy: ({ text, what }) => AppMessage.RequestedCopySealDialog({ text, what }),
            RequestedWake: ({ text }) => AppMessage.RequestedWakeSealDialog({ text }),
            RequestedClose: () => AppMessage.RequestedCloseSealDialog(),
          },
        })
      ),
  })
})
