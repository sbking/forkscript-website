import type { H } from "./desk-facts.ts"

const label = (h: H, x: number, y: number, text: string, ink: string) =>
  h.g
    .class("fork-label")
    .children(
      h.rect.attrs({ x: String(x - 40), y: String(y - 11), width: "80", height: "22", fill: "#ffffff", rx: "2" }),
      h.svgText.attrs({ x: String(x), y: String(y), dy: "0.34em", fill: ink, "text-anchor": "middle" }).children(text)
    )

export const ForkDiagram = (h: H, runs: number, split: boolean) =>
  h.svg
    .class("fork-diagram")
    .attrs({
      viewBox: "0 0 200 128",
      role: "img",
      "aria-label": `Intake ${runs}× · Branch A · Branch B`,
      "data-diverged": split ? "true" : "false",
    })
    .children(
      h.path.class("fork-trunk").attrs({ d: "M100 35V55", stroke: "currentColor", fill: "none", "stroke-width": "2" }),
      h.path
        .class("fork-a")
        .attrs({ d: "M100 55H58Q46 55 46 67V86", stroke: "var(--cobalt)", fill: "none", "stroke-width": "2.2" }),
      h.path
        .class("fork-b")
        .attrs({ d: "M100 55H142Q154 55 154 67V86", stroke: "var(--spruce)", fill: "none", "stroke-width": "2.2" }),
      h.circle.attrs({ cx: "100", cy: "35", r: "3.5", fill: "var(--ink)" }),
      h.rect.attrs({
        x: "95",
        y: "50",
        width: "10",
        height: "10",
        rx: "1",
        transform: "rotate(45 100 55)",
        fill: "var(--paper)",
        stroke: "var(--ink)",
        "stroke-width": "1.8",
      }),
      h.circle.attrs({
        cx: "46",
        cy: "86",
        r: "5",
        stroke: "var(--cobalt)",
        "stroke-width": "2",
        fill: split ? "var(--cobalt)" : "var(--paper)",
      }),
      h.circle.attrs({
        cx: "154",
        cy: "86",
        r: "5",
        stroke: "var(--spruce)",
        "stroke-width": "2",
        fill: split ? "var(--spruce)" : "var(--paper)",
      }),
      label(h, 100, 12, `Intake ${runs}×`, "var(--ink)"),
      label(h, 46, 113, "Branch A", "var(--cobalt)"),
      label(h, 154, 113, "Branch B", "var(--spruce)")
    )
