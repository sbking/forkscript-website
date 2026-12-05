/**
 * The multiviewer wall: one broadcast monitor per camera, each camera every arrival order that ended on the same
 * page. A monitor's top strip carries its tally (camera, clean or incident); its screen shows the page; its bottom
 * strip says which orders it holds. The monitor being viewed shows the page at the current step of the packet bus
 * below, and which of its orders that is; the others show where their orders end, and invite a click to view them.
 *
 * A wall with one outcome pairs its monitor with a verification slate: how many arrival orders converged on that
 * page, the invariant that held, and what the bundled fix ruled out (or, for an edited PR or a bounded search, what
 * was observed). Only a search that ran to the end says all; one its limit cut short says bounded.
 *
 * Counts are distinct arrival orders: interleavings whose steps and pages are identical, step for step, are one
 * order. The raw interleaving count and the scheduler's choices are the engine's business: Inspect Engine shows them.
 */
import { pad2, type Playback } from "#domain/Playback"
import { type Camera, type RaceReport, visiblePageKey } from "#domain/Race"
import { scenarioMeta } from "#domain/Scenarios"

import { AppMessage, type ExplainTopic } from "../AppMessage.ts"
import { ExplainTrigger } from "./ExplainGuide.ts"
import { MiniScreen } from "./MiniScreens.ts"
import type { H } from "./View.ts"

/** `6` or `6+`: how many distinct arrival orders the search found, marked as a floor when its limit cut it short. */
export const ordersFound = (report: RaceReport): string => `${report.explored}${report.truncated ? "+" : ""}`

const plural = (n: number, word: string) => `${word}${n === 1 ? "" : "s"}`

/**
 * What a monitor's bottom strip says about its orders: which one is on screen and how long it runs, on the monitor
 * being viewed; how many of all the orders end here, on the others.
 */
export const monitorOrdersLabel = (
  camera: Camera,
  report: RaceReport,
  playback: Playback | null,
  viewing: boolean
): string => {
  const found = ordersFound(report)
  const unit = report.capped ? "run" : "timing"
  const Unit = report.capped ? "Run" : "Timing"
  if (viewing && playback !== null) {
    const steps = `${playback.ticks} ${plural(playback.ticks, "step")}`
    return camera.schedules.length > 1
      ? `${Unit} ${playback.scheduleIndex + 1} of ${camera.schedules.length} · ${steps}`
      : report.explored === 1 && !report.truncated
        ? `Single ${unit} · ${steps}`
        : `1 of ${found} ${plural(report.explored, unit)} · ${steps}`
  }
  return `${camera.schedules.length} of ${found} ${plural(report.explored, unit)}`
}

const Monitor = (
  h: H,
  options: {
    readonly camera: Camera
    readonly index: number
    readonly report: RaceReport
    readonly playback: Playback | null
  }
) => {
  const { camera, index, playback, report } = options
  const viewing = playback !== null && playback.cameraIndex === index
  const shown = viewing ? playback.snapshot : camera.snapshot
  const share = report.capped
    ? `${camera.schedules.length} of ${ordersFound(report)} recorded ${plural(report.explored, "run")}`
    : `${camera.schedules.length} of ${ordersFound(report)} promise ${plural(report.explored, "timing")}`
  return h.button
    .class("monitor", `is-${camera.verdict}`, viewing && "is-pgm")
    .key(camera.id)
    .attrs({
      type: "button",
      "data-camera": camera.id,
      "data-verdict": camera.verdict,
      "aria-pressed": viewing ? "true" : "false",
      "aria-label": `${camera.id}: ${camera.verdictLabel}, ${share}${viewing ? ", viewing" : ""}`,
    })
    .on("click", AppMessage.ClickedCamera({ index }))
    .children(
      h.span
        .class("bezel-top")
        .children(
          h.span.class("cam-id").children(camera.id),
          h.span
            .class("tally")
            .children(
              h.span.class("tally-led").attr("aria-hidden", "true"),
              h.span.class("tally-label").children(camera.verdictLabel)
            )
        ),
      h.span.class("screen").children(MiniScreen(h, shown)),
      h.span
        .class("bezel-bottom")
        .children(
          h.span.class("cam-orders").children(monitorOrdersLabel(camera, report, playback, viewing)),
          viewing
            ? h.span
                .class("pgm-badge")
                .children("VIEWING", h.span.class("pgm-tick").children(` · t${pad2(playback.tick)}`))
            : h.span.class("cam-take").children("VIEW ▸")
        )
    )
}

/**
 * The slate's kicker, headline and first fact's label. "All" only when the search ran to the end; "so far" when its
 * limit cut it short; "recorded runs" when some run hit the step limit (those runs are kept apart, never grouped, so
 * their count isn't of distinct orders); one execution path when every scheduling ran the same steps.
 */
