import { Switch, ToggleGroup } from "@effect/ui-kit"
import type { Html } from "@effect/ui/html"

import { captionOf, lastStep, stepView } from "#domain/replay"
import type { StepView } from "#domain/replay"
import type { SolveReport } from "#domain/solve"

import { SheetWorkspaceMessage } from "../sheet-workspace-message.ts"
import type { PlaybackSpeed } from "../sheet-workspace-message.ts"
import type { SheetWorkspaceModel } from "../sheet-workspace-state.ts"

type WorkspaceMessage = typeof SheetWorkspaceMessage.Type

type H = Html.H<WorkspaceMessage>

type Speed = typeof PlaybackSpeed.Type

const speeds: readonly Speed[] = ["1x", "2x"]

const tickPriority = { decide: 1, rewind: 2, fail: 3 } as const

const ReplayTicks = (h: H, report: SolveReport) => {
  const last = Math.max(1, lastStep(report))
  const intervals = Math.min(95, last)
  const bins: (keyof typeof tickPriority | undefined)[] = []

  for (const [index, { k }] of report.events.entries()) {
    if (k !== "fail" && k !== "rewind" && k !== "decide") {
      continue
    }

    const bin = Math.round((index / last) * intervals)
    const prior = bins[bin]

    if (prior === undefined || tickPriority[k] > tickPriority[prior]) {
      bins[bin] = k
    }
  }

  const ticks = { decide: "", rewind: "", fail: "" }

  for (const [bin, kind] of bins.entries()) {
    if (kind !== undefined) {
      const x = ((bin / intervals) * 1000).toFixed(1)
      ticks[kind] += `M${x},${16 - tickPriority[kind] * 5}V16`
    }
  }

  return h.svg
    .class("replay-ticks")
    .attrs({ viewBox: "0 0 1000 18", preserveAspectRatio: "none", "aria-hidden": "true" })
    .children(
      h.path.attrs({ d: "M0,16H1000", stroke: "#354F6E" }),
      h.path.attrs({ d: ticks.decide, stroke: "#354F6E" }),
      h.path.attrs({ d: ticks.rewind, stroke: "#945322" }),
      h.path.attrs({ d: ticks.fail, stroke: "#C2351A" })
    )
}

const ViewSwitch = (
  h: H,
  id: string,
  label: string,
  checked: boolean,
  toMessage: (checked: boolean) => WorkspaceMessage
) =>
  Switch(h, {
    props: { checked },
    onToggle: (toggle) => toMessage(toggle.checked),
    view: (parts) =>
      h.label
        .class("switch")
        .attr("id", `${id}-wrap`)
        .children(
          parts.root(h.button.class("switch-track").id(id)).children(parts.thumb(h.span.class("switch-thumb"))),
          h.span.children(label)
        ),
  })

const ReplayCaption = (h: H, view: StepView, report: SolveReport, playing: boolean, hasError: boolean) =>
  h.p
    .class(
      "replay-caption",
      (hasError || view.event?.k === "fail" || view.event?.k === "rewind") && "is-conflict",
      !hasError && view.event?.k === "solved" && "is-solved",
      view.event?.k === "exhausted" && "is-unsat"
    )
    .attrs({
      id: "step-caption",
      "aria-live": playing ? "off" : "polite",
      "data-event": view.event?.k ?? "none",
    })
    .children(hasError ? "Run failed — showing previous plate. Fix and Run Code, or Reset." : captionOf(report, view))

