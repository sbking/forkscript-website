import { assert, it } from "@effect/vitest"

import { renderSticker, stickerSamples } from "../src/render/sticker-foley.ts"
import type { StickerSound } from "../src/render/sticker-foley.ts"

const render = (sound: StickerSound, seed: number) => {
  const channel = new Float32Array(stickerSamples(sound))
  renderSticker(channel, sound, seed)

  return channel
}

const peak = (samples: Float32Array) => {
  let high = 0

  for (const sample of samples) {
    high = Math.max(high, Math.abs(sample))
  }

  return high
}

it("renders deterministic but varied vinyl pulls with finite ramps, headroom and a softer return", () => {
  const peel = render("peel", 1)
  const stick = render("stick", 2)
  assert.deepStrictEqual(peel, render("peel", 1))
  const variation = render("peel", 3)
  assert.isTrue(peel.some((sample, i) => sample !== variation[i]))

  for (const channel of [peel, stick]) {
    assert.isTrue(channel.every(Number.isFinite))
    assert.strictEqual(Math.abs(channel[0] ?? 1), 0)
    assert.strictEqual(Math.abs(channel.at(-1) ?? 1), 0)
    assert.isBelow(peak(channel), 0.5)
  }

  assert.approximately(peak(stick) / peak(peel), 0.5, 0.001)
  assert.isAbove(peak(peel.subarray(0, 1344)), 0.08)
  assert.isAbove(peak(peel.subarray(1344, 12_480)), 0.08)
  assert.isAbove(peak(peel.subarray(12_480, 15_120)), 0.18)
  assert.isBelow(peak(peel.subarray(17_280)), 0.001)
})
