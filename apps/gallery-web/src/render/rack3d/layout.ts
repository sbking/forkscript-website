import { BadgeSchema } from "#domain/badges"
import type { WorkId } from "#domain/catalog"
import { works } from "#domain/catalog"
import type { BranchMode, JackId, ProgramId } from "#domain/patchbay"

import type { Vec3 } from "./math3d.ts"
import { vec3 } from "./math3d.ts"
import type { PostitHitZone } from "./postit-art.ts"

export type RackLayoutMode = "landscape" | "portrait"

export interface Rect2D {
  readonly x0: number
  readonly y0: number
  readonly x1: number
  readonly y1: number
}

export interface ModuleLayout {
  readonly id: "code" | "cap" | "branch" | "mc" | "single"
  readonly rect: Rect2D
}

export interface JackLayout {
  readonly id: JackId
  readonly label: string
  readonly center: Vec3
  readonly labelY: number
  readonly radius: number
}

export interface KnobLayout {
  readonly id: "limit" | "samples"
  readonly domId: string
  readonly label: string
  readonly tone: "crimson" | "silver"
  readonly center: Vec3
  readonly radius: number
  readonly height: number
  readonly readoutY: number
}

export interface ButtonLayout {
  readonly id: string
  readonly rect: Rect2D
  readonly z: number
}

export interface CartridgeLayout {
  readonly index: number
  readonly id: WorkId
  readonly center: Vec3
  readonly width: number
  readonly height: number
  readonly depth: number
  readonly restTilt?: number
  readonly wellRect: Rect2D
}

export interface CartridgeSlotLayout {
  readonly mouthRect: Rect2D
}

export interface GuideAnchorSpec {
  readonly id: "code" | "cap" | "handlers" | "crt" | "tray"
  readonly worldPos: Vec3
}

export interface RackLayoutSpec {
  readonly mode: RackLayoutMode
  readonly width: number
  readonly height: number
  readonly chassisHalfW: number
  readonly chassisHalfH: number
  readonly panelZ: number
  readonly chassisFrontZ: number
  readonly chassisBackZ: number
  readonly atlasWidth: number
  readonly atlasHeight: number
  readonly atlasWorldX0: number
  readonly atlasWorldX1: number
  readonly atlasWorldY0: number
  readonly atlasWorldY1: number
  readonly atlasUMax: number
  readonly atlasVMax: number
  readonly cameraTarget: Vec3
  readonly basePitch: number
  readonly fitHalfW: number
  readonly fitHalfH: number
  readonly crtBouncePos: Vec3
  readonly cableFloorMinY: number
  readonly cableRadius: number
  readonly headerRect: Rect2D
  readonly modules: readonly ModuleLayout[]
  readonly codeCavityRect: Rect2D | null
  readonly codeGlassZ: number
  readonly pipelineRect: Rect2D
  readonly crtPlateRect: Rect2D
  readonly crtBezelRect: Rect2D
  readonly crtGlassRect: Rect2D
  readonly cartridgeSlot: CartridgeSlotLayout
  readonly trayRect: Rect2D
  readonly trayInnerRect: Rect2D
  readonly jacks: readonly JackLayout[]
  readonly knobs: readonly KnobLayout[]
  readonly capMeterRect: Rect2D
  readonly branchLedPos: Vec3
  readonly mcLedPos: Vec3
  readonly singleLedPos: Vec3
  readonly audioSwitchCenter: Vec3
  readonly audioLedCenter: Vec3
  readonly audioButtonRect: Rect2D | null
  readonly guideButton: ButtonLayout
  readonly mobileCodeButton: ButtonLayout | null
  readonly mobileProgramButton: ButtonLayout | null
  readonly programTabLayouts: Readonly<Record<ProgramId, ButtonLayout>> | null
  readonly resetPatchButton: ButtonLayout
  readonly reseedButton: ButtonLayout
  readonly branchButtons: Readonly<Record<BranchMode, ButtonLayout>>
  readonly biasSafeButton: ButtonLayout
  readonly biasBoldButton: ButtonLayout
  readonly rerollSingleButton: ButtonLayout
  readonly traceScopeButton: ButtonLayout
  readonly cartridges: readonly CartridgeLayout[]
  readonly guideAnchors: readonly GuideAnchorSpec[]
}

