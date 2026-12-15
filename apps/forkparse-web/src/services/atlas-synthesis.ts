const strikes = {
  detent: { grainHz: 4200, grain: 0.005, impact: 0.32, from: 780, to: 290, duration: 0.024, body: 0.15 },
  key: { grainHz: 3100, grain: 0.006, impact: 0.28, from: 460, to: 170, duration: 0.032, body: 0.19 },
  rewind: { grainHz: 4800, grain: 0.004, impact: 0.35, from: 520, to: 240, duration: 0.022, body: 0.12 },
  settle: { grainHz: 680, grain: 0.008, impact: 0.045, from: 492, to: 182, duration: 0.047, body: 0.205 },
} as const

export type AtlasCue = keyof typeof strikes

export const cueSeconds = {
  detent: strikes.detent.duration,
  key: strikes.key.duration,
  rewind: strikes.rewind.duration,
  settle: strikes.settle.duration + 0.016,
} as const

const cycle = 2 * Math.PI

const grainGenerator = (rate: number, frequency: number) => {
  const omega = (cycle * frequency) / rate
  const alpha = Math.sin(omega) / (2 * 1.6)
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
  if (t >= end) {
    return 0
  }

  const fadeIn = Math.sin(Math.PI * 0.5 * Math.min(1, t / attack))

  return (
    fadeIn *
    fadeIn *
    Math.exp((-Math.log(1000) * Math.max(0, t - attack)) / (end - attack)) *
    Math.min(1, (end - t) / 0.001)
  )
}

export const atlasSamples = (cue: AtlasCue, rate: number, variation: number) => {
  const pitch = 1 + 0.03 * Math.max(-1, Math.min(1, variation))
  const strike = strikes[cue]
  const noise = grainGenerator(rate, strike.grainHz * pitch)
  const samples = new Float32Array(Math.round(cueSeconds[cue] * rate))
  const last = samples.length - 1
  const tau = strike.duration * 0.2
  const onset = cue === "settle" ? 0.002 : 0.0007
  const spacing = Math.round(rate * 0.016)
  const rebound = 10 ** (-8 / 20)
  const stop = Math.min(last, Math.round(rate * strike.duration), cue === "settle" ? last - spacing : last)
  const damping = -Math.expm1((-cycle * 780) / rate)
  let pressure = 0
  let sum = 0

  for (let i = 0; i < stop; i += 1) {
    const t = i / rate
    const surface = noise() * strike.impact * envelope(t, cue === "settle" ? 0.0016 : 0.00028, strike.grain)
    const phase = cycle * pitch * (strike.to * t - (strike.from - strike.to) * tau * Math.expm1(-t / tau))
    const body = (Math.sin(phase) + 0.12 * Math.sin(1.91 * phase)) * strike.body * envelope(t, onset, strike.duration)
    pressure += damping * (surface - pressure)
    const sample = (cue === "settle" ? pressure : surface) + body
    samples[i] = (samples[i] ?? 0) + sample
    sum += sample

    if (cue === "settle") {
      samples[i + spacing] = sample * rebound
      sum += sample * rebound
    }
  }

  const bias = sum / last

  for (let i = 1; i < last; i += 1) {
    samples[i] = (samples[i] ?? 0) - bias * (1 - Math.cos((cycle * i) / last))
  }

  samples[last] = 0

  return samples
}
