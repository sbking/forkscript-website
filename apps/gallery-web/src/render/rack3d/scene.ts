import type { Badge } from "#domain/badges"
import type { WorkId } from "#domain/catalog"
import { workById } from "#domain/catalog"
import type {
  BranchMode,
  CableId,
  InputJackId,
  JackId,
  OutputJackId,
  PatchRun,
  PatchWiring,
  ProgramId,
  SingleBias,
} from "#domain/patchbay"
import {
  branchModes,
  cablesOf,
  isCompatibleConnection,
  MaxSamples,
  MinSamples,
  programIds,
  programSpecs,
  resolvePatch,
} from "#domain/patchbay"

import { addBadgeSheets } from "./badge-sheet.ts"
import type { BadgePose } from "./badge-sheet.ts"
import { smootherStep, stepToggleThrow } from "./controls.ts"
import type { ToggleThrow, CartridgeLaunchPhase } from "./controls.ts"
import type { MeshWriter, MeshBuilder, MeshData, RgbColor, HardwareDetail } from "./geometry.ts"
import {
  addBeveledBox,
  addFlatQuad,
  addPaperSheet,
  paperPoint,
  StudioKeyLightDir,
  addBeveledFrame,
  addCrtHood,
  addCableTube,
  addCartridge,
  addCartridgePocket,
  addCurvedCrtDome,
  addJackPlug,
  addJackSocket,
  addKnurledKnob,
  addLedDome,
  addPushButton,
  addRingZ,
  addRectSlope,
  addScrew,
  addToggleSwitch,
  addWoodCheek,
  addSidecarCheek,
  apronBuilder,
  createMeshBuilder,
  MatId,
  VertexStrideFloats,
  PushButtonIdleHeight,
  PushButtonMinHeight,
} from "./geometry.ts"
import type { CartridgeLayout, GuideAnchorSpec, RackLayoutMode, RackLayoutSpec, Rect2D } from "./layout.ts"
import {
  apronPoint,
  apronMatrix,
  ApronHingeY,
  ApronLipZ,
  ApronSin,
  ApronCos,
  onApron,
  badgeRects,
  BadgeFaceZ,
  chassisBottomY,
  cartridgeDockOf,
  DeskY,
  LiveAppsPlaqueRect,
  liveAppsPlaqueUvRect,
  caddyDepthAt,
  MagazineSlabFrontZ,
  PostitRect,
  pocketPoint,
  PocketHoverTravel,
  PocketTilt,
  pocketHoverOffset,
  getRackLayout,
  jackById,
  LandscapeLayout,
} from "./layout.ts"
import { addManuals, deckY, manualBounds, manuals, pickManual } from "./manuals.ts"
import type { ManualId } from "./manuals.ts"
import type { ProjectedQuad, Ray3, ScreenBox, Vec2, Vec3 } from "./math3d.ts"
import {
  intersectRayBox,
  intersectRayPlaneZ,
  intersectRaySphere,
  mat4Invert,
  mat4LookAt,
  mat4Mul,
  mat4PerspectiveGl,
  mat4PerspectiveGpu,
  norm3,
  projectWorldBox,
  projectWorldPoint,
  screenRay,
  vec3,
} from "./math3d.ts"
import { addServiceBay, addServiceHardware, pickServiceHardware } from "./pcb-geometry.ts"
import type { PcbPart } from "./pcb-geometry.ts"
import type { PcbBoardState } from "./pcb-texture.ts"
import { BoardZ, pcbSignals } from "./pcb-texture.ts"
import { getPostitHitZones, PostitNoteCount } from "./postit-art.ts"
import type { VerletRope3D } from "./verlet3d.ts"
import {
  computeTubeFrames,
  createRope3D,
  impulseRope3D,
  CableShadowPoints,
  writeCableShadow,
  sampleRopeSpline,
  separateCableCapsules,
  resolveRopeContact,
  settleRope3D,
  stepRope3D,
} from "./verlet3d.ts"

export { StudioKeyLightDir } from "./geometry.ts"

const KnobHeightScale = 1.2

export const StudioFillLightDir = norm3(vec3(-0.7, 0.34, 0.62))

export const CrtBouncePos = LandscapeLayout.crtBouncePos

export const ParallaxMaxYaw = 0.016

export const ParallaxMaxPitch = 0.01

export interface CableDrag3D {
  readonly cableId: CableId
  readonly from: OutputJackId
  readonly worldPos: Vec3
  readonly hoveredTarget: InputJackId | null
}

export interface LaunchingCartridge3D {
  readonly workId: WorkId
  readonly phase: CartridgeLaunchPhase
  readonly insertProgress: number
  readonly lockInProgress: number
  readonly expandProgress: number
  readonly showCrtBoot?: boolean
  readonly ejecting?: boolean
  readonly settleMs?: number
}

export interface RackSceneState {
  readonly chassisOpen?: boolean
  readonly chassisDrawerOffset?: number
  readonly pcbState?: PcbBoardState
  readonly badgePoses?: readonly BadgePose[]
  readonly noteCopied?: "npm" | "cargo" | null
  readonly noteIndex?: number
  readonly noteLift?: number
  readonly notePeel?: number
  readonly notePeelHover?: boolean
  readonly layoutMode?: RackLayoutMode
  readonly programId: ProgramId
  readonly wiring: PatchWiring
  readonly budgetLimit: number
  readonly samples: number
  readonly branchMode?: BranchMode
  readonly singleBias: SingleBias
  readonly traceScope?: boolean
  readonly audioEnabled: boolean
  readonly ownerLift?: number
  readonly serviceLift?: number
  readonly mobileCodeOpen?: boolean
  readonly selectedOutput: OutputJackId | null
  readonly hoveredCartridge: WorkId | null
  readonly launchingCartridge?: LaunchingCartridge3D | null
  readonly pressedButtonId?: string | null
  readonly hoveredTraceId: number | null
  readonly selectedTraceId: number | null
  readonly failure: string | null
  readonly run: PatchRun | null
  readonly knobDragging?: boolean
  readonly drag: CableDrag3D | null
  readonly clock: number
  readonly reducedMotion: boolean
}

export interface RackCameraMatrices {
  readonly eye: Vec3
  readonly viewProjGl: Float32Array
  readonly viewProjGpu: Float32Array
  readonly invViewProjGl: Float32Array
}

export interface RackCameraRig {
  yaw: number
  pitch: number
  targetYaw: number
  targetPitch: number
  orbitYaw: number
  orbitPitch: number
  orbitProgress: number
  doorProgress: number
  rearOrbit: number
  doorOpen: number
  drawerOffset: number
}

export const createCameraRig = (layout: RackLayoutSpec = LandscapeLayout): RackCameraRig => ({
  yaw: 0,
  pitch: layout.basePitch,
  targetYaw: 0,
  targetPitch: layout.basePitch,
  orbitYaw: 0,
  orbitPitch: 0,
  orbitProgress: 0,
  doorProgress: 0,
  rearOrbit: 0,
  doorOpen: 0,
  drawerOffset: 0,
})

export const stepCameraRig = (
  rig: RackCameraRig,
  dtSec: number,
  reducedMotion: boolean,
  layout: RackLayoutSpec = LandscapeLayout,
  chassisOpen = false,
  drawerOffset = 0
): void => {
  const dt = Math.min(0.05, Math.max(0, dtSec))
  const target = chassisOpen ? 1 : 0
  const shift = chassisOpen ? Math.min(1, Math.max(0, drawerOffset)) : 0

  if (reducedMotion) {
    rig.orbitProgress = target
    rig.doorProgress = target
    rig.drawerOffset = shift
  } else {
    if (chassisOpen) {
      rig.orbitProgress = Math.min(1, rig.orbitProgress + dt / 1.38)

      if (rig.orbitProgress >= 0.385) {
        rig.doorProgress = Math.min(1, rig.doorProgress + dt / 1.01)
      }
    } else if (rig.doorProgress > 0) {
      rig.doorProgress = Math.max(0, rig.doorProgress - dt / 0.64)
    } else {
      rig.orbitProgress = Math.max(0, rig.orbitProgress - dt / 1.38)
    }

    rig.drawerOffset += (shift - rig.drawerOffset) * (1 - Math.exp(-dt * 10))

    if (Math.abs(rig.drawerOffset - shift) < 0.0001) {
      rig.drawerOffset = shift
    }
  }

  rig.rearOrbit = smootherStep(rig.orbitProgress)
  rig.doorOpen = smootherStep(rig.doorProgress)
  const desiredYaw = rig.targetYaw + rig.orbitYaw
  const desiredPitch = rig.targetPitch + rig.orbitPitch

  if (reducedMotion) {
    rig.yaw = rig.orbitYaw
    rig.pitch = layout.basePitch + rig.orbitPitch

    return
  }

  const alpha = 1 - Math.exp(-Math.min(0.05, Math.max(0.004, dtSec)) * 9.5)
  rig.yaw += (desiredYaw - rig.yaw) * alpha
  rig.pitch += (desiredPitch - rig.pitch) * alpha
}

const CameraDepthHalfRange = 13

const CameraAimLead = 10

export const cameraDollyOf = (zoom: number) => {
  const z = Math.max(0, Math.min(1, zoom))

  return { aim: 1 - (1 - z) ** CameraAimLead, dolly: z * z * (3 - 2 * z) }
}

export const computeCameraMatrices = (
  rig: RackCameraRig,
  width: number,
  height: number,
  layout: RackLayoutSpec = LandscapeLayout,
  _insertProgress = 0,
  expandProgress = 0
): RackCameraMatrices => {
  const aspect = Math.max(0.32, width / Math.max(1, height))
  const fovRad = ((layout.mode === "landscape" ? 16 - 2.5 * rig.rearOrbit : 25.5) * Math.PI) / 180
  const halfTan = Math.tan(fovRad * 0.5)
  const fitHeightDist = layout.fitHalfH / halfTan
  const fitWidthDist = layout.fitHalfW / (halfTan * aspect)
  const rackDist = Math.max(fitHeightDist, fitWidthDist)
  const rackTarget = layout.cameraTarget

  const zoom = Math.max(0, Math.min(1, expandProgress))
  const crtCenterX = (layout.crtGlassRect.x0 + layout.crtGlassRect.x1) * 0.5
  const crtCenterY = (layout.crtGlassRect.y0 + layout.crtGlassRect.y1) * 0.5
  const crtHalfW = Math.max(0.5, (layout.crtGlassRect.x1 - layout.crtGlassRect.x0) * 0.5 - 0.04)
  const crtHalfH = Math.max(0.5, (layout.crtGlassRect.y1 - layout.crtGlassRect.y0) * 0.5 - 0.04)
  const crtFillDist = Math.max(4, Math.min(crtHalfH / halfTan, crtHalfW / (halfTan * aspect)))
  const { aim, dolly } = cameraDollyOf(zoom)
  const frontDist = rackDist * (crtFillDist / rackDist) ** dolly
  const orbit = rig.rearOrbit
  const sweep = Math.sin(orbit * Math.PI)
  const shift = Math.min(0.38, 496 / width) * rig.drawerOffset * orbit
  const studioYaw = (14.5 * Math.PI) / 180
  const lateral = Math.sin(studioYaw - rig.yaw)
  const hoodClearance = 9.12 + Math.max(0, rig.pitch - layout.basePitch) * 10
  const rearWidth = (width <= 480 ? 9.97 : 9.46) + 6.7 * Math.abs(lateral)
  const rearFit = Math.max(hoodClearance, rearWidth / (aspect * (1 - shift)))
  const rearDist = (rearFit * (1 + 0.035 * rig.drawerOffset)) / halfTan
  const dist = frontDist + (rearDist - frontDist) * orbit + 7 * sweep
  const frontX = rackTarget.x + (crtCenterX - rackTarget.x) * aim
  const frontY = rackTarget.y + (crtCenterY - rackTarget.y) * aim

  const target = vec3(
    frontX * (1 - orbit) - 3.8 * lateral * orbit,
    frontY + (0.32 - frontY) * orbit,
    rackTarget.z * (1 - dolly) * (1 - orbit) - BoardZ * orbit
  )

  const pitch = rig.pitch * (1 - dolly) + (-0.248 - layout.basePitch) * orbit - 0.135 * sweep
  const yaw = rig.yaw * (1 - dolly) + (Math.PI - studioYaw) * orbit
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)

  const eye = vec3(target.x + dist * sy * cp, target.y - dist * sp, target.z + dist * cy * cp)

  const view = mat4LookAt(eye, target, vec3(0, 1, 0))
  const near = Math.max(0.5, dist - CameraDepthHalfRange - 8 * orbit)
  const far = dist + 155
  const projGl = mat4PerspectiveGl(fovRad, aspect, near, far)
  const projGpu = mat4PerspectiveGpu(fovRad, aspect, near, far)
  projGl[8] = shift
  projGpu[8] = shift
  const viewProjGl = mat4Mul(projGl, view)
  const viewProjGpu = mat4Mul(projGpu, view)
  const invViewProjGl = mat4Invert(viewProjGl) ?? viewProjGl

  return { eye, viewProjGl, viewProjGpu, invViewProjGl }
}

const addCornerScrews = (mb: MeshWriter, rect: Rect2D, inset: number, z: number): void => {
  addScrew(mb, rect.x0 + inset, rect.y1 - inset, z)
  addScrew(mb, rect.x1 - inset, rect.y1 - inset, z)
  addScrew(mb, rect.x0 + inset, rect.y0 + inset, z)
  addScrew(mb, rect.x1 - inset, rect.y0 + inset, z)
}

const CodeBezelWidth = 0.082

const CodeCavityBackZ = -0.16

const DarkAnodizedSide: RgbColor = [0.11, 0.13, 0.16]

const insetRect = (rect: Rect2D, inset: number): Rect2D => ({
  x0: rect.x0 + inset,
  y0: rect.y0 + inset,
  x1: rect.x1 - inset,
  y1: rect.y1 - inset,
})

const mountedBuilder = (mb: MeshBuilder, layout: RackLayoutSpec, y: number) =>
  onApron(layout, y) ? apronBuilder(mb) : mb

const mountedPoint = (layout: RackLayoutSpec, x: number, y: number, z: number) =>
  onApron(layout, y) ? apronPoint(x, y, z) : vec3(x, y, z)

const apronRay = (ray: Ray3): Ray3 => {
  const y = ray.origin.y - ApronHingeY
  const z = ray.origin.z - ApronLipZ

  return {
    origin: vec3(ray.origin.x, ApronHingeY + y * ApronCos - z * ApronSin, y * ApronSin + z * ApronCos),
    dir: vec3(ray.dir.x, ray.dir.y * ApronCos - ray.dir.z * ApronSin, ray.dir.y * ApronSin + ray.dir.z * ApronCos),
  }
}

