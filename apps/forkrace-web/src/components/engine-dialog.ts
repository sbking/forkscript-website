import { Dialog } from "@effect/ui-kit"
import { Function } from "effect"

import type { Comparison } from "#domain/comparison"
import { formatSchedule, tickLabel } from "#domain/playback"
import type { Playback } from "#domain/playback"
import type { RaceReport } from "#domain/race"

import { AppMessage } from "../app-message.ts"
import { raceEngineSource } from "../guest/race.guest.bundle.ts"
import { Highlight } from "./code-reel.ts"
import { Icon } from "./icons.ts"
import type { H } from "./view.ts"

export interface CodeExcerpt {
  readonly title: string

  readonly start: number
  readonly lines: readonly string[]
}

const engineLines = raceEngineSource.split("\n")

export const excerpt = (title: string, opening: string, closing: string): CodeExcerpt => {
  const start = engineLines.findIndex((line) => line.startsWith(opening))

  if (start === -1) {
    return { title, start: 1, lines: [`// ${opening} is missing from the engine bundle`] }
  }

  const end = engineLines.findIndex((line, index) => index > start && line === closing)

  return { title, start: start + 1, lines: engineLines.slice(start, end === -1 ? start + 1 : end + 1) }
}

export const engineExcerpts = (truncated = false): readonly CodeExcerpt[] => [
  excerpt(
    truncated
      ? "runRace: concurrent interleavings (stopped at branch budget)"
      : "runRace: every interleaving of two concurrent calls",
    "function runRace(",
    "}"
  ),
  excerpt("startLane: one call of the PR, its rejection caught in the same schedule", "function startLane(", "}"),
]

const CodeBlock = (h: H, code: CodeExcerpt) =>
  h.figure
    .key(code.title)
    .class("engine-code")
    .children(
      h.figcaption.children(code.title, h.span.children(`race.guest.ts · L${code.start}`)),
      h.pre
        .class("engine-pre")
        .attr("tabindex", "0")
        .children(
          code.lines.map((line, index) => {
            const number = code.start + index

            return h.span
              .key(`driver-${number}`)
              .class("engine-line")
              .children(
                h.span.class("code-num").attr("aria-hidden", "true").children(String(number)),
                h.span.class("code-text").children(Highlight(h, line))
              )
          })
        )
    )

const telemetry = (h: H, report: RaceReport, playback: Playback | null) =>
  h.div
    .class("telemetry")
    .id("engine-run")
    .children(
      h.dl
        .class("engine-facts")
        .children(
          h.div.children(h.dt.children("VM branches"), h.dd.id("engine-branches").children(String(report.branches))),
          h.div.children(
            h.dt.children("Observable traces"),
            h.dd.id("engine-traces").children(String(report.explored))
          ),
          h.div.children(h.dt.children("Outcomes"), h.dd.children(String(report.cameras.length))),
          h.div.children(h.dt.children("Failed"), h.dd.children(String(report.incidents)))
        ),
      h.p.children(
        report.truncated
          ? `The branch budget of ${report.maxBranches} was reached. More outcomes may exist.`
          : `The search finished within its budget of ${report.maxBranches} branches.`,
        " Branches with identical observable traces count as one timing.",
        report.capped && " Traces that reached the step limit are kept separately."
      ),
      playback !== null &&
        h.p.children("Scheduler choices ", h.code.id("engine-vector").children(formatSchedule(playback.run.schedule))),
      playback !== null &&
        h.p.children(
          `${playback.ticks} steps · ${playback.run.trace.filter((event) => event.line === null).length} without a source line`
        )
    )

export const EngineDialog = (
  h: H,
  open: boolean,
  report: RaceReport | null,
  playback: Playback | null,
  pair: Comparison | null
) =>
  Dialog(h, {
    key: "engine",
    props: { open, modal: true },
    onEmit: {
      RequestedOpen: () => AppMessage.RequestedOpenEngineDialog(),
      RequestedClose: () => AppMessage.RequestedCloseEngineDialog(),
      Settled: Function.constUndefined,
    },
    view: (dialog) =>
      h.div.class("dialog-host", "engine-host").children(
        dialog
          .trigger(
            h.button.class("key", "engine-key").attrs({ id: "inspect-engine", type: "button", "aria-label": "Engine" })
          )
          .children(Icon(h, "engine"), h.span.class("wide-label").children("Engine")),
        dialog.portal(h.div.class("dialog-portal"))?.children(
          dialog.backdrop(h.div.class("dialog-backdrop")),
          dialog.viewport(h.div.class("dialog-viewport")).children(
            dialog.popup(h.div.class("dialog-popup", "engine-popup")).children(
              h.div
                .class("dialog-head")
                .children(
                  dialog.title(h.h2.class("dialog-title")).children("ForkScript engine"),
                  dialog.close(h.button.class("key").id("close-engine")).children("Close")
                ),
              h.div.class("dialog-body").children(
                dialog
                  .description(h.p.class("guide-lead"))
                  .children(
                    "The VM runs the handler twice concurrently. Whenever multiple promise jobs are ready, each branch resumes with its own copy of the guest state."
                  ),
                report === null ? h.p.children("No results for this run yet.") : telemetry(h, report, playback),
                pair !== null &&
                  pair.setup > 0 &&
                  h.p.children(
                    `Fixed ${tickLabel(pair.fixed.tick - pair.setup)} · `,
                    h.code
                      .class("vm-tick")
                      .children(
                        `VM ${tickLabel(pair.fixed.tick)} · ${pair.setup} setup read${pair.setup === 1 ? "" : "s"}`
                      )
                  ),
                h.p.children(
                  "Direct context calls carry their original line number. Responses are recorded when a call resumes or its result is consumed."
                ),
                engineExcerpts(report?.truncated).map((code) => CodeBlock(h, code))
              )
            )
          )
        )
      ),
  })