export const RackWorld = {
  width: 16.04,
  height: 12.28,
  chassisHalfW: 8.02,
  chassisHalfH: 6.14,
  panelZ: 0,
  chassisFrontZ: 0.12,
  chassisBackZ: -6.6,
  atlasWidth: 3072,
  atlasHeight: 1920,
  atlasWorldX0: -8.02,
  atlasWorldX1: 8.02,
  atlasWorldY0: -6.14,
  atlasWorldY1: 6.14,
} as const

export const ApronHingeY = -3.285

export const ApronTilt = (17 * Math.PI) / 180

export const ApronSin = Math.sin(ApronTilt)

export const ApronCos = Math.cos(ApronTilt)

export const ApronLipZ = 0.19

export const apronPoint = (x: number, y: number, z: number): Vec3 =>
  vec3(
    x,
    ApronHingeY + (y - ApronHingeY) * ApronCos + z * ApronSin,
    ApronLipZ - (y - ApronHingeY) * ApronSin + z * ApronCos
  )

export const apronSurfaceZ = (y: number): number => ApronLipZ + ((ApronHingeY - y) * ApronSin) / ApronCos

export const apronMatrix = new Float32Array([
  1,
  0,
  0,
  0,
  0,
  ApronCos,
  -ApronSin,
  0,
  0,
  ApronSin,
  ApronCos,
  0,
  0,
  ApronHingeY * (1 - ApronCos),
  ApronLipZ + ApronHingeY * ApronSin,
  1,
])

export const onApron = (layout: RackLayoutSpec, y: number): boolean => layout.mode === "landscape" && y < ApronHingeY

export const HeaderRect: Rect2D = { x0: -7.83, y0: 5.2, x1: -0.19, y1: 5.96 }

export const Modules: readonly ModuleLayout[] = [
  { id: "code", rect: { x0: -7.83, y0: -3.25, x1: -0.19, y1: 5.13 } },
  { id: "cap", rect: { x0: -7.83, y0: -5.34, x1: -3.93, y1: -3.32 } },
  { id: "branch", rect: { x0: -3.86, y0: -5.34, x1: -0.57, y1: -3.32 } },
  { id: "mc", rect: { x0: -0.5, y0: -5.34, x1: 3.49, y1: -3.32 } },
  { id: "single", rect: { x0: 3.56, y0: -5.34, x1: 7.83, y1: -3.32 } },
]

export const CodeCavityRect: Rect2D = { x0: -7.68, y0: -2.47, x1: -0.34, y1: 4.6 }

export const CodeGlassZ = -0.05

export const PipelineRect: Rect2D = { x0: -7.83, y0: -5.96, x1: 3.49, y1: -5.41 }

export const CrtPlateRect: Rect2D = { x0: -0.12, y0: -3.25, x1: 7.83, y1: 5.96 }

export const CrtBezelRect: Rect2D = { x0: -0.06, y0: -3.19, x1: 7.77, y1: 5.9 }

export const CrtGlassRect: Rect2D = { x0: 0.065, y0: -3.05, x1: 7.645, y1: 5.76 }

export const CartridgeSlotDesktop: CartridgeSlotLayout = {
  mouthRect: { x0: 5.216, y0: -5.885, x1: 7.336, y1: -5.505 },
}

export const DeskY = -6.34

export const caddyDepthAt = (y: number): number => -0.32 * (y - DeskY)

export const TrayRect: Rect2D = { x0: 9.2, y0: DeskY, x1: 13.74, y1: 6.28 }

export const TrayInnerRect: Rect2D = { x0: 9.28, y0: DeskY + 0.15, x1: 13.66, y1: 5.54 }

export const LiveAppsPlaqueRect: Rect2D = { x0: 9.74, y0: 5.69, x1: 13.2, y1: 6.13 }

export const MagazineLightField = {
  centerX: (TrayRect.x0 + TrayRect.x1) / 2,
  top: TrayRect.y1,
  height: TrayRect.y1 - TrayRect.y0,
  width: ((TrayRect.y1 - TrayRect.y0) * 4) / 3,
  woodX0: 8.62,
} as const

export const PostitRect: Rect2D = { x0: 10.09, y0: -5.88, x1: 12.85, y1: -3.12 }

export const MagazineSlabFrontZ = 0.36

export const noteMountZ = (y: number): number => caddyDepthAt(y) + MagazineSlabFrontZ

export const PostitSize = 768

export const PostitTitles = ["Install", "Packages", "JS Subset", "Lineage"] as const

