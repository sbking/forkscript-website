import { BadgeSchema } from "#domain/badges"
import type { Badge } from "#domain/badges"

import type { BadgePose } from "../render/rack3d/badge-sheet.ts"
import { smootherStep } from "../render/rack3d/controls.ts"
import type { Rack3dRenderer } from "../render/rack3d/renderer.ts"

interface Corner {
  velocity: number
  lift: number
  tilt: number
}

const stepCorner = (corner: Corner, target: number, tilt: number, dt: number, reduced: boolean) => {
  const steps = Math.max(1, Math.ceil(dt / 0.008))
  const h = dt / steps

  for (let i = 0; i < steps; i += 1) {
    corner.velocity += (610 * (target - corner.lift) - 36 * corner.velocity) * h
    corner.lift += corner.velocity * h
  }

  if (reduced || (Math.abs(corner.lift - target) < 0.0005 && Math.abs(corner.velocity) < 0.01)) {
    corner.lift = target
    corner.velocity = 0
  }

  corner.tilt += (tilt - corner.tilt) * (1 - Math.exp(-24 * dt))

  return corner.lift > 0 ? Math.round(corner.tilt * 1000) / 1000 : 0
}

export const createBadgeMotion = (renderer: Rack3dRenderer, onLanding: () => void) => {
  const corners = BadgeSchema.literals.map((badge) => ({ badge, velocity: 0, lift: 0, tilt: 0 }))
  let poses: readonly BadgePose[] = []
  let moving = false
  let hover: Badge | undefined
  let tilt = 0

  const point = (event: PointerEvent) => {
    const button = event.target
    hover = undefined

    if (event.pointerType === "touch" || !(button instanceof Element) || !button.classList.contains("rack-badge")) {
      return
    }

    hover = BadgeSchema.literals.find((name) => button.id === `badge-${name}`)
    const box = button.getBoundingClientRect()
    tilt = (event.clientX - box.x) / box.width - (event.clientY - box.y) / box.height
  }

  const hoverLift = (name: Badge, focus: string | null, active: Badge | null) =>
    active === name || (active === null && (hover === name || focus === `badge-${name}`))

  const transfer = (previous: BadgePose | undefined, dialog: HTMLDialogElement | null, dt: number) => {
    const old = previous?.travel ?? 0
    const landing = previous?.landing ?? null

    if (dialog === null) {
      const travel = Math.max(0, Math.min(old, 0.81) - dt / 0.54)

      return { travel, landing: travel === 0 ? null : landing }
    }

    if (old === 1) {
      return { travel: old, landing }
    }

    const slot = dialog.querySelector(".insert-foil")
    const travel = Math.min(1, old + dt / 0.71)
    dialog.style.setProperty("--arrival", String(smootherStep((travel - 0.75) / 0.25)))

    return { travel, landing: slot === null ? null : renderer.badgeTarget(slot.getBoundingClientRect()) }
  }

  const step = (active: Badge | null, reduced: boolean, dt: number): readonly BadgePose[] => {
    const dialog = active === null ? null : document.querySelector<HTMLDialogElement>("#badge-card")

    if (reduced) {
      dialog?.style.removeProperty("--arrival")
    }

    const focus = document.activeElement
    const focusId = focus?.matches(".rack-badge:focus-visible") === true ? focus.id : null

    if (active === null && hover === undefined && focusId === null && !moving) {
      return poses
    }

    let changed = false
    moving = false

    const next = corners.map((corner, index) => {
      const { badge } = corner
      const previous = poses[index]
      const attached = active === badge
      const old = previous?.travel ?? 0
      const target = !reduced && hoverLift(badge, focusId, active) ? 0.27 : 0
      const angle = stepCorner(corner, target, hover === badge ? tilt : 0, dt, reduced)

      const { travel, landing } = reduced
        ? { travel: Number(attached), landing: null }
        : transfer(previous, attached ? dialog : null, dt)

      if (active === null && old > 0 && travel === 0) {
        onLanding()
      }

      moving ||= corner.lift !== 0 || travel !== 0

      if (previous?.lift === corner.lift && previous.tilt === angle && old === travel) {
        return previous
      }

      changed = true

      return { badge, lift: corner.lift, tilt: angle, travel, landing }
    })

    if (changed) {
      poses = next
    }

    return poses
  }

  return {
    point,
    step,
    leave: () => {
      hover = undefined
    },
  }
}
