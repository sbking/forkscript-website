import { Schema } from "effect"

export const Cue = Schema.Literals(["step", "fork", "violation", "verified"])

export type Sound = typeof Cue.Type

export const roomTaps = [
  [5.3, -0.72],
  [8.6, 0.46],
  [12.9, -0.31],
  [17.4, 0.78],
  [23.2, 0.08],
] as const

export const wetReturn = 10 ** (-18 / 20)

export const stepCooldown = 0.045

export const settleGain = 10 ** (-7 / 20)

const lengths = { step: 54, fork: 73, violation: 146, verified: 311 }

const tau = Math.PI * 2

export const sequence = (seed: number) => {
  let state = seed

  return () => {
    state = (1_664_525 * state + 1_013_904_223) % 4_294_967_296

    return state / 4_294_967_296
  }
}

const pulse = (rate: number, seed: number) => {
  const noise = sequence(seed)
  const omega = (tau * 3800) / rate
  const alpha = Math.sin(omega) / (2 * 1.8)
  const b = alpha / (1 + alpha)
  const a1 = (-2 * Math.cos(omega)) / (1 + alpha)
  const a2 = (1 - alpha) / (1 + alpha)
  let d1 = 0
  let d2 = 0

  return (t: number) => {
    if (t >= 0.004) {
      return 0
    }

    const x = noise() * 2 - 1
    const y = b * x + d1
    d1 = d2 - a1 * y
    d2 = -b * x - a2 * y

    return y * Math.sin((Math.PI * t) / 0.004) * Math.exp(-540 * t)
  }
}

const body = (t: number, hz: number, t60: number, attack: number) =>
  Math.sin(tau * hz * t) * (1 - Math.exp(-t / attack)) * Math.exp((-6.908 * t) / t60)

const bloom = (t: number) =>
  0.2 * body(t, 293.66, 0.304, 0.007) +
  0.15 * body(Math.max(0, t - 0.007), 440, 0.274, 0.011) +
  0.11 * body(Math.max(0, t - 0.014), 659.25, 0.276, 0.013) +
  0.05 * body(t, 587.33, 0.098, 0.004)

const strike = (t: number, noise: (time: number) => number) => {
  const phase = 115 * t + 105 * 0.009 * (1 - Math.exp(-t / 0.009))

  return 0.42 * noise(t) + 0.27 * Math.sin(tau * phase) * (1 - Math.exp(-t / 0.00045)) * Math.exp((-6.908 * t) / 0.052)
}

export const samplesFor = (cue: Sound, rate: number) => {
  const samples = new Float32Array(Math.ceil((lengths[cue] * rate) / 1000))
  const noise = pulse(rate, 23_581)
  const echo = pulse(rate, 23_581)

  for (let i = 0; i < samples.length; i += 1) {
    const t = i / rate

    switch (cue) {
      case "verified": {
        samples[i] = bloom(t)
        break
      }

      case "violation": {
        samples[i] =
          0.34 * body(t, 165, 0.142, 0.0018) + 0.24 * body(t, 233, 0.114, 0.0012) + 0.06 * body(t, 472, 0.034, 0.0009)
        break
      }

      case "fork": {
        samples[i] = strike(t, noise) + (t < 0.014 ? 0 : settleGain * strike(t - 0.014, echo))
        break
      }

      case "step": {
        samples[i] = strike(t, noise)
        break
      }

      default: {
        break
      }
    }
  }

  return samples
}
