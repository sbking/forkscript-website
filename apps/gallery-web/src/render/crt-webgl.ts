import type { PatchRun, PatchTrace, ResolvedPatch } from "#domain/patchbay"

export interface CrtRenderState {
  readonly resolved: ResolvedPatch
  readonly run: PatchRun | null
  readonly budgetLimit: number
  readonly hoveredTraceId: number | null
  readonly selectedTraceId: number | null
  readonly clock: number
  readonly reducedMotion: boolean
}

export interface CrtRenderer {
  readonly kind: "webgl2" | "canvas2d"
  readonly resize: () => void
  readonly render: (state: CrtRenderState) => void
  readonly traceAt: (clientX: number, clientY: number, state: CrtRenderState) => number | null
  readonly dispose: () => void
}

const vertexShaderSource = `#version 300 es
precision highp float;
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`

const fragmentShaderSource = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTraceTex;
uniform vec2 uResolution;
uniform float uTime;
out vec4 fragColor;

vec2 curveUv(vec2 uv) {
  vec2 centered = uv * 2.0 - 1.0;
  vec2 offset = centered.yx / vec2(4.6, 4.1);
  centered = centered + centered * offset * offset;
  return centered * 0.5 + 0.5;
}

float roundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

void main() {
  vec2 uv = curveUv(vUv);
  vec2 screenPos = uv * 2.0 - 1.0;
  float edgeDist = roundedBox(screenPos, vec2(0.985, 0.985), 0.12);
  float mask = 1.0 - smoothstep(-0.025, 0.015, edgeDist);

  if (mask <= 0.001 || uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    fragColor = vec4(0.018, 0.022, 0.021, 1.0);
    return;
  }

  vec2 texel = 1.0 / max(uResolution, vec2(1.0));
  vec4 core = texture(uTraceTex, uv);

  vec3 bloom = vec3(0.0);
  bloom += texture(uTraceTex, uv + vec2(texel.x * 2.5, 0.0)).rgb * 0.14;
  bloom += texture(uTraceTex, uv - vec2(texel.x * 2.5, 0.0)).rgb * 0.14;
  bloom += texture(uTraceTex, uv + vec2(0.0, texel.y * 2.5)).rgb * 0.14;
  bloom += texture(uTraceTex, uv - vec2(0.0, texel.y * 2.5)).rgb * 0.14;
  bloom += texture(uTraceTex, uv + vec2(texel.x * 5.0, texel.y * 5.0)).rgb * 0.08;
  bloom += texture(uTraceTex, uv + vec2(-texel.x * 5.0, texel.y * 5.0)).rgb * 0.08;
  bloom += texture(uTraceTex, uv + vec2(texel.x * 5.0, -texel.y * 5.0)).rgb * 0.08;
  bloom += texture(uTraceTex, uv + vec2(-texel.x * 5.0, -texel.y * 5.0)).rgb * 0.08;
  bloom += texture(uTraceTex, uv + vec2(texel.x * 10.0, 0.0)).rgb * 0.05;
  bloom += texture(uTraceTex, uv - vec2(texel.x * 10.0, 0.0)).rgb * 0.05;
  bloom += texture(uTraceTex, uv + vec2(0.0, texel.y * 10.0)).rgb * 0.05;
  bloom += texture(uTraceTex, uv - vec2(0.0, texel.y * 10.0)).rgb * 0.05;

  float radial = length(screenPos * vec2(0.85, 0.92));
  vec3 phosphorBase = mix(vec3(0.020, 0.068, 0.052), vec3(0.008, 0.024, 0.020), clamp(radial, 0.0, 1.0));

  float scanline = 0.945 + 0.055 * sin(uv.y * uResolution.y * 1.45);
  float shimmer = 0.985 + 0.015 * sin(uTime * 11.0 + uv.y * 8.0);

  vec3 color = phosphorBase + core.rgb * 1.18 + bloom * 0.92;
  color *= scanline * shimmer;

  float gloss = smoothstep(0.72, 0.18, length(uv - vec2(0.24, 0.14))) * 0.075;
  float rimSheen = smoothstep(0.04, 0.0, abs(uv.y - 0.045)) * smoothstep(0.9, 0.15, abs(uv.x - 0.5)) * 0.045;
  color += vec3(0.55, 0.80, 0.72) * (gloss + rimSheen);

  float vignette = 1.0 - smoothstep(0.58, 1.18, radial) * 0.52;
  color *= vignette * mask;

  fragColor = vec4(color, 1.0);
}
`

interface PlotBounds {
  readonly minVal: number
  readonly maxVal: number
  readonly maxSteps: number
  readonly plotLeft: number
  readonly plotRight: number
  readonly plotTop: number
  readonly plotBottom: number
}

const computeBounds = (run: PatchRun | null, budgetLimit: number, width: number, height: number): PlotBounds => {
  const isMonteCarlo = run !== null && run.request.handler === "monteCarlo"
  const plotLeft = width * 0.065
  const plotRight = isMonteCarlo ? width * 0.81 : width * 0.92
  const plotTop = height * 0.165
  const plotBottom = height * 0.825

  if (run === null || run.result.traces.length === 0) {
    return {
      minVal: 35,
      maxVal: 195,
      maxSteps: 4,
      plotLeft,
      plotRight,
      plotTop,
      plotBottom,
    }
  }

  let minVal = Math.min(budgetLimit - 12, 55)
  let maxVal = Math.max(budgetLimit + 25, 165)
  let maxSteps = 1

  for (const trace of run.result.traces) {
    if (trace.points.length - 1 > maxSteps) {
      maxSteps = trace.points.length - 1
    }

    for (const point of trace.points) {
      if (point < minVal) {
        minVal = point
      }

      if (point > maxVal) {
        maxVal = point
      }
    }
  }

  const pad = Math.max(12, (maxVal - minVal) * 0.12)

  return {
    minVal: minVal - pad,
    maxVal: maxVal + pad,
    maxSteps: Math.max(maxSteps, 3),
    plotLeft,
    plotRight,
    plotTop,
    plotBottom,
  }
}

const xForStep = (step: number, bounds: PlotBounds): number => {
  const trunkEnd = bounds.plotLeft + (bounds.plotRight - bounds.plotLeft) * 0.14

  if (step === 0) {
    return trunkEnd
  }

  const span = bounds.plotRight - trunkEnd

  return trunkEnd + (step / bounds.maxSteps) * span
}

const yForValue = (value: number, bounds: PlotBounds): number => {
  const ratio = (value - bounds.minVal) / Math.max(1, bounds.maxVal - bounds.minVal)

  return bounds.plotBottom - Math.max(0, Math.min(1, ratio)) * (bounds.plotBottom - bounds.plotTop)
}

const drawGraticule = (ctx: CanvasRenderingContext2D, width: number, height: number): void => {
  const padX = width * 0.055
  const padY = height * 0.12
  const w = width - padX * 2
  const h = height - padY * 2
  const cols = 8
  const rows = 6

  ctx.save()
  ctx.strokeStyle = "rgba(82, 224, 152, 0.11)"
  ctx.lineWidth = 1

  for (let c = 0; c <= cols; c += 1) {
    const x = Math.round(padX + (w * c) / cols) + 0.5
    ctx.beginPath()
    ctx.moveTo(x, padY)
    ctx.lineTo(x, padY + h)
    ctx.stroke()
  }

  for (let r = 0; r <= rows; r += 1) {
    const y = Math.round(padY + (h * r) / rows) + 0.5
    ctx.beginPath()
    ctx.moveTo(padX, y)
    ctx.lineTo(padX + w, y)
    ctx.stroke()
  }

  const midX = Math.round(padX + w * 0.5) + 0.5
  const midY = Math.round(padY + h * 0.5) + 0.5

  ctx.strokeStyle = "rgba(116, 245, 178, 0.28)"
  ctx.lineWidth = 1.1
  ctx.beginPath()
  ctx.moveTo(padX, midY)
  ctx.lineTo(padX + w, midY)
  ctx.moveTo(midX, padY)
  ctx.lineTo(midX, padY + h)
  ctx.stroke()

  ctx.strokeStyle = "rgba(130, 250, 190, 0.36)"
  const subX = w / (cols * 5)
  const subY = h / (rows * 5)

  for (let i = 0; i <= cols * 5; i += 1) {
    const tx = padX + i * subX
    const tick = i % 5 === 0 ? 5.5 : 2.6
    ctx.beginPath()
    ctx.moveTo(tx, midY - tick)
    ctx.lineTo(tx, midY + tick)
    ctx.stroke()
  }

  for (let i = 0; i <= rows * 5; i += 1) {
    const ty = padY + i * subY
    const tick = i % 5 === 0 ? 5.5 : 2.6
    ctx.beginPath()
    ctx.moveTo(midX - tick, ty)
    ctx.lineTo(midX + tick, ty)
    ctx.stroke()
  }

  ctx.restore()
}

type PlotPoint = readonly [number, number]

const tracePolyline = (trace: PatchTrace, bounds: PlotBounds): readonly PlotPoint[] => {
  const firstVal = trace.points[0] ?? 100

  const pts: PlotPoint[] = [
    [bounds.plotLeft, yForValue(firstVal, bounds)],
    [xForStep(0, bounds), yForValue(firstVal, bounds)],
  ]

  for (let i = 1; i < trace.points.length; i += 1) {
    const val = trace.points[i]

    if (val !== undefined) {
      pts.push([xForStep(i, bounds), yForValue(val, bounds)])
    }
  }

  return pts
}

const strokeSmoothPath = (ctx: CanvasRenderingContext2D, pts: readonly PlotPoint[]): void => {
  const [start] = pts

  if (start === undefined) {
    return
  }

  ctx.beginPath()
  ctx.moveTo(start[0], start[1])

  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1]
    const curr = pts[i]

    if (prev === undefined || curr === undefined) {
      continue
    }

    if (i === 1) {
      ctx.lineTo(curr[0], curr[1])
      continue
    }

    const midX = (prev[0] + curr[0]) * 0.5
    ctx.bezierCurveTo(midX, prev[1], midX, curr[1], curr[0], curr[1])
  }

  ctx.stroke()
}

const drawClipSpark = (ctx: CanvasRenderingContext2D, x: number, y: number, clock: number, emphasis: boolean): void => {
  const pulse = 0.88 + 0.12 * Math.sin(clock * 0.008 + x * 0.05)
  const radius = (emphasis ? 22 : 16) * pulse

  ctx.save()
  ctx.globalCompositeOperation = "lighter"

  const halo = ctx.createRadialGradient(x, y, 0, x, y, radius * 1.25)
  halo.addColorStop(0, "rgba(255, 224, 224, 0.72)")
  halo.addColorStop(0.24, "rgba(255, 58, 76, 0.56)")
  halo.addColorStop(0.6, "rgba(220, 22, 46, 0.20)")
  halo.addColorStop(1, "rgba(200, 14, 38, 0)")

  ctx.fillStyle = halo
  ctx.beginPath()
  ctx.arc(x, y, radius * 1.25, 0, Math.PI * 2)
  ctx.fill()

  const rays = 10

  for (let i = 0; i < rays; i += 1) {
    const angle = (i / rays) * Math.PI * 2 + clock * 0.0005
    const rayLen = (i % 2 === 0 ? radius * 1.05 : radius * 0.55) * (0.9 + 0.1 * Math.sin(clock * 0.011 + i * 2.1))
    ctx.strokeStyle = i % 2 === 0 ? "rgba(255, 165, 174, 0.72)" : "rgba(255, 62, 82, 0.54)"
    ctx.lineWidth = i % 2 === 0 ? 1.35 : 0.9
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + Math.cos(angle) * rayLen, y + Math.sin(angle) * rayLen)
    ctx.stroke()
  }

  ctx.fillStyle = "rgba(255, 244, 245, 0.92)"
  ctx.beginPath()
  ctx.arc(x, y, emphasis ? 3.2 : 2.2, 0, Math.PI * 2)
  ctx.fill()

  ctx.restore()
}

const drawMonteCarloHistogram = (
  ctx: CanvasRenderingContext2D,
  traces: readonly PatchTrace[],
  bounds: PlotBounds,
  width: number
): void => {
  const bins = 12
  const counts = Array.from({ length: bins }, () => 0)
  let maxCount = 1

  for (const trace of traces) {
    if (trace.status !== "settled") {
      continue
    }

    const ratio = (trace.balance - bounds.minVal) / Math.max(1, bounds.maxVal - bounds.minVal)
    const idx = Math.max(0, Math.min(bins - 1, Math.floor(ratio * bins)))
    const next = (counts[idx] ?? 0) + 1
    counts[idx] = next

    if (next > maxCount) {
      maxCount = next
    }
  }

  const barLeft = bounds.plotRight + 10
  const maxBarW = Math.max(24, width * 0.935 - barLeft)
  const binH = (bounds.plotBottom - bounds.plotTop) / bins

  ctx.save()
  ctx.globalCompositeOperation = "source-over"
  ctx.strokeStyle = "rgba(120, 232, 192, 0.28)"
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(barLeft - 3, bounds.plotTop)
  ctx.lineTo(barLeft - 3, bounds.plotBottom)
  ctx.stroke()

  for (let i = 0; i < bins; i += 1) {
    const count = counts[i] ?? 0

    if (count === 0) {
      continue
    }

    const barW = (count / maxCount) * maxBarW
    const y = bounds.plotBottom - (i + 1) * binH + 3
    const h = Math.max(3, binH - 6)
    const grad = ctx.createLinearGradient(barLeft, y, barLeft + barW, y)
    grad.addColorStop(0, "rgba(245, 178, 56, 0.58)")
    grad.addColorStop(1, "rgba(68, 224, 212, 0.82)")
    ctx.fillStyle = grad
    ctx.fillRect(barLeft, y, barW, h)
  }

  ctx.restore()
}

const clippedStrokeStyle = (isFocused: boolean, dimmed: boolean, isMonteCarlo: boolean): string => {
  if (isFocused) {
    return "rgba(255, 118, 134, 0.92)"
  }

  if (dimmed) {
    return "rgba(220, 48, 70, 0.18)"
  }

  return isMonteCarlo ? "rgba(255, 62, 86, 0.22)" : "rgba(245, 52, 76, 0.62)"
}

const clippedLineWidth = (isFocused: boolean, isMonteCarlo: boolean): number => {
  if (isFocused) {
    return 3.1
  }

  return isMonteCarlo ? 1.2 : 1.95
}

const monteCarloStrokeStyle = (isFocused: boolean, dimmed: boolean): string => {
  if (isFocused) {
    return "rgba(255, 240, 178, 0.94)"
  }

  return dimmed ? "rgba(180, 160, 78, 0.08)" : "rgba(248, 186, 68, 0.18)"
}

const branchStrokeStyle = (
  ctx: CanvasRenderingContext2D,
  bounds: PlotBounds,
  isFocused: boolean,
  isPeak: boolean,
  dimmed: boolean
): CanvasGradient => {
  const grad = ctx.createLinearGradient(bounds.plotLeft, 0, bounds.plotRight, 0)

  if (isFocused) {
    grad.addColorStop(0, "rgba(196, 255, 255, 0.94)")
    grad.addColorStop(1, "rgba(242, 255, 248, 0.98)")

    return grad
  }

  if (isPeak) {
    grad.addColorStop(0, "rgba(64, 224, 250, 0.92)")
    grad.addColorStop(0.55, "rgba(56, 236, 210, 0.90)")
    grad.addColorStop(1, "rgba(116, 252, 184, 0.96)")

    return grad
  }

  if (dimmed) {
    grad.addColorStop(0, "rgba(44, 162, 184, 0.16)")
    grad.addColorStop(1, "rgba(48, 172, 114, 0.14)")

    return grad
  }

  grad.addColorStop(0, "rgba(42, 204, 236, 0.56)")
  grad.addColorStop(0.6, "rgba(46, 214, 168, 0.52)")
  grad.addColorStop(1, "rgba(76, 234, 132, 0.62)")

  return grad
}

const branchLineWidth = (isFocused: boolean, isPeak: boolean): number => {
  if (isFocused) {
    return 3.4
  }

  return isPeak ? 2.8 : 1.95
}

const drawStandbyBeam = (ctx: CanvasRenderingContext2D, width: number, height: number, clock: number): void => {
  const midY = height * 0.5

  ctx.save()
  ctx.globalCompositeOperation = "lighter"
  ctx.strokeStyle = "rgba(74, 238, 198, 0.72)"
  ctx.lineWidth = 2.1
  ctx.beginPath()
  ctx.moveTo(width * 0.08, midY)

  for (let i = 0; i <= 48; i += 1) {
    const t = i / 48
    const x = width * (0.08 + t * 0.84)
    const ripple = Math.sin(t * 24 + clock * 0.004) * 2.2
    ctx.lineTo(x, midY + ripple)
  }

  ctx.stroke()
  ctx.restore()
}

const drawLimitLine = (ctx: CanvasRenderingContext2D, budgetLimit: number, bounds: PlotBounds): void => {
  const limitY = yForValue(budgetLimit, bounds)

  ctx.save()
  ctx.strokeStyle = "rgba(255, 76, 98, 0.62)"
  ctx.lineWidth = 1.35
  ctx.setLineDash([6, 5])
  ctx.beginPath()
  ctx.moveTo(bounds.plotLeft, limitY)
  ctx.lineTo(bounds.plotRight, limitY)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.fillStyle = "rgba(255, 118, 132, 0.88)"
  ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace"
  ctx.fillText(`LIMIT ${budgetLimit}`, bounds.plotLeft + 4, Math.max(bounds.plotTop + 10, limitY - 6))
  ctx.restore()
}

const peakTraceId = (traces: readonly PatchTrace[]): number => {
  let peakId = -1
  let peakBal = -Infinity

  for (const trace of traces) {
    if (trace.status === "settled" && trace.balance > peakBal) {
      peakBal = trace.balance
      peakId = trace.id
    }
  }

  return peakId
}

const drawSettledEndpoints = (
  ctx: CanvasRenderingContext2D,
  pts: readonly PlotPoint[],
  isFocused: boolean,
  isPeak: boolean,
  isSingle: boolean
): void => {
  if (isFocused || isPeak || isSingle) {
    const end = pts.at(-1)

    if (end !== undefined) {
      ctx.fillStyle = isFocused ? "#ffffff" : "#b8fff0"
      ctx.beginPath()
      ctx.arc(end[0], end[1], isFocused ? 4.4 : 3.2, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  if (!isFocused) {
    return
  }

  for (let i = 1; i < pts.length; i += 1) {
    const pt = pts[i]

    if (pt === undefined) {
      continue
    }

    ctx.strokeStyle = "rgba(220, 255, 248, 0.75)"
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.arc(pt[0], pt[1], 4.2, 0, Math.PI * 2)
    ctx.stroke()
  }
}

const paintTraces = (
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: CrtRenderState,
  fadeAlpha: number
): void => {
  ctx.save()
  ctx.globalCompositeOperation = "source-over"
  ctx.fillStyle = `rgba(3, 12, 9, ${fadeAlpha})`
  ctx.fillRect(0, 0, width, height)
  ctx.restore()

  drawGraticule(ctx, width, height)

  const { resolved, run, budgetLimit, hoveredTraceId, selectedTraceId, clock } = state

  if (resolved.status !== "patched" || run === null) {
    drawStandbyBeam(ctx, width, height, clock)

    return
  }

  const bounds = computeBounds(run, budgetLimit, width, height)
  const { traces } = run.result
  const focusId = hoveredTraceId ?? selectedTraceId

  if (resolved.middleware === "budgetCap") {
    drawLimitLine(ctx, budgetLimit, bounds)
  }

  const peakId = peakTraceId(traces)
  const isMonteCarlo = resolved.handler === "monteCarlo"
  const isSingle = resolved.handler === "singleRun"

  ctx.save()
  ctx.lineCap = "round"
  ctx.lineJoin = "round"
  ctx.globalCompositeOperation = "lighter"

  for (const trace of traces) {
    const pts = tracePolyline(trace, bounds)
    const isFocused = focusId === trace.id
    const isPeak = trace.id === peakId && !isMonteCarlo
    const dimmed = focusId !== null && !isFocused

    if (trace.status === "clipped") {
      ctx.strokeStyle = clippedStrokeStyle(isFocused, dimmed, isMonteCarlo)
      ctx.lineWidth = clippedLineWidth(isFocused, isMonteCarlo)
      strokeSmoothPath(ctx, pts)

      const end = pts.at(-1)

      if (end !== undefined && (!isMonteCarlo || isFocused || trace.id % 3 === 0)) {
        drawClipSpark(ctx, end[0], end[1], clock, isFocused)
      }

      continue
    }

    if (isMonteCarlo) {
      ctx.strokeStyle = monteCarloStrokeStyle(isFocused, dimmed)
      ctx.lineWidth = isFocused ? 2.8 : 1.35
    } else if (isSingle) {
      ctx.strokeStyle = "rgba(104, 248, 200, 0.96)"
      ctx.lineWidth = 3
    } else {
      ctx.strokeStyle = branchStrokeStyle(ctx, bounds, isFocused, isPeak, dimmed)
      ctx.lineWidth = branchLineWidth(isFocused, isPeak)
    }

    strokeSmoothPath(ctx, pts)
    drawSettledEndpoints(ctx, pts, isFocused, isPeak, isSingle)
  }

  if (isMonteCarlo) {
    drawMonteCarloHistogram(ctx, traces, bounds, width)
  }

  ctx.restore()
}

const compileShader = (gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null => {
  const shader = gl.createShader(type)

  if (shader === null) {
    return null
  }

  gl.shaderSource(shader, source)
  gl.compileShader(shader)

  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true) {
    gl.deleteShader(shader)

    return null
  }

  return shader
}

const createProgram = (gl: WebGL2RenderingContext): WebGLProgram | null => {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertexShaderSource)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragmentShaderSource)

  if (vs === null || fs === null) {
    if (vs !== null) {
      gl.deleteShader(vs)
    }

    if (fs !== null) {
      gl.deleteShader(fs)
    }

    return null
  }

  const program = gl.createProgram()

  if (program === null) {
    gl.deleteShader(vs)
    gl.deleteShader(fs)

    return null
  }

  gl.attachShader(program, vs)
  gl.attachShader(program, fs)
  gl.linkProgram(program)
  gl.deleteShader(vs)
  gl.deleteShader(fs)

  if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) {
    gl.deleteProgram(program)

    return null
  }

  return program
}

const distanceToSegment = (px: number, py: number, ax: number, ay: number, bx: number, by: number): number => {
  const dx = bx - ax
  const dy = by - ay
  const lenSq = dx * dx + dy * dy

  if (lenSq <= 0.0001) {
    return Math.hypot(px - ax, py - ay)
  }

  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq))

  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

const pickTraceAt = (
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  state: CrtRenderState
): number | null => {
  if (state.resolved.status !== "patched" || state.run === null) {
    return null
  }

  const rect = canvas.getBoundingClientRect()

  if (rect.width <= 0 || rect.height <= 0) {
    return null
  }

  const px = clientX - rect.left
  const py = clientY - rect.top
  const bounds = computeBounds(state.run, state.budgetLimit, rect.width, rect.height)
  let bestId: number | null = null
  let bestDist = 26

  for (const trace of state.run.result.traces) {
    const pts = tracePolyline(trace, bounds)

    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1]
      const b = pts[i]

      if (a === undefined || b === undefined) {
        continue
      }

      const d = distanceToSegment(px, py, a[0], a[1], b[0], b[1])

      if (d < bestDist) {
        bestDist = d
        bestId = trace.id
      }
    }
  }

  return bestId
}

const noop = (): void => undefined

const createWebGlRenderer = (
  canvas: HTMLCanvasElement,
  gl: WebGL2RenderingContext,
  traceCanvas: HTMLCanvasElement,
  traceCtx: CanvasRenderingContext2D
): CrtRenderer | null => {
  const program = createProgram(gl)
  const buffer = gl.createBuffer()
  const texture = gl.createTexture()

  if (program === null || buffer === null || texture === null) {
    if (program !== null) {
      gl.deleteProgram(program)
    }

    if (buffer !== null) {
      gl.deleteBuffer(buffer)
    }

    if (texture !== null) {
      gl.deleteTexture(texture)
    }

    return null
  }

  let cssWidth = 480
  let cssHeight = 360
  let dpr = 1
  let initializedTrace = false

  const posLoc = gl.getAttribLocation(program, "aPos")
  const texLoc = gl.getUniformLocation(program, "uTraceTex")
  const resLoc = gl.getUniformLocation(program, "uResolution")
  const timeLoc = gl.getUniformLocation(program, "uTime")

  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)

  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)

  canvas.dataset.renderer = "webgl2"

  const resize = () => {
    const rect = canvas.getBoundingClientRect()
    cssWidth = Math.max(240, Math.round(rect.width))
    cssHeight = Math.max(180, Math.round(rect.height))
    dpr = Math.min(2, globalThis.devicePixelRatio || 1)
    const pixelW = Math.round(cssWidth * dpr)
    const pixelH = Math.round(cssHeight * dpr)

    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW
      canvas.height = pixelH
      traceCanvas.width = pixelW
      traceCanvas.height = pixelH
      initializedTrace = false
    }

    gl.viewport(0, 0, pixelW, pixelH)
  }

  resize()

  const render = (state: CrtRenderState) => {
    traceCtx.setTransform(dpr, 0, 0, dpr, 0, 0)
    const fade = !initializedTrace || state.reducedMotion ? 1 : 0.56
    initializedTrace = true
    paintTraces(traceCtx, cssWidth, cssHeight, state, fade)

    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, traceCanvas)

    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.enableVertexAttribArray(posLoc)
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.uniform1i(texLoc, 0)
    gl.uniform2f(resLoc, canvas.width, canvas.height)
    gl.uniform1f(timeLoc, state.clock * 0.001)

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  const dispose = () => {
    gl.deleteTexture(texture)
    gl.deleteBuffer(buffer)
    gl.deleteProgram(program)
  }

  return {
    kind: "webgl2",
    resize,
    render,
    traceAt: (x, y, state) => pickTraceAt(canvas, x, y, state),
    dispose,
  }
}

export const createCrtRenderer = (canvas: HTMLCanvasElement): CrtRenderer => {
  const traceCanvas = document.createElement("canvas")
  const traceCtx = traceCanvas.getContext("2d")
  const gl = canvas.getContext("webgl2", { alpha: false, antialias: true, powerPreference: "high-performance" })

  if (gl !== null && traceCtx !== null) {
    const webgl = createWebGlRenderer(canvas, gl, traceCanvas, traceCtx)

    if (webgl !== null) {
      return webgl
    }
  }

  let cssWidth = 480
  let cssHeight = 360
  let dpr = 1
  let initializedTrace = false
  const ctx2d = canvas.getContext("2d")
  canvas.dataset.renderer = "canvas2d"

  const resize2d = () => {
    const rect = canvas.getBoundingClientRect()
    cssWidth = Math.max(240, Math.round(rect.width))
    cssHeight = Math.max(180, Math.round(rect.height))
    dpr = Math.min(2, globalThis.devicePixelRatio || 1)
    const pixelW = Math.round(cssWidth * dpr)
    const pixelH = Math.round(cssHeight * dpr)

    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW
      canvas.height = pixelH
      initializedTrace = false
    }
  }

  resize2d()

  return {
    kind: "canvas2d",
    resize: resize2d,
    render: (state) => {
      if (ctx2d === null) {
        return
      }

      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0)
      const fade = !initializedTrace || state.reducedMotion ? 1 : 0.3
      initializedTrace = true
      paintTraces(ctx2d, cssWidth, cssHeight, state, fade)
    },
    traceAt: (x, y, state) => pickTraceAt(canvas, x, y, state),
    dispose: noop,
  }
}
