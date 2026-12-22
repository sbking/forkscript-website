export interface PcbBoardState {
  readonly status: "idle" | "suspended" | "completed" | "running" | "failed" | "aborted"
  readonly branchCount?: number
  readonly storedCount?: number
  readonly version?: number
  readonly effect?: string
  readonly checkpointId?: string
  readonly location?: { readonly line: number; readonly column: number }
  readonly byteLength?: number
  readonly fingerprint?: string
  readonly webhookActive?: boolean
  readonly alarmRemainingMs?: number
}

export const PcbWidth = 2048

export const PcbHeight = 1280

export const BoardHalfWidth = 6.92

export const BoardHalfHeight = 4.92

export const BoardZ = 5.56

export const PcbParts = {
  u1: { x: 0, y: 0.36, w: 3.35, h: 3.35, depth: 0.34 },
  u2: { x: 4.64, y: 0.36, w: 2.55, h: 1.75, depth: 0.24 },
  j1: { x: -4.64, y: 0.36, w: 2.74, h: 2.56, depth: 0.6 },
  y1: { x: -4.64, y: -3.19, w: 1.95, h: 0.78, depth: 0.53 },
  j2: { x: 4.64, y: -3.19, w: 1.35, h: 1.35, depth: 1.024 },
} as const

const PassiveClusters = [
  [-3.84, 2.63, 2],
  [-5.6, 2.94, 1],
  [-2.67, 1.92, 2],
  [3.12, 2.48, 3],
  [5.39, 2.68, 2],
  [5.69, -1.11, 1],
  [-4.11, -1.52, 3],
  [-5.86, -1.38, 2],
  [-2.75, -1.14, 1],
  [2.62, -1.52, 2],
  [3.8, -1.21, 3],
  [2.05, -3.64, 1],
] as const

export const Passives = PassiveClusters.flatMap(([cx, cy, count], i) => {
  const across = i % 3 === 1

  return Array.from({ length: count }, (_, k) => ({
    x: cx + (across ? 0 : k * 0.237),
    y: cy + (across ? k * 0.237 : 0),
    across,
    scale: (k + i) % 3 === 0 ? 1 : 0.76,
    ceramic: (i + k) % 3 !== 1,
  }))
})

export const pcbSignals = (state?: PcbBoardState) => ({
  frozen: state?.status === "suspended",
  forked: state?.status === "completed" && (state.branchCount ?? 0) >= 2,
  alarm: (state?.alarmRemainingMs ?? 0) > 0,
  webhook: state?.webhookActive === true,
})

const Pine = "#101b19"

const Copper = "#b87b48"

const Amber = "#ff8c25"

const Mint = "#61ffbf"

const Ivory = "#f3edd6"

const Silver = "#abbcb0"

const Epoxy = "#151719"

const Scale = PcbWidth / (2 * BoardHalfWidth)

type Point = readonly [number, number]

export const signalColor = (side: number, lane: number, { frozen, forked }: ReturnType<typeof pcbSignals>) => {
  if (lane === 7 && (frozen || forked)) {
    return Amber
  }

  if (side === 1 && lane === 0 && forked) {
    return Mint
  }

  return Copper
}

export const AlarmRegion = { x: 211, y: 1145, w: 250, h: 38 }

export const paintAlarm = (ctx: CanvasRenderingContext2D, remainingMs = 0) => {
  const { x, y, w, h } = AlarmRegion
  ctx.save()
  ctx.fillStyle = Pine
  ctx.fillRect(x, y, w, h)
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.font = 'bold 31px "SFMono-Regular", Menlo, monospace'
  ctx.fillStyle = remainingMs > 0 ? Amber : Silver
  ctx.fillText(remainingMs > 0 ? `${(remainingMs / 1000).toFixed(2)}s` : "STANDBY", x + w / 2, y + h / 2, w - 10)
  ctx.restore()
}

