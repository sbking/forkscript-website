import { Dialog } from "@effect/ui-kit"
import { Function } from "effect"

import { DefaultMaxBranches } from "#domain/parse"
import type { SpecimenId, ParseRun } from "#domain/parse"
import { guideBySpecimen } from "#domain/specimens"

import { AppMessage } from "../app-message.ts"
import { CodeBlock, fullEngine, RunProof } from "./engine-code.ts"
import { count } from "./plate-format.ts"
import type { H } from "./plate-format.ts"

const READING_LIMIT = 64

export const GuideDialog = (h: H, open: boolean, run: ParseRun | null, specimen: SpecimenId) =>
  Dialog(h, {
    key: "engine",
    props: { open, modal: true },
    onEmit: {
      RequestedOpen: () => AppMessage.RequestedOpenEngineDialog(),
      RequestedClose: () => AppMessage.RequestedCloseEngineDialog(),
      Settled: Function.constUndefined,
    },
    view: (dialog) =>
      h.div.class("dialog-host").children(
        dialog
          .trigger(h.button.class("btn", "btn-quiet").attrs({ id: "inspect-engine", type: "button" }))
          .children("Guide"),
        dialog.portal(h.div.class("dialog-portal"))?.children(
          dialog.backdrop(h.div.class("dialog-backdrop")),
          dialog.viewport(h.div.class("dialog-viewport")).children(
            dialog.popup(h.div.class("dialog-popup")).children(
              h.div
                .class("dialog-head")
                .children(
                  dialog.title(h.h2.class("dialog-title")).children("ForkParse Guide & Engine"),
                  dialog
                    .close(
                      h.button
                        .class("btn")
                        .attrs({ id: "close-engine", title: "Close (Esc)", "aria-keyshortcuts": "Escape" })
                    )
                    .children("Close")
                ),
              h.div.class("dialog-body").children(
                dialog
                  .description(h.p.class("dialog-desc"))
                  .children(
                    "Plates 01–03 run recursive-descent parsers and Plate 04 runs a backtracking regex matcher, all ",
                    "written in typed ForkScript. When a rule or quantifier branches, it calls ",
                    h.code.class("tok-fork").children("Parse.choose()"),
                    ", and the handler below resumes the rest of the run once per option with an isolated cursor and ",
                    "branch state. When a path cannot match, ",
                    h.code.class("tok-abort").children("Parse.fail()"),
                    ` unwinds only that branch. Searches stop at the ${count(DefaultMaxBranches)}-path cap, the `,
                    `readings ledger lists up to ${READING_LIMIT} trees, and regex matching stops at the first match.`
                  ),
                h.section
                  .class("active-guide")
                  .children(
                    h.h3.class("micro").children("ACTIVE PLATE GUIDE"),
                    h.dl.children(
                      h.dt.children("What to watch"),
                      h.dd.children(guideBySpecimen[specimen].watch),
                      h.dt.children("Try next"),
                      h.dd.children(guideBySpecimen[specimen].next)
                    )
                  ),
                h.h3.class("micro", "dialog-sub").children("THIS RUN"),
                RunProof(h, run),
                h.p
                  .class("dialog-note")
                  .children(
                    "“Cleanups run” counts every branch's finally block (dead ends included). “Errors caught” stays at 0: ",
                    "a pruned branch is unwound, never thrown."
                  ),
                h.nav
                  .class("dialog-jumps")
                  .attr("aria-label", "Jump to")
                  .children(
                    fullEngine().map((code, index) =>
                      h.a
                        .class("dialog-jump")
                        .key(code.title)
                        .attr("href", `#engine-${index}`)
                        .children(`${String(index + 1).padStart(2, "0")} · ${code.title}`)
                    )
                  ),
                h.div
                  .class("dialog-code")
                  .children(fullEngine().map((code, index) => CodeBlock(h, code, index, `engine-${index}`)))
              )
            )
          )
        )
      ),
  })
