export const cueSeconds = { relay: 0.051, pulse: 0.048, collision: 0.17, safe: 0.33 } as const

export type BenchCue = keyof typeof cueSeconds

const cycle = 2 * Math.PI

const contact = (seconds: number, attack: number, duration: number) => {
  if (seconds <= 0 || seconds >= duration) {
    return 0
  }

  const rise = Math.sin(Math.PI * 0.5 * Math.min(1, seconds / attack))
  const fade = Math.min(1, (duration - seconds) / 0.001)

  return rise * rise * Math.exp((-6.91 * Math.max(0, seconds - attack)) / (duration - attack)) * fade
}

const sweep = (t: number, pitch: number, start: number, end: number, decay: number) => {
  const tau = decay * 0.16
  const integral = end * t - (start - end) * tau * Math.expm1(-t / tau)

  return Math.sin(cycle * pitch * integral) * contact(t, 0.0008, decay)
}

const filteredGrain = (rate: number, pitch: number, frequency: number, resonance: number) => {
  const omega = (cycle * frequency * pitch) / rate
  const width = Math.sin(omega) / (2 * resonance)
  const feed = 2 * Math.cos(omega)
  let seed = Math.floor(1_000_003 * pitch + frequency)
  let y1 = 0
  let y2 = 0

  return () => {
    seed = (seed * 48_271) % 2_147_483_647
    const white = (2 * seed) / 2_147_483_647 - 1
    const y = (white + feed * y1 - (1 - width) * y2) / (1 + width)
    const grain = width * (y - y2)
    y2 = y1
    y1 = y

    return grain
  }
}

const notes = [196, 246.94165, 293.66477, 440]

const felt = (rate: number, pitch: number) => {
  const grain = filteredGrain(rate, pitch, 1260, 1.2)
  const coefficient = -Math.expm1((-cycle * 2080) / rate)
  let stage = 0
  let result = 0

  return (t: number) => {
    let pressure = 0.058 * grain() * contact(t, 0.0015, 0.036)

    for (const [index, frequency] of notes.entries()) {
      const elapsed = t - index * 0.006
      const phase = cycle * frequency * pitch * elapsed
      const overtone = (Math.sin(2.006 * phase) + 0.27 * Math.sin(3.012 * phase)) * Math.exp(-elapsed * 31)
      pressure +=
        (0.066 - 0.007 * index) *
        (Math.sin(phase) + 0.23 * overtone) *
        contact(elapsed, 0.0045, cueSeconds.safe - index * 0.006)
    }

    stage += coefficient * (pressure - stage)
    result += coefficient * (stage - result)

    return result
  }
}

const voice = (cue: BenchCue, rate: number, pitch: number) => {
  if (cue === "safe") {
    return felt(rate, pitch)
  }

  if (cue === "pulse") {
    const grain = filteredGrain(rate, pitch, 2800, 1.65)

    return (t: number) =>
      0.27 * grain() * contact(t, 0.0003, 0.0065) + 0.14 * sweep(t, pitch, 460, 195, cueSeconds.pulse)
  }

  if (cue === "collision") {
    const main = filteredGrain(rate, pitch, 680, 1.75)
    const rebound = filteredGrain(rate, pitch, 680, 1.75)

    const strike = (t: number, grain: () => number) => {
      const texture = grain() + 0.21 * Math.sin(cycle * 680 * pitch * t)

      return 0.32 * sweep(t, pitch, 175, 76, 0.105) + 0.23 * texture * contact(t, 0.001, 0.032)
    }

    return (t: number) => strike(t, main) + (t >= 0.065 ? 0.74 * strike(t - 0.065, rebound) : 0)
  }

  const initial = filteredGrain(rate, pitch, 3600, 1.5)
  const settle = filteredGrain(rate, pitch, 3600, 1.5)

  const relay = (t: number, grain: () => number) =>
    0.36 * grain() * contact(t, 0.00024, 0.0085) + 0.18 * sweep(t, pitch, 780, 290, 0.038)

  return (t: number) => relay(t, initial) + (t >= 0.013 ? 10 ** (-8 / 20) * relay(t - 0.013, settle) : 0)
}

export const benchSamples = (cue: BenchCue, rate: number, variation: number) => {
  const pitch = 1 + 0.03 * Math.min(1, Math.max(-1, variation))
  const sample = voice(cue, rate, pitch)
  const frames = new Float32Array(Math.round(cueSeconds[cue] * rate))
  const last = frames.length - 1
  let sum = 0

  for (let index = 0; index < last; index += 1) {
    const value = 0.44 * Math.tanh(sample(index / rate) / 0.44)
    frames[index] = value
    sum += value
  }

  const bias = sum / last

  for (let index = 1; index < last; index += 1) {
    frames[index] = (frames[index] ?? 0) - bias * (1 - Math.cos((cycle * index) / last))
  }

  return frames
}
