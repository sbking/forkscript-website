const impacts = {
  detent: { from: 220, to: 95, body: 0.028, noise: 0.005, center: 3400, q: 1.8, grit: 0.29, weight: 0.166 },
  sweep: { from: 238, to: 104, body: 0.032, noise: 0.004, center: 2150, q: 1.7, grit: 0.125, weight: 0.159 },
  converge: { from: 266, to: 122, body: 0.037, noise: 0.006, center: 2450, q: 1.8, grit: 0.21, weight: 0.16 },
  fault: { from: 140, to: 58, body: 0.055, noise: 0.011, center: 550, q: 1.25, grit: 0.27, weight: 0.245 },
} as const

export type WindCue = keyof typeof impacts

export const durations = { detent: 0.028, sweep: 0.065, converge: 0.328, fault: 0.055 } as const

const tau = 2 * Math.PI

const bandpass = (rate: number, q: number) => {
  let memory = 0
  let delay = 0

  return (sample: number, hz: number) => {
    const g = Math.tan((Math.PI * hz) / rate)
    const band = (memory + g * (sample - delay)) / (1 + g * (g + 1 / q))
    const low = delay + g * band
    memory = 2 * band - memory
    delay = 2 * low - delay

    return band / q
  }
}

const envelope = (time: number, attack: number, length: number) => {
  if (time < 0 || time >= length) {
    return 0
  }

  const ramp = Math.min(1, time / attack)
  const tail = Math.exp((-6.91 * Math.max(0, time - attack)) / (length - attack))

  return 0.5 * (1 - Math.cos(Math.PI * ramp)) * tail * Math.min(1, (length - time) / 0.001)
}

const noiseSource = (seed: number) => {
  let state = 1 + (Math.abs(Math.trunc(seed)) % 2_147_483_646)

  return () => {
    state = (state * 48_271) % 2_147_483_647

    return state / 1_073_741_824 - 1
  }
}

const striker = (cue: WindCue, rate: number, noise: () => number, pitch: number) => {
  const profile = impacts[cue]
  const filter = bandpass(rate, profile.q)
  const decay = profile.body / 5

  return (time: number) => {
    if (time < 0 || time >= profile.body) {
      return 0
    }

    const hit = filter(noise(), profile.center * pitch) * envelope(time, 0.00032, profile.noise) * profile.grit
    const phase = tau * pitch * (profile.to * time - (profile.from - profile.to) * decay * Math.expm1(-time / decay))
    const shell = Math.sin(phase) + 0.14 * Math.sin(2.28 * phase)

    return hit + profile.weight * shell * envelope(time, 0.00085, profile.body)
  }
}

const airSweep = (rate: number, noise: () => number) => {
  const air = bandpass(rate, 1.9)
  let pressure = 0
  const damping = 1 - Math.exp((-tau * 970) / rate)

  return (time: number) => {
    const phase = time / durations.sweep
    const airy = air(noise(), 315 + 435 * phase)
    pressure += damping * (airy - pressure)

    return pressure * Math.sin(Math.PI * phase) ** 2 * 0.42
  }
}

const coupling = (rate: number, noise: () => number, pitch: number) => {
  const latch = striker("converge", rate, noise, pitch * 0.87)
  const lowpass = 1 - Math.exp((-tau * 2000) / rate)
  let resonance = 0

  return (time: number) => {
    const delay = time - 0.018

    if (delay < 0) {
      return 0
    }

    const phase = tau * delay * 196
    const sus2 = Math.sin(phase) + 0.75 * Math.sin(phase * 2 ** (2 / 12)) + 0.63 * Math.sin(phase * 2 ** (7 / 12))
    const tone = (sus2 + 0.15 * Math.sin(phase * 2.97)) * 0.044 * envelope(delay, 0.009, durations.converge - 0.018)
    resonance += lowpass * (tone - resonance)

    return 0.49 * latch(delay) + resonance
  }
}

export const windSamples = (cue: WindCue, rate: number, seed: number) => {
  const noise = noiseSource(seed)
  const pitch = 1 + noise() * 0.03
  const strike = striker(cue, rate, noise, pitch)
  let layer: ((time: number) => number) | undefined

  if (cue === "sweep") {
    layer = airSweep(rate, noise)
  }

  if (cue === "converge") {
    layer = coupling(rate, noise, pitch)
  }

  const samples = new Float32Array(Math.round(durations[cue] * rate))
  const last = samples.length - 1
  let total = 0

  for (let index = 0; index < last; index += 1) {
    const time = index / rate
    const sample = strike(time) + (layer?.(time) ?? 0)
    samples[index] = sample
    total += sample
  }

  const bias = total / last

  for (let index = 1; index < last; index += 1) {
    samples[index] = (samples[index] ?? 0) - bias * (1 - Math.cos((tau * index) / last))
  }

  return samples
}
