import { pad2, scheduleKeyOf } from "#domain/playback"
import type { Playback } from "#domain/playback"

import { AppMessage } from "../app-message.ts"
import { laneClass, laneTag } from "./view.ts"
import type { H } from "./view.ts"

export const SchedulePills = (h: H, playback: Playback) => {
  const { schedules } = playback.camera

  return h.div
    .class("schedules")
    .attrs({ role: "group", "aria-label": "Timings for this outcome" })
    .children(
      h.span.class("timing-caption").children(schedules.length === 1 ? "Timing" : "Timings"),
      h.div.class("schedule-pills").children(
        schedules.map((run, index) => {
          const scheduleKey = scheduleKeyOf(run)
          const responses = run.trace.filter((step) => step.kind === "response")
          const sequence = responses.map((step) => laneTag(step.lane)).join(" → ")
          const name = `Timing ${pad2(index + 1)}`
          const label = sequence === "" ? name : `${name} · ${sequence}`

          return h.button
            .key(scheduleKey)
            .class("schedule-pill")
            .attrs({
              type: "button",
              "data-schedule-key": scheduleKey,
              "aria-pressed": scheduleKey === playback.scheduleKey ? "true" : "false",
              "aria-label": label,
              title: label,
            })
            .on("click", AppMessage.SelectedSchedule({ scheduleKey }))
            .children(
              h.span.children(pad2(index + 1)),
              h.span
                .class("response-order")
                .attr("aria-hidden", "true")
                .children(
                  responses.slice(0, 6).map((event) => h.span.key(`answer-${event.call}`).class(laneClass(event.lane)))
                )
            )
        })
      )
    )
}
