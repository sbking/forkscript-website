import type { Html } from "@effect/ui/html"

/**
 * ForkFlow's mark: a ledger column that forks into two ruled branches, drawn in `currentColor` with the cobalt and
 * emerald scenario inks on the branch tips.
 */
export const ForkFlowMark = <M>(h: Html.H<M>) =>
  h.svg
    .class("mark")
    .attrs({ viewBox: "0 0 40 40", "aria-hidden": "true" })
    .children(
      h.rect.attrs({
        x: "1",
        y: "1",
        width: "38",
        height: "38",
        rx: "3",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.5",
      }),
      h.path.attrs({
        d: "M8 10h10M8 15h10M8 20h10",
        stroke: "currentColor",
        "stroke-width": "1.2",
        fill: "none",
        opacity: "0.45",
      }),
      h.path.attrs({
        d: "M20 33V21M20 21C20 15 13 15 13 8M20 21C20 15 27 15 27 8",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2.2",
        "stroke-linecap": "round",
      }),
      h.circle.attrs({ cx: "13", cy: "7.5", r: "2.6", fill: "var(--cobalt)" }),
      h.circle.attrs({ cx: "27", cy: "7.5", r: "2.6", fill: "var(--emerald)" }),
      h.circle.attrs({ cx: "20", cy: "33", r: "2", fill: "currentColor" })
    )
