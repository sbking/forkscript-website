const strikes = {
  detent: { grainHz: 3950, grain: 0.005, impact: 0.31, from: 845, to: 315, duration: 0.026, body: 0.145 },
  press: { grainHz: 2480, grain: 0.008, impact: 0.24, from: 390, to: 138, duration: 0.041, body: 0.21 },
  ping: { grainHz: 980, grain: 0.009, impact: 0.042, from: 618, to: 318, duration: 0.055, body: 0.19 },
  settle: { grainHz: 3250, grain: 0.006, impact: 0.31, from: 595, to: 218, duration: 0.034, body: 0.17 },
} as const

export type InstrumentCue = keyof typeof strikes

export const cueSeconds = {
  detent: strikes.detent.duration,
  press: strikes.press.duration,
  ping: strikes.ping.duration,
  settle: strikes.settle.duration + 0.018,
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

export const instrumentSamples = (cue: InstrumentCue, rate: number, variation: number) => {
  const pitch = 1 + 0.03 * Math.max(-1, Math.min(1, variation))
  const strike = strikes[cue]
  const noise = grainGenerator(rate, strike.grainHz * pitch)
  const samples = new Float32Array(Math.round(cueSeconds[cue] * rate))
  const last = samples.length - 1
  const tau = strike.duration * 0.2
  const onset = cue === "ping" ? 0.002 : 0.0007
  const spacing = Math.round(rate * 0.018)
  const rebound = 10 ** (-8 / 20)
  const stop = Math.min(last, Math.floor(rate * strike.duration))
  const damping = -Math.expm1((-cycle * 1750) / rate)
  let pressure = 0
  let sum = 0

  for (let i = 0; i < stop; i += 1) {
    const t = i / rate
    const surface = noise() * strike.impact * envelope(t, 0.00032, strike.grain)
    const phase = cycle * pitch * (strike.to * t - (strike.from - strike.to) * tau * Math.expm1(-t / tau))
    const body = (Math.sin(phase) + 0.12 * Math.sin(1.91 * phase)) * strike.body * envelope(t, onset, strike.duration)
    pressure += damping * (surface - pressure)
    const sample = (cue === "ping" ? pressure : surface) + body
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