const PostitActionLabels = { "copy-npm": "COPY npm", "copy-cargo": "COPY cargo", peel: "Peel note" } as const

export const postitActionLabel = (zone: PostitHitZone): string =>
  zone.kind === "link" ? `${zone.label} ↗` : PostitActionLabels[zone.kind]

export const woodFinishIndex = (name: string | null): number => {
  if (name === "teak") {
    return 1
  }

  if (name === "oak") {
    return 2
  }

  return 0
}

export type ChassisFontPresetId = "din" | "braun" | "pvm" | "te"

export interface ChassisFontPreset {
  readonly id: ChassisFontPresetId
  readonly label: string
  readonly headingFamily: string
  readonly monoFamily: string
  readonly headingFont: string
  readonly monoFont: string
  readonly headingScale: number
  readonly monoScale: number
  readonly monoBoldWeight: number
  readonly preloadSpecs: readonly string[]
}

export const ChassisFontPresets: Readonly<Record<ChassisFontPresetId, ChassisFontPreset>> = {
  din: {
    id: "din",
    label: "DIN Precision",
    headingFamily: "Barlow Semi Condensed",
    monoFamily: "IBM Plex Mono",
    headingFont: '"Barlow Semi Condensed", "Inter", "SF Pro Display", sans-serif',
    monoFont: '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    headingScale: 1.04,
    monoScale: 0.96,
    monoBoldWeight: 700,
    preloadSpecs: [
      '400 20px "Barlow Semi Condensed"',
      '500 20px "Barlow Semi Condensed"',
      '600 20px "Barlow Semi Condensed"',
      '700 40px "Barlow Semi Condensed"',
      '400 20px "IBM Plex Mono"',
      '500 20px "IBM Plex Mono"',
      '600 20px "IBM Plex Mono"',
      '700 24px "IBM Plex Mono"',
    ],
  },
  braun: {
    id: "braun",
    label: "Braun Modernist",
    headingFamily: "Space Grotesk",
    monoFamily: "IBM Plex Mono",
    headingFont: '"Space Grotesk", "Inter", "SF Pro Display", sans-serif',
    monoFont: '"IBM Plex Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    headingScale: 0.94,
    monoScale: 0.96,
    monoBoldWeight: 700,
    preloadSpecs: [
      '400 20px "Space Grotesk"',
      '500 20px "Space Grotesk"',
      '600 20px "Space Grotesk"',
      '700 40px "Space Grotesk"',
      '400 20px "IBM Plex Mono"',
      '500 20px "IBM Plex Mono"',
      '600 20px "IBM Plex Mono"',
      '700 24px "IBM Plex Mono"',
    ],
  },
  pvm: {
    id: "pvm",
    label: "Sony PVM Broadcast",
    headingFamily: "Chakra Petch",
    monoFamily: "Share Tech Mono",
    headingFont: '"Chakra Petch", "Inter", "SF Pro Display", sans-serif',
    monoFont: '"Share Tech Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    headingScale: 0.93,
    monoScale: 1.03,
    monoBoldWeight: 400,
    preloadSpecs: [
      '400 20px "Chakra Petch"',
      '500 20px "Chakra Petch"',
      '600 20px "Chakra Petch"',
      '700 40px "Chakra Petch"',
      '400 24px "Share Tech Mono"',
    ],
  },
  te: {
    id: "te",
    label: "Teenage Engineering",
    headingFamily: "Archivo",
    monoFamily: "Space Mono",
    headingFont: '"Archivo", "Inter", "SF Pro Display", sans-serif',
    monoFont: '"Space Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
    headingScale: 0.93,
    monoScale: 0.89,
    monoBoldWeight: 700,
    preloadSpecs: [
      '400 20px "Archivo"',
      '500 20px "Archivo"',
      '600 20px "Archivo"',
      '700 40px "Archivo"',
      '400 20px "Space Mono"',
      '700 24px "Space Mono"',
    ],
  },
}

export const resolveChassisFontPreset = (name: string | null): ChassisFontPreset => {
  if (name === "braun" || name === "pvm" || name === "te" || name === "din") {
    return ChassisFontPresets[name]
  }

  return ChassisFontPresets.braun
}

