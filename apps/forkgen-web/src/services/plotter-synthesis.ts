export type PlotterCue = "pen" | "eraser" | "detent" | "verified" | "impossible"

const lengths = { pen: 0.055, eraser: 0.065, detent: 0.055, verified: 0.36, impossible: 0.176 } as const

const envelope = (time: number, attack: number, tail: number) => {
  if (time < 0 || time >= tail) {
    return 0
  }

  const onset = Math.sin((Math.min(1, time / attack) * Math.PI) / 2)

  return (
    onset * onset * Math.exp((-6.91 * Math.max(0, time - attack)) / (tail - attack)) * Math.min(1, (tail - time) * 1000)
  )
}

const body = (time: number, pitch: number, from: number, to: number, sweep: number, decay: number) => {
  const x = Math.min(sweep, time)
  const cycles = to * time + (from - to) * x * (1 - x / (2 * sweep))

  return Math.sin(2 * Math.PI * pitch * cycles) * envelope(time, 0.0007, decay)
}

const brush = (rate: number, seed: number) => {
  let state = seed
  let prior = 0
  let older = 0

  return (hz: number, q: number) => {
    state = (state * 48_271) % 2_147_483_647
    const sample = (2 * state) / 2_147_483_647 - 1
    const omega = (Math.PI * 2 * hz) / rate
    const alpha = Math.sin(omega) / (2 * q)
    const next = (sample + 2 * Math.cos(omega) * prior - (1 - alpha) * older) / (1 + alpha)
    const output = alpha * (next - older)
    older = prior
    prior = next

    return output
  }
}

const feltNotes = [196, 246.94, 440]

const felt = (time: number, pitch: number) => {
  let sum = 0

  for (const note of feltNotes) {
    const phase = time * 2 * Math.PI * note * pitch
    const overtone = (Math.sin(2.003 * phase) + 0.33 * Math.sin(3.006 * phase)) * Math.exp(-time * 32)
    sum += Math.sin(phase) + 0.18 * overtone
  }

  return sum * envelope(time, 0.005, 0.36) * 0.032
}

const contact = (cue: PlotterCue, rate: number, pitch: number) => {
  const noise = brush(rate, Math.floor(pitch * 1_000_000))

  if (cue === "verified") {
    return (time: number) => felt(time, pitch)
  }

  if (cue === "eraser") {
    return (time: number) => {
      const hz = 2800 - 1700 * Math.min(1, time / 0.024)
      const friction = noise(hz * pitch, 2.1) * envelope(time, 0.0018, 0.042)

      return 0.19 * friction + 0.062 * body(time, pitch, 250, 92, 0.028, 0.065)
    }
  }

  if (cue === "pen") {
    return (time: number) =>
      0.16 * noise(3200 * pitch, 1.6) * envelope(time, 0.00035, 0.008) +
      0.079 * body(time, pitch, 540, 230, 0.018, 0.055)
  }

  const thud = cue === "impossible"

  const click = (time: number) => {
    if (time < 0) {
      return 0
    }

    if (thud) {
      return (
        0.089 * body(time, pitch, 160, 72, 0.038, 0.104) + 0.12 * noise(740 * pitch, 1.6) * envelope(time, 0.001, 0.026)
      )
    }

    return (
      0.072 * body(time, pitch, 850, 310, 0.012, 0.041) +
      0.15 * noise(3900 * pitch, 1.4) * envelope(time, 0.00025, 0.01)
    )
  }

  const delay = thud ? 0.072 : 0.014
  const settle = thud ? 0.78 : 10 ** (-8 / 20)

  return (time: number) => click(time) + settle * click(time - delay)
}

export const plotterSamples = (cue: PlotterCue, rate: number, variation: number) => {
  const pitch = 1 + 0.03 * Math.max(-1, Math.min(1, variation))
  const sample = contact(cue, rate, pitch)
  const samples = new Float32Array(Math.ceil(lengths[cue] * rate))

  for (let frame = 0; frame < samples.length; frame += 1) {
    samples[frame] = 0.11 * Math.tanh(sample(frame / rate) / 0.11)
  }

  return samples
}