export const dragPanelAt = (ray: Ray3, layout: RackLayoutSpec): Vec3 | null => {
  const upper = intersectRayPlaneZ(ray, 0.16)

  if (layout.mode === "portrait") {
    return upper
  }

  const lower = intersectRayPlaneZ(apronRay(ray), 0.16)

  if (lower && lower.y < ApronHingeY) {
    return lower
  }

  return upper
}

const addCartridgeSlotHardware = (mb: MeshBuilder, layout: RackLayoutSpec): void => {
  const fascia = mountedBuilder(mb, layout, layout.pipelineRect.y0)

  if (layout.mode === "portrait") {
    addBeveledBox(fascia, {
      ...layout.pipelineRect,
      y0: layout.trayRect.y1,
      x0: -layout.chassisHalfW + 0.15,
      x1: layout.chassisHalfW - 0.15,
      z0: -0.4,
      z1: -0.048,
      bevel: 0,
      frontMat: MatId.darkAnodized,
      sideMat: MatId.darkAnodized,
      color: [0.115, 0.123, 0.13],
    })
  }

  const dock = cartridgeDockOf(layout)

  const roof = (x0: number, x1: number, z0: number, z1: number) => {
    const y = layout.chassisHalfH
    addFlatQuad(
      mb,
      vec3(x0, y, z0),
      vec3(x0, y, z1),
      vec3(x1, y, z1),
      vec3(x1, y, z0),
      MatId.darkAnodized,
      [0.13, 0.15, 0.18]
    )
  }

  const hw = layout.chassisHalfW
  roof(-hw, hw, layout.chassisBackZ, dock.backZ)
  roof(-hw, hw, dock.frontZ, layout.chassisFrontZ)
  roof(-hw, dock.x0, dock.backZ, dock.frontZ)
  roof(dock.x1, hw, dock.backZ, dock.frontZ)
  const rimWidth = layout.mode === "landscape" ? 0.09 : 0.06
  const pocketBottom = dock.lipY - dock.seatDepth

  const wall = (x0: number, x1: number, z0: number, z1: number) => {
    addBeveledBox(mb, {
      x0,
      x1,
      z0,
      z1,
      y0: pocketBottom,
      y1: dock.lipY,
      bevel: 0.014,
      frontMat: MatId.darkAnodized,
      sideMat: MatId.darkAnodized,
      color: [0.18, 0.19, 0.205],
    })
  }

  wall(dock.x0 - rimWidth, dock.x1 + rimWidth, dock.frontZ, dock.frontZ + rimWidth)
  wall(dock.x0 - rimWidth, dock.x1 + rimWidth, dock.backZ - rimWidth, dock.backZ)
  wall(dock.x0 - rimWidth, dock.x0, dock.backZ, dock.frontZ)
  wall(dock.x1, dock.x1 + rimWidth, dock.backZ, dock.frontZ)
  addFlatQuad(
    mb,
    vec3(dock.x0, pocketBottom, dock.frontZ),
    vec3(dock.x1, pocketBottom, dock.frontZ),
    vec3(dock.x1, pocketBottom, dock.backZ),
    vec3(dock.x0, pocketBottom, dock.backZ),
    MatId.cartridgeShell,
    [0.034, 0.038, 0.044]
  )
}

export interface ShadowReceiver {
  readonly mb: MeshWriter
  readonly normal: Vec3
}

export const VerticalReceiverNormal = vec3(0, 0, 1)

export const ApronReceiverNormal = vec3(0, ApronSin, ApronCos)

const shadowReceiver = (mb: MeshWriter, layout: RackLayoutSpec, y: number): ShadowReceiver =>
  onApron(layout, y) ? { mb: apronBuilder(mb), normal: ApronReceiverNormal } : { mb, normal: VerticalReceiverNormal }

export interface HardwareShadowFootprint {
  readonly shift: Vec2
  readonly rect: Rect2D
}

export const hardwareShadowFootprint = (
  halfW: number,
  halfH: number,
  height: number,
  normal: Vec3,
  light: Vec3 = StudioKeyLightDir
): HardwareShadowFootprint => {
  const tangentY = normal.z * light.y - normal.y * light.z
  const facing = Math.max(normal.y * light.y + normal.z * light.z + normal.x * light.x, 1e-4)
  const shift = { x: (-light.x * height) / facing, y: (-tangentY * height) / facing }
  const reach = 0.026 + height * 0.25 + 0.008
  const u = halfW + reach
  const v = halfH + reach

  return {
    shift,
    rect: {
      x0: -u + Math.min(0, shift.x),
      x1: u + Math.max(0, shift.x),
      y0: -v + Math.min(0, shift.y),
      y1: v + Math.max(0, shift.y),
    },
  }
}

const addHardwareShadow = (
  receiver: ShadowReceiver,
  x: number,
  y: number,
  receiverZ: number,
  halfW: number,
  halfH: number,
  height: number,
  round = true
): void => {
  const { rect } = hardwareShadowFootprint(halfW, halfH, height, receiver.normal)
  const z = receiverZ + 0.002
  addFlatQuad(
    receiver.mb,
    vec3(x + rect.x0, y + rect.y0, z),
    vec3(x + rect.x1, y + rect.y0, z),
    vec3(x + rect.x1, y + rect.y1, z),
    vec3(x + rect.x0, y + rect.y1, z),
    MatId.hardwareShadow,
    [halfW, halfH, round ? height : -height],
    "unit",
    { x0: rect.x0, x1: rect.x1, y0: rect.y1, y1: rect.y0 }
  )
}

const addCabinetWood = (mb: MeshBuilder, layout: RackLayoutSpec, serviceBay: boolean): void => {
  const hw = layout.chassisHalfW
  const hh = layout.chassisHalfH

  for (const side of [-1, 1]) {
    addWoodCheek(mb, side * (hw + 0.15), hh + 0.015, layout.chassisBackZ)

    for (const z of serviceBay ? [0.85] : [-5.95, 0.85]) {
      addBeveledBox(mb, {
        x0: side * 7.8 - 0.35,
        x1: side * 7.8 + 0.35,
        y0: DeskY,
        y1: -hh,
        z0: z - 0.32,
        z1: z + 0.32,
        bevel: 0.055,
        frontMat: MatId.cartridgeShell,
        sideMat: MatId.cartridgeShell,
        color: [0.095, 0.1, 0.105],
      })
    }
  }

  const apron = apronBuilder(mb)
  addBeveledBox(apron, {
    x0: -hw,
    y0: -hh - 0.08,
    x1: hw,
    y1: ApronHingeY - 0.006,
    z0: -1.52,
    z1: -0.048,
    bevel: 0.055,
    frontMat: MatId.darkAnodized,
    sideMat: MatId.darkAnodized,
    color: [0.115, 0.123, 0.13],
  })
  addBeveledBox(apron, {
    x0: -hw + 0.05,
    y0: -hh - 0.055,
    x1: hw - 0.05,
    y1: -hh + 0.08,
    z0: -0.15,
    z1: 0.018,
    bevel: 0.026,
    frontMat: MatId.darkAnodized,
    sideMat: MatId.darkAnodized,
    color: [0.17, 0.179, 0.185],
  })

  const steel: RgbColor = [0.22, 0.235, 0.25]

  const deck = (x0: number, x1: number, z0: number, z1: number) => {
    addFlatQuad(
      mb,
      vec3(x0, deckY(z1), z1),
      vec3(x1, deckY(z1), z1),
      vec3(x1, deckY(z0), z0),
      vec3(x0, deckY(z0), z0),
      MatId.darkAnodized,
      steel
    )
  }

  const rear = layout.chassisBackZ
  deck(-hw, hw, rear, -4.68)
  const dock = cartridgeDockOf(layout)
  deck(-hw, hw, -1.8, dock.backZ)
  const lipZ = layout.chassisFrontZ - 0.02
  deck(-hw, hw, dock.frontZ, lipZ)
  addFlatQuad(
    mb,
    vec3(-hw, hh, layout.chassisFrontZ),
    vec3(hw, hh, layout.chassisFrontZ),
    vec3(hw, deckY(lipZ), lipZ),
    vec3(-hw, deckY(lipZ), lipZ),
    MatId.darkAnodized,
    steel
  )
  deck(-hw, dock.x0, dock.backZ, dock.frontZ)
  deck(dock.x1, hw, dock.backZ, dock.frontZ)
  deck(-hw, -5.6, -4.68, -1.8)
  deck(5.6, hw, -4.68, -1.8)

  for (let i = 0; i < 8; i += 1) {
    const back = -4.68 + i * 0.36
    deck(-5.6, 5.6, back, back + 0.21)

    for (const x of [-5.6, -1.9, 1.84, 5.53]) {
      deck(x, x + 0.07, back + 0.21, back + 0.36)
    }

    const z = back + 0.21
    addFlatQuad(
      mb,
      vec3(-5.6, deckY(z), z),
      vec3(5.6, deckY(z), z),
      vec3(5.6, deckY(z) - 0.085, z + 0.045),
      vec3(-5.6, deckY(z) - 0.085, z + 0.045),
      MatId.darkAnodized,
      [0.11, 0.125, 0.14]
    )
  }
}

const MagazineCubbyBackZ = -0.54

const AlongRail: RgbColor = [1, 0, 1]

const AlongPost: RgbColor = [1, 1, 1]

const addLiveAppsPlaque = (trayBuilder: MeshBuilder): void => {
  const r = LiveAppsPlaqueRect
  const seatZ = 0.44
  const backZ = seatZ + 0.004
  const frontZ = seatZ + 0.052
  const bevel = 0.018
  const zm = frontZ - bevel
  const ix0 = r.x0 + bevel
  const ix1 = r.x1 - bevel
  const iy0 = r.y0 + bevel
  const iy1 = r.y1 - bevel
  const rimCol: RgbColor = [0.78, 0.81, 0.86]
  const sideCol: RgbColor = [0.42, 0.46, 0.51]
  const grooveCol: RgbColor = [0.04, 0.044, 0.05]

  addBeveledBox(trayBuilder, {
    x0: r.x0 - 0.022,
    x1: r.x1 + 0.022,
    y0: r.y0 - 0.022,
    y1: r.y1 + 0.022,
    z0: seatZ - 0.004,
    z1: backZ,
    bevel: 0.005,
    frontMat: MatId.darkAnodized,
    sideMat: MatId.darkAnodized,
    color: grooveCol,
  })

  addFlatQuad(
    trayBuilder,
    vec3(ix0, iy0, frontZ),
    vec3(ix1, iy0, frontZ),
    vec3(ix1, iy1, frontZ),
    vec3(ix0, iy1, frontZ),
    MatId.plaqueMetal,
    [1, 1, 1],
    "unit",
    liveAppsPlaqueUvRect()
  )

  addFlatQuad(
    trayBuilder,
    vec3(r.x0, r.y1, zm),
    vec3(ix0, iy1, frontZ),
    vec3(ix1, iy1, frontZ),
    vec3(r.x1, r.y1, zm),
    MatId.silverKnurl,
    rimCol
  )
  addFlatQuad(
    trayBuilder,
    vec3(ix0, iy0, frontZ),
    vec3(r.x0, r.y0, zm),
    vec3(r.x1, r.y0, zm),
    vec3(ix1, iy0, frontZ),
    MatId.silverKnurl,
    sideCol
  )
  addFlatQuad(
    trayBuilder,
    vec3(r.x0, r.y0, zm),
    vec3(ix0, iy0, frontZ),
    vec3(ix0, iy1, frontZ),
    vec3(r.x0, r.y1, zm),
    MatId.silverKnurl,
    rimCol
  )
  addFlatQuad(
    trayBuilder,
    vec3(ix1, iy0, frontZ),
    vec3(r.x1, r.y0, zm),
    vec3(r.x1, r.y1, zm),
    vec3(ix1, iy1, frontZ),
    MatId.silverKnurl,
    sideCol
  )

  addFlatQuad(
    trayBuilder,
    vec3(r.x0, r.y1, backZ),
    vec3(r.x0, r.y1, zm),
    vec3(r.x1, r.y1, zm),
    vec3(r.x1, r.y1, backZ),
    MatId.silverKnurl,
    rimCol
  )
  addFlatQuad(
    trayBuilder,
    vec3(r.x0, r.y0, zm),
    vec3(r.x0, r.y0, backZ),
    vec3(r.x1, r.y0, backZ),
    vec3(r.x1, r.y0, zm),
    MatId.silverKnurl,
    sideCol
  )
  addFlatQuad(
    trayBuilder,
    vec3(r.x0, r.y0, backZ),
    vec3(r.x0, r.y0, zm),
    vec3(r.x0, r.y1, zm),
    vec3(r.x0, r.y1, backZ),
    MatId.silverKnurl,
    sideCol
  )
  addFlatQuad(
    trayBuilder,
    vec3(r.x1, r.y0, zm),
    vec3(r.x1, r.y0, backZ),
    vec3(r.x1, r.y1, backZ),
    vec3(r.x1, r.y1, zm),
    MatId.silverKnurl,
    sideCol
  )

  const midY = (r.y0 + r.y1) * 0.5
  addScrew(trayBuilder, r.x0 + 0.16, midY, frontZ)
  addScrew(trayBuilder, r.x1 - 0.16, midY, frontZ)
}

const addMagazineTimbers = (trayBuilder: MeshBuilder, layout: RackLayoutSpec): void => {
  const timber = (
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    z0: number,
    z1: number,
    bevel: number,
    grain = AlongRail
  ) => {
    addBeveledBox(trayBuilder, {
      x0,
      x1,
      y0,
      y1,
      z0,
      z1,
      bevel,
      frontMat: MatId.oiledWood,
      sideMat: MatId.oiledWood,
      color: grain,
    })
  }

  const inner = layout.trayInnerRect
  const mortiseX0 = inner.x0 - 0.03
  const mortiseX1 = inner.x1 + 0.03
  const bottomCart = layout.cartridges.at(-1)
  const bottomShelfY0 = bottomCart === undefined ? PostitRect.y1 + 0.25 : bottomCart.wellRect.y0 - 0.165
  const panelTop = bottomShelfY0 - 0.002
  const middle = (inner.x0 + inner.x1) / 2
  const frontBackZ = MagazineCubbyBackZ + 0.004

  timber(mortiseX0, mortiseX1, inner.y1, layout.trayRect.y1, -4.6, 0.44, 0.045)
  timber(mortiseX0, mortiseX1, layout.trayRect.y0, inner.y0, -4.6, 0.44, 0.045)
  timber(mortiseX0, mortiseX1, inner.y0 + 0.002, panelTop, frontBackZ, MagazineSlabFrontZ, 0.045)
  timber(middle - 0.074, middle + 0.074, panelTop + 0.002, inner.y1 - 0.002, frontBackZ, 0.47, 0.034, AlongPost)

  for (const cart of layout.cartridges) {
    if (cart.index % 2 === 0) {
      const shelf = cart.wellRect.y0 - 0.06
      timber(mortiseX0, mortiseX1, shelf - 0.105, shelf + 0.035, frontBackZ, 0.46, 0.038)
    }
  }

  addLiveAppsPlaque(trayBuilder)
}