export const Jacks: readonly JackLayout[] = [
  { id: "code-out", label: "EFFECT OUT", center: vec3(-4.56, -2.92, 0), labelY: -2.63, radius: 0.19 },
  { id: "cap-in", label: "IN", center: vec3(-4.98, -4.56, 0), labelY: -4.2, radius: 0.19 },
  { id: "cap-thru", label: "THRU", center: vec3(-4.32, -4.56, 0), labelY: -4.2, radius: 0.19 },
  { id: "branch-in", label: "IN", center: vec3(-3.2, -4.56, 0), labelY: -4.2, radius: 0.2 },
  { id: "mc-in", label: "IN", center: vec3(0.06, -4.56, 0), labelY: -4.2, radius: 0.2 },
  { id: "single-in", label: "IN", center: vec3(4.08, -4.56, 0), labelY: -4.2, radius: 0.2 },
]

export const Knobs: readonly KnobLayout[] = [
  {
    id: "limit",
    domId: "knob-limit",
    label: "LIMIT",
    tone: "crimson",
    center: vec3(-7.03, -4.44, 0),
    radius: 0.39,
    height: 0.42,
    readoutY: -5.08,
  },
  {
    id: "samples",
    domId: "knob-samples",
    label: "SAMPLES",
    tone: "silver",
    center: vec3(1.35, -4.44, 0),
    radius: 0.38,
    height: 0.36,
    readoutY: -5.08,
  },
]

export const AudioSwitchCenter = vec3(-7.25, -2.95, 0)

export const AudioLedCenter = vec3(-6.98, -2.95, 0.02)

export const GuideButtonDesktop: ButtonLayout = {
  id: "guide-toggle",
  rect: { x0: -1.34, y0: 5.32, x1: -0.36, y1: 5.85 },
  z: 0.03,
}

export const ProgramTabLayouts: Readonly<Record<ProgramId, ButtonLayout>> = {
  maze: { id: "prog-maze", rect: { x0: -6.52, y0: 4.72, x1: -5.12, y1: 5.04 }, z: 0 },
  race: { id: "prog-race", rect: { x0: -5, y0: 4.72, x1: -3.6, y1: 5.04 }, z: 0 },
  odds: { id: "prog-odds", rect: { x0: -3.48, y0: 4.72, x1: -2.08, y1: 5.04 }, z: 0 },
  color: { id: "prog-color", rect: { x0: -1.96, y0: 4.72, x1: -0.56, y1: 5.04 }, z: 0 },
}

export const ResetPatchButton: ButtonLayout = {
  id: "reset-patch",
  rect: { x0: -2.9, y0: -3.13, x1: -0.64, y1: -2.68 },
  z: 0,
}

export const ReseedButton: ButtonLayout = { id: "reseed-mc", rect: { x0: 2.24, y0: -4.8, x1: 3.21, y1: -4.32 }, z: 0 }

export const BiasSafeButton: ButtonLayout = { id: "bias-low", rect: { x0: 4.66, y0: -4.8, x1: 5.57, y1: -4.32 }, z: 0 }

export const BiasBoldButton: ButtonLayout = { id: "bias-high", rect: { x0: 5.72, y0: -4.8, x1: 6.63, y1: -4.32 }, z: 0 }

export const RerollSingleButton: ButtonLayout = {
  id: "reroll-single",
  rect: { x0: 6.78, y0: -4.8, x1: 7.69, y1: -4.32 },
  z: 0,
}

export const TraceScopeButtonDesktop: ButtonLayout = {
  id: "trace-scope-toggle",
  rect: { x0: -6.52, y0: -3.2, x1: -5.53, y1: -2.57 },
  z: 0,
}

export const PocketTilt = -Math.PI / 18

export const PocketLipHeight = 0.144

export const PocketHoverTravel = 0.21

export const pocketPoint = (center: Vec3, x: number, y: number, z: number): Vec3 =>
  vec3(
    center.x + x,
    center.y + y * Math.cos(PocketTilt) - z * Math.sin(PocketTilt),
    center.z + y * Math.sin(PocketTilt) + z * Math.cos(PocketTilt)
  )

export const pocketHoverOffset = (lift: number) => {
  const rise = Math.min(1, lift / 0.77)
  const release = Math.max(0, (lift - 0.59) / 0.41)

  return { up: rise * (2 - rise) * PocketHoverTravel, forward: 0.14 * release ** 2 * (3 - 2 * release) }
}

