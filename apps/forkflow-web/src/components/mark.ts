import type { Html } from "@effect/ui/html"

export const ForkFlowMark = <M>(h: Html.H<M>) =>
  h.svg
    .class("mark")
    .attrs({ viewBox: "0 0 36 40", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M2 1.5H25L34 10.5V38.5H2ZM25 1.5V10.5H34",
        fill: "var(--paper)",
        stroke: "currentColor",
        "stroke-width": "1.65",
        "stroke-linejoin": "round",
      }),
      h.path.attrs({
        d: "M8 8H17M8 12H13M10 30H13Q17 30 17 26V21Q17 17 21 17H26M17 23Q17 27 21 27H26",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.75",
        "stroke-linecap": "round",
      }),
      h.circle.attrs({ cx: "9", cy: "30", r: "2.5", fill: "currentColor" }),
      h.rect.attrs({ x: "23.5", y: "14.5", width: "5.5", height: "5.5", rx: "1", fill: "var(--cobalt)" }),
      h.circle.attrs({ cx: "26.25", cy: "27", r: "3", fill: "var(--spruce)" })
    )
