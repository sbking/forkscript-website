import { shortOutcome } from "#domain/outcomes"
import { tickLabel } from "#domain/playback"
import type { Playback } from "#domain/playback"
import type { Camera, RaceReport } from "#domain/race"
import { scenarioMeta } from "#domain/scenario-catalog"

import { AppMessage } from "../app-message.ts"
import type { Shown } from "../app-state.ts"
import { tallyText } from "../app-state.ts"
import { Icon } from "./icons.ts"
import { MiniScreen } from "./mini-screens.ts"
import type { H } from "./view.ts"

const monitor = (h: H, camera: Camera, playback: Playback | null, report: RaceReport) => {
  const selected = playback?.camera.id === camera.id
  const failed = camera.verdict === "incident"
  const count = camera.schedules.length
  const units = report.capped ? "run" : "timing"
  const preview = selected ? playback.snapshot : camera.snapshot

  return h.button
    .key(camera.id)
    .class("monitor", failed ? "failed" : "passed", selected && "selected")
    .attrs({
      type: "button",
      "data-camera": camera.id,
      "data-verdict": camera.verdict,
      "aria-label": `${camera.verdictLabel}, ${count} ${units}${count === 1 ? "" : "s"}`,
      "aria-pressed": selected ? "true" : "false",
    })
    .on("click", AppMessage.SelectedCamera({ cameraId: camera.id }))
    .children(
      h.span
        .class("monitor-head")
        .children(
          h.span.class("monitor-status").children(Icon(h, failed ? "cross" : "check"), failed ? "Failed" : "Passed"),
          h.span.class("camera-count").children(`${count} ${units}${count === 1 ? "" : "s"}`)
        ),
      h.span.class("compact-value").children(shortOutcome(camera.snapshot)),
      MiniScreen(h, preview),
      h.span
        .class("monitor-foot")
        .children(
          selected ? `Viewing · ${tickLabel(playback.tick)}` : "View outcome",
          Icon(h, selected ? "clock" : "arrow")
        )
    )
}

const monitorGrid = (h: H, report: RaceReport, playback: Playback | null, shown: Shown) => {
  const single = report.cameras.length === 1
  const complete = !report.truncated && !report.capped
  const proven = complete && report.incidents === 0 && shown.run?.variant === "fixed" && !shown.run.edited

  return h.div.class("monitor-grid", single && "single").children(
    report.cameras.map((camera) => monitor(h, camera, playback, report)),
    single &&
      h.div
        .class("proof", proven && "is-safe")
        .children(
          h.h3.children(proven ? "Invariant holds" : "Final outcome"),
          h.p.children(proven ? scenarioMeta[report.scenario].invariant : (playback?.run.summary ?? "")),
          proven && h.p.children(scenarioMeta[report.scenario].prevents)
        )
  )
}

export const OutcomeWall = (h: H, shown: Shown, playback: Playback | null) => {
  const report = shown.run?.report
  const { failure } = shown

  return h.section
    .class("panel", "outcomes")
    .attrs({ id: "outcomes", "aria-label": "Outcomes", "data-waiting": String(shown.waiting) })
    .children(
      h.div.class("panel-head").children(
        h.h2.children(Icon(h, "outcome"), "Outcomes"),
        h.span
          .class("outcome-tally")
          .attr("role", "status")
          .children(
            h.span.id("schedule-tally").children(tallyText(shown)),
            report !== undefined &&
              h.span
                .class("verdict-count", report.incidents > 0 && "is-incident")
                .id("incident-badge")
                .children(`${report.incidents} failed`)
          )
      ),
      failure !== null &&
        h.div
          .class("monitor-message", "error")
          .children(
            h.strong.children(failure.line === null ? "Run failed" : `Run failed on line ${failure.line}`),
            h.p.children(failure.message),
            h.button
              .class("key")
              .attr("type", "button")
              .on("click", AppMessage.RequestedResetEditor())
              .children("Reset")
          ),
      report === undefined &&
        failure === null &&
        h.div.class("monitor-message").attr("role", "status").children("Exploring interleavings…"),
      report !== undefined && monitorGrid(h, report, playback, shown),
      report?.truncated === true &&
        h.p.class("limit-note").children(`Stopped at ${report.maxBranches} branches. More outcomes may exist.`),
      report?.capped === true &&
        h.p.class("limit-note").children("Some traces reached the step limit. Capped runs are listed separately.")
    )
}
