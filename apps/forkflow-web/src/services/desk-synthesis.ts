const strikes = {
  detent: {
    grainHz: 3850,
    grain: 0.005,
    impact: 0.28,
    from: 820,
    to: 360,
    duration: 0.026,
    body: 0.116,
    ring: 0.05,
    repeat: 0,
  },
  stamp: {
    grainHz: 1900,
    grain: 0.011,
    impact: 0.51,
    from: 320,
    to: 118,
    duration: 0.078,
    body: 0.31,
    ring: 0.065,
    repeat: 0.016,
  },
  fork: {
    grainHz: 3320,
    grain: 0.007,
    impact: 0.23,
    from: 1370,
    to: 628,
    duration: 0.066,
    body: 0.169,
    ring: 0.26,
    repeat: 0.031,
  },
  rewind: {
    grainHz: 4700,
    grain: 0.029,
    impact: 0.28,
    from: 380,
    to: 760,
    duration: 0.034,
    body: 0.078,
    ring: 0.05,
    repeat: 0.009,
  },
  seal: {
    grainHz: 2160,
    grain: 0.009,
    impact: 0.23,
    from: 660,
    to: 220,
    duration: 0.11,
    body: 0.21,
    ring: 0.37,
    repeat: 0.026,
  },
} as const

export type DeskCue = keyof typeof strikes

export const deskCues: readonly DeskCue[] = ["detent", "stamp", "fork", "rewind", "seal"]

export const cueSeconds = (cue: DeskCue) => strikes[cue].duration + strikes[cue].repeat

const cycle = Math.PI * 2

const paperNoise = (rate: number, frequency: number) => {
  const omega = cycle * Math.min(frequency / rate, 0.46)
  const alpha = Math.sin(omega) / 2.7
  const feedback = 2 * Math.cos(omega)
  let seed = Math.round(frequency * 1003)
  let prior = 0
  let previous = 0

  return () => {
    seed = (seed * 48_271) % 2_147_483_647
    const white = (2 * seed) / 2_147_483_647 - 1
    const next = (white + feedback * prior - (1 - alpha) * previous) / (1 + alpha)
    const band = alpha * (next - previous)
    previous = prior
    prior = next

    return band
  }
}

const envelope = (t: number, attack: number, end: number) => {
  if (t < 0 || t >= end) {
    return 0
  }

  const fadeIn = Math.sin(Math.PI * 0.5 * Math.min(1, t / attack))
  const decay = Math.exp((-Math.log(1000) * Math.max(0, t - attack)) / (end - attack))

  return fadeIn * fadeIn * decay * Math.min(1, (end - t) / 0.001)
}

const strikeWave = (cue: DeskCue, rate: number, pitch: number) => {
  const strike = strikes[cue]
  const noise = paperNoise(rate, strike.grainHz * pitch)
  const tau = strike.duration * 0.145
  const attack = cue === "rewind" ? 0.005 : 0.00034
  const release = cue === "stamp" ? 0.0017 : 0.0007

  return (t: number) => {
    const surface = noise() * strike.impact * envelope(t, attack, strike.grain)
    const phase = cycle * pitch * (strike.to * t - (strike.from - strike.to) * tau * Math.expm1(-t / tau))
    const shell = Math.sin(phase) + strike.ring * Math.sin(2.72 * phase) + 0.075 * Math.sin(4.18 * phase)

    return surface + shell * strike.body * envelope(t, release, strike.duration)
  }
}

const rebounds = { detent: 0, stamp: 10 ** (-8 / 20), fork: 0.92, rewind: 0.42, seal: 0.48 } as const

const intervals = { detent: 1, stamp: 1, fork: 1.335, rewind: 0.76, seal: 0.67 } as const

export const deskSamples = (cue: DeskCue, rate: number, variation = 0) => {
  const pitch = 1 + 0.028 * Math.max(-1, Math.min(1, variation))
  const first = strikeWave(cue, rate, pitch)
  const second = strikeWave(cue, rate, pitch * intervals[cue])
  const samples = new Float32Array(Math.round(cueSeconds(cue) * rate))
  const end = samples.length - 1
  const spacing = Math.round(rate * strikes[cue].repeat)
  let sum = 0

  for (let index = 0; index < end; index += 1) {
    const rebound = index < spacing ? 0 : second((index - spacing) / rate) * rebounds[cue]
    const sample = first(index / rate) + rebound
    samples[index] = sample
    sum += sample
  }

  const bias = sum / end

  for (let index = 1; index < end; index += 1) {
    samples[index] = (samples[index] ?? 0) - bias * (1 - Math.cos((cycle * index) / end))
  }

  return samples
}
