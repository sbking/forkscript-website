/**
 * ForkDeck's engraved line art: the card illustrations, the fork crest, the astrolabe watermark, and the relic and
 * status glyphs. Every piece is plain SVG paths drawn in `currentColor`, so CSS sets the ink.
 */
import type { Html } from "@effect/ui/html"

import type { CardId, RelicId } from "#domain/Turn"

/** One stroke of an engraving. `ink` fills solid, `wash` fills with the card's tint, the rest is line only. */
interface Stroke {
  readonly d: string
  readonly fill?: "ink" | "wash"
  readonly weight?: number
}

/** Strokes under one transform. */
interface Layer {
  readonly transform?: string
  readonly strokes: ReadonlyArray<Stroke>
}

const circle = (cx: number, cy: number, r: number) =>
  `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`
const ellipse = (cx: number, cy: number, rx: number, ry: number) =>
  `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0`
const round = (value: number) => Math.round(value * 100) / 100
const polar = (cx: number, cy: number, r: number, degrees: number) => {
  const radians = (degrees * Math.PI) / 180
  return `${round(cx + r * Math.cos(radians))} ${round(cy + r * Math.sin(radians))}`
}

/** The radiant halo behind every illustration: alternating rays and a dotted ring. */
const halo: Layer = {
  strokes: [
    {
      d: Array.from(
        { length: 36 },
        (_, index) => `M${polar(50, 50, 33, index * 10)}L${polar(50, 50, index % 2 === 0 ? 47 : 41, index * 10)}`
      ).join(""),
      weight: 0.55,
    },
    { d: circle(50, 50, 30.5), weight: 0.5 },
  ],
}

const sword = (transform: string, scale = 1): Layer => ({
  transform: `${transform} translate(50 50) scale(${scale}) translate(-50 -50)`,
  strokes: [
    { d: "M50 8L55 17V61H45V17Z", fill: "wash", weight: 1.5 },
    { d: "M50 17V57", weight: 0.8 },
    { d: "M34 61H66M34 61c-3 0-4 4-1 5M66 61c3 0 4 4 1 5", weight: 2 },
    { d: "M47.5 62.5h5V80h-5Z", fill: "ink", weight: 1 },
    { d: "M47.5 66.5h5M47.5 70.5h5M47.5 74.5h5", weight: 0.6 },
    { d: circle(50, 84, 4), fill: "wash", weight: 1.4 },
  ],
})

const gearOutline = (cx: number, cy: number, outer: number, inner: number, teeth: number): string => {
  const points: Array<string> = []
  const step = 360 / teeth
  for (let index = 0; index < teeth; index++) {
    const start = index * step
    points.push(polar(cx, cy, inner, start), polar(cx, cy, outer, start + step * 0.15))
    points.push(polar(cx, cy, outer, start + step * 0.45), polar(cx, cy, inner, start + step * 0.6))
  }
  return `M${points.join("L")}Z`
}

const thorns = (cx: number, cy: number, from: number, to: number, count: number): string =>
  Array.from({ length: count }, (_, index) => {
    const angle = index * (360 / count) + 360 / count / 2
    return `M${polar(cx, cy, from, angle - 4)}L${polar(cx, cy, to, angle)}L${polar(cx, cy, from, angle + 4)}`
  }).join("")