export const Cartridges: readonly CartridgeLayout[] = works.map((work, index) => {
  const column = index % 2
  const row = Math.floor(index / 2)
  const cx = (TrayInnerRect.x0 + TrayInnerRect.x1) / 2 + (column - 0.5) * 2.17
  const cy = 4.7 - row * 1.66
  const width = 1.98
  const height = 1.45

  return {
    index,
    id: work.id,
    center: vec3(cx, cy, 0.6 + caddyDepthAt(cy)),
    width,
    height,
    depth: 0.32,
    restTilt: PocketTilt,
    wellRect: { x0: cx - width / 2, x1: cx + width / 2, y0: cy - height / 2, y1: cy + height / 2 },
  }
})

export const LandscapeLayout: RackLayoutSpec = {
  mode: "landscape",
  width: RackWorld.width,
  height: RackWorld.height,
  chassisHalfW: RackWorld.chassisHalfW,
  chassisHalfH: RackWorld.chassisHalfH,
  panelZ: RackWorld.panelZ,
  chassisFrontZ: RackWorld.chassisFrontZ,
  chassisBackZ: RackWorld.chassisBackZ,
  atlasWidth: RackWorld.atlasWidth,
  atlasHeight: RackWorld.atlasHeight,
  atlasWorldX0: RackWorld.atlasWorldX0,
  atlasWorldX1: RackWorld.atlasWorldX1,
  atlasWorldY0: RackWorld.atlasWorldY0,
  atlasWorldY1: RackWorld.atlasWorldY1,
  atlasUMax: 1,
  atlasVMax: 1,
  cameraTarget: vec3(2.8, 0.17, -0.85),
  basePitch: -0.195,
  fitHalfW: 11.55,
  fitHalfH: 7.45,
  crtBouncePos: vec3(3.8, 1.4, 0.95),
  cableFloorMinY: -5.06,
  cableRadius: 0.081,
  headerRect: HeaderRect,
  modules: Modules,
  codeCavityRect: CodeCavityRect,
  codeGlassZ: CodeGlassZ,
  pipelineRect: PipelineRect,
  crtPlateRect: CrtPlateRect,
  crtBezelRect: CrtBezelRect,
  crtGlassRect: CrtGlassRect,
  cartridgeSlot: CartridgeSlotDesktop,
  trayRect: TrayRect,
  trayInnerRect: TrayInnerRect,
  jacks: Jacks,
  knobs: Knobs,
  capMeterRect: { x0: -6.38, y0: -4.05, x1: -5.18, y1: -3.72 },
  branchLedPos: vec3(-1.05, -3.66, 0.01),
  mcLedPos: vec3(3.11, -3.66, 0.01),
  singleLedPos: vec3(7.48, -3.66, 0.01),
  audioSwitchCenter: AudioSwitchCenter,
  audioLedCenter: AudioLedCenter,
  audioButtonRect: null,
  guideButton: GuideButtonDesktop,
  mobileCodeButton: null,
  mobileProgramButton: null,
  programTabLayouts: ProgramTabLayouts,
  resetPatchButton: ResetPatchButton,
  reseedButton: ReseedButton,
  branchButtons: {
    all: { id: "branch-all", rect: { x0: -2.65, y0: -4.83, x1: -1.79, y1: -4.29 }, z: 0 },
    astar: { id: "branch-astar", rect: { x0: -1.64, y0: -4.83, x1: -0.78, y1: -4.29 }, z: 0 },
  },
  biasSafeButton: BiasSafeButton,
  biasBoldButton: BiasBoldButton,
  rerollSingleButton: RerollSingleButton,
  traceScopeButton: TraceScopeButtonDesktop,
  cartridges: Cartridges,
  guideAnchors: [
    { id: "code", worldPos: vec3(-4.24, 0.68, 0.08) },
    { id: "cap", worldPos: apronPoint(-7.03, -4.44, 0.08) },
    { id: "handlers", worldPos: apronPoint(1.35, -4.44, 0.08) },
    { id: "crt", worldPos: vec3(4.08, 1.07, 0.08) },
    { id: "tray", worldPos: vec3((TrayInnerRect.x0 + TrayInnerRect.x1) / 2, 1.5, caddyDepthAt(1.5) + 0.5) },
  ],
}

const PortraitBadgeRow = 1.08

const PortraitTrayRect: Rect2D = {
  x0: -3.44,
  y0: -7.08 - PortraitBadgeRow,
  x1: 3.44,
  y1: -4.28 - PortraitBadgeRow,
}

