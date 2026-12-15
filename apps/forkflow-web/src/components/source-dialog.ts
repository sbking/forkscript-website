import { Dialog } from "@effect/ui-kit"
import { Function } from "effect"

import { Workflows } from "#domain/catalog"
import { nodeOf } from "#domain/timeline"
import type { Session } from "#domain/timeline"

import { AppMessage } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"
import { activeNodeOf } from "./desk-facts.ts"
import type { H } from "./desk-facts.ts"
import { Contract, cursorOf, SourceListing } from "./source-inspector.ts"
import type { Cursor } from "./source-inspector.ts"
import { sourceLines } from "./workflow-source.ts"

const cursorsOf = (model: AppModel, session: Session | undefined): readonly Cursor[] => {
  const { split, workflowId } = model

  if (model.mode === "split" && split !== null && session !== undefined) {
    const lanes = ["a", "b"] as const

    return lanes.flatMap((lane) => {
      const node = nodeOf(session, split[lane])

      return node === undefined ? [] : [cursorOf(workflowId, node, lane)]
    })
  }

  const active = activeNodeOf(model, session)

  return active === undefined ? [] : [cursorOf(workflowId, active, "run")]
}

export const SourceDialog = (h: H, model: AppModel, session: Session | undefined) =>
  Dialog(h, {
    key: "source",
    props: { open: model.fullSource, modal: true },
    onEmit: {
      RequestedOpen: () => AppMessage.ClickedSourceToggle(),
      RequestedClose: () => AppMessage.ClosedSource(),
      Settled: Function.constUndefined,
    },
    view: (dialog) =>
      h.div
        .class("source-host")
        .children(
          dialog
            .portal(h.div.class("dialog-portal"))
            ?.children(
              dialog.backdrop(h.div.class("dialog-backdrop")),
              dialog
                .viewport(h.div.class("dialog-viewport"))
                .children(
                  dialog
                    .popup(h.div.class("dialog-popup", "source-popup"))
                    .children(
                      h.header
                        .class("dialog-head")
                        .children(
                          h.p.class("eyebrow").children("Workflow Source"),
                          dialog.title(h.h2).children(`${Workflows[model.workflowId].functionName}(flow)`),
                          dialog
                            .description(h.p.class("source-caption"))
                            .children(`TypeScript · ${sourceLines(model.workflowId).length} lines`),
                          dialog
                            .close(h.button.class("dialog-x").attrs({ type: "button", "aria-label": "Close source" }))
                            .children("×")
                        ),
                      Contract(h),
                      SourceListing(h, model.workflowId, cursorsOf(model, session), true)
                    )
                )
            )
        ),
  })
