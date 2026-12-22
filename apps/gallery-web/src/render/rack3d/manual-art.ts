import { paintOwnerManualCover } from "./owner-manual-art.ts"
import { paintServiceManualCover } from "./service-manual-art.ts"

const coverWidth = 768

const coverHeight = 1024

export const createManualAtlas = () => {
  const canvas = document.createElement("canvas")
  canvas.width = coverWidth * 2
  canvas.height = coverHeight
  const ctx = canvas.getContext("2d")

  if (ctx !== null) {
    for (const paint of [paintOwnerManualCover, paintServiceManualCover]) {
      paint(ctx)
      const fold = ctx.createLinearGradient(0, 0, 60, 0)
      fold.addColorStop(0, "#1c100747")
      fold.addColorStop(0.43, "#fff5d322")
      fold.addColorStop(0.63, "#20130841")
      fold.addColorStop(0.72, "#fff8df38")
      fold.addColorStop(1, "#fff8df00")
      ctx.fillStyle = fold
      ctx.fillRect(0, 0, 60, coverHeight)
      ctx.translate(coverWidth, 0)
    }
  }

  return canvas
}