export const slateClaim = (
  report: RaceReport,
  clean: boolean
): { readonly kicker: string; readonly headline: string; readonly factLabel: string; readonly bounded: boolean } => {
  const n = report.explored
  if (report.truncated) {
    const what = report.capped ? (n === 1 ? "RECORDED RUN" : "RECORDED RUNS") : n === 1 ? "TIMING" : "TIMINGS"
    return {
      bounded: true,
      kicker: "BOUNDED · SEARCH LIMIT REACHED",
      headline: clean ? `0 INCIDENTS IN ${n} ${what} SO FAR` : `ALL ${n} ${what} SO FAR END IN AN INCIDENT`,
      factLabel: report.capped ? "Runs recorded so far" : "Timings checked so far",
    }
  }
  if (report.capped) {
    const runs = `${n} RECORDED ${n === 1 ? "RUN" : "RUNS"}`
    return {
      bounded: false,
      kicker: clean ? "INVARIANT HELD · STEP LIMIT REACHED" : "REPRODUCED · STEP LIMIT REACHED",
      headline: clean ? `${runs} · 0 INCIDENTS` : `${runs} END IN AN INCIDENT`,
      factLabel: "Runs recorded",
    }
  }
  if (n === 1) {
    return {
      bounded: false,
      kicker: clean ? "VERIFIED" : "REPRODUCED",
      headline: clean ? "SINGLE CLEAN PATH · 0 INCIDENTS" : "SINGLE PATH ENDS IN AN INCIDENT",
      factLabel: "Timings checked",
    }
  }
  return {
    bounded: false,
    kicker: clean ? "VERIFIED" : "REPRODUCED",
    headline: clean ? `ALL ${n} TIMINGS CLEAN · 0 INCIDENTS` : `ALL ${n} TIMINGS END IN AN INCIDENT`,
    factLabel: "Timings checked",
  }
}

/** The slate's first fact: how many timings (or recorded runs) were checked, in words a reviewer reads. */
export const ordersChecked = (report: RaceReport): string => {
  const n = report.explored
  if (report.truncated) {
    return report.capped
      ? `${n} recorded ${plural(n, "run")} checked before the search limit was reached (some hit the step limit, so later steps were omitted; more may exist).`
      : `${n} distinct promise ${plural(n, "timing")} checked before the search limit was reached (later timings weren't checked).`
  }
  if (report.capped) {
    return (
      `${n} recorded ${n === 1 ? "run" : "runs"} (some hit the step limit, so later steps were omitted and runs ` +
      "with matching prefixes are kept separate)."
    )
  }
  if (n === 1) {
    const only = report.cameras[0]
    if (only?.verdictLabel === "LANE SUSPENDED") {
      return "Only 1 execution path was observed (a lane suspended before finishing)."
    }
    if ((only?.schedules?.[0]?.trace.length ?? 1) === 0) {
      return "Every timing returned without recording any steps (1 execution path)."
    }
    return "Every timing ran the same steps from start to finish (1 execution path)."
  }
  return `All ${n} distinct promise timings were checked.`
}

/** The slate's observed outcome, for a clean page the bundled fix doesn't explain: what was seen, and how widely. */
export const observedOutcome = (report: RaceReport, camera: Camera, summary = camera.summary): string => {
  const n = report.explored
  const uniform = new Set(camera.schedules.map((s) => s.summary)).size <= 1
  if (!uniform) {
    const scope = report.truncated
      ? `all ${n} ${report.capped ? plural(n, "recorded run") : plural(n, "timing")} checked before the search limit`
      : report.capped
        ? `all ${n} recorded ${n === 1 ? "run" : "runs"}`
        : `all ${n} timings checked`
    return `${camera.verdictLabel} held across ${scope}. Selected timing: ${summary}`
  }
  const seen = `${camera.verdictLabel}: ${summary}`
  if (report.truncated) {
    return (
      `${seen} Seen across all ${n} ${report.capped ? plural(n, "recorded run") : plural(n, "timing")} checked before the ` +
      "search limit; later timings weren't checked."
    )
  }
  if (report.capped)
    return `${seen} Seen across all ${n} recorded ${n === 1 ? "run" : "runs"} (some steps were omitted at the step limit).`
  if (n === 1) return `${seen} Seen on the only execution path produced by this code.`
  return `${seen} Seen across all ${n} timings checked.`
}

/**
 * The second half of a one-outcome wall: what every order agreeing on one page proves, and how far the search went.
 * A clean page is credited to the bundled fix's mechanism only when the bundled fixed PR ran to the end; an edited
 * PR, or a search its limit cut short, gets what was observed instead.
 */
