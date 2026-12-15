export type FolioCue = "pageTurn" | "ribbonDetent" | "forkLatch" | "sealSettle"

const lengths = { pageTurn: 0.095, ribbonDetent: 0.055, forkLatch: 0.081, sealSettle: 0.31 }

const tau = Math.PI * 2

const body = (time: number, from: number, to: number, t60: number) => {
  const ease = t60 / 5
  const cycles = to * time + (from - to) * ease * (1 - Math.exp(-time / ease))

  return Math.sin(tau * cycles) * Math.exp((-6.91 * time) / t60) * (1 - Math.exp(-time * 2400))
}

const tap = (time: number) => 0.32 * body(time, 190, 125, 0.059) + 0.08 * body(time, 1640, 1100, 0.017)

const paper = (sampleRate: number, variation: number) => {
  let seed = 1177 + Math.round(variation * 157)
  let pink = 0
  let high = 0
  let low = 0
  const cutoff = (hz: number) => 1 - Math.exp((-tau * hz) / sampleRate)
  const fast = cutoff(4200)
  const slow = cutoff(1800)

  return (time: number) => {
    const duration = 0.013 + 0.005 * variation

    if (time >= duration) {
      return 0
    }

    seed = (seed * 16_807) % 2_147_483_647
    pink = 0.76 * pink + 0.24 * (seed / 1_073_741_823 - 1)
    high += fast * (pink - high)
    low += slow * (pink - low)

    return (high - low) * Math.sin((Math.PI * time) / duration) ** 2
  }
}

export const folioSamples = (cue: FolioCue, rate: number, variation: number) => {
  const length = Math.ceil(lengths[cue] * rate)
  const samples = new Float32Array(length)
  const brush = paper(rate, variation)
  const pitch = 1 + 0.025 * variation
  const rolloff = 1 - Math.exp((-tau * 2200) / rate)
  let resonant = 0
  let sum = 0

  for (let i = 0; i < length; i += 1) {
    const time = i / rate
    let sample = 0

    switch (cue) {
      case "pageTurn": {
        sample = brush(time) + 0.24 * body(time, 140, 88, 0.089)
        break
      }

      case "ribbonDetent": {
        sample = 0.23 * body(time, 240, 150, 0.052) + 0.17 * body(time, 3800, 3800, 0.004)
        break
      }

      case "forkLatch": {
        sample = tap(time)

        if (time >= 0.018) {
          sample += 10 ** (-7 / 20) * tap(time - 0.018)
        }

        break
      }

      case "sealSettle": {
        const t = time * pitch
        const chord = 0.18 * body(t, 294, 294, 0.29) + 0.12 * body(t, 330, 330, 0.23) + 0.13 * body(t, 440, 440, 0.265)
        resonant += rolloff * (chord - resonant)
        sample = resonant
        break
      }

      default: {
        throw new RangeError("Unknown folio cue")
      }
    }

    samples[i] = Math.tanh(sample)
    sum += samples[i] ?? 0
  }

  const mean = sum / length

  for (let i = 0; i < length; i += 1) {
    samples[i] = (samples[i] ?? 0) - mean * (1 - Math.cos((tau * i) / length))
  }

  return samples
}
