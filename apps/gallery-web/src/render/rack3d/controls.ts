import type { WorkId } from "#domain/catalog"

export const KnobSweepRad = Math.PI * 1.5

export const KnobCenterDeadZonePx = 8

export const CartridgeHoverGraceMs = 85

export const CartridgeInsertDurationMs = 700

export const CartridgeLockInDurationMs = 145

export const CartridgeExpandDurationMs = 265

export const CartridgeTotalLaunchMs = CartridgeInsertDurationMs + CartridgeLockInDurationMs + CartridgeExpandDurationMs

export const unwrapAngleDelta = (prevAngle: number, nextAngle: number): number => {
  const twoPi = Math.PI * 2
  const raw = nextAngle - prevAngle

  return ((((raw + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI
}

export interface RadialKnobDragState {
  readonly id: "limit" | "samples"
  readonly centerX: number
  readonly centerY: number
  readonly lastAngle: number | null
  readonly rawValue: number
  readonly lastValue: number
}

export const startRadialKnobDrag = (options: {
  readonly id: "limit" | "samples"
  readonly centerX: number
  readonly centerY: number
  readonly pointerX: number
  readonly pointerY: number
  readonly startValue: number
}): RadialKnobDragState => {
  const dx = options.pointerX - options.centerX
  const dy = options.pointerY - options.centerY
  const radius = Math.hypot(dx, dy)
  const lastAngle = radius < KnobCenterDeadZonePx ? null : Math.atan2(dy, dx)

  return {
    id: options.id,
    centerX: options.centerX,
    centerY: options.centerY,
    lastAngle,
    rawValue: options.startValue,
    lastValue: options.startValue,
  }
}

export interface RadialKnobStepResult {
  readonly next: RadialKnobDragState
  readonly emittedValue: number | null
}

export const stepRadialKnobDrag = (
  state: RadialKnobDragState,
  pointerX: number,
  pointerY: number,
  bounds: {
    readonly min: number
    readonly max: number
    readonly step: number
  }
): RadialKnobStepResult => {
  const dx = pointerX - state.centerX
  const dy = pointerY - state.centerY
  const radius = Math.hypot(dx, dy)

  if (radius < KnobCenterDeadZonePx) {
    return { next: state, emittedValue: null }
  }

  const angle = Math.atan2(dy, dx)

  if (state.lastAngle === null) {
    return {
      next: { ...state, lastAngle: angle },
      emittedValue: null,
    }
  }

  const delta = unwrapAngleDelta(state.lastAngle, angle)
  const span = Math.max(1, bounds.max - bounds.min)
  const unclampedRaw = state.rawValue + (delta / KnobSweepRad) * span
  const rawValue = Math.max(bounds.min, Math.min(bounds.max, unclampedRaw))
  const stepped = bounds.min + Math.round((rawValue - bounds.min) / bounds.step) * bounds.step
  const clampedValue = Math.max(bounds.min, Math.min(bounds.max, stepped))
  const changed = clampedValue !== state.lastValue

  return {
    next: {
      ...state,
      lastAngle: angle,
      rawValue,
      lastValue: clampedValue,
    },
    emittedValue: changed ? clampedValue : null,
  }
}

export interface CartridgeHoverState {
  readonly current: WorkId | null
  readonly pendingLeaveAtMs: number | null
}

export const createCartridgeHoverState = (): CartridgeHoverState => ({
  current: null,
  pendingLeaveAtMs: null,
})

export interface CartridgeHoverStepResult {
  readonly next: CartridgeHoverState
  readonly changed: boolean
  readonly workId: WorkId | null
}

export const stepCartridgeHover = (
  state: CartridgeHoverState,
  hitWorkId: WorkId | null,
  nowMs: number,
  graceMs = CartridgeHoverGraceMs
): CartridgeHoverStepResult => {
  if (hitWorkId !== null) {
    const changed = state.current !== hitWorkId

    return {
      next: { current: hitWorkId, pendingLeaveAtMs: null },
      changed,
      workId: hitWorkId,
    }
  }

  if (state.current === null) {
    return {
      next: state,
      changed: false,
      workId: null,
    }
  }

  if (state.pendingLeaveAtMs === null) {
    return {
      next: { current: state.current, pendingLeaveAtMs: nowMs + graceMs },
      changed: false,
      workId: state.current,
    }
  }

  if (nowMs >= state.pendingLeaveAtMs) {
    return {
      next: { current: null, pendingLeaveAtMs: null },
      changed: true,
      workId: null,
    }
  }

  return {
    next: state,
    changed: false,
    workId: state.current,
  }
}

export type CartridgeLaunchPhase = "inserting" | "lockin" | "expanding" | "done"

export interface CartridgeLaunchProgress {
  readonly phase: CartridgeLaunchPhase
  readonly insertProgress: number
  readonly lockInProgress: number
  readonly expandProgress: number
  readonly totalProgress: number
}

export const smootherStep = (progress: number): number => {
  const t = Math.max(0, Math.min(1, progress))

  return t * t * t * (10 + t * (-15 + t * 6))
}

export const evaluateCartridgeLaunch = (elapsedMs: number): CartridgeLaunchProgress => {
  const clamped = Math.max(0, elapsedMs)
  const insertProgress = Math.min(1, clamped / CartridgeInsertDurationMs)
  const lockStart = CartridgeInsertDurationMs
  const expandStart = CartridgeInsertDurationMs + CartridgeLockInDurationMs
  const lockInProgress = Math.max(0, Math.min(1, (clamped - lockStart) / CartridgeLockInDurationMs))
  const expandProgress = Math.max(0, Math.min(1, (clamped - expandStart) / CartridgeExpandDurationMs))
  const totalProgress = Math.min(1, clamped / CartridgeTotalLaunchMs)

  if (clamped < lockStart) {
    return {
      phase: "inserting",
      insertProgress,
      lockInProgress: 0,
      expandProgress: 0,
      totalProgress,
    }
  }

  if (clamped < expandStart) {
    return {
      phase: "lockin",
      insertProgress: 1,
      lockInProgress: smootherStep(lockInProgress),
      expandProgress: 0,
      totalProgress,
    }
  }

  if (clamped < CartridgeTotalLaunchMs) {
    return {
      phase: "expanding",
      insertProgress: 1,
      lockInProgress: 1,
      expandProgress: smootherStep(expandProgress),
      totalProgress,
    }
  }

  return {
    phase: "done",
    insertProgress: 1,
    lockInProgress: 1,
    expandProgress: 1,
    totalProgress: 1,
  }
}

export interface ToggleThrow {
  angle: number
  velocity: number
}

export const stepToggleThrow = (spring: ToggleThrow, on: boolean, dt: number, snap: boolean): number => {
  const target = on ? 0.64 : -0.64
  const offset = spring.angle - target

  if (snap || (Math.abs(offset) < 0.0001 && Math.abs(spring.velocity) < 0.001)) {
    spring.angle = target
    spring.velocity = 0

    return target
  }

  const t = Math.max(0, dt)
  const damping = 23
  const frequency = 34
  const decay = Math.exp(-damping * t)
  const c = Math.cos(frequency * t)
  const s = Math.sin(frequency * t)
  const amplitude = (spring.velocity + damping * offset) / frequency
  const displacement = offset * c + amplitude * s
  spring.angle = target + decay * displacement
  spring.velocity = decay * (frequency * (amplitude * c - offset * s) - damping * displacement)

  return spring.angle
}