const addMagazine = (mb: MeshBuilder, layout: RackLayoutSpec) => {
  const trayWood = AlongPost
  const landscape = layout.mode === "landscape"
  const chassisMat = landscape ? MatId.darkAnodized : MatId.oiledWood
  const chassisColor: RgbColor = landscape ? [0.03, 0.025, 0.022] : trayWood
  const cubbyBackZ = landscape ? MagazineCubbyBackZ : 0.16
  const trayBuilder = createMeshBuilder(4096, 8192, mb.detail)

  if (landscape) {
    const inner = layout.trayInnerRect
    addBeveledBox(trayBuilder, {
      x0: inner.x0 - 0.03,
      y0: inner.y0 + 0.002,
      x1: inner.x1 + 0.03,
      y1: inner.y1 - 0.002,
      z0: -4.6,
      z1: cubbyBackZ,
      bevel: 0.02,
      frontMat: chassisMat,
      sideMat: chassisMat,
      color: chassisColor,
    })
    addMagazineTimbers(trayBuilder, layout)
  } else {
    addBeveledBox(trayBuilder, {
      x0: layout.trayRect.x0,
      y0: layout.trayRect.y0,
      x1: layout.trayRect.x1,
      y1: layout.trayRect.y1,
      z0: -0.64,
      z1: cubbyBackZ,
      bevel: 0.055,
      frontMat: chassisMat,
      sideMat: chassisMat,
      color: chassisColor,
    })
    addBeveledFrame(trayBuilder, layout.trayRect, layout.trayInnerRect, 0.3, 0.15, -0.12, MatId.oiledWood, trayWood)
  }

  const tray = trayBuilder.build()

  if (layout.mode === "landscape") {
    for (let i = 0; i < tray.vertices.length; i += VertexStrideFloats) {
      const y = tray.vertices[i + 1] ?? 0
      const z = tray.vertices[i + 2] ?? 0

      if (z > -4.5) {
        tray.vertices[i + 2] = z + caddyDepthAt(y)

        const n = norm3(
          vec3(
            tray.vertices[i + 3] ?? 0,
            (tray.vertices[i + 4] ?? 0) + 0.32 * (tray.vertices[i + 5] ?? 0),
            tray.vertices[i + 5] ?? 0
          )
        )

        tray.vertices.set([n.x, n.y, n.z], i + 3)
      }
    }
  }

  mb.append(tray)

  for (const cart of layout.cartridges) {
    addCartridgePocket(mb, cart)
  }

  if (layout.mode === "landscape") {
    addSidecarCheek(mb, layout.trayInnerRect.x0 - 0.2125, layout.trayRect.y1 + 0.05, caddyDepthAt)
    addSidecarCheek(mb, layout.trayInnerRect.x1 + 0.2125, layout.trayRect.y1 + 0.05, caddyDepthAt)
  }
}

const layoutDetail = (layout: RackLayoutSpec): HardwareDetail => (layout.mode === "portrait" ? "mobile" : "full")

export const buildStaticHardwareMesh = (
  layout: RackLayoutSpec = LandscapeLayout,
  detail = layoutDetail(layout),
  serviceBay = false
): MeshData => {
  const mb = createMeshBuilder(16_384, 32_768, detail)
  const darkMetal: RgbColor = [0.13, 0.15, 0.18]
  const darkCavity: RgbColor = [0.05, 0.06, 0.075]
  const white: RgbColor = [1, 1, 1]

  const hw = layout.chassisHalfW
  const hh = layout.chassisHalfH
  const bottom = chassisBottomY(layout)

  addBeveledBox(mb, {
    x0: -hw,
    y0: bottom,
    x1: hw,
    y1: hh,
    z0: layout.chassisBackZ,
    z1: -0.4,
    bevel: 0.08,
    frontMat: MatId.darkAnodized,
    sideMat: MatId.darkAnodized,
    color: darkCavity,
    openTop: true,
  })

  addBeveledFrame(
    mb,
    { x0: -hw, y0: bottom, x1: hw, y1: hh },
    { x0: -hw + 0.16, y0: bottom + 0.14, x1: hw - 0.16, y1: hh - 0.14 },
    layout.chassisFrontZ,
    layout.mode === "portrait" ? -0.03 : -0.06,
    layout.chassisBackZ,
    MatId.darkAnodized,
    darkMetal,
    true
  )

  for (const y of [bottom + 0.029, hh - 0.103]) {
    addBeveledBox(mb, {
      x0: -hw + 0.12,
      x1: hw - 0.12,
      y0: y,
      y1: y + 0.074,
      z0: layout.chassisFrontZ - 0.006,
      z1: layout.chassisFrontZ + 0.032,
      bevel: 0.015,
      frontMat: MatId.brushedAluPlain,
      sideMat: MatId.brushedAluPlain,
      color: [0.27, 0.3, 0.34],
    })
  }

  addBeveledBox(mb, {
    x0: layout.headerRect.x0,
    y0: layout.headerRect.y0,
    x1: layout.headerRect.x1,
    y1: layout.headerRect.y1,
    z0: layout.mode === "portrait" ? -0.03 : -0.18,
    z1: 0.03,
    bevel: 0.035,
    frontMat: MatId.darkAtlas,
    sideMat: MatId.darkAnodized,
    color: white,
    sideColor: DarkAnodizedSide,
    atlasFront: true,
    layout,
  })
  addCornerScrews(mb, layout.headerRect, 0.1, 0.03)

  for (const mod of layout.modules) {
    const panel = mountedBuilder(mb, layout, mod.rect.y1)

    if (mod.id === "code" && layout.codeCavityRect !== null) {
      const r = mod.rect
      const c = layout.codeCavityRect

      const bezel: Rect2D = {
        x0: c.x0 - CodeBezelWidth,
        y0: c.y0 - CodeBezelWidth,
        x1: c.x1 + CodeBezelWidth,
        y1: c.y1 + CodeBezelWidth,
      }

      addBeveledBox(panel, {
        x0: r.x0,
        y0: bezel.y1,
        x1: r.x1,
        y1: r.y1,
        z0: -0.18,
        z1: 0,
        bevel: 0.022,
        frontMat: MatId.brushedAluAtlas,
        sideMat: MatId.brushedAluPlain,
        sideColor: [0.37, 0.39, 0.41],
        color: white,
        atlasFront: true,
        layout,
      })
      addBeveledBox(panel, {
        x0: r.x0,
        y0: r.y0,
        x1: r.x1,
        y1: bezel.y0,
        z0: -0.18,
        z1: 0,
        bevel: 0.022,
        frontMat: MatId.brushedAluAtlas,
        sideMat: MatId.brushedAluPlain,
        sideColor: [0.37, 0.39, 0.41],
        color: white,
        atlasFront: true,
        layout,
      })
      addBeveledBox(panel, {
        x0: r.x0,
        y0: bezel.y0,
        x1: bezel.x0,
        y1: bezel.y1,
        z0: -0.18,
        z1: 0,
        bevel: 0.015,
        frontMat: MatId.brushedAluAtlas,
        sideMat: MatId.brushedAluPlain,
        sideColor: [0.37, 0.39, 0.41],
        color: white,
        atlasFront: true,
        layout,
      })
      addBeveledBox(panel, {
        x0: bezel.x1,
        y0: bezel.y0,
        x1: r.x1,
        y1: bezel.y1,
        z0: -0.18,
        z1: 0,
        bevel: 0.015,
        frontMat: MatId.brushedAluAtlas,
        sideMat: MatId.brushedAluPlain,
        sideColor: [0.37, 0.39, 0.41],
        color: white,
        atlasFront: true,
        layout,
      })

      const land = insetRect(bezel, 0.015)
      const throat = insetRect(c, -0.018)
      addRectSlope(mb, bezel, land, 0, 0.036, MatId.brushedAluPlain, [0.46, 0.48, 0.5])
      addRectSlope(mb, land, throat, 0.036, -0.015, MatId.brushedAluPlain, [0.51, 0.53, 0.55])
      addRectSlope(mb, throat, c, -0.015, CodeCavityBackZ, MatId.darkAnodized, [0.095, 0.105, 0.12])

      addBeveledBox(panel, {
        x0: c.x0,
        y0: c.y0,
        x1: c.x1,
        y1: c.y1,
        z0: -0.22,
        z1: CodeCavityBackZ,
        bevel: 0,
        frontMat: MatId.darkAnodized,
        sideMat: MatId.darkAnodized,
        color: [0.035, 0.052, 0.065],
      })
    } else {
      addBeveledBox(panel, {
        x0: mod.rect.x0,
        y0: mod.rect.y0,
        x1: mod.rect.x1,
        y1: mod.rect.y1,
        z0: -0.18,
        z1: 0,
        bevel: 0.025,
        frontMat: MatId.brushedAluAtlas,
        sideMat: MatId.brushedAluPlain,
        sideColor: [0.37, 0.39, 0.41],
        color: white,
        atlasFront: true,
        layout,
      })
    }

    addCornerScrews(panel, mod.rect, 0.095, 0)
  }

  const lower = mountedBuilder(mb, layout, layout.capMeterRect.y0)
  addBeveledBox(lower, {
    x0: layout.capMeterRect.x0,
    y0: layout.capMeterRect.y0,
    x1: layout.capMeterRect.x1,
    y1: layout.capMeterRect.y1,
    z0: -0.04,
    z1: 0.045,
    bevel: 0.015,
    frontMat: MatId.darkAnodized,
    sideMat: MatId.darkAnodized,
    color: [0.08, 0.095, 0.12],
  })

  addBeveledBox(lower, {
    x0: layout.pipelineRect.x0,
    y0: layout.pipelineRect.y0,
    x1: layout.pipelineRect.x1,
    y1: layout.pipelineRect.y1,
    z0: -0.18,
    z1: -0.01,
    bevel: 0.02,
    frontMat: MatId.darkAtlas,
    sideMat: MatId.darkAnodized,
    color: white,
    sideColor: DarkAnodizedSide,
    atlasFront: true,
    layout,
  })

  addBeveledFrame(
    mb,
    layout.crtPlateRect,
    layout.crtBezelRect,
    0.03,
    -0.18,
    -0.18,
    MatId.darkAnodized,
    [0.11, 0.13, 0.16]
  )
  addCornerScrews(mb, layout.crtPlateRect, 0.11, 0.03)

  addCrtHood(mb, layout.crtBezelRect, layout.crtGlassRect)

  addCartridgeSlotHardware(mb, layout)

  for (const jack of layout.jacks) {
    addJackSocket(mountedBuilder(mb, layout, jack.center.y), jack.center, jack.radius)
  }

  const floor = layout.mode === "landscape" ? DeskY : bottom - 0.06
  addFlatQuad(
    mb,
    vec3(-180, floor, 70),
    vec3(180, floor, 70),
    vec3(180, floor, -150),
    vec3(-180, floor, -150),
    MatId.deskMat,
    [1, 1, 1]
  )

  if (layout.mode === "landscape") {
    addCabinetWood(mb, layout, serviceBay)

    if (serviceBay) {
      addServiceBay(mb)
      addFlatQuad(
        mb,
        vec3(hw, hh, -6.6),
        vec3(-hw, hh, -6.6),
        vec3(-hw, hh + 0.421, -6.6),
        vec3(hw, hh + 0.421, -6.6),
        MatId.darkAnodized,
        darkMetal
      )
    }
  }

  addMagazine(mb, layout)

  addCurvedCrtDome(mb, layout.crtGlassRect, -0.24, layout.mode === "portrait" ? 0.27 : 0.34)

  return mb.build()
}

export interface DynamicHardwareState {
  readonly cableShadowBounds: Float32Array
  readonly cableShadow: Float32Array
  readonly ropes: ReadonlyMap<CableId, VerletRope3D>
  readonly plugMeshes: Map<string, MeshData>
  readonly restingCartridges: Map<RackLayoutSpec["cartridges"][number], MeshData>
  readonly cartridgeLifts: number[]
  readonly plugPullZ: Record<CableId, number>
  readonly throws: Map<string, ToggleThrow>
  readonly buttonTravel: Record<string, number>
  readonly opaqueBuilder: MeshBuilder
  readonly transparentBuilder: MeshBuilder
  readonly lastWiredTo: Record<CableId, string>
  servicePose: string
  moving: boolean
  mobileFrame: {
    readonly layout: RackLayoutSpec
    readonly state: RackSceneState
    readonly dials: DynamicHardwareMeshes
    readonly prefix: DynamicHardwareMeshes
    readonly meshes: DynamicHardwareMeshes
  } | null
  restingFrame: {
    dial: DialHardwareExtents
    under: DynamicHardwareMeshes
    head: DynamicHardwareMeshes
    prefix: DynamicHardwareMeshes
    meshes: DynamicHardwareMeshes
    state: RackSceneState
    layout: RackLayoutSpec
  } | null
  lastLayoutMode: RackLayoutMode
}

export const createDynamicHardwareState = (): DynamicHardwareState => ({
  cableShadowBounds: new Float32Array(8),
  cableShadow: new Float32Array(2 * CableShadowPoints * 4),
  ropes: new Map<CableId, VerletRope3D>([
    ["orange", createRope3D("orange")],
    ["cyan", createRope3D("cyan")],
  ]),
  plugMeshes: new Map(),
  restingCartridges: new Map(),
  cartridgeLifts: LandscapeLayout.cartridges.map(() => 0),
  plugPullZ: { orange: 0, cyan: 0 },
  throws: new Map(),
  buttonTravel: {},
  opaqueBuilder: createMeshBuilder(16_384, 32_768),
  transparentBuilder: createMeshBuilder(4096, 8192),
  lastWiredTo: { orange: "", cyan: "" },
  servicePose: "",
  moving: true,
  mobileFrame: null,
  restingFrame: null,
  lastLayoutMode: "landscape",
})

const PlugSeatRate = 24

