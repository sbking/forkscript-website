import { pad2, tickLabel } from "#domain/playback"
import type { Playback } from "#domain/playback"
import type { RaceReport } from "#domain/race"

import { AppMessage } from "../app-message.ts"
import type { Message } from "../app-message.ts"
import { Icon } from "./icons.ts"
import { SchedulePills } from "./schedule-pills.ts"
import { SignalChart } from "./signal-chart.ts"
import type { H } from "./view.ts"

const stepKey = (
  h: H,
  id: string,
  label: string,
  action: Message,
  disabled: boolean,
  icon: "start" | "end" | "play" | "pause" | "+1" | "−1"
) =>
  h.button
    .class("key", "transport-key", id === "step-play" && "play-key")
    .attrs({ id, type: "button", "aria-label": label, title: label })
    .disabled(disabled)
    .on("click", action)
    .children(icon === "+1" || icon === "−1" ? icon : Icon(h, icon))

const transport = (h: H, playback: Playback, playing: boolean) => {
  const { tick, ticks } = playback
  const atStart = tick === 0
  const atEnd = tick === ticks

  return h.div.class("transport").children(
    h.div
      .class("transport-keys")
      .attrs({ role: "group", "aria-label": "Transport" })
      .children(
        stepKey(h, "step-first", "First step", AppMessage.ClickedFirstStep(), atStart, "start"),
        stepKey(h, "step-back", "Previous step", AppMessage.ClickedPreviousStep(), atStart, "−1"),
        playing
          ? stepKey(h, "step-play", "Pause", AppMessage.ClickedPause(), false, "pause")
          : stepKey(h, "step-play", "Play", AppMessage.ClickedPlay(), ticks === 0, "play"),
        stepKey(h, "step-next", "Next step", AppMessage.ClickedNextStep(), atEnd, "+1"),
        stepKey(h, "step-last", "Last step", AppMessage.ClickedLastStep(), atEnd, "end")
      ),
    h.span
      .class("timecode")
      .id("timecode")
      .children(h.strong.children(tickLabel(tick)), ` / ${pad2(ticks)}`),
    h.input
      .class("scrubber")
      .attrs({
        type: "range",
        id: "scrubber",
        min: "0",
        max: String(ticks),
        step: "1",
        "aria-label": "Step through this timing",
        "aria-valuetext": `Step ${tick} of ${ticks}`,
      })
      .style({ "--progress": `${(tick * 100) / Math.max(ticks, 1)}%` })
      .value(String(tick))
      .on("input", ({ value }) => AppMessage.MovedScrubber({ value }))
  )
}

export const PacketBusDeck = (h: H, report: RaceReport, playback: Playback, playing: boolean, safe: boolean) => {
  const { event, tick, fault: collision } = playback
  const fault = event?.kind === "fault"
  const detail = event?.detail ?? `${report.lanes.map((lane) => lane.label).join(" and ")} start together.`

  return h.section
    .class("panel", "bus-panel")
    .attrs({ id: "packet-bus", "aria-label": "Signal Bus" })
    .children(
      h.div.class("panel-head", "bus-head").children(
        h.h2.children(Icon(h, "bus"), "Signal Bus"),
        h.div
          .class("deck-legend")
          .children(
            h.span.class("gate-sample").attr("aria-hidden", "true"),
            "await",
            h.span.class("response-sample").attr("aria-hidden", "true"),
            "resume"
          ),
        collision !== null &&
          tick !== collision.tick &&
          h.button
            .class("key", "jump")
            .attrs({ type: "button", id: "jump-fault" })
            .on("click", AppMessage.ClickedStepColumn({ tick: collision.tick }))
            .children(Icon(h, "jump"), "Jump to collision"),
        SchedulePills(h, playback)
      ),
      SignalChart(h, {
        playback,
        scenario: report.scenario,
        lanes: report.lanes,
        total: playback.ticks,
        offset: 0,
        pinned: false,
        safe,
      }),
      h.div.class("deck-foot").children(
        transport(h, playback, playing),
        h.div
          .class("readout", fault && "fault-readout", safe && "safe-readout")
          .attrs({ role: "status", "aria-live": playing ? "off" : "polite", id: "postmortem" })
          .children(h.strong.children(`${tickLabel(tick)} · ${event?.label ?? "Start"}`), h.span.children(detail))
      )
    )
}