const VerificationSlate = (h: H, report: RaceReport, camera: Camera, summary: string, bundledFix: boolean) => {
  const meta = scenarioMeta[report.scenario]
  const clean = camera.verdict === "clean"
  const claim = slateClaim(report, clean)
  return h.div
    .class("slate", clean ? "is-clean" : "is-incident", claim.bounded && "is-bounded")
    .attrs({ id: "verification-slate", role: "note", "aria-label": "Verification slate" })
    .children(
      h.p.class("slate-kicker").children(claim.kicker),
      h.p.class("slate-headline").children(claim.headline),
      h.dl
        .class("slate-facts")
        .children(
          h.div.class("slate-fact").children(h.dt.children(claim.factLabel), h.dd.children(ordersChecked(report))),
          h.div
            .class("slate-fact")
            .children(
              h.dt.children(clean ? (claim.bounded ? "Rule held so far" : "Rule held") : "Rule broken"),
              h.dd.children(clean ? meta.invariant : `${camera.verdictLabel}: ${summary}`)
            ),
          clean &&
            (bundledFix && !report.truncated
              ? h.div
                  .class("slate-fact")
                  .children(h.dt.children("What the fix prevented"), h.dd.children(meta.prevents))
              : h.div
                  .class("slate-fact")
                  .children(h.dt.children("Observed outcome"), h.dd.children(observedOutcome(report, camera, summary))))
        )
    )
}

const pageKeyOf = (camera: Camera): string =>
  camera.snapshot !== undefined && "_tag" in camera.snapshot
    ? visiblePageKey(camera.snapshot)
    : JSON.stringify(camera.snapshot)

/** The wall's subtitle: how many outcomes, from how many arrival orders (or recorded runs, or one path). */
export const wallNote = (report: RaceReport): string => {
  const outcomes = `${report.cameras.length} ${report.cameras.length === 1 ? "OUTCOME" : "OUTCOMES"}`
  const n = report.explored
  const pages = new Set(report.cameras.map(pageKeyOf)).size
  const grouping = pages === report.cameras.length ? "grouped by final page" : "grouped by outcome"
  if (report.truncated) {
    const what = report.capped ? (n === 1 ? "RECORDED RUN" : "RECORDED RUNS") : n === 1 ? "TIMING" : "TIMINGS"
    return `${outcomes} · ${n} ${what} (BOUNDED) · ${grouping}`
  }
  if (report.capped) return `${outcomes} · ${n} RECORDED ${n === 1 ? "RUN" : "RUNS"} (STEP CAP) · ${grouping}`
  if (n === 1) return `${outcomes} · 1 EXECUTION PATH · ${grouping}`
  return `${outcomes} · ${n} TIMINGS · ${grouping}`
}

export const MultiviewerWall = (
  h: H,
  options: {
    readonly report: RaceReport | null
    /** Whether the report is the bundled fixed PR's, unedited: only then does the fix's own story explain it. */
    readonly bundledFix: boolean
    readonly edited: boolean
    readonly source: string
    readonly playback: Playback | null
    readonly waiting: boolean
    readonly failed: boolean
    readonly explainTopic?: ExplainTopic | null
  }
) => {
  const { report, playback } = options
  const cameras = report?.cameras ?? []
  return h.section
    .class("wall")
    .attrs({
      id: "multiviewer",
      "aria-label": "Multiviewer: one monitor per distinct outcome",
      "data-waiting": String(options.waiting),
      "data-count": String(cameras.length),
    })
    .children(
      h.div.class("strip-head").children(
        h.div.class("strip-title-group").children(
          h.span.class("strip-title").children("MULTIVIEWER"),
          ExplainTrigger(h, {
            topic: "wall",
            active: options.explainTopic === "wall",
            label: "Explain the multiviewer outcomes and verdict",
          })
        ),
        h.span
          .class("strip-note")
          .children(
            report === null
              ? options.failed
                ? options.edited
                  ? "NO REPLAY · the edited PR failed"
                  : "NO REPLAY · the run failed"
                : "Testing timings…"
              : wallNote(report)
          )
      ),
      report === null
        ? h.div.class("monitors", "is-empty").children(
            options.failed && !options.edited
              ? h.div.class("wall-empty-stack").children(
                  h.p.class("wall-empty").children("No replay available: the run failed."),
                  h.button
                    .class("btn", "btn-replay")
                    .attrs({ id: "retry-failed", type: "button" })
                    .on("click", AppMessage.RequestedRunEditor({ source: options.source }))
                    .children("Retry Run")
                )
              : h.p
                  .class("wall-empty")
                  .children(
                    options.failed
                      ? "No replay available for this edit. Check the error shown in the editor, or click Reset."
                      : "Testing timings…"
                  )
          )
        : h.div.class("monitors").children(
            cameras.map((camera, index) => Monitor(h, { camera, index, report, playback })),
            cameras.length === 1 &&
              VerificationSlate(
                h,
                report,
                cameras[0]!,
                playback?.run.summary || cameras[0]!.summary,
                options.bundledFix
              )
          ),
      playback !== null &&
        h.p
          .class("wall-summary", `is-${playback.camera.verdict}`)
          .attr("id", "camera-summary")
          .children(h.strong.children(`${playback.camera.id} · `), playback.run.summary || playback.camera.summary)
    )
}