const PlugSettleDropSpeed = 0.9

const OrangePlugColor: RgbColor = [0.34, 0.22, 0.14]

const CyanPlugColor: RgbColor = [0.13, 0.25, 0.28]

const OrangeCableColor: RgbColor = [0.85, 0.36, 0.095]

const CyanCableColor: RgbColor = [0.075, 0.51, 0.61]

const ledSegmentTone = (segIdx: number): RgbColor => {
  if (segIdx >= 4) {
    return [1, 0.26, 0.34]
  }

  if (segIdx >= 2) {
    return [1, 0.75, 0.26]
  }

  return [0.3, 0.96, 0.62]
}

export interface DynamicHardwareMeshes {
  readonly opaque: MeshData
  readonly transparent: MeshData
}

const addCapLedMeter = (
  ob: MeshWriter,
  tb: MeshWriter,
  state: RackSceneState,
  layout: RackLayoutSpec,
  capActive: boolean
): void => {
  const totalTraces = state.run?.result.traces.length ?? 0
  const clipped = capActive ? (state.run?.result.clippedCount ?? 0) : 0
  const clipRatio = totalTraces > 0 ? clipped / totalTraces : 0
  const litLeds = capActive ? Math.max(clipped > 0 ? 1 : 0, Math.round(clipRatio * 6)) : 0
  const meter = layout.capMeterRect
  const meterSpan = meter.x1 - meter.x0 - 0.12
  const segPitch = meterSpan / 6
  const segW = segPitch * 0.74

  for (let i = 0; i < 6; i += 1) {
    const segIndex = 5 - i
    const isLit = segIndex < litLeds
    const sx0 = meter.x0 + 0.06 + i * segPitch
    addLedDome(
      ob,
      vec3(sx0 + segW * 0.5, (meter.y0 + meter.y1) * 0.5, 0.05),
      Math.min(segW * 0.45, 0.055),
      ledSegmentTone(segIndex),
      isLit,
      tb,
      meter
    )
  }
}

const buildMeshes = (dyn: DynamicHardwareState): DynamicHardwareMeshes => ({
  opaque: dyn.opaqueBuilder.build(),
  transparent: dyn.transparentBuilder.build(),
})

const resetMeshes = (dyn: DynamicHardwareState, extent?: DynamicHardwareMeshes): void => {
  dyn.opaqueBuilder.reset(extent?.opaque)
  dyn.transparentBuilder.reset(extent?.transparent)
}

const sameMeshExtent = (a: MeshData, b: MeshData) => a.vertexCount === b.vertexCount && a.indexCount === b.indexCount

const sameMeshesExtent = (a: DynamicHardwareMeshes, b: DynamicHardwareMeshes) =>
  sameMeshExtent(a.opaque, b.opaque) && sameMeshExtent(a.transparent, b.transparent)

const dialActivityOf = (state: RackSceneState) => {
  const resolved = resolvePatch(state.wiring)

  return {
    capActive: resolved.status === "patched" && resolved.middleware === "budgetCap",
    mcActive: resolved.status === "patched" && resolved.handler === "monteCarlo",
  }
}

const addLimitKnobHardware = (
  lower: MeshWriter,
  state: RackSceneState,
  layout: RackLayoutSpec,
  capActive: boolean
): void => {
  const [limitKnob] = layout.knobs

  if (limitKnob === undefined) {
    return
  }

  const spec = programSpecs[state.programId]
  const span = Math.max(1, spec.maxLimit - spec.minLimit)
  const ratio = Math.max(0, Math.min(1, (state.budgetLimit - spec.minLimit) / span))
  const angle = ((-135 + ratio * 270) * Math.PI) / 180
  addKnurledKnob(lower, {
    center: limitKnob.center,
    radius: limitKnob.radius,
    height: limitKnob.height * KnobHeightScale,
    angleRad: angle,
    tone: "crimson",
    dimmed: !capActive,
  })
}

const addSamplesKnobHardware = (
  lower: MeshWriter,
  state: RackSceneState,
  layout: RackLayoutSpec,
  mcActive: boolean
): void => {
  const [, samplesKnob] = layout.knobs

  if (samplesKnob === undefined) {
    return
  }

  const ratio = (state.samples - MinSamples) / Math.max(1, MaxSamples - MinSamples)
  const angle = ((-135 + ratio * 270) * Math.PI) / 180
  addKnurledKnob(lower, {
    center: samplesKnob.center,
    radius: samplesKnob.radius,
    height: samplesKnob.height * KnobHeightScale,
    angleRad: angle,
    tone: "silver",
    dimmed: !mcActive,
  })
}

interface DialHardwareExtents {
  readonly limit: DynamicHardwareMeshes
  readonly samples: DynamicHardwareMeshes
}

const dialWritersOf = (dyn: DynamicHardwareState, layout: RackLayoutSpec) => ({
  lower: mountedBuilder(dyn.opaqueBuilder, layout, layout.capMeterRect.y0),
  lowerShadow: mountedBuilder(dyn.transparentBuilder, layout, layout.capMeterRect.y0),
})

const addDialHardware = (
  dyn: DynamicHardwareState,
  state: RackSceneState,
  layout: RackLayoutSpec
): DialHardwareExtents => {
  const { capActive, mcActive } = dialActivityOf(state)
  const { lower, lowerShadow } = dialWritersOf(dyn, layout)
  addLimitKnobHardware(lower, state, layout, capActive)
  const limit = buildMeshes(dyn)
  addSamplesKnobHardware(lower, state, layout, mcActive)
  const samples = buildMeshes(dyn)
  addCapLedMeter(lower, lowerShadow, state, layout, capActive)

  return { limit, samples }
}

const addSwitchesAndLeds = (
  dyn: DynamicHardwareState,
  tb: MeshBuilder,
  dt: number,
  ob: MeshBuilder,
  state: RackSceneState,
  layout: RackLayoutSpec
): void => {
  const resolved = resolvePatch(state.wiring)
  const branchActive = resolved.status === "patched" && resolved.handler === "branchAll"
  const mcActive = resolved.status === "patched" && resolved.handler === "monteCarlo"
  const singleActive = resolved.status === "patched" && resolved.handler === "singleRun"
  const lowerShadow = shadowReceiver(tb, layout, layout.capMeterRect.y0)

  for (const knob of layout.knobs) {
    addHardwareShadow(
      lowerShadow,
      knob.center.x,
      knob.center.y,
      knob.center.z,
      knob.radius,
      knob.radius,
      knob.height * KnobHeightScale
    )
  }

  const jewel = (center: Vec3, radius: number, color: RgbColor, lit: boolean): void => {
    addLedDome(mountedBuilder(ob, layout, center.y), center, radius, color, lit, mountedBuilder(tb, layout, center.y))
  }

  const toggle = (id: string, center: Vec3, led: Vec3, on: boolean, color: RgbColor): void => {
    const spring = dyn.throws.get(id) ?? { angle: on ? 0.64 : -0.64, velocity: 0 }
    dyn.throws.set(id, spring)
    const angle = stepToggleThrow(spring, on, dt, state.reducedMotion)
    dyn.moving ||= spring.velocity !== 0 || angle !== (on ? 0.64 : -0.64)
    addToggleSwitch(ob, center, angle)
    const toggleShadow: ShadowReceiver = { mb: tb, normal: VerticalReceiverNormal }
    addHardwareShadow(toggleShadow, center.x, center.y, center.z, 0.14, 0.14, 0.1)
    addHardwareShadow(
      toggleShadow,
      center.x,
      center.y + 0.27 * Math.sin(angle),
      center.z,
      0.054,
      0.054,
      0.09 + 0.27 * Math.cos(angle)
    )
    jewel(led, 0.069, color, on)
  }

  toggle("audio", layout.audioSwitchCenter, layout.audioLedCenter, state.audioEnabled, [1, 0.55, 0.14])
  const ghost = layout.traceScopeButton
  const gx = (ghost.rect.x0 + ghost.rect.x1) * 0.5 - 0.08
  const gy = layout.audioSwitchCenter.y
  toggle(
    "ghost",
    vec3(gx, gy, ghost.z),
    vec3(gx + 0.25, gy, ghost.z + 0.018),
    state.traceScope !== false,
    [0.16, 0.83, 1]
  )
  jewel(layout.branchLedPos, 0.081, [0.28, 0.92, 1], branchActive)
  jewel(layout.mcLedPos, 0.081, [1, 0.74, 0.24], mcActive)
  jewel(layout.singleLedPos, 0.081, [0.32, 0.96, 0.62], singleActive)

  for (const jack of layout.jacks) {
    addHardwareShadow(
      shadowReceiver(tb, layout, jack.center.y),
      jack.center.x,
      jack.center.y,
      jack.center.z,
      jack.radius * 0.91,
      jack.radius * 0.91,
      0.14
    )
    const isCode = jack.id === "code-out"

    const center = isCode
      ? vec3(jack.center.x - 0.31, jack.center.y, 0.016)
      : vec3(jack.center.x, jack.labelY + 0.2, 0.016)

    const lit = cablesOf(state.wiring).some(
      (cable) => cable.to !== null && (cable.to === jack.id || cable.from === jack.id)
    )

    jewel(center, 0.042, isCode || jack.id === "cap-in" ? OrangeCableColor : CyanCableColor, lit)
  }
}

const FlightLaneZ = 2.15

const FlightSlotClearance = 0.03

const FlightReach = 3.6

const FlightCheekClearZ = 0.75

const FlightCrestRise = 0.29

const FlightCrestOffset = 0.9

const FlightSamplesPerSegment = 48

const FlightInsertSeconds = 0.7

const FlightSeatSpeed = 3.4

const FlightRestitution = 0.3

const FlightSecondBounce = 0.35

const FlightHopGravity = 26

const FlightBank = 0.13

type FlightBezier = readonly [Vec3, Vec3, Vec3, Vec3]

interface FlightCurve {
  readonly segments: readonly FlightBezier[]
  readonly lengths: Float64Array
  readonly total: number
  readonly tiltStart: number
  readonly tiltEnd: number
  readonly bankEnd: number
  readonly entryLength: number
  readonly seatSlope: number
}

const flightBezierPoint = ([a, b, c, d]: FlightBezier, t: number): Vec3 => {
  const s = 1 - t
  const w0 = s * s * s
  const w1 = 3 * s * s * t
  const w2 = 3 * s * t * t
  const w3 = t * t * t

  return vec3(
    a.x * w0 + b.x * w1 + c.x * w2 + d.x * w3,
    a.y * w0 + b.y * w1 + c.y * w2 + d.y * w3,
    a.z * w0 + b.z * w1 + c.z * w2 + d.z * w3
  )
}

const flightBezierTangent = ([a, b, c, d]: FlightBezier, t: number): Vec3 => {
  const s = 1 - t
  const w0 = 3 * s * s
  const w1 = 6 * s * t
  const w2 = 3 * t * t

  return vec3(
    (b.x - a.x) * w0 + (c.x - b.x) * w1 + (d.x - c.x) * w2,
    (b.y - a.y) * w0 + (c.y - b.y) * w1 + (d.y - c.y) * w2,
    (b.z - a.z) * w0 + (c.z - b.z) * w1 + (d.z - c.z) * w2
  )
}

const along = (origin: Vec3, dir: Vec3, distance: number): Vec3 =>
  vec3(origin.x + dir.x * distance, origin.y + dir.y * distance, origin.z + dir.z * distance)

const span = (a: Vec3, b: Vec3): number => Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z)

const quinticStep = (value: number): number => {
  const t = Math.max(0, Math.min(1, value))

  return t * t * t * (10 + t * (-15 + t * 6))
}

export const flightSpeedProfile = (insert: number, seatSlope: number): number => {
  const t = Math.max(0, Math.min(1, insert))
  const t3 = t * t * t

  return t3 * (10 - 15 * t + 6 * t * t) + seatSlope * t3 * (-4 + 7 * t - 3 * t * t)
}

const buildFlightCurve = (cart: CartridgeLayout, hoverLift: number, layout: RackLayoutSpec): FlightCurve => {
  const dock = cartridgeDockOf(layout)
  const hover = pocketHoverOffset(hoverLift)
  const up = vec3(0, Math.cos(PocketTilt), Math.sin(PocketTilt))
  const forward = vec3(0, -Math.sin(PocketTilt), Math.cos(PocketTilt))
  const start = pocketPoint(cart.center, 0, hover.up, hover.forward)
  const liftedForward = Math.max(hover.forward, 0.14) + 0.08
  const lifted = pocketPoint(cart.center, 0, PocketHoverTravel, liftedForward)
  const laneZ = Math.max(FlightCheekClearZ, Math.min(FlightLaneZ, start.z + FlightReach))
  const laneForward = (laneZ - cart.center.z - PocketHoverTravel * Math.sin(PocketTilt)) / Math.cos(PocketTilt)
  const outward = pocketPoint(cart.center, 0, PocketHoverTravel, Math.max(liftedForward + 0.4, laneForward))
  const side = Math.sign(outward.x - dock.x) || 1
  const hoverY = dock.lipY + cart.height / 2 + FlightSlotClearance
  const crestY = hoverY + FlightCrestRise
  const lane = span(lifted, outward)
  const bend = Math.min(0.42 * lane, Math.max(0.35, crestY - 0.3 - lifted.y))
  const exit = vec3(outward.x, Math.max(outward.y, lifted.y + bend), outward.z)
  const above = vec3(dock.x, hoverY, dock.z)
  const seat = vec3(dock.x, dock.lipY - dock.seatDepth + cart.height / 2, dock.z)
  const crest = vec3(dock.x + side * FlightCrestOffset, crestY, dock.z + 0.55)
  const exitDir = norm3(vec3((crest.x - exit.x) * 0.35, crest.y - exit.y + 0.6, (crest.z - exit.z) * 0.2))
  const crestDir = norm3(vec3(-side, 0, -0.55))
  const sweep = span(exit, crest)
  const turn = span(crest, above)

  const climb = Math.min(
    0.35 * sweep,
    Math.max(bend, (crestY - 0.1 - exit.y) / exitDir.y),
    (crestY + 0.04 - exit.y) / exitDir.y / 0.75
  )

  const segments: FlightBezier[] = [
    [
      start,
      along(start, up, PocketHoverTravel - hover.up),
      pocketPoint(cart.center, 0, PocketHoverTravel, hover.forward),
      lifted,
    ],
    [lifted, along(lifted, forward, lane / 3), along(exit, exitDir, -bend), exit],
    [exit, along(exit, exitDir, climb), along(crest, crestDir, -0.4 * sweep), crest],
    [crest, along(crest, crestDir, 0.4 * turn), vec3(dock.x, hoverY + 0.75 * FlightCrestRise, dock.z), above],
    [
      above,
      along(above, vec3(0, -1, 0), (hoverY - seat.y) / 3),
      along(seat, vec3(0, 1, 0), (hoverY - seat.y) / 3),
      seat,
    ],
  ]

  const lengths = new Float64Array(segments.length * FlightSamplesPerSegment + 1)
  let total = 0
  let previous = start

  for (const [index, segment] of segments.entries()) {
    for (let k = 1; k <= FlightSamplesPerSegment; k += 1) {
      const point = flightBezierPoint(segment, k / FlightSamplesPerSegment)
      total += span(previous, point)
      previous = point
      lengths[index * FlightSamplesPerSegment + k] = total
    }
  }

  const lengthAt = (segment: number) => lengths[segment * FlightSamplesPerSegment] ?? 0
  const seatSlope = Math.max(0.12, Math.min(0.62, (FlightSeatSpeed * FlightInsertSeconds) / Math.max(1, total)))

  return {
    segments,
    lengths,
    total,
    tiltStart: lengthAt(1) + 0.35 * (lengthAt(2) - lengthAt(1)),
    tiltEnd: lengthAt(3),
    bankEnd: lengthAt(4),
    entryLength: total - (hoverY - FlightSlotClearance - seat.y),
    seatSlope,
  }
}

