import type { Badge } from "#domain/badges"

import { drawBadge } from "./badge-art.ts"
import { badgeMaterials } from "./badge-sheet.ts"
import type { BadgeLanding } from "./badge-sheet.ts"
import { add3, cross3, len3, norm3, scale3, sub3 } from "./math3d.ts"
import type { Vec3 } from "./math3d.ts"
import { StudioFillLightDir, StudioKeyLightDir } from "./scene.ts"

export const CardUniformBytes = 6 * 4 * Float32Array.BYTES_PER_ELEMENT

export interface CardSurface {
  readonly draw: (frame: Float32Array<ArrayBuffer>) => void
  readonly dispose: () => void
}

export type CreateCard = (
  canvas: HTMLCanvasElement,
  artwork: HTMLCanvasElement,
  probe: HTMLImageElement | null
) => CardSurface | null

interface CardStudio {
  readonly create: CreateCard
  readonly probe: HTMLImageElement | null
  readonly target: (rect: DOMRect) => BadgeLanding
  readonly eye: Vec3
  readonly time: number
}

export const createTiltAxis = () => {
  let value = 0
  let velocity = 0
  let target = 0

  return {
    aim: (position: number) => {
      target = Math.max(-1, Math.min(1, position))
    },
    get moving() {
      return value !== target || velocity !== 0
    },
    step: (seconds: number) => {
      const decay = Math.exp(-26 * seconds)
      const error = value - target
      const slope = velocity + 26 * error
      value = target + (error + slope * seconds) * decay
      velocity = (velocity - 26 * slope * seconds) * decay

      if (Math.abs(value - target) < 0.0004 && Math.abs(velocity) < 0.01) {
        velocity = 0
        value = target
      }

      return value
    },
  }
}

const writeVector = (frame: Float32Array, offset: number, v: Vec3) => {
  frame[offset] = v.x
  frame[offset + 1] = v.y
  frame[offset + 2] = v.z
}

const cardLighting = (canvas: HTMLCanvasElement, badge: Badge, landing: BadgeLanding, studio: CardStudio) => {
  const frame = new Float32Array(new ArrayBuffer(CardUniformBytes))
  const right = norm3(landing.right)
  const up = norm3(landing.up)
  const outward = norm3(cross3(right, up))
  const eye = sub3(studio.eye, landing.center)
  frame[0] = badgeMaterials[badge]
  frame[1] = Number(studio.probe !== null)
  frame[2] = studio.time
  frame[3] = Math.max(1.74 / canvas.width, 0.94 / canvas.height)
  frame[7] = 1 / canvas.width
  frame[11] = 1 / canvas.height
  frame[15] = len3(landing.right)
  frame[19] = len3(landing.up)
  writeVector(frame, 16, StudioKeyLightDir)
  writeVector(frame, 20, StudioFillLightDir)

  return (x: number, y: number) => {
    const tilt = add3(scale3(right, x * 0.24), scale3(up, y * 0.2))
    const normal = norm3(add3(outward, tilt))
    writeVector(frame, 4, sub3(eye, scale3(tilt, len3(eye) * 0.23)))
    writeVector(frame, 8, normal)
    writeVector(frame, 12, norm3(cross3(up, normal)))

    return frame
  }
}

type AttachCard = (dialog: HTMLDialogElement, badge: Badge) => () => void

export const cardStudios = new WeakMap<HTMLCanvasElement, AttachCard>()

export const mountCardFoil = (dialog: HTMLDialogElement, badge: Badge, studio: CardStudio): (() => void) | null => {
  const slot = dialog.querySelector<HTMLElement>(".insert-foil")

  if (slot === null) {
    return null
  }

  const rect = slot.getBoundingClientRect()
  const canvas = document.createElement("canvas")
  const artwork = document.createElement("canvas")
  const dpr = globalThis.devicePixelRatio || 1
  canvas.width = Math.max(1, Math.round(rect.width * dpr))
  canvas.height = Math.max(1, Math.round(rect.height * dpr))
  const scale = Math.max(1, canvas.width / 174, canvas.height / 94)
  artwork.width = Math.ceil(180 * scale)
  artwork.height = Math.ceil(100 * scale)
  const ctx = artwork.getContext("2d")

  if (ctx === null) {
    return null
  }

  drawBadge(ctx, badge, 0, 0, artwork.width, artwork.height)
  const surface = studio.create(canvas, artwork, studio.probe)

  if (surface === null) {
    return null
  }

  const light = cardLighting(canvas, badge, studio.target(rect), studio)
  const motion = globalThis.matchMedia("(prefers-reduced-motion: reduce)")
  const x = createTiltAxis()
  const y = createTiltAxis()
  let last = 0
  let frame = 0

  const draw = (now: number) => {
    const dt = Math.max(0, (now - last) / 1000)
    last = now
    surface.draw(light(x.step(dt), y.step(dt)))
    frame = x.moving || y.moving ? requestAnimationFrame(draw) : 0
  }

  const aim = (u: number, v: number) => {
    if (motion.matches) {
      return
    }

    x.aim(u)
    y.aim(v)

    if (frame === 0 && (x.moving || y.moving)) {
      last = performance.now()
      frame = requestAnimationFrame(draw)
    }
  }

  const point = (event: PointerEvent) => {
    const box = dialog.getBoundingClientRect()
    aim((2 * (event.clientX - box.left)) / box.width - 1, 1 - (2 * (event.clientY - box.top)) / box.height)
  }

  const rest = () => {
    aim(0, 0)
  }

  const reset = () => {
    cancelAnimationFrame(frame)
    frame = 0
    x.aim(0)
    y.aim(0)
    surface.draw(light(x.step(1), y.step(1)))
  }

  reset()
  slot.append(canvas)
  motion.addEventListener("change", reset)
  dialog.addEventListener("pointermove", point)
  dialog.addEventListener("pointerleave", rest)

  return () => {
    cancelAnimationFrame(frame)
    motion.removeEventListener("change", reset)
    dialog.removeEventListener("pointermove", point)
    dialog.removeEventListener("pointerleave", rest)
    canvas.remove()
    surface.dispose()
  }
}