export const paintPcbTexture = (ctx: CanvasRenderingContext2D, state?: PcbBoardState): void => {
  const signals = pcbSignals(state)
  const { frozen, forked, alarm, webhook } = signals
  const bus = frozen || forked ? Amber : Copper
  ctx.save()
  ctx.fillStyle = Pine
  ctx.fillRect(0, 0, PcbWidth, PcbHeight)
  ctx.translate(PcbWidth / 2, PcbHeight / 2)
  ctx.scale(Scale, PcbHeight / (2 * BoardHalfHeight))
  ctx.lineJoin = "round"
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"

  const rect = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color
    ctx.fillRect(x - w / 2, -y - h / 2, w, h)
  }

  const label = (text: string, x: number, y: number, size: number, max: number, color = Ivory, ground = Pine) => {
    ctx.font = `bold ${size * Scale}px "SFMono-Regular", Menlo, monospace`
    ctx.save()
    ctx.scale(1 / Scale, 1 / Scale)
    const width = Math.min(max * Scale, ctx.measureText(text).width)
    ctx.fillStyle = ground
    ctx.fillRect(x * Scale - width / 2 - 6, (-y - size * 0.61) * Scale, width + 12, size * 1.22 * Scale)
    ctx.fillStyle = color
    ctx.fillText(text, x * Scale, -y * Scale, max * Scale)
    ctx.restore()
  }

  const via = (x: number, y: number, r = 0.047) => {
    ctx.beginPath()
    ctx.arc(x, -y, r, 0, 2 * Math.PI)
    ctx.lineWidth = r * 0.57
    ctx.strokeStyle = "#d7a857"
    ctx.stroke()
    ctx.fillStyle = "#050908"
    ctx.fill()
  }

  const trace = (points: readonly Point[], color: string, width = 0.031) => {
    ctx.beginPath()

    for (const [x, y] of points) {
      ctx.lineTo(x, -y)
    }

    ctx.strokeStyle = color
    ctx.lineWidth = width

    if (color === Amber || color === Mint) {
      ctx.shadowBlur = 14
      ctx.shadowColor = color
    }

    ctx.stroke()
    ctx.shadowBlur = 0
  }

  const drawBuses = () => {
    ctx.strokeStyle = "#778e75"
    ctx.lineWidth = 0.012
    ctx.strokeRect(-6.76, -4.76, 13.52, 9.52)

    for (const side of [-1, 1]) {
      for (let i = 0; i < 16; i += 1) {
        via(side * 6.53, 3.76 - i * 0.5, 0.034)
      }

      for (let i = 0; i < 6; i += 1) {
        const x = 1.72 + i * 0.145
        const y = 3.67 - i * 0.145
        trace(
          [
            [side * (4.16 + i * 0.18), 4.19],
            [side * (4.16 + i * 0.18), y + 0.32],
            [side * (3.84 + i * 0.18), y],
            [side * x, y],
            [side * (x - 0.52), y - 0.52],
            [side * (x - 0.52), 2.22],
          ],
          Copper,
          0.014
        )
        via(side * (x - 0.52), 2.22, 0.032)
        const low = -4.53 + i * 0.102
        trace(
          [
            [side * (6.38 - i * 0.059), 1.44 - i * 0.15],
            [side * (6.38 - i * 0.059), low + 0.6],
            [side * (5.78 - i * 0.059), low],
            [side * (2.06 + i * 0.18), low],
          ],
          Copper,
          0.013
        )
        via(side * (2.06 + i * 0.18), low, 0.031)
      }

      for (let i = 0; i < 12; i += 1) {
        via(side * (1.65 + i * 0.146), 3.97 - i * 0.145, 0.027)
        via(side * (2.31 + i * 0.253), -3.831, 0.029)
      }

      for (let i = 0; i < 8; i += 1) {
        const y = 0.36 + (i - 3.5) * 0.14
        const end = 0.36 + (i - 3.5) * 0.19
        const turn = 2.37 - Math.abs(i - 3.5) * 0.064
        const color = signalColor(side, i, signals)
        trace(
          [
            [side * 1.88, y],
            [side * turn, y],
            [side * (turn + Math.abs(y - end)), end],
            [side * 3.38, end],
          ],
          color,
          color === Copper ? 0.016 : 0.052
        )
      }

      for (let i = 0; i < 4; i += 1) {
        const x = 0.49 + i * 0.28
        const y = -3.46 + i * 0.18
        const bend = -2.26 + i * 0.09
        const signal = side === 1 ? Mint : Amber
        const active = (side === 1 ? webhook : alarm) && i === 2
        trace(
          [
            [side * x, -1.52],
            [side * x, bend],
            [side * (x + bend - y), y],
            [side * 4.45, y],
          ],
          active ? signal : Copper,
          active ? 0.036 : 0.016
        )
      }
    }
  }

  const drawPads = () => {
    for (const { x, y, across } of Passives) {
      const dx = across ? 0.235 : 0
      const dy = across ? 0 : 0.235
      trace(
        [
          [x - dx, y - dy],
          [x + dx, y + dy],
        ],
        Copper,
        0.014
      )
      via(x + dx, y + dy, 0.026)
      via(x - dx, y - dy, 0.026)
      ctx.shadowBlur = 9
      ctx.shadowColor = "#000"
      rect(x + 0.03, y - 0.035, across ? 0.214 : 0.11, across ? 0.11 : 0.214, "#060b09")
      ctx.shadowBlur = 0
    }
  }

  drawBuses()
  drawPads()

  const shadow = (x: number, y: number, w: number, h: number, height: number, radius = 0.05) => {
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(x - w / 2, -y - h / 2, w, h, radius)
    ctx.fillStyle = "#020505"
    ctx.shadowColor = "#000c"
    ctx.shadowBlur = 12
    ctx.fill()
    ctx.shadowOffsetX = height * Scale * 0.38
    ctx.shadowOffsetY = height * Scale * 0.5
    ctx.shadowBlur = 8 + height * 42
    ctx.fill()
    ctx.restore()
  }

  for (const side of [-1, 1]) {
    shadow(0, side * 3.69, 2.81, 0.48, 0.43)
    shadow(side * 4.7, 4.19, 1.83, 0.54, 0.5)
    shadow(side * 4.7, 4.69, 1.46, 0.92, 0.78)
  }

  for (const part of Object.values(PcbParts)) {
    ctx.strokeStyle = "#9dae98"
    ctx.lineWidth = 0.015
    ctx.strokeRect(part.x - part.w / 2 - 0.095, -part.y - part.h / 2 - 0.095, part.w + 0.19, part.h + 0.19)
    shadow(part.x, part.y, part.w, part.h, part.depth, part === PcbParts.y1 ? 0.39 : 0.05)
  }

  const drawLabels = () => {
    label("A L C H E M Y", 0, 4.54, 0.32, 3.3)
    label("CAPABILITY GRAPH", 0, -2.79, 0.195, 2.45, Silver)
    label("FR-4   REV 2.0", 0, -4.48, 0.22, 3.4, Silver)
    label("U1 · ForkScript.Sandbox", 0, 2.81, 0.226, 4.16)
    label("J1 · R2.ReadBucket", -4.64, 2.03, 0.23, 3.36)
    label("U2 · DO SQLite", 4.64, 1.71, 0.24, 3.12)
    label("Y1 · DO Alarm", -4.64, -2.27, 0.24, 3)
    label("J2 · HMAC Webhook", 4.64, -2.1, 0.23, 3.2)
    label("MAIN", 2.59, 1.256, 0.225, 0.88, bus)
    label("FORK", 2.59, -0.536, 0.225, 0.88, forked ? Mint : Silver)
  }

  drawLabels()

  if (frozen || forked) {
    ctx.strokeStyle = forked ? Mint : Amber
    ctx.shadowBlur = 42
    ctx.shadowColor = ctx.strokeStyle
    ctx.lineWidth = 0.064
    ctx.beginPath()
    ctx.roundRect(-1.715, -2.075, 3.43, 3.43, 0.16)
    ctx.stroke()
    ctx.shadowBlur = 11
    ctx.stroke()
    ctx.shadowBlur = 0
  }

  for (const part of [PcbParts.j1, PcbParts.u1, PcbParts.u2]) {
    rect(part.x, part.y, part.w, part.h, Epoxy)
  }

  const chip = (text: string, x: number, y: number, size: number, max: number, color = Ivory) => {
    label(text, x, y, size, max, color, Epoxy)
  }

  chip('"Invoices"', -4.99, 1.07, 0.29, 1.58)

  for (let i = 0; i < 3; i += 1) {
    chip(`inv-409${i + 1}.json`, -4.99, 0.51 - 0.41 * i, 0.205, 1.64, Silver)
  }

  chip("CheckpointStore", 4.64, 0.83, 0.215, 2.24)
  chip(`${state?.storedCount ?? 0} STORED`, 4.64, 0.34, 0.36, 2.18, bus)
  chip(`CAS v${state?.version ?? 1}`, 4.64, -0.1, 0.21, 2.1, Silver)

  const drawDie = (telemetry: PcbBoardState) => {
    if (frozen) {
      chip("FROZEN", 0, 1.45, 0.49, 2.35, Amber)
      chip("SIGNED CONTINUATION", 0, 0.99, 0.196, 2.85)
      chip(telemetry.effect ?? "—", 0, 0.49, 0.253, 2.82, Amber)
      const loc = telemetry.location
      const pos = loc ? `${loc.line}:${loc.column}` : "—"
      chip(`#${telemetry.checkpointId?.slice(0, 8) ?? "—"}  ${pos}`, 0, 0.1, 0.206, 2.78)
      chip(`${telemetry.byteLength?.toLocaleString("en-US") ?? "—"} bytes`, 0, -0.4, 0.22, 2.78)
      chip(`SHA ${telemetry.fingerprint?.slice(0, 12) ?? "—"}`, 0, -0.78, 0.198, 2.82, Silver)
    } else {
      const tint = forked ? Mint : Ivory

      for (const side of [-1, 1]) {
        trace(
          [
            [0, 0.55],
            [0, 0.91],
            [side * 0.41, 1.32],
            [side * 0.41, 1.55],
          ],
          side === 1 ? tint : Amber,
          0.077
        )
        via(side * 0.41, 1.55, 0.085)
      }

      via(0, 0.55, 0.085)
      chip(forked ? `FORKED ×${telemetry.branchCount}` : telemetry.status.toUpperCase(), 0, -0.04, 0.46, 2.88, tint)
      chip("FORKABLE VM", 0, -0.61, 0.242, 2.68, Silver)
    }
  }

  drawDie(state ?? { status: "idle" })
  ctx.restore()
  paintAlarm(ctx, state?.alarmRemainingMs)
}