const flightCurveCache = new Map<string, FlightCurve>()

const flightCurveOf = (cart: CartridgeLayout, hoverLift: number, layout: RackLayoutSpec): FlightCurve => {
  const key = `${layout.mode}:${cart.id}:${hoverLift}`
  const cached = flightCurveCache.get(key)

  if (cached !== undefined) {
    return cached
  }

  if (flightCurveCache.size > 96) {
    flightCurveCache.clear()
  }

  const curve = buildFlightCurve(cart, hoverLift, layout)
  flightCurveCache.set(key, curve)

  return curve
}

const flightSampleAt = (curve: FlightCurve, distance: number) => {
  const { lengths } = curve
  const target = Math.max(0, Math.min(curve.total, distance))
  let lo = 0
  let hi = lengths.length - 1

  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)

    if ((lengths[mid] ?? 0) <= target) {
      lo = mid
    } else {
      hi = mid
    }
  }

  const a = lengths[lo] ?? 0
  const b = lengths[hi] ?? a
  const sample = lo + (b > a ? (target - a) / (b - a) : 0)
  const index = Math.min(curve.segments.length - 1, Math.floor(sample / FlightSamplesPerSegment))
  const segment = curve.segments[index] ?? curve.segments[0]
  const t = Math.max(0, Math.min(1, sample / FlightSamplesPerSegment - index))

  if (segment === undefined) {
    return { point: vec3(0, 0, 0), tangent: vec3(0, -1, 0) }
  }

  return { point: flightBezierPoint(segment, t), tangent: norm3(flightBezierTangent(segment, t)) }
}

export const cartridgeSeatSpeedOf = (cart: CartridgeLayout, hoverLift: number, layout: RackLayoutSpec): number => {
  const curve = flightCurveOf(cart, hoverLift, layout)

  return (curve.seatSlope * curve.total) / FlightInsertSeconds
}

export const cartridgeSlotEntryProgress = (
  cart: CartridgeLayout,
  hoverLift: number,
  layout: RackLayoutSpec
): number => {
  const curve = flightCurveOf(cart, hoverLift, layout)
  const goal = curve.entryLength / curve.total
  let lo = 0
  let hi = 1

  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2

    if (flightSpeedProfile(mid, curve.seatSlope) < goal) {
      lo = mid
    } else {
      hi = mid
    }
  }

  return hi
}

export const cartridgeSettleOffset = (seatSpeed: number, settleMs: number): number => {
  let elapsed = Math.max(0, settleMs) / 1000
  let speed = seatSpeed * FlightRestitution

  for (let hop = 0; hop < 3 && speed > 0.02; hop += 1) {
    const duration = (2 * speed) / FlightHopGravity

    if (elapsed < duration) {
      return speed * elapsed - 0.5 * FlightHopGravity * elapsed * elapsed
    }

    elapsed -= duration
    speed *= FlightSecondBounce
  }

  return 0
}

export const cartridgeFlightPose = (
  cart: CartridgeLayout,
  hoverLift: number,
  insert: number,
  settleMs: number,
  layout: RackLayoutSpec
) => {
  const curve = flightCurveOf(cart, hoverLift, layout)
  const distance = curve.total * flightSpeedProfile(insert, curve.seatSlope)
  const { point, tangent } = flightSampleAt(curve, distance)
  const seated = insert >= 1
  const settle = seated ? cartridgeSettleOffset((curve.seatSlope * curve.total) / FlightInsertSeconds, settleMs) : 0
  const upright = quinticStep((distance - curve.tiltStart) / Math.max(0.001, curve.tiltEnd - curve.tiltStart))

  const bankWindow =
    quinticStep((distance - curve.tiltStart) / 1.2) * (1 - quinticStep((distance - curve.bankEnd + 0.45) / 0.45))

  const bank = FlightBank * tangent.x * bankWindow

  return {
    overrideCenter: seated ? vec3(point.x, point.y + settle, point.z) : point,
    overrideTiltX: upright >= 1 ? 0 : PocketTilt * (1 - upright),
    yaw: bank === 0 ? 0 : bank,
    scaleX: 1,
    scaleY: 1,
  }
}

const addTrayCartridge = (dyn: DynamicHardwareState, ob: MeshBuilder, cart: CartridgeLayout, lift: number): void => {
  if (lift === 0) {
    let mesh = dyn.restingCartridges.get(cart)

    if (mesh === undefined) {
      const builder = createMeshBuilder(512, 1024, ob.detail)
      addCartridge(builder, { ...cart, lift: 0, accentRgb: workById(cart.id)?.accentRgb })
      mesh = builder.build()
      dyn.restingCartridges.set(cart, mesh)
    }

    ob.append(mesh)
  } else {
    addCartridge(ob, { ...cart, lift, accentRgb: workById(cart.id)?.accentRgb })
  }
}

const addFlyingCartridge = (
  dyn: DynamicHardwareState,
  cart: CartridgeLayout,
  i: number,
  launching: LaunchingCartridge3D,
  layout: RackLayoutSpec
): void => {
  if (launching.ejecting === true) {
    dyn.cartridgeLifts[i] = 0
  }

  const startLift = launching.ejecting === true ? 0 : (dyn.cartridgeLifts[i] ?? 0)

  addCartridge(dyn.opaqueBuilder, {
    ...cart,
    lift: 0,
    accentRgb: workById(cart.id)?.accentRgb,
    ...cartridgeFlightPose(cart, startLift, launching.insertProgress, launching.settleMs ?? 0, layout),
  })
}

const addDynamicCartridges = (
  dyn: DynamicHardwareState,
  ob: MeshBuilder,
  state: RackSceneState,
  dtSec: number,
  layout: RackLayoutSpec,
  deferFlight = false
): void => {
  const liftSpeed = state.reducedMotion ? 1 : 1 - Math.exp(-Math.min(0.05, Math.max(0.004, dtSec)) * 14)
  const launching = state.launchingCartridge ?? null

  for (let i = 0; i < layout.cartridges.length; i += 1) {
    const cart = layout.cartridges[i]

    if (cart === undefined) {
      continue
    }

    if (launching !== null && launching.workId === cart.id) {
      if (!deferFlight) {
        addFlyingCartridge(dyn, cart, i, launching, layout)
      }

      continue
    }

    const targetLift = state.hoveredCartridge === cart.id ? 1 : 0
    const prevLift = dyn.cartridgeLifts[i] ?? 0
    const eased = prevLift + (targetLift - prevLift) * liftSpeed
    const nextLift = Math.abs(eased - targetLift) < 0.0001 ? targetLift : eased
    dyn.moving ||= nextLift !== targetLift
    dyn.cartridgeLifts[i] = nextLift

    addTrayCartridge(dyn, ob, cart, nextLift)
  }
}

const addSelectionRings = (ob: MeshBuilder, state: RackSceneState, layout: RackLayoutSpec): void => {
  const activeOutput = state.drag?.from ?? state.selectedOutput

  if (activeOutput === null) {
    return
  }

  const pulse = state.reducedMotion ? 1 : 1 + 0.11 * Math.sin(state.clock * 0.01)
  const ringColor: RgbColor = activeOutput === "code-out" ? [1, 0.56, 0.24] : [0.24, 0.9, 1]
  const inputs: readonly InputJackId[] = ["cap-in", "branch-in", "mc-in", "single-in"]

  for (const inputId of inputs) {
    if (!isCompatibleConnection(activeOutput, inputId)) {
      continue
    }

    const jack = jackById(inputId, layout)
    const hovered = state.drag?.hoveredTarget === inputId
    const rOuter = (hovered ? 0.31 : 0.26) * pulse
    const rInner = rOuter - (hovered ? 0.048 : 0.032)
    addRingZ(
      mountedBuilder(ob, layout, jack.center.y),
      jack.center,
      rInner,
      rOuter,
      0.155,
      ob.detail === "mobile" ? 20 : 24,
      MatId.emissiveLed,
      ringColor
    )
  }
}

interface CablePath {
  readonly id: CableId
  readonly rope: VerletRope3D
  readonly color: RgbColor
}

const updateCableShadowBounds = (dyn: DynamicHardwareState, cable: CableId): void => {
  const offset = cable === "orange" ? 0 : 4
  const first = offset * CableShadowPoints
  const light = StudioKeyLightDir
  let x0 = Infinity
  let y0 = Infinity
  let x1 = -Infinity
  let y1 = -Infinity

  for (let i = first; i < first + CableShadowPoints * 4; i += 4) {
    const z = dyn.cableShadow[i + 2] ?? 0
    const x = (dyn.cableShadow[i] ?? 0) - (light.x / light.z) * z
    const y = (dyn.cableShadow[i + 1] ?? 0) - (light.y / light.z) * z
    const pad = (dyn.cableShadow[i + 3] ?? 0) + 0.018 + 0.145 * Math.max(0, z)
    x0 = Math.min(x0, x - pad)
    y0 = Math.min(y0, y - pad)
    x1 = Math.max(x1, x + pad)
    y1 = Math.max(y1, y + pad)
  }

  dyn.cableShadowBounds.set([x0, y0, x1, y1], offset)
}

const addCablePaths = (
  ob: MeshBuilder,
  dyn: DynamicHardwareState,
  paths: readonly CablePath[],
  radius: number,
  reducedMotion: boolean
) => {
  const [inner, outer] = paths
  const spacing = 2 * radius + 0.018

  if (inner && outer) {
    dyn.moving = resolveRopeContact(inner.rope, outer.rope, spacing, reducedMotion) || dyn.moving
  }

  const mobile = ob.detail === "mobile"
  const curves = paths.map((path) => sampleRopeSpline(path.rope, mobile ? 34 : 52))
  const [first, second] = curves

  if (first && second) {
    separateCableCapsules(first, second, spacing)
  }

  for (const [i, path] of paths.entries()) {
    const spline = curves[i] ?? []
    addCableTube(ob, computeTubeFrames(spline), radius, path.color, mobile ? 10 : 18)
    writeCableShadow(dyn.cableShadow, path.id === "orange" ? 0 : CableShadowPoints * 4, spline, radius)
    updateCableShadowBounds(dyn, path.id)
  }
}

const plugClearance = (state: RackSceneState, id: CableId, layout: RackLayoutSpec) => {
  if (state.drag?.cableId !== id) {
    return 0
  }

  const otherId = id === "cyan" ? "orange" : "cyan"
  const otherEnd = state.wiring[otherId]

  if (otherEnd === null) {
    return 0
  }

  const otherStart = id === "cyan" ? "code-out" : "cap-thru"
  const p = state.drag.worldPos

  const distance = (jack: JackId) => {
    const q = jackById(jack, layout).center

    return Math.hypot(p.x - q.x, p.y - q.y)
  }

  return 0.99 * smootherStep(1 - Math.min(distance(otherStart), distance(otherEnd)) / 0.55)
}

const placeJackPlug = (
  dyn: DynamicHardwareState,
  layout: RackLayoutSpec,
  cable: CableId,
  base: Vec3,
  pull: number
): void => {
  const ob = dyn.opaqueBuilder
  const color = cable === "orange" ? OrangePlugColor : CyanPlugColor

  if (ob.detail === "full" || layout.mode === "landscape") {
    addJackPlug(mountedBuilder(ob, layout, base.y), base, color, pull)

    return
  }

  const extended = pull > 0.04
  const key = `${cable}:${extended}`
  let plug = dyn.plugMeshes.get(key)

  if (plug === undefined) {
    const builder = createMeshBuilder(640, 1536, "mobile")
    const offset = extended ? 1 : 0
    addJackPlug(builder, vec3(0, 0, -offset), color, offset)
    plug = builder.build()
    dyn.plugMeshes.set(key, plug)
  }

  ob.append(plug, vec3(base.x, base.y, base.z + pull))
}

const addPlugWithShadow = (
  dyn: DynamicHardwareState,
  layout: RackLayoutSpec,
  id: CableId,
  center: Vec3,
  pull: number
): void => {
  placeJackPlug(dyn, layout, id, center, pull)
  addHardwareShadow(
    shadowReceiver(dyn.transparentBuilder, layout, center.y),
    center.x,
    center.y,
    center.z,
    0.129,
    0.129,
    0.64 + pull
  )
}

