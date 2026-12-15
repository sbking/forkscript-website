import type { Html } from "@effect/ui/html"

const strokes = {
  back: "M19 12H5m6-6-6 6 6 6",
  down: "m6 9 6 6 6-6",
  replay: "M5 7a9 9 0 1 1-1.5 8M5 3v5h5",
  code: "m7 7-5 5 5 5M17 7l5 5-5 5M14 4l-4 16",
  sound: "M3 9h4l5-4v14l-5-4H3zM16 8c2 2 2 6 0 8M19 5c4 4 4 10 0 14",
  muted: "M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6",
  wave: "M2 12h4l3-8 5 16 3-8h5",
  tree: "M12 7v4M5 15v-4h14v4M9 2h6v5H9zM2 15h6v6H2zM16 15h6v6h-6z",
  prev: "M6 5v14m12-13L8 12l10 6z",
  next: "M18 5v14M6 6l10 6-10 6z",
  play: "M6 4l13 8-13 8z",
  pause: "M8 5v14m8-14v14",
  copy: "M9 9h11v12H9zM15 6V3H4v12h2",
  violation: "M12 3 2 20h20zM12 9v5m0 3v.1",
  pass: "m5 12 4 4 10-10",
  verified: "M12 2 4 5v6c0 5 3 8 8 11 5-3 8-6 8-11V5zM8 12l3 3 5-6",
  close: "M6 6l12 12M18 6 6 18",
  state: "m12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5",
  frames: "M4 4h16v6H4zM4 14h16v6H4zM7 7h1m-1 10h1",
  fit: "M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5",
  arrow: "M3 12h17m-6-6 6 6-6 6",
  branch: "M5 5v14M5 12h4c6 0 3-7 8-7h2m-10 7c6 0 3 7 8 7h2",
  more: "M5 12h14m-7-7v14",
}

export const glyph = <M>(h: Html.H<M>, name: keyof typeof strokes, size = 16) =>
  h.svg
    .class("glyph", `icon-${name}`)
    .attrs({
      viewBox: "0 0 24 24",
      width: String(size),
      height: String(size),
      "aria-hidden": "true",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.8",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    })
    .children(h.path.attr("d", strokes[name]))

export const crest = <M>(h: Html.H<M>) =>
  h.svg
    .class("crest")
    .attrs({ viewBox: "0 0 30 28", width: "28", height: "26", fill: "none", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M2 14h4c5 0 6-9 11-9h9M6 14c5 0 6 9 11 9h9",
        stroke: "currentColor",
        "stroke-width": "2.2",
        "stroke-linecap": "round",
      }),
      h.circle.attrs({ cx: "25", cy: "5", r: "3", fill: "var(--blue)" }),
      h.circle.attrs({ cx: "25", cy: "23", r: "3", fill: "var(--fault)" }),
      h.circle.attrs({ cx: "5", cy: "14", r: "3", fill: "currentColor" })
    )
