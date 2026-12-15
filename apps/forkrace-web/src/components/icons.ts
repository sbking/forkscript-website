import type { Html } from "@effect/ui/html"

const paths = {
  sound: "M3 9h4l5-4v14l-5-4H3z M16 8a6 6 0 0 1 0 8 M19 5a10 10 0 0 1 0 14",
  muted: "M3 9h4l5-4v14l-5-4H3z M16 9l6 6m0-6-6 6",
  engine: "M5 5h14v14H5z M9 9h6v6H9z M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3",
  compare: "M3 5h7v14H3z M14 5h7v14h-7z",
  edit: "M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1z M14 6l4 4M13 20h8",
  code: "m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16",
  card: "M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2z M2 10h20M6 15h3",
  bus: "M2 8h4l2-5 4 10 3-5h7M2 18h9l2-3 3 6 2-3h4",
  outcome: "M3 4h18v13H3zM8 21h8M12 17v4",
  check: "m4 12 5 5L20 6",
  cross: "m6 6 12 12M18 6 6 18",
  start: "M5 5v14M18 5 8 12l10 7z",
  end: "M19 5v14M6 5l10 7-10 7z",
  play: "M6 4v16l14-8z",
  pause: "M6 5h3v14H6z M15 5h3v14h-3z",
  jump: "M3 18v-5q0-4 4-4h13m-5-5 5 5-5 5",
  search: "M17 10a7 7 0 1 0 0 .1M15 15l6 6",
  arrow: "M5 12h14m-5-5 5 5-5 5",
  up: "M12 20V4m-6 6 6-6 6 6",
  info: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-9v.5",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
} as const

export type Glyph = keyof typeof paths

export const Icon = <M>(h: Html.H<M>, name: Glyph) =>
  h.svg
    .class("icon", `icon-${name}`)
    .attrs({
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.8",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })
    .children(h.path.attr("d", paths[name]))

export const BrandMark = <M>(h: Html.H<M>) =>
  h.svg
    .class("brand-mark")
    .attrs({
      viewBox: "0 0 42 32",
      fill: "none",
      "aria-hidden": "true",
      "stroke-width": "3.5",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    })
    .children(
      h.path.class("mark-a").attr("d", "M4 9h10l14 14h10"),
      h.path.class("mark-b").attr("d", "M4 23h10l4-4m6-6 4-4h10"),
      h.circle.class("mark-a").attrs({ cx: "5", cy: "9", r: "3.25" }),
      h.circle.class("mark-b").attrs({ cx: "5", cy: "23", r: "3.25" }),
      h.circle.class("mark-a").attrs({ cx: "37", cy: "23", r: "3.25" }),
      h.circle.class("mark-b").attrs({ cx: "37", cy: "9", r: "3.25" })
    )