const PortraitCartridges: readonly CartridgeLayout[] = works.map((work, index) => {
  const cols = 5
  const row = Math.floor(index / cols)
  const col = index % cols
  const innerX0 = PortraitTrayRect.x0 + 0.14
  const innerX1 = PortraitTrayRect.x1 - 0.14
  const colSpan = (innerX1 - innerX0) / cols
  const rowHeight = 1.24
  const rowCenterY = (row === 0 ? -5.02 : -6.34) - PortraitBadgeRow
  const cx = innerX0 + (col + 0.5) * colSpan
  const width = colSpan - 0.1
  const height = 1.06
  const depth = 0.28

  return {
    index,
    id: work.id,
    center: vec3(cx, rowCenterY, 0.68 + row * 0.14),
    restTilt: PocketTilt,
    width,
    height,
    depth,
    wellRect: {
      x0: innerX0 + col * colSpan + 0.025,
      y0: rowCenterY - rowHeight * 0.46,
      x1: innerX0 + (col + 1) * colSpan - 0.025,
      y1: rowCenterY + rowHeight * 0.46,
    },
  }
})

const PortraitAtlasGap = 4.9

const PortraitAtlasBottom = PortraitTrayRect.y1 + 0.02

const PortraitAtlasHeight = 1088

const PortraitAtlasSpan = 7.28 - PortraitAtlasGap - PortraitAtlasBottom

