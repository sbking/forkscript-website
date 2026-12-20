export const seededRandom = (seed: number): (() => number) => {
  let state = Math.abs(Math.floor(seed)) % 4_294_967_296

  return () => {
    state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296

    return state / 4_294_967_296
  }
}

export type StickerSound = "peel" | "stick"

export const StickerSampleRate = 48_000

export const stickerSamples = (sound: StickerSound) => (sound === "peel" ? 19_200 : 11_040)

const radians = (2 * Math.PI) / StickerSampleRate

const excite = (channel: Float32Array, random: () => number, rate: number) => {
  const burst = (at: number, hz: number, duration: number, level: number, bend: number, rasp: number) => {
    const start = Math.round((at * StickerSampleRate) / rate)
    const count = Math.round((duration * StickerSampleRate) / rate)
    let phase = 0
    let current = 0
    let previous = 0
    const pole = Math.exp(-5 / count)
    const attack = Math.min(count * 0.12, 28)
    const step = hz * rate * radians

    for (let j = 0; j < count; j += 1) {
      const t = j / count
      const omega = step * (1 + bend * t)
      const force = (random() - 0.5) * rasp
      const next = 2 * pole * Math.cos(omega) * current - pole * pole * previous + force
      const grain = Math.sin(phase) * Math.exp(-5 * t) + (next - previous) * Math.sqrt(2 / count) * (1 - t) ** 2
      const ramp = Math.min(1, j / attack, (count - 1 - j) / attack)
      channel[start + j] = (channel[start + j] ?? 0) + level * ramp * grain
      previous = current
      current = next
      phase += omega
    }
  }

  const rub = (at: number, duration: number, low: number, high: number, level: number, q: number) => {
    const start = Math.round((at * StickerSampleRate) / rate)
    const count = Math.round((duration * StickerSampleRate) / rate)
    let current = 0
    let previous = 0
    let pressure = 0

    for (let j = 0; j < count; j += 1) {
      const t = j / count
      const omega = (low + (high - low) * t) * rate * radians
      const pole = Math.exp(-omega / (2 * q))
      pressure = pressure * 0.997 + (random() - 0.5) * 0.085
      const next = 2 * pole * Math.cos(omega) * current - pole * pole * previous + (random() - 0.5)
      const envelope = Math.sin(Math.PI * t) ** 0.65 * (1 + Math.min(0.6, Math.max(-0.6, pressure)))
      channel[start + j] = (channel[start + j] ?? 0) + level * envelope * (next - previous) * Math.sqrt(1 - pole)
      previous = current
      current = next
    }
  }

  return { burst, rub }
}

const reflectAndLevel = (channel: Float32Array, peak: number) => {
  let dc = 0
  let max = 0

  for (let i = 0; i < channel.length; i += 1) {
    const dry = channel[i] ?? 0
    dc += 0.008 * (dry - dc)
    const wet = 0.135 * (channel[i - 197] ?? 0) - 0.091 * (channel[i - 389] ?? 0) + 0.064 * (channel[i - 653] ?? 0)
    const sample = (dry - dc + wet) * Math.min(1, (channel.length - 1 - i) / 480)
    channel[i] = sample
    max = Math.max(max, Math.abs(sample))
  }

  const gain = peak / Math.max(0.001, max)

  for (let i = 0; i < channel.length; i += 1) {
    channel[i] = (channel[i] ?? 0) * gain
  }
}

export const renderSticker = (channel: Float32Array, sound: StickerSound, seed: number) => {
  channel.fill(0)
  const random = seededRandom(801_713 + seed * 2_654_435_761)
  const rate = 0.97 + 0.06 * random()
  const { burst, rub } = excite(channel, random, rate)

  if (sound === "stick") {
    burst(0, 196, 0.061, 0.52, -0.58, 0.5)
    burst(0.0014, 437, 0.034, 0.18, -0.31, 0.85)
    rub(0, 0.023, 1490, 620, 0.31, 1.15)
    rub(0.012, 0.124, 1820, 510, 0.123, 2.7)
    rub(0.031, 0.076, 3300, 1480, 0.047, 2)
    reflectAndLevel(channel, 0.21)

    return
  }

  burst(0, 4980, 0.007, 0.45, -0.17, 0.53)
  burst(0.0015, 224, 0.033, 0.21, -0.26, 0.3)
  burst(0.008, 3620, 0.004, 0.22, 0.14, 0.76)
  burst(0.018, 6100, 0.002, 0.13, -0.08, 0.94)
  rub(0.008, 0.273, 1200, 3600, 0.105, 4.2)
  rub(0.021, 0.252, 640, 1180, 0.057, 2.1)
  const count = 60 + Math.floor(random() * 14)

  for (let i = 0; i < count; i += 1) {
    const progress = (i + random() * 0.89) / count
    const t = 1 - (1 - progress) ** 1.45
    const at = 0.028 + 0.246 * t
    const hz = (1800 + 4900 * t ** 1.6) * (0.81 + random() * 0.38)
    const duration = 0.001 + 0.003 * random()
    const level = (0.16 + 0.32 * random() ** 2) * (0.79 + 0.31 * t)
    burst(at, hz, duration, level, 0.23 - random() * 0.51, 1.45)

    if (random() < 0.29) {
      burst(at + duration * 0.36, hz * 0.52, 0.004, level * 0.36, 0.94, 0.63)
    }
  }

  burst(0.269, 840, 0.028, 0.21, -0.45, 0.76)
  burst(0.274, 4350, 0.006, 0.55, -0.27, 1.15)
  burst(0.275, 6310, 0.0045, 0.33, 0.07, 1)
  burst(0.277, 293, 0.037, 0.19, -0.52, 0.38)
  rub(0.27, 0.045, 7100, 2200, 0.088, 1.45)
  reflectAndLevel(channel, 0.42)
}
