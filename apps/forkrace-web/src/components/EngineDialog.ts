import { Dialog } from "@effect/ui-kit"

/**
 * Inspect Engine: the evidence behind the wall, in a dialog. First the current run's own numbers, as the engine
 * reported them: how many VM branches `Fx.explorePromisesReport` ran, how many distinct observable traces they
 * grouped into, whether the branch budget cut the search short, and the scheduler's raw choice vector for the order
 * on screen. Then the driver that produced every monitor, cut from the bundle the page ships: `runRace` and the lane
 * it starts as the VM runs them (types stripped, lines numbered as in `race.guest.ts`, coloured like the PR desk), how
 * the compiler marks each `ctx` call with its line, and what `.map()` over a list of fake schedules couldn't do.
 */
import { formatSchedule, type Playback } from "#domain/Playback"
import { type RaceReport, visiblePageKey } from "#domain/Race"

import { AppMessage } from "../AppMessage.ts"
import { raceEngineSource } from "../guest/race.guest.bundle.ts"
import { tokenize } from "./CodeReel.ts"
import type { H } from "./View.ts"

export interface CodeExcerpt {
  readonly title: string
  /** The first line's number in `race.guest.ts`. */
  readonly start: number
  readonly lines: ReadonlyArray<string>
}

const engineLines = raceEngineSource.split("\n")

/** The lines from the one starting with `opening` to the next line that is exactly `closing`, numbered as written. */
export const excerpt = (title: string, opening: string, closing: string): CodeExcerpt => {
  const start = engineLines.findIndex((line) => line.startsWith(opening))
  if (start < 0) return { title, start: 1, lines: [`// ${opening} is missing from the engine bundle`] }
  const end = engineLines.findIndex((line, index) => index > start && line === closing)
  return { title, start: start + 1, lines: engineLines.slice(start, end < 0 ? start + 1 : end + 1) }
}