const addDynamicCablesAndPlugs = (
  dyn: DynamicHardwareState,
  ob: MeshBuilder,
  state: RackSceneState,
  dtSec: number,
  layout: RackLayoutSpec
): void => {
  const pullLerp = state.reducedMotion ? 1 : 1 - Math.exp(-Math.min(0.05, Math.max(0.004, dtSec)) * PlugSeatRate)

  const paths: CablePath[] = []
  dyn.cableShadow.fill(0)

  for (const cable of cablesOf(state.wiring)) {
    const rope = dyn.ropes.get(cable.id)

    if (rope === undefined) {
      continue
    }

    const fromJack = jackById(cable.from, layout)
    const isDraggingThis = state.drag !== null && state.drag.cableId === cable.id
    const cableColor = cable.id === "orange" ? OrangeCableColor : CyanCableColor
    const targetPull = isDraggingThis ? 0.52 : 0
    dyn.plugPullZ[cable.id] += (targetPull - dyn.plugPullZ[cable.id]) * pullLerp
    const pullZ = Math.max(dyn.plugPullZ[cable.id], plugClearance(state, cable.id, layout))
    dyn.plugPullZ[cable.id] = pullZ

    let endBase: Vec3 | null = null

    if (isDraggingThis && state.drag !== null) {
      endBase = vec3(state.drag.worldPos.x, state.drag.worldPos.y, 0)
    } else if (cable.to !== null) {
      endBase = jackById(cable.to, layout).center
    }

    if (endBase === null) {
      rope.initialized = false
      continue
    }

    if (ob.detail === "full" || layout.mode === "landscape" || cable.to === null) {
      addPlugWithShadow(dyn, layout, cable.id, fromJack.center, 0)
    }

    addPlugWithShadow(dyn, layout, cable.id, endBase, pullZ)

    const exitPoint = (base: Vec3, pull: number) => {
      const place = onApron(layout, base.y) ? apronPoint : vec3

      return place(base.x, base.y - 0.04, base.z + 0.74 + pull)
    }

    const startAnchor = exitPoint(fromJack.center, 0)
    const endAnchor = exitPoint(endBase, pullZ)
    rope.slopedPanel = layout.mode === "landscape"
    rope.slopedStart = onApron(layout, fromJack.center.y)
    rope.slopedEnd = onApron(layout, endBase.y)
    const slack = cable.id === "orange" && layout.mode === "landscape" ? 0.46 : 0.23
    const archZ = cable.id === "orange" ? 0.2 : 0.26

    const radius = layout.cableRadius
    const floor = mountedPoint(layout, 0, layout.cableFloorMinY, 0).y + radius

    if (state.reducedMotion) {
      settleRope3D(rope, startAnchor, endAnchor, slack, archZ, floor)
    } else {
      stepRope3D(rope, startAnchor, endAnchor, dtSec, slack, archZ, floor)
    }

    dyn.moving ||= !rope.settled || Math.abs(pullZ - targetPull) > 1e-5
    paths.push({ id: cable.id, rope, color: cableColor })
  }

  addCablePaths(ob, dyn, paths, layout.cableRadius, state.reducedMotion)
}

const ButtonSpringRate = 28

const stepButtonTravel = (
  dyn: DynamicHardwareState,
  id: string,
  target: number,
  dtSec: number,
  reducedMotion: boolean
): number => {
  const prev = dyn.buttonTravel[id] ?? target

  if (reducedMotion) {
    dyn.buttonTravel[id] = target

    return target
  }

  const alpha = 1 - Math.exp(-Math.min(0.05, Math.max(0.004, dtSec)) * ButtonSpringRate)
  const next = prev + (target - prev) * alpha
  dyn.moving ||= Math.abs(next - target) > 1e-5
  dyn.buttonTravel[id] = next

  return next
}

const buttonTargetTravel = (pressed: boolean, latched: boolean): number => {
  if (pressed) {
    return 1
  }

  return latched ? 0.62 : 0
}

interface EmitButtonSpec {
  readonly id: string
  readonly rect: Rect2D
  readonly baseZ: number
  readonly latched: boolean
  readonly bodyColor: RgbColor
  readonly bezelColor?: RgbColor | undefined
  readonly ledColor?: RgbColor | null | undefined
  readonly ledLit?: boolean | undefined
}

const addSingleAndScopeButtons = (
  emitButton: (spec: EmitButtonSpec) => void,
  state: RackSceneState,
  layout: RackLayoutSpec,
  singleActive: boolean
): void => {
  const emeraldLed: RgbColor = [0.28, 0.96, 0.62]
  const standbyLed: RgbColor = [0.16, 0.28, 0.34]
  const darkKeyBody: RgbColor = [0.16, 0.19, 0.24]
  const activeKeyBody: RgbColor = [0.1, 0.17, 0.22]
  const lightKeyBody: RgbColor = [0.24, 0.28, 0.34]
  const safeActive = state.singleBias === "low"

  emitButton({
    id: layout.biasSafeButton.id,
    rect: layout.biasSafeButton.rect,
    baseZ: layout.biasSafeButton.z,
    latched: safeActive,
    bodyColor: safeActive ? activeKeyBody : lightKeyBody,
    ledColor: singleActive ? emeraldLed : standbyLed,
    ledLit: safeActive,
  })

  const boldActive = state.singleBias === "high"
  emitButton({
    id: layout.biasBoldButton.id,
    rect: layout.biasBoldButton.rect,
    baseZ: layout.biasBoldButton.z,
    latched: boldActive,
    bodyColor: boldActive ? activeKeyBody : lightKeyBody,
    ledColor: singleActive ? emeraldLed : standbyLed,
    ledLit: boldActive,
  })

  const randomActive = state.singleBias === "random"
  emitButton({
    id: layout.rerollSingleButton.id,
    rect: layout.rerollSingleButton.rect,
    baseZ: layout.rerollSingleButton.z,
    latched: false,
    bodyColor: singleActive && randomActive ? activeKeyBody : darkKeyBody,
  })
}

const addDynamicPushButtons = (
  dyn: DynamicHardwareState,
  ob: MeshBuilder,
  tb: MeshBuilder,
  state: RackSceneState,
  dtSec: number,
  layout: RackLayoutSpec
): void => {
  const resolved = resolvePatch(state.wiring)
  const mcActive = resolved.status === "patched" && resolved.handler === "monteCarlo"
  const singleActive = resolved.status === "patched" && resolved.handler === "singleRun"
  const pressedId = state.pressedButtonId ?? null
  const cyanLed: RgbColor = [0.28, 0.94, 1]
  const darkKeyBody: RgbColor = [0.16, 0.19, 0.24]
  const activeKeyBody: RgbColor = [0.1, 0.17, 0.22]
  const lightKeyBody: RgbColor = [0.24, 0.28, 0.34]
  const headerBezel: RgbColor = [0.07, 0.085, 0.105]
  const collarPad = layout.mode === "portrait" ? 0.028 : 0.022

  const emitButton = (spec: EmitButtonSpec) => {
    const target = buttonTargetTravel(pressedId === spec.id, spec.latched)
    const travel = stepButtonTravel(dyn, spec.id, target, dtSec, state.reducedMotion)
    const { rect } = spec
    const height = PushButtonIdleHeight + travel * (PushButtonMinHeight - PushButtonIdleHeight)
    const shadow = shadowReceiver(tb, layout, rect.y1)
    addHardwareShadow(
      shadow,
      (rect.x0 + rect.x1) / 2,
      (rect.y0 + rect.y1) / 2,
      spec.baseZ,
      (rect.x1 - rect.x0) / 2,
      (rect.y1 - rect.y0) / 2,
      height,
      false
    )
    addPushButton(
      mountedBuilder(ob, layout, rect.y1),
      {
        rect: spec.rect,
        baseZ: spec.baseZ,
        travel,
        layout,
        bodyColor: spec.bodyColor,
        bezelColor: spec.bezelColor,
        ledColor: spec.ledColor,
        ledLit: spec.ledLit,
        collarPad,
      },
      shadow.mb
    )
  }

  if (layout.programTabLayouts !== null) {
    for (const pid of programIds) {
      const btn = layout.programTabLayouts[pid]
      const active = pid === state.programId
      emitButton({
        id: btn.id,
        rect: btn.rect,
        baseZ: btn.z,
        latched: active,
        bodyColor: active ? activeKeyBody : lightKeyBody,
        ledColor: cyanLed,
        ledLit: active,
      })
    }
  }

  if (layout.mobileCodeButton !== null) {
    emitButton({
      id: layout.mobileCodeButton.id,
      rect: layout.mobileCodeButton.rect,
      baseZ: layout.mobileCodeButton.z,
      latched: state.mobileCodeOpen === true,
      bodyColor: state.mobileCodeOpen === true ? activeKeyBody : darkKeyBody,
      bezelColor: headerBezel,
      ledColor: cyanLed,
      ledLit: state.mobileCodeOpen === true,
    })
  }

  emitButton({
    id: layout.resetPatchButton.id,
    rect: layout.resetPatchButton.rect,
    baseZ: layout.resetPatchButton.z,
    latched: false,
    bodyColor: darkKeyBody,
    ledColor: null,
  })

  emitButton({
    id: layout.reseedButton.id,
    rect: layout.reseedButton.rect,
    baseZ: layout.reseedButton.z,
    latched: false,
    bodyColor: mcActive ? activeKeyBody : darkKeyBody,
  })

  const branchActive = resolved.status === "patched" && resolved.handler === "branchAll"

  for (const mode of branchModes) {
    const button = layout.branchButtons[mode]
    const selected = (state.branchMode ?? "all") === mode
    emitButton({
      id: button.id,
      rect: button.rect,
      baseZ: button.z,
      latched: selected,
      bodyColor: selected ? activeKeyBody : lightKeyBody,
      ledColor: branchActive ? cyanLed : [0.16, 0.28, 0.34],
      ledLit: selected,
    })
  }

  addSingleAndScopeButtons(emitButton, state, layout, singleActive)
}

const meshStateFields = [
  "programId",
  "branchMode",
  "singleBias",
  "traceScope",
  "audioEnabled",
  "mobileCodeOpen",
  "selectedOutput",
  "hoveredCartridge",
  "pressedButtonId",
  "reducedMotion",
] as const

const hasIdleControls = (state: RackSceneState) =>
  state.drag === null && (state.launchingCartridge ?? null) === null && state.selectedOutput === null

const samePanelHardware = (a: RackSceneState, b: RackSceneState) =>
  a.wiring.cyan === b.wiring.cyan &&
  a.wiring.orange === b.wiring.orange &&
  meshStateFields.every((key) => a[key] === b[key])

const sameDialHardware = (a: RackSceneState, b: RackSceneState) =>
  a.budgetLimit === b.budgetLimit && a.samples === b.samples && a.run === b.run

const sameSheets = (a: RackSceneState, b: RackSceneState) =>
  a.ownerLift === b.ownerLift &&
  a.serviceLift === b.serviceLift &&
  a.badgePoses === b.badgePoses &&
  a.noteIndex === b.noteIndex &&
  a.noteLift === b.noteLift &&
  a.notePeel === b.notePeel

const sameUnderPaper = (a: RackSceneState, b: RackSceneState) =>
  a.noteIndex === b.noteIndex && a.notePeel === b.notePeel

const addUnderPaper = (ob: MeshBuilder, state: RackSceneState, layout: RackLayoutSpec): void => {
  if (layout.mode !== "landscape") {
    return
  }

  const noteIndex = state.noteIndex ?? 0
  const notePeel = state.notePeel ?? 0
  addPaperSheet(ob, 4, 0, notePeel, false, noteIndex)
  addPaperSheet(ob, 3, 0, notePeel, false, noteIndex)
  addPaperSheet(ob, 2, 0, notePeel, false, noteIndex)
  addPaperSheet(ob, 1, 0, notePeel, false, noteIndex)
}

const addSheets = (ob: MeshBuilder, tb: MeshBuilder, state: RackSceneState, layout: RackLayoutSpec): void => {
  addBadgeSheets(ob, layout, state.badgePoses)

  if (layout.mode !== "landscape") {
    return
  }

  const noteIndex = state.noteIndex ?? 0
  const notePeel = state.notePeel ?? 0
  const slide = 5.1 * smootherStep((state.launchingCartridge?.insertProgress ?? 0) / 0.55)
  addManuals(ob, tb, state.ownerLift ?? 0, state.serviceLift ?? 0, slide)
  const noteLift = state.noteLift ?? 0
  addPaperSheet(tb, 0, noteLift, notePeel, true, noteIndex)
  addPaperSheet(ob, 0, noteLift, notePeel, false, noteIndex)
}

const rewriteSheets = (
  dyn: DynamicHardwareState,
  state: RackSceneState,
  layout: RackLayoutSpec,
  cached: NonNullable<DynamicHardwareState["restingFrame"]>
): boolean => {
  if (sameUnderPaper(cached.state, state)) {
    resetMeshes(dyn, cached.under)
  } else {
    resetMeshes(dyn)
    addUnderPaper(dyn.opaqueBuilder, state, layout)

    if (!sameMeshesExtent(buildMeshes(dyn), cached.under)) {
      return false
    }
  }

  addSheets(dyn.opaqueBuilder, dyn.transparentBuilder, state, layout)

  return sameMeshesExtent(buildMeshes(dyn), cached.head)
}

const rewriteDialSegments = (
  dyn: DynamicHardwareState,
  state: RackSceneState,
  layout: RackLayoutSpec,
  cached: NonNullable<DynamicHardwareState["restingFrame"]>
): boolean => {
  const { capActive, mcActive } = dialActivityOf(state)
  const { lower, lowerShadow } = dialWritersOf(dyn, layout)

  const segments = [
    {
      same: cached.state.budgetLimit === state.budgetLimit,
      end: cached.dial.limit,
      add: () => {
        addLimitKnobHardware(lower, state, layout, capActive)
      },
    },
    {
      same: cached.state.samples === state.samples,
      end: cached.dial.samples,
      add: () => {
        addSamplesKnobHardware(lower, state, layout, mcActive)
      },
    },
    {
      same: cached.state.run === state.run,
      end: cached.meshes,
      add: () => {
        addCapLedMeter(lower, lowerShadow, state, layout, capActive)
      },
    },
  ]

  resetMeshes(dyn, cached.prefix)

  for (const segment of segments) {
    if (segment.same) {
      resetMeshes(dyn, segment.end)
    } else {
      segment.add()

      if (!sameMeshesExtent(buildMeshes(dyn), segment.end)) {
        return false
      }
    }
  }

  return true
}

const reuseRestingFrame = (
  dyn: DynamicHardwareState,
  state: RackSceneState,
  layout: RackLayoutSpec
): DynamicHardwareMeshes | null => {
  const cached = dyn.restingFrame

  if (cached?.layout !== layout || !hasIdleControls(state) || !samePanelHardware(cached.state, state)) {
    return null
  }

  const sameSheetPose = sameSheets(cached.state, state)
  const sameDial = sameDialHardware(cached.state, state)

  if (sameSheetPose && sameDial) {
    return cached.meshes
  }

  if (!sameSheetPose && !rewriteSheets(dyn, state, layout, cached)) {
    return null
  }

  let { dial } = cached

  if (sameDial) {
    resetMeshes(dyn, cached.meshes)
  } else if (!rewriteDialSegments(dyn, state, layout, cached)) {
    resetMeshes(dyn, cached.prefix)
    dial = addDialHardware(dyn, state, layout)
  }

  const head = sameSheetPose ? undefined : cached.head

  const meshes = {
    opaque: dyn.opaqueBuilder.build(cached.prefix.opaque, head?.opaque, sameDial),
    transparent: dyn.transparentBuilder.build(cached.prefix.transparent, head?.transparent, sameDial),
  }

  dyn.restingFrame = { ...cached, state, meshes, dial }

  return meshes
}

