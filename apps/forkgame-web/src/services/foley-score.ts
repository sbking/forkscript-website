import { Motion } from "#domain/motion"

import type { SoundCue } from "./sound-engine.ts"

interface Fallback {
  readonly knock: (at: number, fromHz: number, toHz: number, decay: number, gain: number) => void
  readonly ring: (at: number, hz: number, decay: number, gain: number, attack?: number) => void
  readonly grain: (at: number, lowHz: number, highHz: number, decay: number, gain: number) => void
  readonly rub: (at: number, length: number, lowHz: number, highHz: number, gain: number, swell: boolean) => void
}

type Layer = {
  [K in keyof Fallback]: { readonly kind: K; readonly parameters: Parameters<Fallback[K]> }
}[keyof Fallback]

const breath = Motion.waitBreathMs / 1000

const settle = Motion.pushSettleMs / 1000

const travel = Motion.doorMs / 1000

const detent = Motion.rewindDetentMs / 1000

const clamp = Motion.sentinelClampMs / 1000

const ratchet = (f: Fallback, from: number, until: number, gap: number, growth: number, gain: number) => {
  let at = from
  let step = gap

  while (at < until) {
    f.grain(at, 3600, 10_500, 0.004, gain)
    at += step
    step *= growth
  }
}

const fallbackScore = {
  step: (f) => {
    f.knock(0, 120, 72, 0.05, 0.5)
    f.grain(0, 1800, 5200, 0.012, 0.16)
    f.knock(0.02, 180, 120, 0.025, 0.14)
  },
  wait: (f) => {
    f.grain(0, 3600, 10_000, 0.01, 0.22)
    f.ring(0, 3150, 0.008, 0.05)
    f.grain(breath, 3100, 8600, 0.01, 0.16)
    f.ring(breath, 2710, 0.008, 0.04)
  },
  bump: (f) => {
    f.knock(0, 104, 64, 0.08, 0.6)
    f.grain(0, 300, 1700, 0.03, 0.26)
  },
  push: (f) => {
    f.rub(0, settle, 220, 3000, 0.16, false)
    f.knock(settle, 118, 58, 0.1, 0.62)
    f.grain(settle, 900, 2200, 0.03, 0.22)
  },
  clunk: (f) => {
    f.knock(0, 96, 54, 0.12, 0.62)
    f.grain(0, 500, 1800, 0.03, 0.26)

    for (const [i, at] of [0.032, 0.058, 0.081, 0.104].entries()) {
      f.ring(at, 2980 + 140 * i, 0.006, 0.04 / (i + 1))
    }
  },
  switchOn: (f) => {
    f.grain(0, 3000, 9500, 0.008, 0.32)
    f.knock(0, 210, 140, 0.03, 0.22)
    f.grain(0.0085, 4200, 11_000, 0.005, 0.18)
    f.ring(0.009, 987.77, 0.15, 0.045)
    f.ring(0.009, 1975.5, 0.11, 0.02)
  },
  switchOff: (f) => {
    f.grain(0, 2200, 6800, 0.009, 0.28)
    f.knock(0, 180, 150, 0.025, 0.14)
    f.ring(0.006, 880, 0.09, 0.03)
  },
  door: (f, arg) => {
    f.grain(0, 1800, 6200, 0.012, 0.14)
    f.rub(0, travel, 150, 2400, 0.14, true)
    f.knock(travel, arg === 0 ? 92 : 104, 46, 0.18, 0.68)
    f.grain(travel + 0.0025, 2600, 8800, 0.01, arg === 0 ? 0.2 : 0.15)
  },
  crumble: (f) => {
    f.grain(0, 900, 9000, 0.02, 0.36)
    f.knock(0, 180, 110, 0.05, 0.28)

    for (let i = 0; i < 10; i += 1) {
      f.grain(0.02 + 0.05 * i, 2300, 6100, 0.008, 0.16 * Math.exp(-0.25 * i))
    }
  },
  laser: (f) => {
    f.grain(0, 2600, 9800, 0.008, 0.28)
    f.knock(0.003, 450, 330, 0.16, 0.22)
    f.rub(0, 0.15, 2800, 7400, 0.05, false)
    f.knock(0.004, 86, 48, 0.2, 0.46)
  },
  pit: (f) => {
    f.knock(0, 150, 96, 0.06, 0.38)
    f.ring(0.002, 148, 0.25, 0.12, 0.003)
    f.rub(0, 0.42, 500, 4200, 0.07, true)
    f.knock(0.43, 78, 42, 0.2, 0.36)
  },
  sentinel: (f) => {
    for (const [i, at] of [0, 0.012, 0.022, 0.03, 0.037].entries()) {
      f.grain(at, 3000, 9000, 0.005, 0.1 + 0.03 * i)
    }

    f.grain(clamp, 1500, 9000, 0.015, 0.42)
    f.knock(clamp, 128, 72, 0.09, 0.46)
    f.ring(clamp + 0.0005, 1310, 0.06, 0.05)
    f.ring(clamp + 0.0005, 2240, 0.042, 0.04)
  },
  timeout: (f) => {
    for (const [i, at] of [0, 0.07, 0.155, 0.259, 0.385, 0.539].entries()) {
      f.grain(at, 3000, 9000, 0.008, 0.18 * Math.exp(-0.18 * i))
    }

    f.ring(0.68, 146.8, 0.45, 0.16, 0.0025)
    f.ring(0.68, 73.4, 0.6, 0.09, 0.0025)
    f.ring(0.68, 173.7, 0.32, 0.06, 0.0025)
    f.ring(0.68, 293.6, 0.18, 0.04, 0.0025)
  },
  rewind: (f) => {
    f.grain(0, 2400, 8200, 0.01, 0.1)
    f.rub(0, detent, 1300, 9800, 0.12, true)
    ratchet(f, 0.012, 0.17, 0.011, 1.16, 0.05)
    f.grain(detent, 2200, 9000, 0.012, 0.32)
    f.knock(detent, 220, 150, 0.03, 0.22)
  },
  forward: (f) => {
    f.grain(0, 2600, 10_000, 0.012, 0.32)
    f.knock(0, 240, 170, 0.025, 0.18)
    f.rub(0, 0.19, 1500, 10_500, 0.08, false)
    ratchet(f, 0.02, 0.16, 0.016, 1.22, 0.04)
    f.grain(0.188, 3800, 10_500, 0.006, 0.07)
  },
  foresight: (f) => {
    for (const [i, hz] of [987.77, 1174.66, 1479.98, 1760, 2349.32].entries()) {
      f.ring(i * 0.048, hz, 1.1, 0.06 * (1 - 0.07 * i), 0.0008)
      f.ring(i * 0.048, hz * 2.32, 0.5, 0.015, 0.0008)
    }
  },
  unwinnable: (f) => {
    f.knock(0, 196, 150, 0.06, 0.42)
    f.grain(0, 400, 2400, 0.02, 0.18)
    f.knock(0.14, 164.8, 130, 0.06, 0.36)
    f.grain(0.14, 380, 2200, 0.02, 0.15)
  },
  unknown: (f) => {
    f.ring(0, 880, 0.28, 0.1, 0.002)
    f.ring(0, 1760, 0.15, 0.035, 0.002)
    f.ring(0.13, 1174.66, 0.28, 0.085, 0.002)
    f.ring(0.13, 2349.32, 0.15, 0.03, 0.002)
  },
  ghosts: (f) => {
    f.ring(0, 987.77, 0.4, 0.06, 0.07)
    f.ring(0, 1479.98, 0.4, 0.04, 0.07)
    f.rub(0, 0.3, 1800, 5200, 0.025, false)
  },
  seal: (f) => {
    f.knock(0, 124, 66, 0.1, 0.56)
    f.grain(0, 2400, 8800, 0.012, 0.22)
    f.ring(0.002, 523.25, 0.16, 0.04, 0.002)

    for (const at of [0.2, 0.207, 0.216, 0.228]) {
      f.grain(at, 2600, 6800, 0.004, 0.05)
    }
  },
  wake: (f) => {
    f.grain(0, 2600, 9800, 0.008, 0.26)
    f.grain(0.009, 2600, 9800, 0.008, 0.17)
    f.ring(0.03, 1046.5, 0.9, 0.085)
    f.ring(0.03, 2888, 0.26, 0.01)
    f.ring(0.1, 1567.98, 0.9, 0.07)
  },
  win: (f) => {
    for (const [i, hz] of [261.63, 329.63, 392, 523.25].entries()) {
      f.ring(i * 0.13, hz, 0.62, 0.1 - 0.012 * i, 0.0016)
      f.ring(i * 0.13, hz * 3.93, 0.14, 0.02, 0.0016)
    }

    f.ring(0, 130.81, 0.8, 0.08, 0.003)

    for (const [at, hz] of [
      [0.42, 1567.98],
      [0.5, 2093],
      [0.6, 2637.02],
    ] as const) {
      f.ring(at, hz, 0.9, 0.03, 0.0007)
    }
  },
  tick: (f) => {
    f.grain(0, 3400, 10_500, 0.005, 0.16)
  },
  deny: (f) => {
    f.knock(0, 233, 180, 0.03, 0.28)
    f.grain(0, 300, 2200, 0.012, 0.1)
  },
  paint: (f) => {
    f.knock(0, 210, 150, 0.025, 0.28)
    f.grain(0, 3200, 9500, 0.006, 0.14)
  },
} satisfies Record<SoundCue, (f: Fallback, arg: number | undefined) => void>

export const fallbackLayers = (cue: SoundCue, arg?: number): readonly Layer[] => {
  const parts: Layer[] = []
  fallbackScore[cue](
    {
      knock: (...parameters) => {
        parts.push({ kind: "knock", parameters })
      },
      grain: (...parameters) => {
        parts.push({ kind: "grain", parameters })
      },
      ring: (...parameters) => {
        parts.push({ kind: "ring", parameters })
      },
      rub: (...parameters) => {
        parts.push({ kind: "rub", parameters })
      },
    },
    arg
  )

  return parts
}