/** Each card's engraving, over the halo. */
const cardLayers: { readonly [K in CardId]: ReadonlyArray<Layer> } = {
  strike: [sword("rotate(38 50 50)")],
  "twin-slash": [sword("rotate(-32 50 50)", 0.86), sword("rotate(32 50 50)", 0.86)],
  bash: [
    {
      transform: "rotate(-24 50 50)",
      strokes: [
        { d: "M48 46h4v42h-4Z", fill: "wash", weight: 1.3 },
        { d: "M48 76h4M48 80h4M48 84h4", weight: 0.6 },
        { d: circle(50, 32, 13), fill: "wash", weight: 1.6 },
        { d: circle(50, 32, 6), weight: 0.9 },
        {
          d: Array.from(
            { length: 8 },
            (_, index) =>
              `M${polar(50, 32, 13, index * 45 - 6)}L${polar(50, 32, 20, index * 45)}L${polar(50, 32, 13, index * 45 + 6)}`
          ).join(""),
          weight: 1.2,
        },
      ],
    },
  ],
  "heavy-blade": [
    {
      transform: "rotate(-22 50 50)",
      strokes: [
        { d: "M50 4L59 15V62H41V15Z", fill: "wash", weight: 1.6 },
        { d: "M50 14V58M46 18V56M54 18V56", weight: 0.6 },
        { d: "M30 62H70l-3 5H33Z", fill: "ink", weight: 1 },
        { d: "M47 67h6v18h-6Z", weight: 1.3 },
        { d: circle(50, 89, 4.5), fill: "wash", weight: 1.3 },
      ],
    },
  ],
  "arc-coil": [
    {
      strokes: [
        { d: "M38 88h24l-3-6H41Z", fill: "ink", weight: 1 },
        { d: "M46 82V44h8v38", weight: 1.2 },
        {
          d: [46, 52, 58, 64, 70, 76].map((y) => ellipse(50, y, 12, 3)).join(""),
          weight: 1.1,
        },
        { d: circle(50, 34, 8), fill: "wash", weight: 1.5 },
        { d: "M57 29l9-7-2 6 9-8M43 29l-9-7 2 6-9-8M50 26V16l-3 3 3-11", weight: 1.3 },
      ],
    },
  ],
  "quick-dagger": [
    {
      transform: "rotate(28 50 50)",
      strokes: [
        { d: "M50 16L55 26L54 58H46L45 26Z", fill: "wash", weight: 1.5 },
        { d: "M50 24V54", weight: 0.7 },
        { d: "M38 58H62l-2 4H40Z", fill: "ink", weight: 1 },
        { d: "M47.5 62h5v14h-5Z", weight: 1.2 },
        { d: circle(50, 79, 3.2), fill: "ink", weight: 1 },
      ],
    },
  ],
  aegis: [
    {
      strokes: [
        { d: "M50 13L78 23V47C78 67 65 80 50 88C35 80 22 67 22 47V23Z", fill: "wash", weight: 1.8 },
        { d: "M50 19L72 27V47C72 63 62 74 50 81C38 74 28 63 28 47V27Z", weight: 0.8 },
        { d: "M50 20V80M29 45H71", weight: 0.7 },
        { d: circle(50, 45, 7), fill: "ink", weight: 1 },
        { d: circle(50, 45, 11), weight: 0.8 },
      ],
    },
  ],
  "venom-flask": [
    {
      strokes: [
        { d: "M43 10h14v5H43Z", fill: "ink", weight: 1 },
        { d: "M45 15h10v16", weight: 1.4 },
        { d: "M45 15v16C31 38 26 49 26 61C26 77 37 87 50 87C63 87 74 77 74 61C74 49 69 38 55 31", weight: 1.7 },
        { d: "M29 61C38 56 47 66 56 60S68 57 71 60C71 75 62 83 50 83S29 75 29 61Z", fill: "wash", weight: 1 },
        { d: `${circle(42, 70, 2.4)}${circle(55, 74, 1.8)}${circle(61, 66, 1.4)}`, weight: 0.9 },
        { d: "M33 45c2-4 5-7 9-9", weight: 0.7 },
      ],
    },
  ],
  catalyst: [
    {
      strokes: [
        { d: `${circle(38, 62, 19)}`, fill: "wash", weight: 1.7 },
        { d: "M33 43V30h10v13", weight: 1.4 },
        { d: "M40 30C50 16 66 18 80 36", weight: 1.6 },
        { d: "M43 34C52 24 64 25 76 39", weight: 0.8 },
        { d: "M80 40c-2 3-3 5-3 7a3 3 0 0 0 6 0c0-2-1-4-3-7Z", fill: "ink", weight: 1 },
        { d: "M24 66C30 61 40 70 52 64", weight: 0.8 },
        { d: `${circle(33, 70, 2)}${circle(42, 74, 1.4)}`, weight: 0.8 },
        { d: "M70 86h20l-3-12H73Z", weight: 1.2 },
      ],
    },
  ],
  scales: [
    {
      strokes: [
        { d: "M50 18V82M38 86H62l-4-4H42Z", weight: 1.6 },
        { d: circle(50, 15, 3), fill: "ink", weight: 1 },
        { d: "M22 33L78 27", weight: 1.8 },
        { d: "M22 33L13 55M22 33L31 55M78 27L69 49M78 27L87 49", weight: 0.9 },
        { d: "M11 55Q22 66 33 55Z", fill: "wash", weight: 1.4 },
        { d: "M67 49Q78 60 89 49Z", fill: "wash", weight: 1.4 },
      ],
    },
  ],
  hourglass: [
    {
      strokes: [
        { d: "M28 12H72M28 88H72", weight: 2.4 },
        { d: "M31 12V88M69 12V88", weight: 1.1 },
        { d: "M37 16C37 37 50 43 50 50C50 57 37 63 37 84M63 16C63 37 50 43 50 50C50 57 63 63 63 84", weight: 1.6 },
        { d: "M41 27C44 37 50 40 50 44C50 40 56 37 59 27Z", fill: "wash", weight: 0.8 },
        { d: "M50 50V74", weight: 0.6 },
        { d: "M40 82Q50 68 60 82Z", fill: "wash", weight: 1 },
      ],
    },
  ],
  "cogwork-fury": [
    {
      strokes: [
        { d: gearOutline(50, 50, 24, 18, 10), fill: "wash", weight: 1.5 },
        { d: thorns(50, 50, 25, 35, 10), weight: 1.2 },
        { d: circle(50, 50, 8), fill: "ink", weight: 1 },
        { d: circle(50, 50, 13), weight: 0.7 },
      ],
    },
  ],
  hex: [
    {
      strokes: [
        { d: "M18 80L82 30M18 30L82 80", weight: 2 },
        { d: `${circle(16, 81, 3)}${circle(84, 29, 3)}${circle(16, 29, 3)}${circle(84, 81, 3)}`, weight: 1.2 },
        {
          d: "M30 45C30 27 40 17 50 17C60 17 70 27 70 45C70 55 66 59 64 61V70H36V61C34 59 30 55 30 45Z",
          fill: "wash",
          weight: 1.7,
        },
        { d: `${ellipse(41, 45, 5, 6)}${ellipse(59, 45, 5, 6)}`, fill: "ink", weight: 1 },
        { d: "M50 52L47 58H53Z", fill: "ink", weight: 0.8 },
        { d: "M42 64V70M46 64V70M50 64V70M54 64V70M58 64V70", weight: 0.8 },
      ],
    },
  ],
}