const addFixedPlugs = (dyn: DynamicHardwareState, layout: RackLayoutSpec, wiring: PatchWiring) => {
  for (const cable of cablesOf(wiring)) {
    if (cable.to !== null) {
      addPlugWithShadow(dyn, layout, cable.id, jackById(cable.from, layout).center, 0)
    }
  }
}

const canReuseMobileControls = (
  cached: DynamicHardwareState["mobileFrame"],
  state: RackSceneState,
  layout: RackLayoutSpec
): cached is NonNullable<DynamicHardwareState["mobileFrame"]> =>
  cached?.layout === layout &&
  cached.state.launchingCartridge?.workId === state.launchingCartridge?.workId &&
  samePanelHardware(cached.state, state)

const addMobileControls = (
  dyn: DynamicHardwareState,
  state: RackSceneState,
  dtSec: number,
  layout: RackLayoutSpec
): void => {
  const { opaqueBuilder: ob, transparentBuilder: tb } = dyn
  addSwitchesAndLeds(dyn, tb, dtSec, ob, state, layout)
  addDynamicPushButtons(dyn, ob, tb, state, dtSec, layout)
  addDynamicCartridges(dyn, ob, state, dtSec, layout, true)
  addFixedPlugs(dyn, layout, state.wiring)

  if (state.launchingCartridge) {
    addDynamicCablesAndPlugs(dyn, ob, state, dtSec, layout)
  }
}

const addMobileMotion = (
  dyn: DynamicHardwareState,
  state: RackSceneState,
  dtSec: number,
  layout: RackLayoutSpec
): void => {
  const { launchingCartridge } = state
  addSelectionRings(dyn.opaqueBuilder, state, layout)

  if (launchingCartridge) {
    const i = layout.cartridges.findIndex((cart) => cart.id === launchingCartridge.workId)
    const cart = layout.cartridges[i]

    if (cart !== undefined) {
      addFlyingCartridge(dyn, cart, i, launchingCartridge, layout)
    }
  } else {
    addDynamicCablesAndPlugs(dyn, dyn.opaqueBuilder, state, dtSec, layout)
  }
}

const buildMobileHardware = (
  dyn: DynamicHardwareState,
  state: RackSceneState,
  dtSec: number,
  layout: RackLayoutSpec,
  settled: boolean
): DynamicHardwareMeshes => {
  const { opaqueBuilder: ob, transparentBuilder: tb } = dyn
  const cached = dyn.mobileFrame

  const matching = canReuseMobileControls(cached, state, layout)

  const keepDials = matching && sameDialHardware(cached.state, state) && cached.state.badgePoses === state.badgePoses
  const keepCables = matching && settled && hasIdleControls(cached.state) && hasIdleControls(state)

  if (keepDials && keepCables) {
    return cached.meshes
  }

  if (!keepDials) {
    addBadgeSheets(ob, layout, state.badgePoses)
    addDialHardware(dyn, state, layout)
  }

  const dials = keepDials ? cached.dials : buildMeshes(dyn)
  const keepControls = matching && sameMeshesExtent(cached.dials, dials)

  if (keepControls) {
    resetMeshes(dyn, cached.prefix)
  } else {
    addMobileControls(dyn, state, dtSec, layout)
  }

  const prefix = keepControls ? cached.prefix : buildMeshes(dyn)
  const controlsSettled = !dyn.moving
  const keepTail = keepControls && keepCables

  if (keepTail) {
    resetMeshes(dyn, cached.meshes)
  } else {
    addMobileMotion(dyn, state, dtSec, layout)
  }

  const meshes = {
    opaque: ob.build(prefix.opaque, keepDials ? undefined : dials.opaque, keepTail),
    transparent: tb.build(prefix.transparent, keepDials ? undefined : dials.transparent, keepTail),
  }

  dyn.mobileFrame = controlsSettled ? { layout, state, dials, prefix, meshes } : null

  return meshes
}

const updateServicePose = (dyn: DynamicHardwareState, state: RackSceneState, doorOpen?: number) => {
  const signals = pcbSignals(state.pcbState)

  const pose =
    doorOpen === undefined ? "" : [doorOpen, signals.frozen, signals.forked, signals.alarm, signals.webhook].join("|")

  if (dyn.servicePose !== pose) {
    dyn.servicePose = pose
    dyn.restingFrame = null
  }
}

export const buildDynamicHardwareMeshes = (
  dyn: DynamicHardwareState,
  state: RackSceneState,
  dtSec: number,
  layout: RackLayoutSpec = getRackLayout(state.layoutMode ?? "landscape"),
  detail = layoutDetail(layout),
  doorOpen = state.chassisOpen === true ? 1 : undefined
): DynamicHardwareMeshes => {
  updateServicePose(dyn, state, doorOpen)

  if (dyn.opaqueBuilder.detail !== detail) {
    dyn.opaqueBuilder.detail = detail
    dyn.transparentBuilder.detail = detail
    dyn.restingCartridges.clear()
    dyn.restingFrame = null
    dyn.mobileFrame = null
  }

  const reused = reuseRestingFrame(dyn, state, layout)

  if (reused !== null) {
    return reused
  }

  const settled = !dyn.moving
  dyn.restingFrame = null
  dyn.moving = false
  const ob = dyn.opaqueBuilder
  const tb = dyn.transparentBuilder
  ob.reset()
  tb.reset()

  if (dyn.lastLayoutMode !== layout.mode) {
    dyn.lastLayoutMode = layout.mode

    for (const rope of dyn.ropes.values()) {
      rope.initialized = false
      rope.settled = false
    }
  }

  for (const [cableId, rope] of dyn.ropes) {
    const wiredTo = state.wiring[cableId] ?? "none"
    const previous = dyn.lastWiredTo[cableId]

    if (previous !== "" && previous !== wiredTo) {
      impulseRope3D(rope, PlugSettleDropSpeed, 0)
    }

    dyn.lastWiredTo[cableId] = wiredTo
  }

  if (detail === "mobile" && layout.mode === "portrait") {
    return buildMobileHardware(dyn, state, dtSec, layout, settled)
  }

  dyn.mobileFrame = null
  addUnderPaper(ob, state, layout)
  const under = buildMeshes(dyn)
  addSheets(ob, tb, state, layout)
  const head = buildMeshes(dyn)
  addSwitchesAndLeds(dyn, tb, dtSec, ob, state, layout)
  addDynamicPushButtons(dyn, ob, tb, state, dtSec, layout)
  addDynamicCartridges(dyn, ob, state, dtSec, layout)
  addSelectionRings(ob, state, layout)
  addDynamicCablesAndPlugs(dyn, ob, state, dtSec, layout)

  if (doorOpen !== undefined) {
    addServiceHardware(ob, tb, doorOpen, state.pcbState)
  }

  const prefix = { opaque: ob.build(), transparent: tb.build() }
  const dial = addDialHardware(dyn, state, layout)
  const meshes = { opaque: ob.build(prefix.opaque), transparent: tb.build(prefix.transparent) }

  if (!dyn.moving && hasIdleControls(state)) {
    dyn.restingFrame = { state, layout, dial, under, head, prefix, meshes }
  }

  return meshes
}

export type PickResult3D =
  | { readonly kind: "pcb-part"; readonly part: PcbPart }
  | { readonly kind: "badge"; readonly badge: Badge }
  | { readonly kind: "jack"; readonly jackId: JackId }
  | { readonly kind: "knob"; readonly knobId: "limit" | "samples" }
  | { readonly kind: "audioToggle" }
  | { readonly kind: ManualId }
  | { readonly kind: "mobileCodeToggle" }
  | { readonly kind: "mobileProgramCycle" }
  | { readonly kind: "programTab"; readonly programId: ProgramId }
  | { readonly kind: "resetPatch" }
  | { readonly kind: "reseedMc" }
  | { readonly kind: "rerollSingle" }
  | { readonly kind: "traceScopeToggle" }
  | { readonly kind: "branchMode"; readonly mode: BranchMode }
  | { readonly kind: "singleBias"; readonly bias: SingleBias }
  | { readonly kind: "cartridge"; readonly workId: WorkId; readonly index: number }
  | { readonly kind: "crt"; readonly u: number; readonly v: number }
  | { readonly kind: "chassis" }
  | { readonly kind: "none" }

const hitButtonBox = (ray: Ray3, rect: Rect2D, baseZ: number, pad = 0.02): boolean =>
  intersectRayBox(
    ray,
    vec3(rect.x0 - pad, rect.y0 - pad, baseZ - 0.01),
    vec3(rect.x1 + pad, rect.y1 + pad, baseZ + PushButtonIdleHeight + 0.02)
  ) !== null

const pickModuleButtons3D = (ray: Ray3, layout: RackLayoutSpec, pad: number): PickResult3D | null => {
  if (layout.programTabLayouts !== null) {
    for (const pid of programIds) {
      const btn = layout.programTabLayouts[pid]

      if (hitButtonBox(ray, btn.rect, btn.z, pad)) {
        return { kind: "programTab", programId: pid }
      }
    }
  }

  if (hitButtonBox(ray, layout.resetPatchButton.rect, layout.resetPatchButton.z, pad)) {
    return { kind: "resetPatch" }
  }

  const lowerRay = layout.mode === "landscape" ? apronRay(ray) : ray

  const face = intersectRayPlaneZ(lowerRay, BadgeFaceZ)

  if (face !== null) {
    for (const rect of badgeRects(layout)) {
      if (face.x >= rect.x0 && face.x <= rect.x1 && face.y >= rect.y0 && face.y <= rect.y1) {
        return { kind: "badge", badge: rect.badge }
      }
    }
  }

  if (hitButtonBox(lowerRay, layout.reseedButton.rect, layout.reseedButton.z, pad)) {
    return { kind: "reseedMc" }
  }

  for (const mode of branchModes) {
    const button = layout.branchButtons[mode]

    if (hitButtonBox(lowerRay, button.rect, button.z, pad)) {
      return { kind: "branchMode", mode }
    }
  }

  if (hitButtonBox(lowerRay, layout.biasSafeButton.rect, layout.biasSafeButton.z, pad)) {
    return { kind: "singleBias", bias: "low" }
  }

  if (hitButtonBox(lowerRay, layout.biasBoldButton.rect, layout.biasBoldButton.z, pad)) {
    return { kind: "singleBias", bias: "high" }
  }

  if (hitButtonBox(lowerRay, layout.rerollSingleButton.rect, layout.rerollSingleButton.z, pad)) {
    return { kind: "rerollSingle" }
  }

  return null
}

const pickPanelControls3D = (ray: Ray3, layout: RackLayoutSpec): PickResult3D | null => {
  const pad = layout.mode === "portrait" ? 0.06 : 0.02

  for (const knob of layout.knobs) {
    const center = mountedPoint(
      layout,
      knob.center.x,
      knob.center.y,
      knob.center.z + knob.height * KnobHeightScale * 0.5
    )

    if (intersectRaySphere(ray, center, knob.radius * 1.28) !== null) {
      return { kind: "knob", knobId: knob.id }
    }
  }

  if (hitButtonBox(ray, layout.traceScopeButton.rect, layout.traceScopeButton.z, pad)) {
    return { kind: "traceScopeToggle" }
  }

  if (
    layout.mobileCodeButton !== null &&
    hitButtonBox(ray, layout.mobileCodeButton.rect, layout.mobileCodeButton.z, pad)
  ) {
    return { kind: "mobileCodeToggle" }
  }

  if (
    layout.mobileProgramButton !== null &&
    hitButtonBox(ray, layout.mobileProgramButton.rect, layout.mobileProgramButton.z, pad)
  ) {
    return { kind: "mobileProgramCycle" }
  }

  if (layout.audioButtonRect !== null) {
    if (hitButtonBox(ray, layout.audioButtonRect, 0.03, pad)) {
      return { kind: "audioToggle" }
    }
  } else if (
    intersectRaySphere(ray, vec3(layout.audioSwitchCenter.x, layout.audioSwitchCenter.y, 0.14), 0.28) !== null
  ) {
    return { kind: "audioToggle" }
  }

  return pickModuleButtons3D(ray, layout, pad)
}

const pickCartridge3D = (ray: Ray3, layout: RackLayoutSpec): PickResult3D | null => {
  let bestCart: { readonly id: WorkId; readonly index: number; readonly t: number } | null = null
  const padX = 0.02
  const padY = 0.03

  for (const cart of layout.cartridges) {
    const min = vec3(cart.wellRect.x0 - padX, cart.wellRect.y0 - padY, cart.center.z - cart.depth * 0.55)
    const max = vec3(cart.wellRect.x1 + padX, cart.wellRect.y1 + padY, cart.center.z + cart.depth * 0.55 + 0.06)
    const t = intersectRayBox(ray, min, max)

    if (t !== null && (bestCart === null || t < bestCart.t)) {
      bestCart = { id: cart.id, index: cart.index, t }
    }
  }

  return bestCart === null ? null : { kind: "cartridge", workId: bestCart.id, index: bestCart.index }
}

export const pickScene3D = (
  invViewProj: Float32Array,
  px: number,
  py: number,
  width: number,
  height: number,
  _cartridgeLifts: readonly number[],
  layout: RackLayoutSpec = LandscapeLayout,
  rearOrbit = 0,
  doorOpen = 0,
  ownerLift = 0,
  serviceLift = 0
): PickResult3D => {
  const ray = screenRay(invViewProj, px, py, width, height)

  if (rearOrbit > 0.7) {
    const part = pickServiceHardware(ray, doorOpen)

    return part === null ? { kind: "none" } : { kind: "pcb-part", part }
  }

  const manual = layout.mode === "landscape" ? pickManual(ray, ownerLift, serviceLift) : null

  return manual === null ? pickFrontHardware(ray, layout) : { kind: manual }
}