export const PortraitLayout: RackLayoutSpec = {
  mode: "portrait",
  width: 7.4,
  height: 14.8 + PortraitBadgeRow,
  chassisHalfW: 3.62,
  chassisHalfH: 7.28,
  panelZ: 0,
  chassisFrontZ: 0.12,
  chassisBackZ: -0.52,
  atlasWidth: 1536,
  atlasHeight: PortraitAtlasHeight,
  atlasWorldX0: -3.62,
  atlasWorldX1: 3.62,
  atlasWorldY0: PortraitAtlasBottom,
  atlasWorldY1: 7.28 - PortraitAtlasGap,
  atlasUMax: 0.648,
  atlasVMax: (PortraitAtlasSpan * 138) / PortraitAtlasHeight,
  cameraTarget: vec3(0, 0.02 - PortraitBadgeRow / 2, 0.08),
  basePitch: -0.06,
  fitHalfW: 3.74,
  fitHalfH: 7.52 + PortraitBadgeRow / 2,
  crtBouncePos: vec3(0, 3.8, 0.95),
  cableFloorMinY: -3.48,
  cableRadius: 0.083,
  headerRect: { x0: -3.44, y0: 6.04, x1: 3.44, y1: 7.08 },
  modules: [
    { id: "code", rect: { x0: -3.44, y0: -3.42, x1: -2.26, y1: 1.02 } },
    { id: "cap", rect: { x0: -2.18, y0: -3.42, x1: -0.46, y1: 1.02 } },
    { id: "branch", rect: { x0: -0.38, y0: -3.42, x1: 0.78, y1: 1.02 } },
    { id: "mc", rect: { x0: 0.86, y0: -3.42, x1: 2.14, y1: 1.02 } },
    { id: "single", rect: { x0: 2.22, y0: -3.42, x1: 3.44, y1: 1.02 } },
  ],
  codeCavityRect: null,
  codeGlassZ: -0.05,
  pipelineRect: { x0: -3.44, y0: -4.16, x1: 3.44, y1: -3.54 },
  crtPlateRect: { x0: -3.44, y0: 1.14, x1: 3.44, y1: 5.94 },
  crtBezelRect: { x0: -3.34, y0: 1.22, x1: 3.34, y1: 5.86 },
  crtGlassRect: { x0: -3.18, y0: 1.72, x1: 3.18, y1: 5.7 },
  cartridgeSlot: {
    mouthRect: { x0: 1.6, y0: -4.03, x1: 2.96, y1: -3.67 },
  },
  trayRect: PortraitTrayRect,
  trayInnerRect: {
    x0: PortraitTrayRect.x0 + 0.12,
    y0: PortraitTrayRect.y0 + 0.12,
    x1: PortraitTrayRect.x1 - 0.12,
    y1: PortraitTrayRect.y1 - 0.12,
  },
  jacks: [
    { id: "code-out", label: "OUT", center: vec3(-2.85, -2.74, 0), labelY: -2.26, radius: 0.215 },
    { id: "cap-in", label: "IN", center: vec3(-1.69, -2.74, 0), labelY: -2.26, radius: 0.2 },
    { id: "cap-thru", label: "THRU", center: vec3(-0.95, -2.74, 0), labelY: -2.26, radius: 0.2 },
    { id: "branch-in", label: "IN", center: vec3(0.2, -2.74, 0), labelY: -2.26, radius: 0.215 },
    { id: "mc-in", label: "IN", center: vec3(1.5, -2.74, 0), labelY: -2.26, radius: 0.215 },
    { id: "single-in", label: "IN", center: vec3(2.83, -2.74, 0), labelY: -2.26, radius: 0.215 },
  ],
  knobs: [
    {
      id: "limit",
      domId: "knob-limit",
      label: "LIMIT",
      tone: "crimson",
      center: vec3(-1.32, -0.88, 0),
      radius: 0.39,
      height: 0.46,
      readoutY: -1.72,
    },
    {
      id: "samples",
      domId: "knob-samples",
      label: "SAMPLES",
      tone: "silver",
      center: vec3(1.5, -0.74, 0),
      radius: 0.33,
      height: 0.4,
      readoutY: -1.44,
    },
  ],
  capMeterRect: { x0: -1.96, y0: 0.08, x1: -0.68, y1: 0.35 },
  branchLedPos: vec3(0.2, 0.22, 0.01),
  mcLedPos: vec3(1.5, 0.22, 0.01),
  singleLedPos: vec3(2.83, 0.22, 0.01),
  audioSwitchCenter: vec3(1.89, 6.58, 0.03),
  audioLedCenter: vec3(2.13, 6.58, 0.04),
  audioButtonRect: { x0: 1.48, y0: 6.21, x1: 2.4, y1: 6.86 },
  guideButton: { id: "guide-toggle", rect: { x0: 0.49, y0: 6.26, x1: 1.39, y1: 6.86 }, z: 0.03 },
  mobileCodeButton: { id: "mobile-code-toggle", rect: { x0: -0.6, y0: 6.26, x1: 0.39, y1: 6.86 }, z: 0.03 },
  mobileProgramButton: { id: "mobile-prog-cycle", rect: { x0: -3.34, y0: -0.82, x1: -2.36, y1: 0.18 }, z: 0 },
  programTabLayouts: null,
  resetPatchButton: { id: "reset-patch", rect: { x0: -3.32, y0: -1.86, x1: -2.38, y1: -1.36 }, z: 0 },
  reseedButton: { id: "reseed-mc", rect: { x0: 0.94, y0: -2.06, x1: 2.06, y1: -1.66 }, z: 0 },
  branchButtons: {
    all: { id: "branch-all", rect: { x0: -0.27, y0: -1.07, x1: 0.67, y1: -0.49 }, z: 0 },
    astar: { id: "branch-astar", rect: { x0: -0.27, y0: -1.94, x1: 0.67, y1: -1.36 }, z: 0 },
  },
  biasSafeButton: { id: "bias-low", rect: { x0: 2.34, y0: -0.76, x1: 3.32, y1: -0.34 }, z: 0 },
  biasBoldButton: { id: "bias-high", rect: { x0: 2.34, y0: -1.35, x1: 3.32, y1: -0.93 }, z: 0 },
  rerollSingleButton: { id: "reroll-single", rect: { x0: 2.34, y0: -1.94, x1: 3.32, y1: -1.52 }, z: 0 },
  traceScopeButton: { id: "trace-scope-toggle", rect: { x0: 2.45, y0: 6.21, x1: 3.38, y1: 6.86 }, z: 0.03 },
  cartridges: PortraitCartridges,
  guideAnchors: [
    { id: "code", worldPos: vec3(-2.85, -0.5, 0.08) },
    { id: "cap", worldPos: vec3(-1.32, -0.78, 0.08) },
    { id: "handlers", worldPos: vec3(1.5, -0.58, 0.08) },
    { id: "crt", worldPos: vec3(0, 3.88, 0.08) },
    { id: "tray", worldPos: vec3(0, -5.6 - PortraitBadgeRow, 0.08) },
  ],
}

export const chassisBottomY = (layout: RackLayoutSpec): number =>
  layout.mode === "portrait" ? layout.trayRect.y0 - 0.2 : -layout.chassisHalfH

export const BadgeFaceZ = -0.026

