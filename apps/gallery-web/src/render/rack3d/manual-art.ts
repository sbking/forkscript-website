import { alchemyTriangle } from "#domain/badges"

const coverWidth = 768

const coverHeight = 1024

const imprint = (ctx: CanvasRenderingContext2D, text: string, y: number, width: number, height: number) => {
  ctx.save()
  ctx.font = "bold 100px Arial, sans-serif"
  ctx.translate(90, y)
  ctx.scale(width / ctx.measureText(text).width, height / 72)
  ctx.fillText(text, 0, 0)
  ctx.restore()
}

const terminal = (ctx: CanvasRenderingContext2D, x: number, y: number, radius: number) => {
  ctx.beginPath()
  ctx.ellipse(x, y, radius, radius * 1.65, 0, 0, Math.PI * 2)
  ctx.stroke()
}

const ownerArt = (ctx: CanvasRenderingContext2D) => {
  ctx.fillStyle = "#ebe2cf"
  ctx.fillRect(0, 0, coverWidth, coverHeight)
  ctx.fillStyle = "#242525"
  imprint(ctx, "FORKSCRIPT", 139, 337, 57)
  ctx.fillRect(90, 170, 593, 6)
  imprint(ctx, "OWNER'S", 330, 515, 117)
  imprint(ctx, "MANUAL", 471, 507, 118)
  ctx.fillStyle = "#c4532c"
  ctx.fillRect(0, 516, coverWidth, 81)
  ctx.lineWidth = 7
  ctx.strokeStyle = "#393830"
  ctx.stroke(new Path2D("M240 796H337L441 674H528 M337 796H528 M337 796L441 918H528"))
  terminal(ctx, 217, 796, 22)

  for (const y of [674, 796, 918]) {
    terminal(ctx, 550, y, 21)
  }

  ctx.beginPath()
  ctx.ellipse(337, 796, 16, 28, 0, 0, Math.PI * 2)
  ctx.fill()
}

const serviceArt = (ctx: CanvasRenderingContext2D) => {
  ctx.fillStyle = "#2a3136"
  ctx.fillRect(0, 0, coverWidth, coverHeight)
  ctx.fillStyle = "#f1d6a4"
  imprint(ctx, "SERVICE &", 220, 548, 123)
  imprint(ctx, "REPAIR GUIDE", 375, 624, 119)
  ctx.fillStyle = "#e1c59a"
  imprint(ctx, "REAR PCB · REV 2.0", 497, 422, 58)
  ctx.strokeStyle = "#c69a61"
  ctx.lineWidth = 5
  ctx.stroke(
    new Path2D(
      "M0 584H573L615 642H768 M0 650H199L262 736H448L504 656H555 M0 715H170L233 801H292 M0 875H393L441 806H502 M676 642V569 M369 875V954"
    )
  )

  for (const [x, y] of [
    [555, 656],
    [292, 801],
    [502, 806],
    [676, 569],
    [369, 954],
  ] as const) {
    terminal(ctx, x, y, 13)
  }

  ctx.save()
  ctx.translate(567, 714)
  ctx.scale(6.9, 10)
  ctx.lineWidth = 1.12
  ctx.lineJoin = "round"
  ctx.strokeStyle = "#edc888"
  ctx.beginPath()
  ctx.arc(12, 12, 10, 0, Math.PI * 2)
  ctx.stroke()
  ctx.stroke(new Path2D(alchemyTriangle))
  ctx.restore()
}

export const createManualAtlas = () => {
  const canvas = document.createElement("canvas")
  canvas.width = coverWidth * 2
  canvas.height = coverHeight
  const ctx = canvas.getContext("2d")

  if (ctx !== null) {
    for (const paint of [ownerArt, serviceArt]) {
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
