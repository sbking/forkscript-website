import type { SoundCue } from "./sound-score.ts"

export const roomTaps = [
  [5.2, -0.76],
  [8.1, 0.52],
  [11.7, -0.28],
  [15.6, 0.84],
  [20.3, -0.61],
  [25.7, 0.32],
] as const

export const wetReturn = 10 ** (-18 / 20)

export const hoverCooldown = 0.08

export const stealTime = 0.02

export const polyphony = 24

interface Envelope {
  readonly offset: number
  readonly gain: number
  readonly attack: number
  readonly decay: number
}

interface Grain extends Envelope {
  readonly source: "noise"
  readonly low: number
  readonly high: number
}

interface Mode extends Envelope {
  readonly source: "body"
  readonly from: number
  readonly to: number
  readonly sweep: number
  readonly cutoff: number
}

export type Part = Grain | Mode

const grain = (offset: number, low: number, high: number, decay: number, gain: number, attack = 0.5): Grain => ({
  source: "noise",
  offset,
  low,
  high,
  decay,
  gain,
  attack,
})

const mode = (
  offset: number,
  from: number,
  to: number,
  sweep: number,
  decay: number,
  gain: number,
  cutoff = 2400,
  attack = 1
): Mode => ({ source: "body", offset, from, to, sweep, decay, gain, cutoff, attack })

const riffle = (forward: boolean): Part[] => {
  const offsets = [0, 14, 26, 36, 44, 50]

  return [
    ...offsets.map((offset, index) => {
      const pitch = forward ? index : offsets.length - 1 - index

      return grain(offset, 2600 + pitch * 260, 5200 + pitch * 395, 10, 0.2 + index * 0.022)
    }),
    grain(60, 700, 3200, 16, 0.2),
    mode(60, 240, 95, 24, 80, 0.26),
  ]
}

const detent = (offset: number): Part[] => [
  grain(offset, 2300, 6300, 7, 0.32),
  mode(offset, 680, 280, 15, 43, 0.14),
  mode(offset, 1410, 1355, 17, 28, 0.04),
]

const impact = (heavy: boolean): Part[] => [
  grain(0, 1650, 6100, heavy ? 21 : 13, heavy ? 0.62 : 0.44),
  mode(1, 195, 58, heavy ? 68 : 40, heavy ? 140 : 95, heavy ? 0.53 : 0.34),
  mode(1, 380, 172, 29, heavy ? 86 : 51, heavy ? 0.22 : 0.12),
  grain(3, 230, 1600, heavy ? 78 : 46, heavy ? 0.39 : 0.27),
]

export const patches = {
  "card-hover": [grain(0, 3200, 6800, 14, 0.23), grain(3, 4400, 6600, 10, 0.11)],
  "card-play": [
    grain(0, 2600, 6200, 8, 0.56),
    grain(3, 3400, 6100, 8, 0.21),
    mode(28, 230, 72, 24, 90, 0.33),
    grain(28, 360, 2400, 24, 0.28),
  ],
  "card-draw": [grain(0, 3800, 7500, 11, 0.35), grain(5, 3000, 6500, 56, 0.25, 3)],
  "hit-light": impact(false),
  "hit-heavy": impact(true),
  block: [grain(0, 1800, 4800, 16, 0.36), mode(1, 930, 883, 13, 115, 0.15), mode(1, 2070, 2005, 11, 81, 0.084)],
  buff: [
    grain(0, 520, 2150, 24, 0.18),
    mode(0, 350, 370, 24, 175, 0.15, 2250, 4),
    mode(5, 555, 555, 5, 151, 0.09, 2200, 4),
    mode(2, 1102, 1102, 2, 76, 0.032, 2200, 3),
  ],
  debuff: [grain(0, 700, 3100, 15, 0.29), mode(0, 160, 88, 35, 96, 0.29), mode(2, 314, 155, 24, 60, 0.084)],
  rewind: riffle(false),
  forward: riffle(true),
  "solver-done": [...detent(0), ...detent(42)],
  tick: detent(0),
  deny: [grain(0, 780, 2800, 17, 0.28), mode(1, 227, 113, 17, 55, 0.31), mode(1, 480, 352, 12, 37, 0.065)],
  "end-turn": [
    ...detent(0),
    grain(39, 1100, 4400, 14, 0.38),
    mode(40, 373, 126, 26, 86, 0.22),
    mode(40, 947, 898, 20, 94, 0.082),
  ],
  win: [
    grain(0, 480, 2000, 27, 0.23, 2),
    ...[146.83, 220, 293.66, 329.63, 369.99].map((hz, index) =>
      mode(0, hz, hz, 1, 380 - index * 14, 0.126 - index * 0.012, 2200, 6)
    ),
    mode(1, 588, 588, 1, 110, 0.035, 2200, 5),
  ],
  loss: [
    grain(0, 600, 2500, 24, 0.29),
    mode(1, 140, 95, 29, 111, 0.33),
    mode(1, 475, 278, 23, 56, 0.075),
    grain(133, 450, 2100, 20, 0.29),
    mode(134, 115, 80, 32, 125, 0.31),
    mode(134, 370, 224, 24, 64, 0.065),
  ],
} satisfies Record<SoundCue, Part[]>

export const sequence = (seed: number) => {
  let state = seed

  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296

    return state / 4_294_967_296
  }
}