/** The excerpts the dialog shows: the driver that explores both calls, then the lane wrapper each call runs in. */
export const engineExcerpts = (truncated = false): ReadonlyArray<CodeExcerpt> => [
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
  h.figure.class("engine-code").children(
    h.figcaption
      .class("engine-code-title")
      .children(code.title, h.span.class("engine-code-where").children(`race.guest.ts:${code.start}`)),
    h.div.class("engine-scroll").children(
      h.pre.class("engine-pre").children(
        code.lines.map((line, index) =>
          h.span
            .class("engine-line")
            .key(`l${index}`)
            .children(
              h.span
                .class("code-num")
                .attr("aria-hidden", "true")
                .children(String(code.start + index)),
              h.span
                .class("engine-text")
                .children(
                  line === ""
                    ? " "
                    : tokenize(line).map((token) =>
                        token.kind === "plain" ? token.text : h.span.class(`t-${token.kind}`).children(token.text)
                      )
                )
            )
        )
      )
    )
  )

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The current run's telemetry, as the engine reported it; `null` fields are shown as not yet known. */
const RunTelemetry = (h: H, report: RaceReport | null, playback: Playback | null, failed: boolean) =>
  h.section
    .class("engine-run")
    .attrs({ id: "engine-run", "aria-label": "This run" })
    .children(
      h.h3.class("engine-run-title").children("This run"),
      report === null
        ? h.p
            .class("engine-run-empty")
            .children(
              failed
                ? "No run results: the current run failed before producing traces."
                : "No run results yet: numbers appear as soon as the current run finishes."
            )
        : h.dl.class("engine-facts").children(
            h.div
              .class("engine-fact")
              .children(
                h.dt.children("VM branches"),
                h.dd
                  .attr("id", "engine-branches")
                  .children(
                    `${report.branches}`,
                    h.span
                      .class("engine-fact-note")
                      .children(
                        report.truncated
                          ? ` · budget of ${report.maxBranches} reached: bounded`
                          : ` · ran to the end (budget ${report.maxBranches})`
                      )
                  )
              ),
            h.div
              .class("engine-fact")
              .children(
                h.dt.children("Observable traces"),
                h.dd
                  .attr("id", "engine-traces")
                  .children(
                    `${report.explored}`,
                    h.span
                      .class("engine-fact-note")
                      .children(
                        report.capped
                          ? " · some traces hit the step cap and are kept, not grouped"
                          : ` · branches with identical steps, pages, and completion grouped as one`
                      )
                  )
              ),
            h.div.class("engine-fact").children(
              h.dt.children("Outcomes"),
              h.dd.children(
                (() => {
                  const pages = new Set(report.cameras.map((camera) => visiblePageKey(camera.snapshot))).size
                  const lead =
                    pages === report.cameras.length
                      ? plural(pages, "final page", "final pages")
                      : `${plural(report.cameras.length, "outcome", "outcomes")} (${plural(pages, "final page", "final pages")})`
                  return `${lead} across ${report.clean} clean and ${report.incidents} incident ${report.capped ? "runs" : "timings"}`
                })()
              )
            ),
            playback !== null &&
              h.div
                .class("engine-fact")
                .children(
                  h.dt.children("Scheduler choices"),
                  h.dd.children(
                    h.code
                      .class("engine-vector")
                      .attr("id", "engine-vector")
                      .children(formatSchedule(playback.run.schedule)),
                    h.span
                      .class("engine-fact-note")
                      .children(
                        ` · ${playback.camera.id}, ${report.capped ? "run" : "timing"} ${playback.scheduleIndex + 1} of ${playback.camera.schedules.length}: the pick at each point where two or more jobs were ready`
                      )
                  )
                ),
            playback !== null &&
              (() => {
                const unmapped = playback.run.trace.filter((event) => event.line === null).length
                const total = playback.run.trace.length
                return h.div
                  .class("engine-fact")
                  .children(
                    h.dt.children("Source lines in this trace"),
                    h.dd.children(
                      `${new Set(playback.run.trace.flatMap((event) => (event.line === null ? [] : [event.line]))).size} PR lines`,
                      h.span
                        .class("engine-fact-note")
                        .children(
                          unmapped === 0 ? ` · all ${total} steps mapped` : ` · ${unmapped} of ${total} unmapped`
                        )
                    )
                  )
              })()
          )
    )

export const EngineDialog = (
  h: H,
  options: {
    readonly open: boolean
    readonly report: RaceReport | null
    readonly playback: Playback | null
    readonly failed?: boolean
  }
) =>
  Dialog(h, {
    key: "engine",
    props: { open: options.open, modal: true },
    onEmit: {
      RequestedOpen: () => AppMessage.RequestedOpenEngineDialog(),
      RequestedClose: () => AppMessage.RequestedCloseEngineDialog(),
      Settled: () => undefined,
    },
    view: (dialog) =>
      h.div.class("dialog-host").children(
        dialog
          .trigger(h.button.class("btn", "btn-ghost").attrs({ id: "inspect-engine", type: "button" }))
          .children("Inspect Engine"),
        dialog.portal(h.div.class("dialog-portal"))?.children(
          dialog.backdrop(h.div.class("dialog-backdrop")),
          dialog.viewport(h.div.class("dialog-viewport")).children(
            dialog.popup(h.div.class("dialog-popup")).children(
              h.div
                .class("dialog-head")
                .children(
                  dialog.title(h.h2.class("dialog-title")).children("The race engine"),
                  dialog.close(h.button.class("btn").attr("id", "close-engine")).children("Close")
                ),
              h.div.class("dialog-body").children(
                RunTelemetry(h, options.report, options.playback, options.failed ?? false),
                dialog
                  .description(h.p.class("dialog-desc"))
                  .children(
                    "Every monitor on the wall comes from the driver below running inside the ForkScript VM. ",
                    "It calls the PR twice concurrently inside ForkScript's ",
                    h.code.children("Fx.explorePromisesReport"),
                    ": wherever two or more promise jobs are ready, the run forks and each schedule resumes with its own isolated copy of the guest state."
                  ),
                h.div.class("engine-notes").children(
                  h.div
                    .class("engine-note")
                    .children(
                      h.h4.children("Exact PR lines"),
                      h.p.children(
                        "Direct calls like ",
                        h.code.children("ctx.chargeCard(...)"),
                        " rewrite to ",
                        h.code.children("ctx.__at(12).chargeCard(...)"),
                        " to record their source line; property reads infer lines from the stack, while aliased references stay unmapped."
                      )
                    ),
                  h.div
                    .class("engine-note")
                    .children(
                      h.h4.children("Real queued jobs"),
                      h.p.children(
                        "Schedules come directly from queued promises. Each ",
                        h.code.children("await"),
                        " adds a scheduling point where competing jobs can interleave; locking before the first ",
                        h.code.children("await"),
                        " keeps the second call out of the critical section."
                      )
                    ),
                  h.div
                    .class("engine-note")
                    .children(
                      h.h4.children("True responses & faults"),
                      h.p.children(
                        "Responses log when awaited, read, chained, or when a lane finishes. Rejected PR calls fail the run (pinned to their line when available); suspended lanes flag an incident."
                      )
                    ),
                  h.div
                    .class("engine-note")
                    .attr("id", "engine-trace-count")
                    .children(
                      h.h4.children("Timings vs. VM branches"),
                      h.p.children(
                        "Identical runs fold into one timing",
                        options.report === null
                          ? ""
                          : [
                              " (",
                              h.span
                                .class("engine-stat")
                                .children(
                                  `${options.report.explored} ${options.report.capped ? (options.report.explored === 1 ? "run" : "runs") : options.report.explored === 1 ? "timing" : "timings"}`
                                ),
                              " from ",
                              h.span.class("engine-stat").children(`${options.report.branches} branches`),
                              ")",
                            ],
                        ". Traces that hit the step limit stay separate; hitting the branch budget stops the search early."
                      )
                    )
                ),
                h.div
                  .class("engine-code-list")
                  .children(engineExcerpts(options.report?.truncated ?? false).map((code) => CodeBlock(h, code)))
              ),
              h.div
                .class("dialog-foot")
                .children(h.span.class("dialog-foot-hint").children("↓ Scroll for full runRace & startLane source"))
            )
          )
        )
      ),
  })