const drawLayers = <M>(h: Html.H<M>, layers: ReadonlyArray<Layer>) =>
  layers.map((layer, index) =>
    h.g
      .key(`layer-${index}`)
      .attrs({ transform: layer.transform })
      .children(
        layer.strokes.map((stroke, strokeIndex) =>
          h.path.key(`stroke-${strokeIndex}`).attrs({
            d: stroke.d,
            fill: stroke.fill === "ink" ? "currentColor" : stroke.fill === "wash" ? "var(--art-wash)" : "none",
            stroke: "currentColor",
            "stroke-width": String(stroke.weight ?? 1.4),
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          })
        )
      )
  )

/** A card's engraving, in a 100×100 box. */
export const CardArt = <M>(h: Html.H<M>, card: CardId) =>
  h.svg
    .class("card-art")
    .attrs({ viewBox: "0 0 100 100", "aria-hidden": "true", "data-art": card })
    .children(drawLayers(h, [halo, ...cardLayers[card]]))

/** The fork crest beside the wordmark. */
export const ForkCrest = <M>(h: Html.H<M>) =>
  h.svg
    .class("crest")
    .attrs({ viewBox: "0 0 32 40", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M16 38V18M16 18C16 12 7 12 7 4M16 18C16 12 25 12 25 4M16 18V3M11 30h10",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2.2",
        "stroke-linecap": "round",
      }),
      h.path.attrs({ d: `${circle(7, 3.5, 2.2)}${circle(16, 2.5, 2.2)}${circle(25, 3.5, 2.2)}`, fill: "currentColor" })
    )

/** The engraved astrolabe behind the arena: rings, ticks, a compass rose and a constellation. */
export const Astrolabe = <M>(h: Html.H<M>) =>
  h.svg
    .class("astrolabe")
    .attrs({ viewBox: "0 0 600 600", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: [290, 262, 200, 132, 58].map((r) => circle(300, 300, r)).join(""),
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.2",
      }),
      h.path.attrs({
        d: Array.from(
          { length: 120 },
          (_, index) =>
            `M${polar(300, 300, 262, index * 3)}L${polar(300, 300, index % 10 === 0 ? 240 : index % 5 === 0 ? 248 : 254, index * 3)}`
        ).join(""),
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1",
      }),
      h.path.attrs({
        d: Array.from({ length: 8 }, (_, index) => {
          const angle = index * 45 - 90
          const long = index % 2 === 0 ? 250 : 150
          return `M300 300L${polar(300, 300, 22, angle - 22.5)}L${polar(300, 300, long, angle)}L${polar(
            300,
            300,
            22,
            angle + 22.5
          )}Z`
        }).join(""),
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.2",
      }),
      h.path.attrs({
        d: "M160 190L214 160L262 186L318 150L372 172M372 172L420 140M262 186L250 240",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1",
        "stroke-dasharray": "3 5",
      }),
      h.path.attrs({
        d: [
          [160, 190],
          [214, 160],
          [262, 186],
          [318, 150],
          [372, 172],
          [420, 140],
          [250, 240],
        ]
          .map(([x, y]) => circle(x!, y!, 3.5))
          .join(""),
        fill: "currentColor",
      }),
      h.path.attrs({
        d: `M${polar(300, 300, 200, 200)}A200 200 0 0 1 ${polar(300, 300, 200, 340)}M${polar(300, 300, 132, 20)}A132 132 0 0 1 ${polar(
          300,
          300,
          132,
          160
        )}`,
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2",
      })
    )