const pickFrontHardware = (ray: Ray3, layout: RackLayoutSpec): PickResult3D => {
  let bestJack: JackId | null = null
  let bestJackT = Infinity

  const jackScale = layout.mode === "portrait" ? 1.65 : 1.48

  for (const jack of layout.jacks) {
    const center = mountedPoint(layout, jack.center.x, jack.center.y, jack.center.z + 0.24)
    const t = intersectRaySphere(ray, center, jack.radius * jackScale)

    if (t !== null && t < bestJackT) {
      bestJackT = t
      bestJack = jack.id
    }
  }

  if (bestJack !== null) {
    return { kind: "jack", jackId: bestJack }
  }

  const controlHit = pickPanelControls3D(ray, layout)

  if (controlHit !== null) {
    return controlHit
  }

  const cartHit = pickCartridge3D(ray, layout)

  if (cartHit !== null) {
    return cartHit
  }

  const crtHit = intersectRayPlaneZ(ray, 0.02)

  if (
    crtHit !== null &&
    crtHit.x >= layout.crtGlassRect.x0 &&
    crtHit.x <= layout.crtGlassRect.x1 &&
    crtHit.y >= layout.crtGlassRect.y0 &&
    crtHit.y <= layout.crtGlassRect.y1
  ) {
    const u = (crtHit.x - layout.crtGlassRect.x0) / (layout.crtGlassRect.x1 - layout.crtGlassRect.x0)
    const v = (layout.crtGlassRect.y1 - crtHit.y) / (layout.crtGlassRect.y1 - layout.crtGlassRect.y0)

    return { kind: "crt", u, v }
  }

  const chassisHit = intersectRayPlaneZ(ray, 0)

  if (
    chassisHit !== null &&
    Math.abs(chassisHit.x) <= layout.chassisHalfW &&
    chassisHit.y >= chassisBottomY(layout) &&
    chassisHit.y <= layout.chassisHalfH
  ) {
    return { kind: "chassis" }
  }

  return { kind: "none" }
}

export const nearestCompatibleJack3D = (
  from: OutputJackId,
  worldPos: Vec3,
  layout: RackLayoutSpec = LandscapeLayout
): InputJackId | null => {
  const inputs: readonly InputJackId[] = ["cap-in", "branch-in", "mc-in", "single-in"]
  let best: InputJackId | null = null
  let bestDist = layout.mode === "portrait" ? 0.68 : 0.58

  for (const inputId of inputs) {
    if (!isCompatibleConnection(from, inputId)) {
      continue
    }

    const jack = jackById(inputId, layout)
    const d = Math.hypot(jack.center.x - worldPos.x, jack.center.y - worldPos.y)

    if (d < bestDist) {
      bestDist = d
      best = inputId
    }
  }

  return best
}

export interface ProjectedNotePage {
  readonly quad: ProjectedQuad
  readonly actions: ReadonlyMap<string, ProjectedQuad>
}

export interface ProjectedUiAnchors {
  readonly noteQuad: ProjectedQuad | null
  readonly noteActionQuads: ReadonlyMap<string, ProjectedQuad>
  readonly notePages: readonly ProjectedNotePage[]
  readonly codeQuad: ProjectedQuad | null
  readonly crtBox: ScreenBox
  readonly crtGlassBox: ScreenBox
  readonly knobCenters: ReadonlyMap<"limit" | "samples", Vec2>
  readonly guideAnchors: ReadonlyMap<GuideAnchorSpec["id"], Vec2>
  readonly controls: ReadonlyMap<string, ScreenBox>
}

const CodeGlassInset = 0.03

export const codeGlassRectOf = (layout: RackLayoutSpec): Rect2D | null => {
  const c = layout.codeCavityRect

  return c === null
    ? null
    : { x0: c.x0 + CodeGlassInset, y0: c.y0 + CodeGlassInset, x1: c.x1 - CodeGlassInset, y1: c.y1 - CodeGlassInset }
}

export const projectPaperQuad = (
  viewProj: Float32Array,
  width: number,
  height: number,
  noteLift: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  noteIndex = 0
): ProjectedQuad => ({
  tl: projectWorldPoint(viewProj, paperPoint(u0, v0, 0, noteLift, 0, noteIndex), width, height),
  tr: projectWorldPoint(viewProj, paperPoint(u1, v0, 0, noteLift, 0, noteIndex), width, height),
  br: projectWorldPoint(viewProj, paperPoint(u1, v1, 0, noteLift, 0, noteIndex), width, height),
  bl: projectWorldPoint(viewProj, paperPoint(u0, v1, 0, noteLift, 0, noteIndex), width, height),
})

const projectNotePages = (
  viewProj: Float32Array,
  width: number,
  height: number,
  layout: RackLayoutSpec,
  noteLift: number
): readonly ProjectedNotePage[] =>
  layout.mode === "portrait"
    ? []
    : Array.from({ length: PostitNoteCount }, (_, noteIndex) => ({
        quad: projectPaperQuad(viewProj, width, height, noteLift, 0, 0, 1, 1, noteIndex),
        actions: new Map(
          getPostitHitZones(noteIndex).map((zone) => [
            zone.id,
            projectPaperQuad(viewProj, width, height, 0, zone.u0, zone.v0, zone.u1, zone.v1, noteIndex),
          ])
        ),
      }))

const activeNoteAnchors = (
  notePages: readonly ProjectedNotePage[],
  noteIndex: number
): Pick<ProjectedUiAnchors, "noteQuad" | "noteActionQuads"> => {
  const page = notePages[noteIndex]

  return page === undefined
    ? { noteQuad: null, noteActionQuads: new Map<string, ProjectedQuad>() }
    : { noteQuad: page.quad, noteActionQuads: page.actions }
}

export const selectNotePage = (anchors: ProjectedUiAnchors, noteIndex: number): ProjectedUiAnchors => {
  const page = anchors.notePages[noteIndex]

  return page === undefined ? anchors : { ...anchors, noteQuad: page.quad, noteActionQuads: page.actions }
}

const separateBranchTouchTargets = (controls: Map<string, ScreenBox>, layout: RackLayoutSpec): void => {
  if (layout.mode !== "portrait") {
    return
  }

  const all = controls.get(layout.branchButtons.all.id)
  const astar = controls.get(layout.branchButtons.astar.id)

  if (all === undefined || astar === undefined || all.top + all.height < astar.top) {
    return
  }

  const shift = (all.top + all.height + 1 - astar.top) / 2
  controls.set(layout.branchButtons.all.id, { ...all, top: all.top - shift, cy: all.cy - shift })
  controls.set(layout.branchButtons.astar.id, { ...astar, top: astar.top + shift, cy: astar.cy + shift })
}

const projectHeader = (
  controls: Map<string, ScreenBox>,
  viewProj: Float32Array,
  width: number,
  height: number,
  layout: RackLayoutSpec,
  ownerLift: number,
  serviceLift: number
) => {
  if (layout.programTabLayouts !== null) {
    for (const pid of programIds) {
      const b = layout.programTabLayouts[pid]
      controls.set(
        b.id,
        projectWorldBox(
          viewProj,
          vec3(b.rect.x0, b.rect.y0, b.z),
          vec3(b.rect.x1, b.rect.y1, b.z + PushButtonIdleHeight),
          width,
          height
        )
      )
    }
  }

  if (layout.mode === "landscape") {
    for (const book of manuals) {
      controls.set(book.id, manualBounds(book, viewProj, width, height, ownerLift, serviceLift))
    }
  }
}

export const projectUiAnchors = (
  viewProj: Float32Array,
  width: number,
  height: number,
  _cartridgeLifts: readonly number[],
  layout: RackLayoutSpec = LandscapeLayout,
  noteLift = 0,
  noteIndex = 0,
  ownerLift = 0,
  serviceLift = 0
): ProjectedUiAnchors => {
  const glass = codeGlassRectOf(layout)
  const glassZ = layout.codeGlassZ + 0.02

  const codeQuad: ProjectedQuad | null =
    glass === null
      ? null
      : {
          tl: projectWorldPoint(viewProj, vec3(glass.x0, glass.y1, glassZ), width, height),
          tr: projectWorldPoint(viewProj, vec3(glass.x1, glass.y1, glassZ), width, height),
          br: projectWorldPoint(viewProj, vec3(glass.x1, glass.y0, glassZ), width, height),
          bl: projectWorldPoint(viewProj, vec3(glass.x0, glass.y0, glassZ), width, height),
        }

  const crtBox = projectWorldBox(
    viewProj,
    vec3(layout.crtGlassRect.x0, layout.crtGlassRect.y0, -0.05),
    vec3(layout.crtGlassRect.x1, layout.crtGlassRect.y1, 0.06),
    width,
    height
  )

  const glassInset = layout.mode === "portrait" ? 0.035 : 0.04

  const crtGlassBox = projectWorldBox(
    viewProj,
    vec3(layout.crtGlassRect.x0 + glassInset, layout.crtGlassRect.y0 + glassInset, -0.22),
    vec3(layout.crtGlassRect.x1 - glassInset, layout.crtGlassRect.y1 - glassInset, 0.04),
    width,
    height
  )

  const knobCenters = new Map<"limit" | "samples", Vec2>()
  const guideAnchors = new Map<GuideAnchorSpec["id"], Vec2>()
  const controls = new Map<string, ScreenBox>()

  const withTouchMin = (box: ScreenBox): ScreenBox => {
    if (layout.mode !== "portrait") {
      return box
    }

    const minSize = 40
    const nextW = Math.max(minSize, box.width)
    const nextH = Math.max(minSize, box.height)

    return {
      left: box.left - (nextW - box.width) * 0.5,
      top: box.top - (nextH - box.height) * 0.5,
      width: nextW,
      height: nextH,
      cx: box.cx,
      cy: box.cy,
    }
  }

  projectHeader(controls, viewProj, width, height, layout, ownerLift, serviceLift)

  if (layout.mobileCodeButton !== null) {
    controls.set(
      layout.mobileCodeButton.id,
      withTouchMin(
        projectWorldBox(
          viewProj,
          vec3(layout.mobileCodeButton.rect.x0, layout.mobileCodeButton.rect.y0, layout.mobileCodeButton.z),
          vec3(
            layout.mobileCodeButton.rect.x1,
            layout.mobileCodeButton.rect.y1,
            layout.mobileCodeButton.z + PushButtonIdleHeight
          ),
          width,
          height
        )
      )
    )
  }

  if (layout.mobileProgramButton !== null) {
    controls.set(
      layout.mobileProgramButton.id,
      withTouchMin(
        projectWorldBox(
          viewProj,
          vec3(layout.mobileProgramButton.rect.x0, layout.mobileProgramButton.rect.y0, layout.mobileProgramButton.z),
          vec3(
            layout.mobileProgramButton.rect.x1,
            layout.mobileProgramButton.rect.y1,
            layout.mobileProgramButton.z + 0.05
          ),
          width,
          height
        )
      )
    )
  }

  if (layout.audioButtonRect === null) {
    controls.set(
      "audio-toggle",
      projectWorldBox(
        viewProj,
        vec3(layout.audioSwitchCenter.x - 0.24, layout.audioSwitchCenter.y - 0.22, 0),
        vec3(layout.audioSwitchCenter.x + 0.24, layout.audioSwitchCenter.y + 0.22, 0.34),
        width,
        height
      )
    )
  } else {
    controls.set(
      "audio-toggle",
      withTouchMin(
        projectWorldBox(
          viewProj,
          vec3(layout.audioButtonRect.x0, layout.audioButtonRect.y0, 0.03),
          vec3(layout.audioButtonRect.x1, layout.audioButtonRect.y1, 0.03 + PushButtonIdleHeight),
          width,
          height
        )
      )
    )
  }

  const lowerProjection = layout.mode === "landscape" ? mat4Mul(viewProj, apronMatrix) : viewProj

  for (const rect of badgeRects(layout)) {
    const box = projectWorldBox(
      lowerProjection,
      vec3(rect.x0, rect.y0, BadgeFaceZ),
      vec3(rect.x1, rect.y1, BadgeFaceZ),
      width,
      height
    )

    controls.set(`badge-${rect.badge}`, withTouchMin(box))
  }

  for (const [btn, lowerZ] of [
    [layout.resetPatchButton, 0],
    [layout.reseedButton, 0],
    [layout.branchButtons.all, PushButtonIdleHeight],
    [layout.branchButtons.astar, PushButtonIdleHeight],
    [layout.biasSafeButton, PushButtonIdleHeight],
    [layout.biasBoldButton, PushButtonIdleHeight],
    [layout.rerollSingleButton, PushButtonIdleHeight],
    [layout.traceScopeButton, 0],
  ] as const) {
    controls.set(
      btn.id,
      withTouchMin(
        projectWorldBox(
          onApron(layout, btn.rect.y1) ? lowerProjection : viewProj,
          vec3(btn.rect.x0, btn.rect.y0, btn.z + lowerZ),
          vec3(btn.rect.x1, btn.rect.y1, btn.z + PushButtonIdleHeight),
          width,
          height
        )
      )
    )
  }

  separateBranchTouchTargets(controls, layout)

  for (const knob of layout.knobs) {
    knobCenters.set(
      knob.id,
      projectWorldPoint(
        lowerProjection,
        vec3(knob.center.x, knob.center.y, knob.center.z + knob.height * KnobHeightScale * 0.85),
        width,
        height
      )
    )
    controls.set(
      knob.domId,
      withTouchMin(
        projectWorldBox(
          lowerProjection,
          vec3(knob.center.x - knob.radius * 1.12, knob.center.y - knob.radius * 1.12, 0),
          vec3(knob.center.x + knob.radius * 1.12, knob.center.y + knob.radius * 1.12, knob.height),
          width,
          height
        )
      )
    )
  }

  for (const jack of layout.jacks) {
    controls.set(
      `jack-${jack.id}`,
      withTouchMin(
        projectWorldBox(
          onApron(layout, jack.center.y) ? lowerProjection : viewProj,
          vec3(jack.center.x - jack.radius * 1.2, jack.center.y - jack.radius * 1.2, 0),
          vec3(jack.center.x + jack.radius * 1.2, jack.center.y + jack.radius * 1.2, 0.42),
          width,
          height
        )
      )
    )
  }

  for (const cart of layout.cartridges) {
    controls.set(
      `cart-${cart.id}`,
      projectWorldBox(
        viewProj,
        vec3(cart.wellRect.x0, cart.wellRect.y0, cart.center.z - cart.depth * 0.5),
        vec3(cart.wellRect.x1, cart.wellRect.y1, cart.center.z + cart.depth * 0.5),
        width,
        height
      )
    )
  }

  for (const anchor of layout.guideAnchors) {
    guideAnchors.set(anchor.id, projectWorldPoint(viewProj, anchor.worldPos, width, height))
  }

  const notePages = projectNotePages(viewProj, width, height, layout, noteLift)
  const { noteQuad, noteActionQuads } = activeNoteAnchors(notePages, noteIndex)

  return { noteQuad, noteActionQuads, notePages, codeQuad, crtBox, crtGlassBox, knobCenters, guideAnchors, controls }
}
