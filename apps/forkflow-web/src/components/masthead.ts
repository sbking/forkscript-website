import { ToggleGroup } from "@effect/ui-kit"
import { Predicate } from "effect"

import type { FlowMode } from "#domain/flow"

import { AppMessage } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"
import { DemosLink } from "./demos-link.ts"
import { modeLabels, modes } from "./desk-facts.ts"
import type { H } from "./desk-facts.ts"
import { GuideDialog } from "./guide-dialog.ts"
import { ForkFlowMark } from "./mark.ts"

export const Brand = (h: H) =>
  h.div
    .class("brand")
    .children(
      ForkFlowMark(h),
      h.div
        .class("brand-text")
        .children(
          h.span.class("wordmark").children("ForkFlow"),
          h.span.class("brand-sub").children("Resumable TypeScript workflows")
        )
    )

const modeKey = { run: "R", split: "F", audit: "V" } as const

const modeIcons: Record<FlowMode, string> = {
  run: "M5 3L15 9L5 15Z",
  split: "M4 15V11Q4 8 8 8H11Q14 8 14 5V3M4 12V3M1 6L4 3L7 6M11 6L14 3L17 6",
  audit: "M9 2L15 4V9Q15 13 9 16Q3 13 3 9V4ZM6 9L8 11L12 7",
}

export const ModeGroup = (h: H, model: AppModel) =>
  ToggleGroup(h, {
    key: "mode",
    props: {
      value: Predicate.isTagged(model.route, "Flow") ? [model.mode] : [],
      items: modes.map((value) => ({ value })),
    },
    onEmit: ({ value }) => AppMessage.ToggledModeGroup({ value }),
    view: (toggleGroup) =>
      toggleGroup.root(h.div.class("seg", "mode-seg").attr("aria-label", "Mode")).children(
        modes.map((mode) =>
          toggleGroup
            .item({
              element: h.button.key(mode).attrs({
                "data-mode": mode,
                "aria-keyshortcuts": modeKey[mode],
                title: `${modeLabels[mode]} (${modeKey[mode]})`,
              }),
              value: mode,
            })
            .children(
              h.svg.attrs({ viewBox: "0 0 18 18", "aria-hidden": "true" }).children(
                h.path.attrs({
                  d: modeIcons[mode],
                  fill: mode === "run" ? "currentColor" : "none",
                  stroke: "currentColor",
                  "stroke-width": "1.5",
                  "stroke-linecap": "round",
                  "stroke-linejoin": "round",
                })
              ),
              modeLabels[mode]
            )
        )
      ),
  })

export const Utilities = (h: H, model: AppModel) =>
  h.div.class("masthead-right").children(
    h.button
      .class("tool", "sound-toggle")
      .attrs({
        id: "sound-toggle",
        type: "button",
        "aria-pressed": model.muted ? "false" : "true",
        "aria-keyshortcuts": "M",
        title: model.muted ? "Turn sound on (M)" : "Mute sound (M)",
      })
      .on("click", AppMessage.ToggledSound())
      .children(
        h.svg
          .attrs({ viewBox: "0 0 20 20", "aria-hidden": "true" })
          .children(
            h.path.attrs({ d: "M2 7H5L10 3V17L5 13H2Z" }),
            h.path.attrs({ d: model.muted ? "M13 7L18 13M18 7L13 13" : "M13 6Q17 10 13 14M16 3Q22 10 16 17" })
          ),
        model.muted ? "Muted" : "Sound"
      ),
    GuideDialog(h, model),
    DemosLink(h, AppMessage.ClickedDemosLink())
  )