/** A wax seal: scalloped rim, inner ring, and a mark. */
export const WaxSeal = <M>(h: Html.H<M>, mark: "fork" | "skull" | "check") => {
  const rim =
    Array.from({ length: 16 }, (_, index) => {
      const angle = index * 22.5
      return `${index === 0 ? "M" : "L"}${polar(20, 20, 18.5, angle)}L${polar(20, 20, 16, angle + 11.25)}`
    }).join("") + "Z"
  const marks = {
    fork: "M20 30V20M20 20C20 16 15 16 15 11M20 20C20 16 25 16 25 11M20 20V10",
    skull:
      "M13 19C13 13 16 10 20 10S27 13 27 19C27 22 25 23 25 24V27H15V24C15 23 13 22 13 19ZM17 19h.1M23 19h.1M18 27v-2M20 27v-2M22 27v-2",
    check: "M13 20L18 25L28 14",
  }
  return h.svg
    .class("seal")
    .attrs({ viewBox: "0 0 40 40", "aria-hidden": "true", "data-mark": mark })
    .children(
      h.path.class("seal-rim").attrs({ d: rim }),
      h.path.class("seal-ring").attrs({ d: circle(20, 20, 12.5), fill: "none" }),
      h.path.class("seal-mark").attrs({
        d: marks[mark],
        fill: "none",
        "stroke-width": "2",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      })
    )
}

const relicGlyphs: { readonly [K in RelicId]: string } = {
  "clockwork-shuriken": "M20 6L23 17L34 20L23 23L20 34L17 23L6 20L17 17Z" + circle(20, 20, 3),
  "brass-pendulum": "M12 8H28M20 8L26 27" + circle(26.5, 29, 4.5) + "M11 12A13 13 0 0 0 31 30",
  "venom-chalice": "M11 9H29C29 17 25 22 20 22S11 17 11 9ZM20 22V30M14 33H26M13 13C16 15 24 15 27 13",
  "aegis-brooch": "M20 6L31 11V20C31 27 26 31 20 34C14 31 9 27 9 20V11Z" + circle(20, 19, 4),
}

/** A relic's engraved glyph, for its medallion. */
export const RelicGlyph = <M>(h: Html.H<M>, relic: RelicId) =>
  h.svg
    .class("relic-glyph")
    .attrs({ viewBox: "0 0 40 40", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: relicGlyphs[relic],
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.8",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      })
    )

export type StatusGlyph =
  | "vulnerable"
  | "weak"
  | "poison"
  | "thorns"
  | "artifact"
  | "strength"
  | "frail"
  | "block"
  | "intent"

const statusGlyphs: { readonly [K in StatusGlyph]: string } = {
  vulnerable: "M10 4L16 6V11C16 14 13 16 10 17C7 16 4 14 4 11V6ZM10 5L8 10L11 11L9 16",
  weak: "M5 15L12 8M12 8L13 4L16 3L15 6L12 8M7 9L11 13M14 12L16 16",
  poison: "M10 3C7 8 5 10 5 13A5 5 0 0 0 15 13C15 10 13 8 10 3Z",
  thorns: "M10 2V18M2 10H18M4 4L16 16M16 4L4 16" + circle(10, 10, 3),
  artifact: "M10 2L17 9L10 18L3 9ZM3 9H17M7 9L10 18L13 9L10 2",
  strength: "M10 17V5M5 9L10 4L15 9M6 17H14",
  frail: "M10 3L16 5V10C16 14 13 16 10 17C7 16 4 14 4 10V5ZM4 10H16",
  block: "M10 2L17 5V10C17 14 14 17 10 18C6 17 3 14 3 10V5Z",
  intent: "M3 17L14 6M14 6L13 3L17 2L16 6L14 6M6 12L9 15",
}

/** A status pill's glyph. */
export const StatusIcon = <M>(h: Html.H<M>, glyph: StatusGlyph) =>
  h.svg
    .class("status-glyph")
    .attrs({ viewBox: "0 0 20 20", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: statusGlyphs[glyph],
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.6",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      })
    )