export const ReplayBar = (h: H, model: SheetWorkspaceModel, report: SolveReport, hasError: boolean) => {
  const last = lastStep(report)
  const current = model.step ?? last
  const view = stepView(report, current)
  const percent = last <= 0 ? 100 : (current / last) * 100
  const atEnd = current >= last

  return h.section
    .class("replay")
    .attrs({ id: "replay", "aria-label": "Search replay", "data-playing": model.playing ? "true" : "false" })
    .children(
      h.div.class("replay-row").children(
        h.button
          .class("btn", "watch")
          .attrs({ type: "button", id: "play", "aria-pressed": model.playing ? "true" : "false" })
          .disabled(last <= 0)
          .on("click", SheetWorkspaceMessage.ClickedTogglePlay())
          .children(model.playing ? "❚❚ Pause" : "▶ Watch Replay"),
        h.div
          .class("transport")
          .attrs({ role: "group", "aria-label": "Step through the replay" })
          .children(
            h.button
              .class("tbtn")
              .attrs({ type: "button", id: "step-prev", "aria-label": "Step back" })
              .disabled(current <= 0)
              .on("click", SheetWorkspaceMessage.ClickedPreviousStep())
              .children("‹"),
            h.button
              .class("tbtn")
              .attrs({ type: "button", id: "step-next", "aria-label": "Step forward" })
              .disabled(atEnd)
              .on("click", SheetWorkspaceMessage.ClickedNextStep())
              .children("›"),
            h.button
              .class("tbtn")
              .attrs({ type: "button", id: "step-final", "aria-label": "Jump to the final step" })
              .disabled(atEnd)
              .on("click", SheetWorkspaceMessage.ClickedFinalStep())
              .children("Final")
          ),
        ToggleGroup(h, {
          key: "speed",
          props: { value: [model.speed], items: speeds.map((value) => ({ value })) },
          onEmit: ({ value }) => SheetWorkspaceMessage.ToggledSpeedGroup({ value }),
          view: (toggleGroup) =>
            toggleGroup
              .root(h.div.class("seg").attrs({ id: "speed", "aria-label": "Replay speed" }))
              .children(
                speeds.map((speed) =>
                  toggleGroup
                    .item({ element: h.button.key(speed).attr("data-speed", speed), value: speed })
                    .children(speed === "1x" ? "1×" : "2×")
                )
              ),
        }),
        h.span.class("grow"),
        h.div.class("replay-toggles").children(
          ViewSwitch(h, "heatmap", "Conflict Heat", model.heatmap, (checked) =>
            SheetWorkspaceMessage.ToggledHeatmapSwitch({ checked })
          ),
          ViewSwitch(h, "ghosts", "Rejected Ghosts", model.ghosts, (checked) =>
            SheetWorkspaceMessage.ToggledGhostsSwitch({ checked })
          )
        )
      ),

      h.div.class("replay-track").children(
        h.input
          .class("scrubber")
          .attrs({
            id: "scrubber",
            type: "range",
            min: "0",
            max: String(last),
            step: "1",
            "aria-label": "Search step",
            "aria-valuetext": `Step ${current + 1} of ${report.events.length}`,
          })
          .disabled(last <= 0)
          .value(String(current))
          .on("input", ({ value }) => SheetWorkspaceMessage.ScrubbedReplay({ index: Math.trunc(Number(value)) || 0 })),
        h.div
          .class("replay-rail")
          .attr("aria-hidden", "true")
          .children(ReplayTicks(h, report), h.span.class("playhead").style({ left: `${percent.toFixed(2)}%` }))
      ),

      h.div.class("replay-meta", "mono").children(
        h.span
          .class("replay-pos")
          .children(
            h.span.id("step-pos").children(`Step ${current + 1} / ${report.events.length}`),
            !atEnd && h.span.id("step-rewinds").children(`${view.rewinds} / ${report.backtracks} rewinds`)
          ),
        h.span
          .class("tick-key")
          .attr("aria-hidden", "true")
          .children(
            h.span.class("tick-key-item").children(h.span.class("tick-mark", "is-conflict"), "conflict"),
            h.span.class("tick-key-item").children(h.span.class("tick-mark", "is-rewind"), "rewind")
          )
      ),
      ReplayCaption(h, view, report, model.playing, hasError)
    )
}