export const badgeRects = (layout: RackLayoutSpec) => {
  const strip = layout.pipelineRect
  const portrait = layout.mode === "portrait"
  const gap = 0.09
  const left = portrait ? strip.x0 - gap : strip.x1
  const step = (-strip.x0 - left) / BadgeSchema.literals.length

  return BadgeSchema.literals.map((badge, index) => ({
    badge,
    x0: left + step * index + gap,
    x1: left + step * (index + 1),
    y0: portrait ? layout.trayRect.y1 + 0.14 : strip.y0,
    y1: portrait ? strip.y0 - 0.12 : strip.y1,
  }))
}

export const cartridgeDockOf = (layout: RackLayoutSpec) => {
  const { mouthRect } = layout.cartridgeSlot
  const desktop = layout.mode === "landscape"
  const x = desktop ? 3.9 : 0
  const z = desktop ? -0.94 : -0.22
  const lipY = desktop ? layout.chassisHalfH + 0.15 : layout.chassisHalfH + 0.04
  const width = mouthRect.x1 - mouthRect.x0
  const depth = mouthRect.y1 - mouthRect.y0

  return {
    x,
    z,
    lipY,
    seatDepth: desktop ? 0.42 : 0.34,
    x0: x - width / 2,
    x1: x + width / 2,
    frontZ: z + depth / 2,
    backZ: z - depth / 2,
  }
}

export const getRackLayout = (mode: RackLayoutMode): RackLayoutSpec =>
  mode === "portrait" ? PortraitLayout : LandscapeLayout

export const jackById = (id: JackId, layout: RackLayoutSpec = LandscapeLayout): JackLayout => {
  for (const item of layout.jacks) {
    if (item.id === id) {
      return item
    }
  }

  return layout.jacks[0] ?? Jacks[0] ?? { id: "code-out", label: "OUT", center: vec3(0, 0, 0), labelY: 0, radius: 0.18 }
}

export const worldToAtlasUvFor = (x: number, y: number, layout: RackLayoutSpec): readonly [number, number] => {
  const uNorm = (x - layout.atlasWorldX0) / (layout.atlasWorldX1 - layout.atlasWorldX0)
  const atlasY = layout.mode === "portrait" ? y - Math.min(PortraitAtlasGap, Math.max(0, y - 1.08)) : y
  const vNorm = (layout.atlasWorldY1 - atlasY) / (layout.atlasWorldY1 - layout.atlasWorldY0)

  return [uNorm * layout.atlasUMax, vNorm * layout.atlasVMax] as const
}

export const worldToAtlasUv = (x: number, y: number): readonly [number, number] =>
  worldToAtlasUvFor(x, y, LandscapeLayout)

export const StickerCellWidth = 512

export const StickerCellHeight = 320

export const StickerColumns = 5

export const StickerRows = Math.ceil(works.length / StickerColumns) + 1

export const StickerAtlasWidth = StickerColumns * StickerCellWidth

export const StickerAtlasHeight = StickerRows * StickerCellHeight

export const LiveAppsPlaqueCell = {
  x: 0,
  y: Math.ceil(works.length / StickerColumns) * StickerCellHeight,
  w: 2048,
  h: 256,
} as const

export const liveAppsPlaqueUvRect = (): Rect2D => {
  const guard = 4

  return {
    x0: (LiveAppsPlaqueCell.x + guard) / StickerAtlasWidth,
    y0: (LiveAppsPlaqueCell.y + guard) / StickerAtlasHeight,
    x1: (LiveAppsPlaqueCell.x + LiveAppsPlaqueCell.w - guard) / StickerAtlasWidth,
    y1: (LiveAppsPlaqueCell.y + LiveAppsPlaqueCell.h - guard) / StickerAtlasHeight,
  }
}

export const cartridgeStickerCell = (index: number) => ({
  x: (index % StickerColumns) * StickerCellWidth,
  y: Math.floor(index / StickerColumns) * StickerCellHeight,
  w: StickerCellWidth,
  h: StickerCellHeight,
})

export const cartridgeStickerUvRect = (index: number): Rect2D => {
  const { x, y, w, h } = cartridgeStickerCell(index)
  const guard = 6

  return {
    x0: (x + guard) / StickerAtlasWidth,
    y0: (y + guard) / StickerAtlasHeight,
    x1: (x + w - guard) / StickerAtlasWidth,
    y1: (y + h - guard) / StickerAtlasHeight,
  }
}
