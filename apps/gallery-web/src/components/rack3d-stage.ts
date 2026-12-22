import { Mount, UiSchema } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Effect, Match, Queue, Schema, Stream } from "effect"

import { BadgeSchema, badgeTitles } from "#domain/badges"
import type { WorkId } from "#domain/catalog"
import { workById, works, WorkIdSchema } from "#domain/catalog"
import { CargoInstallCommand, ForkScriptRepository, NpmInstallCommand } from "#domain/install"
import type {
  CodeScreenTab,
  JackId,
  OutputJackId,
  PatchRun,
  PatchWiring,
  PendingStep,
  ProgramId,
  SingleBias,
} from "#domain/patchbay"
import {
  branchModeDescription,
  branchModes,
  BranchModeSchema,
  cableConnectedToInput,
  cableForOutput,
  CableIdSchema,
  clampBudgetLimitFor,
  clampSamples,
  codeScreenTabs,
  CodeScreenTabSchema,
  HostStyleSchema,
  expansionLabel,
  formatBudgetValue,
  formatHandlerSnippet,
  formatHostSnippet,
  hostStyles,
  formatTracePath,
  handlerExpression,
  InputJackIdSchema,
  isAStar,
  isInputJack,
  isOutputJack,
  JackIdSchema,
  MaxSamples,
  meanBalanceOf,
  MinSamples,
  OutputJackIdSchema,
  PatchRunSchema,
  PatchWiringSchema,
  peakTraceOf,
  programIds,
  ProgramIdSchema,
  programSpecs,
  resolvePatch,
  searchCounts,
  searchOutcome,
  SingleBiasSchema,
} from "#domain/patchbay"
import type { CodeToken, HighlightedLine, SignalTapKind } from "#domain/syntax"
import { highlightTypeScript } from "#domain/syntax"

import { PcbStateSchema } from "../alchemy/state.ts"
import type { CopyTarget, FoleyCue } from "../app-message.ts"
import { CopyTargetSchema, FoleyCueSchema, NotePeelDurationMs } from "../app-message.ts"
import { handlerSources, programSources } from "../guest/patchbay.guest.bundle.ts"
import type { CartridgeHoverState, RadialKnobDragState } from "../render/rack3d/controls.ts"
import {
  createCartridgeHoverState,
  startRadialKnobDrag,
  stepCartridgeHover,
  stepRadialKnobDrag,
} from "../render/rack3d/controls.ts"
import { getRackLayout, Jacks, Knobs, postitActionLabel } from "../render/rack3d/layout.ts"
import type { LiveCrtHistoryReturnAction, LiveCrtRect, LiveCrtSession } from "../render/rack3d/live-crt.ts"
import {
  advanceLiveCrtSession,
  computeLiveCrtVisuals,
  createLiveCrtSession,
  isGalleryRootHref,
  LiveCrtInsertMs,
  LiveCrtMobileBreakpointPx,
  liveCrtFoleyCueOf,
  liveCrtScenePose,
  markLiveCrtHistoryPushed,
  markLiveCrtIframeReady,
  planLiveCrtHistoryReturn,
  readLiveCartridgeHistoryWorkId,
  reconcileGalleryHistoryAfterReturn,
  requestLiveCrtReturn,
} from "../render/rack3d/live-crt.ts"
import type { ManualId } from "../render/rack3d/manuals.ts"
import { computeCssMatrix3d } from "../render/rack3d/math3d.ts"
import type { ScreenBox } from "../render/rack3d/math3d.ts"
import type { PcbPart } from "../render/rack3d/pcb-geometry.ts"
import { getPostitHitZones, PostitNoteCount } from "../render/rack3d/postit-art.ts"
import type { PostitHitZone } from "../render/rack3d/postit-art.ts"
import type { RackProfile } from "../render/rack3d/renderer.ts"
import { createRack3dRenderer, createRackFramePacer } from "../render/rack3d/renderer.ts"
import type { CableDrag3D, LaunchingCartridge3D, ProjectedUiAnchors, RackSceneState } from "../render/rack3d/scene.ts"
import { cartridgeSlotEntryProgress, nearestCompatibleJack3D, selectNotePage } from "../render/rack3d/scene.ts"
import { createBadgeMotion } from "./badge-motion.ts"

const PcbPartSchema = Schema.Literals(["u1", "u2", "j1", "y1", "j2", "door"])

const LayoutModeSchema = Schema.Literals(["landscape", "portrait"])

const Rack3dGesture = UiSchema.TaggedEnum({
  ActivatedPart: { part: PcbPartSchema },
  GrabbedPlug: {},
  Connected: { from: OutputJackIdSchema, to: InputJackIdSchema },
  Disconnected: { cableId: CableIdSchema },
  ClickedJack: { jackId: JackIdSchema },
  ChangedBudgetLimit: { value: Schema.Int },
  ChangedSamples: { value: Schema.Int },
  ToggledAudio: {},
  OpenedAlchemyChassis: {},
  ToggledGuide: {},
  ClosedGuide: {},
  SteppedGuide: { delta: Schema.Int },
  ToggledMobileCode: {},
  ClosedMobileCode: {},
  SelectedProgram: { programId: ProgramIdSchema },
  CycledProgram: {},
  ResetDefaultPatch: {},
  ReseededMonteCarlo: {},
  RerolledSingleRun: {},
  SelectedBranchMode: { mode: BranchModeSchema },
  ToggledSingleBias: { bias: SingleBiasSchema },
  ToggledTraceScope: {},
  HoveredTrace: { traceId: Schema.NullOr(Schema.Int) },
  SelectedTrace: { traceId: Schema.NullOr(Schema.Int), clipped: Schema.Boolean },
  HoveredCartridge: { workId: Schema.NullOr(WorkIdSchema) },
  StartedCartridgeLaunch: { workId: WorkIdSchema },
  StartedCartridgeEject: { workId: WorkIdSchema },
  CompletedCartridgeLaunch: { href: Schema.String },
  ClickedCartridge: { href: Schema.String },
  PeeledNote: {},
  PlayedFoley: { cue: FoleyCueSchema, workId: Schema.NullOr(WorkIdSchema) },
  AdvancedNote: { noteIndex: Schema.Int },
  CopiedInstallCommand: { target: CopyTargetSchema },
  ResetLaunch: {},
})

type Rack3dGestureValue = typeof Rack3dGesture.Type

const isJackId = Schema.is(JackIdSchema)

const isProgramId = Schema.is(ProgramIdSchema)

const isWorkId = Schema.is(WorkIdSchema)

const Rack3dMountArgs = {
  chassisOpen: Schema.Boolean,
  pcbState: PcbStateSchema,
  layoutMode: LayoutModeSchema,
  programId: ProgramIdSchema,
  wiring: PatchWiringSchema,
  budgetLimit: Schema.Int,
  samples: Schema.Int,
  branchMode: BranchModeSchema,
  singleBias: SingleBiasSchema,
  stepChoices: Schema.Array(Schema.Int),
  traceScope: Schema.Boolean,
  audioEnabled: Schema.Boolean,
  activeBadge: Schema.NullOr(BadgeSchema),
  guideOpen: Schema.Boolean,
  guideStep: Schema.Int,
  mobileCodeOpen: Schema.Boolean,
  copiedTarget: Schema.NullOr(CopyTargetSchema),
  noteIndex: Schema.Int,
  selectedOutput: Schema.NullOr(OutputJackIdSchema),
  hoveredCartridge: Schema.NullOr(WorkIdSchema),
  hoveredTraceId: Schema.NullOr(Schema.Int),
  selectedTraceId: Schema.NullOr(Schema.Int),
  failure: Schema.NullOr(Schema.String),
  run: Schema.NullOr(PatchRunSchema),
  reducedMotion: Schema.Boolean,
  launchWorkId: Schema.NullOr(WorkIdSchema),
  launchSeq: Schema.Int,
  cartridgeRequest: Schema.NullOr(WorkIdSchema),
  cartridgeRequestSeq: Schema.Int,
}

const stepManualLift = (
  spring: { value: number; velocity: number },
  hovered: boolean,
  dt: number,
  reduced: boolean
) => {
  const target = hovered && !reduced ? 1 : 0
  const error = spring.value - target
  const omega = 24
  const slope = spring.velocity + omega * error
  const decay = Math.exp(-omega * dt)

  if (reduced || (Math.abs(error) < 0.0005 && Math.abs(spring.velocity) < 0.01)) {
    spring.value = target
    spring.velocity = 0

    return
  }

  spring.value = target + (error + slope * dt) * decay
  spring.velocity = (spring.velocity - omega * slope * dt) * decay
}

const preventContextMenu = (event: MouseEvent): void => {
  event.preventDefault()
}

const isOverlayTarget = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  (target.closest("#code-screen-3d") !== null ||
    target.closest("#crt-step-controls") !== null ||
    target.closest("#mobile-code-sheet") !== null ||
    target.closest("#guide-overlay") !== null ||
    target.closest("#crt-launch-portal") !== null)

const sceneBiasOf = (bias: SingleBias): SingleBias => {
  if (bias === "step") {
    return "low"
  }

  if (bias === "first") {
    return "high"
  }

  return bias
}

const uiSingleModeOf = (bias: SingleBias): "step" | "first" | "random" => {
  if (bias === "random") {
    return "random"
  }

  if (bias === "first" || bias === "high") {
    return "first"
  }

  return "step"
}

type KnobId = "limit" | "samples"

const KnobEmitIntervalMs = 32

const KnobPreviewHoldMs = 600

const CodeBaseWidth = 468

const CodeBaseHeight = 469

const NoteActionBaseSize = 20

const ButtonPulseMs = 150

const GalleryDefaultTitle = "ForkScript — Fork running code mid-loop"

const focusLiveIframe = (iframe: HTMLIFrameElement | null): void => {
  if (iframe === null || !iframe.isConnected) {
    return
  }

  iframe.focus({ preventScroll: true })

  try {
    iframe.contentWindow?.focus()
  } catch {
    void 0
  }
}

const releaseLiveIframeFocus = (iframe: HTMLIFrameElement, canvas: HTMLCanvasElement): void => {
  const active = globalThis.document?.activeElement
  const portal = iframe.closest("#crt-launch-portal")

  const insidePortal =
    active !== null && active !== undefined && (active === iframe || (portal !== null && portal.contains(active)))

  if (!insidePortal) {
    return
  }

  if (!canvas.hasAttribute("tabindex")) {
    canvas.tabIndex = -1
  }

  canvas.style.outline = "none"
  canvas.focus({ preventScroll: true })
}

const setLiveCrtDocumentLock = (locked: boolean): void => {
  const root = globalThis.document?.documentElement

  if (root === undefined) {
    return
  }

  if (locked) {
    root.dataset.liveCrt = "true"
  } else {
    delete root.dataset.liveCrt
  }
}

const pushLiveCrtHistory = (workId: WorkId, href: string): boolean => {
  try {
    globalThis.history?.pushState({ forkscriptLiveCartridge: workId }, "", href)

    return true
  } catch {
    return false
  }
}

const restoreGalleryHistory = (): boolean => {
  try {
    if (globalThis.location?.pathname !== "/") {
      globalThis.history?.replaceState(null, "", "/")
    }

    return true
  } catch {
    return false
  }
}

const assertGalleryRootAndTitle = (): void => {
  reconcileGalleryHistoryAfterReturn({
    pathname: globalThis.location?.pathname ?? "/",
    defaultTitle: GalleryDefaultTitle,
    setTitle: (title) => {
      if (globalThis.document !== undefined) {
        globalThis.document.title = title
      }
    },
    replaceRoot: () => {
      restoreGalleryHistory()
    },
  })
}

const sameOriginIframePathname = (iframe: HTMLIFrameElement): string | null => {
  try {
    return iframe.contentWindow?.location.pathname ?? null
  } catch {
    return null
  }
}

const isDomElement = (target: EventTarget | null): target is Element =>
  target !== null && "nodeType" in target && target.nodeType === 1 && "closest" in target && "matches" in target

const isEditableElement = (el: Element): boolean =>
  el.matches('input, textarea, select, [contenteditable=""], [contenteditable="true"]') ||
  el.closest('[contenteditable=""], [contenteditable="true"]') !== null

const hasOpenDialogIn = (doc: Document): boolean =>
  doc.querySelector('dialog[open], [role="dialog"][aria-modal="true"]') !== null

const attachIframeReturnHandlers = (iframe: HTMLIFrameElement, onRequestReturn: () => void): (() => void) | null => {
  try {
    const doc = iframe.contentDocument

    if (doc === null) {
      return null
    }

    const origin = globalThis.location?.origin ?? ""

    const onIframeClick = (event: MouseEvent): void => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return
      }

      if (!isDomElement(event.target)) {
        return
      }

      const anchor = event.target.closest("a[href]")

      if (anchor === null) {
        return
      }

      const rawHref = anchor.getAttribute("href")

      if (rawHref === null || !isGalleryRootHref(rawHref, origin)) {
        return
      }

      event.preventDefault()
      event.stopImmediatePropagation()
      event.stopPropagation()
      onRequestReturn()
    }

    const onIframeKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) {
        return
      }

      if (isDomElement(event.target) && isEditableElement(event.target)) {
        return
      }

      if (hasOpenDialogIn(doc)) {
        return
      }

      event.preventDefault()
      onRequestReturn()
    }

    doc.addEventListener("click", onIframeClick, true)
    doc.addEventListener("keydown", onIframeKeyDown, false)

    return () => {
      try {
        doc.removeEventListener("click", onIframeClick, true)
        doc.removeEventListener("keydown", onIframeKeyDown, false)
      } catch {
        void 0
      }
    }
  } catch {
    return null
  }
}

const viewportCrtRectOf = (stage: HTMLElement, anchors: ProjectedUiAnchors): LiveCrtRect => {
  const rect = stage.getBoundingClientRect()

  return {
    left: rect.left + anchors.crtGlassBox.left,
    top: rect.top + anchors.crtGlassBox.top,
    width: Math.max(1, anchors.crtGlassBox.width),
    height: Math.max(1, anchors.crtGlassBox.height),
  }
}

interface DomBox {
  left: number
  top: number
  width: number
  height: number
}

interface GuideCardSize {
  readonly w: number
  readonly h: number
}

interface DomAnchorCache {
  readonly elements: Map<string, HTMLElement>
  readonly boxes: Map<string, DomBox>
  cardSizes: WeakMap<HTMLElement, GuideCardSize>
  guideCardObserver: ResizeObserver | null
  observedGuideCard: HTMLElement | null
  codeTransform: string
  codeOpacity: string
  codeWidth: number
  codeHeight: number
  stageWidth: number
  stageHeight: number
}

const DomBoxEpsilonPx = 0.25

const PreciseDomBoxEpsilonPx = 0.03

const isPreciseDomBox = (id: string): boolean =>
  id === "branch-all" || id === "branch-astar" || id === "bias-low" || id === "bias-high" || id === "reroll-single"

const createDomAnchorCache = (): DomAnchorCache => ({
  elements: new Map(),
  boxes: new Map(),
  cardSizes: new WeakMap(),
  guideCardObserver: null,
  observedGuideCard: null,
  codeTransform: "",
  codeOpacity: "",
  codeWidth: CodeBaseWidth,
  codeHeight: CodeBaseHeight,
  stageWidth: 1280,
  stageHeight: 720,
})

const cachedElement = (stage: HTMLElement, cache: DomAnchorCache, id: string): HTMLElement | null => {
  const known = cache.elements.get(id)

  if (known !== undefined && known.isConnected && known.id === id) {
    return known
  }

  const found = stage.querySelector(`#${id}`)

  if (!(found instanceof HTMLElement)) {
    cache.elements.delete(id)

    return null
  }

  if (found !== known) {
    cache.boxes.delete(id)
  }

  cache.elements.set(id, found)

  return found
}

const writeBox = (cache: DomAnchorCache, id: string, el: HTMLElement, next: DomBox): void => {
  const prev = cache.boxes.get(id)
  const precise = isPreciseDomBox(id)
  const epsilon = precise ? PreciseDomBoxEpsilonPx : DomBoxEpsilonPx
  const digits = precise ? 2 : 1

  if (prev === undefined || el.style.width === "" || el.style.height === "") {
    cache.boxes.set(id, { left: next.left, top: next.top, width: next.width, height: next.height })
    el.style.left = `${next.left.toFixed(digits)}px`
    el.style.top = `${next.top.toFixed(digits)}px`
    el.style.width = `${next.width.toFixed(digits)}px`
    el.style.height = `${next.height.toFixed(digits)}px`

    return
  }

  if (Math.abs(prev.left - next.left) >= epsilon) {
    prev.left = next.left
    el.style.left = `${next.left.toFixed(digits)}px`
  }

  if (Math.abs(prev.top - next.top) >= epsilon) {
    prev.top = next.top
    el.style.top = `${next.top.toFixed(digits)}px`
  }

  if (Math.abs(prev.width - next.width) >= epsilon) {
    prev.width = next.width
    el.style.width = `${next.width.toFixed(digits)}px`
  }

  if (Math.abs(prev.height - next.height) >= epsilon) {
    prev.height = next.height
    el.style.height = `${next.height.toFixed(digits)}px`
  }
}

const writeTransformPoint = (cache: DomAnchorCache, id: string, el: HTMLElement, x: number, y: number): void => {
  const prev = cache.boxes.get(id)

  if (
    prev !== undefined &&
    el.style.transform !== "" &&
    Math.abs(prev.left - x) < DomBoxEpsilonPx &&
    Math.abs(prev.top - y) < DomBoxEpsilonPx
  ) {
    return
  }

  cache.boxes.set(id, { left: x, top: y, width: 0, height: 0 })
  el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
}

const writeTransformBox = (cache: DomAnchorCache, id: string, el: HTMLElement, next: DomBox): void => {
  const prev = cache.boxes.get(id)

  if (prev === undefined || el.style.width === "" || el.style.height === "" || el.style.transform === "") {
    cache.boxes.set(id, { left: next.left, top: next.top, width: next.width, height: next.height })
    el.style.transform = `translate3d(${next.left.toFixed(1)}px, ${next.top.toFixed(1)}px, 0)`
    el.style.width = `${next.width.toFixed(1)}px`
    el.style.height = `${next.height.toFixed(1)}px`

    return
  }

  if (Math.abs(prev.left - next.left) >= DomBoxEpsilonPx || Math.abs(prev.top - next.top) >= DomBoxEpsilonPx) {
    prev.left = next.left
    prev.top = next.top
    el.style.transform = `translate3d(${next.left.toFixed(1)}px, ${next.top.toFixed(1)}px, 0)`
  }

  if (Math.abs(prev.width - next.width) >= DomBoxEpsilonPx) {
    prev.width = next.width
    el.style.width = `${next.width.toFixed(1)}px`
  }

  if (Math.abs(prev.height - next.height) >= DomBoxEpsilonPx) {
    prev.height = next.height
    el.style.height = `${next.height.toFixed(1)}px`
  }
}

const syncCodeOverlayScale = (
  stage: HTMLElement,
  cache: DomAnchorCache,
  codeQuad: ProjectedUiAnchors["codeQuad"]
): void => {
  const codeOverlay = cachedElement(stage, cache, "code-screen-3d")

  if (codeOverlay === null) {
    return
  }

  if (codeQuad === null) {
    codeOverlay.style.opacity = "0"
    codeOverlay.style.pointerEvents = "none"
    cache.codeOpacity = "0"

    return
  }

  codeOverlay.style.pointerEvents = ""
  const topEdge = Math.hypot(codeQuad.tr.x - codeQuad.tl.x, codeQuad.tr.y - codeQuad.tl.y)
  const leftEdge = Math.hypot(codeQuad.bl.x - codeQuad.tl.x, codeQuad.bl.y - codeQuad.tl.y)
  const desiredScale = Math.max(1, Math.min(2.2, Math.max(topEdge / CodeBaseWidth, leftEdge / CodeBaseHeight)))
  const quantized = Math.round(desiredScale * 20) / 20
  const scaledW = Math.round(CodeBaseWidth * quantized)
  const scaledH = Math.round(CodeBaseHeight * quantized)
  const effectiveScale = (scaledW / CodeBaseWidth).toFixed(4)

  if (codeOverlay.dataset.codeScale !== effectiveScale) {
    codeOverlay.dataset.codeScale = effectiveScale
    codeOverlay.style.setProperty("--code-scale", effectiveScale)
    codeOverlay.style.width = `${scaledW}px`
    codeOverlay.style.height = `${scaledH}px`
    cache.codeTransform = ""
  }

  cache.codeWidth = scaledW
  cache.codeHeight = scaledH
}

const TourStepCount = 5

interface SpotlightRect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

const quadBounds = (quad: NonNullable<ProjectedUiAnchors["codeQuad"]>): SpotlightRect => {
  const minX = Math.min(quad.tl.x, quad.tr.x, quad.br.x, quad.bl.x)
  const maxX = Math.max(quad.tl.x, quad.tr.x, quad.br.x, quad.bl.x)
  const minY = Math.min(quad.tl.y, quad.tr.y, quad.br.y, quad.bl.y)
  const maxY = Math.max(quad.tl.y, quad.tr.y, quad.br.y, quad.bl.y)

  return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) }
}

const unionBoxes = (
  boxes: readonly (ScreenBox | SpotlightRect | null | undefined)[],
  padX: number,
  padY: number,
  stageW: number,
  stageH: number
): SpotlightRect | null => {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity

  for (const box of boxes) {
    if (box === undefined || box === null) {
      continue
    }

    const bx = "left" in box ? box.left : box.x
    const by = "top" in box ? box.top : box.y
    const bw = "width" in box ? box.width : box.w
    const bh = "height" in box ? box.height : box.h
    minX = Math.min(minX, bx)
    minY = Math.min(minY, by)
    maxX = Math.max(maxX, bx + bw)
    maxY = Math.max(maxY, by + bh)
  }

  if (!Number.isFinite(minX)) {
    return null
  }

  const x0 = Math.max(8, minX - padX)
  const y0 = Math.max(8, minY - padY)
  const x1 = Math.min(stageW - 8, maxX + padX)
  const y1 = Math.min(stageH - 8, maxY + padY)

  return { x: x0, y: y0, w: Math.max(24, x1 - x0), h: Math.max(24, y1 - y0) }
}

const guideSpotlightFor = (
  step: number,
  anchors: ProjectedUiAnchors,
  stageW: number,
  stageH: number,
  isPortrait: boolean
): SpotlightRect | null => {
  const ctl = (id: string) => anchors.controls.get(id)

  if (step === 0) {
    return null
  }

  if (step === 1) {
    if (anchors.codeQuad !== null && !isPortrait) {
      const box = quadBounds(anchors.codeQuad)
      const x0 = Math.max(8, box.x - 5)
      const y0 = Math.max(8, box.y - 4)
      const x1 = Math.min(stageW - 8, box.x + box.w + 5)
      const y1 = Math.min(stageH - 8, box.y + box.h + 3)

      return { x: x0, y: y0, w: Math.max(24, x1 - x0), h: Math.max(24, y1 - y0) }
    }

    return unionBoxes([ctl("mobile-code-toggle")], 6, 6, stageW, stageH)
  }

  if (step === 2) {
    const base = unionBoxes(
      [
        ctl("jack-branch-in"),
        ctl("branch-all"),
        ctl("branch-astar"),
        ctl("jack-mc-in"),
        ctl("knob-samples"),
        ctl("reseed-mc"),
        ctl("jack-single-in"),
        ctl("bias-low"),
        ctl("bias-high"),
        ctl("reroll-single"),
      ],
      isPortrait ? 14 : 26,
      isPortrait ? 18 : 26,
      stageW,
      stageH
    )

    if (base === null) {
      return null
    }

    if (isPortrait) {
      const topY = Math.max(8, base.y - 42)

      return {
        x: base.x,
        y: topY,
        w: base.w,
        h: Math.max(24, base.y + base.h - topY - 8),
      }
    }

    const topY = Math.max(8, base.y - 16)

    return {
      x: base.x,
      y: topY,
      w: base.w,
      h: Math.max(24, base.y + base.h - topY + 4),
    }
  }

  if (step === 3) {
    if (isPortrait) {
      const base = unionBoxes([ctl("knob-limit"), ctl("jack-cap-in"), ctl("jack-cap-thru")], 8, 12, stageW, stageH)

      if (base === null) {
        return null
      }

      const topY = Math.max(8, base.y - 64)

      return {
        x: base.x,
        y: topY,
        w: base.w,
        h: Math.max(24, base.y + base.h - topY),
      }
    }

    return unionBoxes(
      [ctl("knob-limit"), ctl("jack-cap-in"), ctl("jack-cap-thru"), ctl("trace-scope-toggle"), ctl("jack-code-out")],
      26,
      26,
      stageW,
      stageH
    )
  }

  const cartBoxes = works.map((work) => ctl(`cart-${work.id}`))
  const noteBox = anchors.noteQuad === null ? null : quadBounds(anchors.noteQuad)

  return unionBoxes([...cartBoxes, noteBox], isPortrait ? 10 : 18, isPortrait ? 10 : 16, stageW, stageH)
}

const roundedCutoutPath = (stageW: number, stageH: number, spot: SpotlightRect, radius: number): string => {
  const r = Math.min(radius, spot.w * 0.5, spot.h * 0.5)
  const x0 = spot.x
  const y0 = spot.y
  const x1 = spot.x + spot.w
  const y1 = spot.y + spot.h

  return [
    `M 0 0 H ${stageW.toFixed(1)} V ${stageH.toFixed(1)} H 0 Z`,
    `M ${(x0 + r).toFixed(1)} ${y0.toFixed(1)}`,
    `H ${(x1 - r).toFixed(1)}`,
    `Q ${x1.toFixed(1)} ${y0.toFixed(1)} ${x1.toFixed(1)} ${(y0 + r).toFixed(1)}`,
    `V ${(y1 - r).toFixed(1)}`,
    `Q ${x1.toFixed(1)} ${y1.toFixed(1)} ${(x1 - r).toFixed(1)} ${y1.toFixed(1)}`,
    `H ${(x0 + r).toFixed(1)}`,
    `Q ${x0.toFixed(1)} ${y1.toFixed(1)} ${x0.toFixed(1)} ${(y1 - r).toFixed(1)}`,
    `V ${(y0 + r).toFixed(1)}`,
    `Q ${x0.toFixed(1)} ${y0.toFixed(1)} ${(x0 + r).toFixed(1)} ${y0.toFixed(1)} Z`,
  ].join(" ")
}

const clearObservedGuideCard = (cache: DomAnchorCache): void => {
  cache.cardSizes = new WeakMap()

  if (cache.observedGuideCard !== null && cache.guideCardObserver !== null) {
    cache.guideCardObserver.unobserve(cache.observedGuideCard)
    cache.observedGuideCard = null
  }
}

const observeGuideCard = (cache: DomAnchorCache, card: HTMLElement): void => {
  if (cache.observedGuideCard === card || cache.guideCardObserver === null) {
    return
  }

  if (cache.observedGuideCard !== null) {
    cache.guideCardObserver.unobserve(cache.observedGuideCard)
  }

  cache.guideCardObserver.observe(card)
  cache.observedGuideCard = card
}

const guideCardSize = (cache: DomAnchorCache, card: HTMLElement): GuideCardSize => {
  observeGuideCard(cache, card)
  const known = cache.cardSizes.get(card)

  if (known !== undefined) {
    return known
  }

  const measured: GuideCardSize = {
    w: card.offsetWidth || 356,
    h: card.offsetHeight || 230,
  }

  cache.cardSizes.set(card, measured)

  return measured
}

const syncGuideTour = (
  stage: HTMLElement,
  cache: DomAnchorCache,
  anchors: ProjectedUiAnchors,
  guideStep: number,
  isPortrait: boolean
): void => {
  const stageW = Math.max(320, cache.stageWidth)
  const stageH = Math.max(320, cache.stageHeight)
  const spot = guideSpotlightFor(guideStep, anchors, stageW, stageH, isPortrait)
  const maskPath = stage.querySelector("#guide-mask-path")
  const frameEl = cachedElement(stage, cache, "guide-spotlight-frame")
  const cardEl = cachedElement(stage, cache, "guide-tour-card")

  if (spot === null) {
    if (maskPath !== null) {
      maskPath.setAttribute("d", `M 0 0 H ${stageW.toFixed(1)} V ${stageH.toFixed(1)} H 0 Z`)
    }

    if (frameEl !== null) {
      frameEl.style.opacity = "0"
    }
  } else {
    if (maskPath !== null) {
      maskPath.setAttribute("d", roundedCutoutPath(stageW, stageH, spot, 3))
    }

    if (frameEl !== null) {
      writeTransformBox(cache, "guide-spotlight-frame", frameEl, {
        left: spot.x,
        top: spot.y,
        width: spot.w,
        height: spot.h,
      })
      frameEl.style.opacity = "1"
    }
  }

  if (cardEl === null) {
    return
  }

  if (isPortrait || spot === null) {
    if (cardEl.style.transform !== "") {
      cardEl.style.transform = ""
      cache.boxes.delete("guide-tour-card")
    }

    return
  }

  const size = guideCardSize(cache, cardEl)
  const margin = 20
  const gap = 24
  let targetX = margin
  let targetY = margin + 40

  if (guideStep === 1) {
    targetX = spot.x + spot.w + gap
    targetY = spot.y + 18
  } else if (guideStep === 2) {
    const codeBox = anchors.codeQuad === null ? null : quadBounds(anchors.codeQuad)
    targetX = codeBox === null ? Math.max(margin, spot.x - size.w * 0.35) : codeBox.x + 14
    targetY = spot.y - size.h - gap
  } else if (guideStep === 3) {
    targetX = Math.max(margin, spot.x + 6)
    targetY = spot.y - size.h - gap
  } else {
    targetX = spot.x - size.w - gap
    targetY = spot.y + 24
  }

  const clampedX = Math.max(margin, Math.min(stageW - size.w - margin, targetX))
  const clampedY = Math.max(margin, Math.min(stageH - size.h - margin, targetY))
  writeTransformPoint(cache, "guide-tour-card", cardEl, clampedX, clampedY)
}

const deferredOverlayArgsChanged = (
  prev: {
    readonly singleBias: SingleBias
    readonly wiring: PatchWiring
    readonly stepChoices: readonly number[]
    readonly noteIndex: number
  },
  next: {
    readonly singleBias: SingleBias
    readonly wiring: PatchWiring
    readonly stepChoices: readonly number[]
    readonly noteIndex: number
  }
): boolean => prev.noteIndex !== next.noteIndex || stepOverlayArgsChanged(prev, next)

const stepOverlayArgsChanged = (
  prev: {
    readonly singleBias: SingleBias
    readonly wiring: PatchWiring
    readonly stepChoices: readonly number[]
  },
  next: {
    readonly singleBias: SingleBias
    readonly wiring: PatchWiring
    readonly stepChoices: readonly number[]
  }
): boolean =>
  prev.singleBias !== next.singleBias ||
  prev.wiring.orange !== next.wiring.orange ||
  prev.wiring.cyan !== next.wiring.cyan ||
  prev.stepChoices.length !== next.stepChoices.length

const pulseCodeScreens = (stage: HTMLElement, cache: DomAnchorCache, phase: "a" | "b"): void => {
  const codeEl = cachedElement(stage, cache, "code-screen-3d")

  if (codeEl !== null) {
    codeEl.dataset.execPulse = phase
  }

  const mobileSheet = stage.querySelector("#mobile-code-sheet")

  if (mobileSheet instanceof HTMLElement) {
    mobileSheet.dataset.execPulse = phase
  }
}

const syncCrtStepOverlay = (
  stage: HTMLElement,
  cache: DomAnchorCache,
  anchors: ProjectedUiAnchors,
  isPortrait: boolean,
  hidden: boolean
): void => {
  const stepEl = cachedElement(stage, cache, "crt-step-controls")

  if (stepEl === null) {
    return
  }

  if (hidden || anchors.crtBox.width < 80 || anchors.crtBox.height < 80) {
    stepEl.style.opacity = "0"
    stepEl.style.pointerEvents = "none"

    return
  }

  const { crtBox } = anchors
  const insetX = isPortrait ? 0.05 : 0.052
  const topFrac = isPortrait ? 0.6 : 0.695
  const heightFrac = isPortrait ? 0.28 : 0.205

  writeBox(cache, "crt-step-controls", stepEl, {
    left: crtBox.left + crtBox.width * insetX,
    top: crtBox.top + crtBox.height * topFrac,
    width: crtBox.width * (1 - insetX * 2),
    height: crtBox.height * heightFrac,
  })
  stepEl.style.opacity = "1"
  stepEl.style.pointerEvents = "auto"
}

const NotePeelDurationSec = Math.max(0.6, NotePeelDurationMs / 1000)

const NoteLiftStiffness = 520

const NoteLiftDamping = 26

const syncPostitActions = (
  stage: HTMLElement,
  cache: DomAnchorCache,
  noteActionQuads: ProjectedUiAnchors["noteActionQuads"]
): void => {
  for (const [zoneId, quad] of noteActionQuads) {
    const elId = zoneId === "peel" ? "postit-peel" : `postit-${zoneId}`
    const el = cachedElement(stage, cache, elId)

    if (el === null) {
      continue
    }

    const ox = Math.round(quad.tl.x)
    const oy = Math.round(quad.tl.y)

    const localQuad = {
      tl: { x: quad.tl.x - ox, y: quad.tl.y - oy },
      tr: { x: quad.tr.x - ox, y: quad.tr.y - oy },
      br: { x: quad.br.x - ox, y: quad.br.y - oy },
      bl: { x: quad.bl.x - ox, y: quad.bl.y - oy },
    }

    const leftPx = `${ox}px`
    const topPx = `${oy}px`
    const transform = computeCssMatrix3d(NoteActionBaseSize, NoteActionBaseSize, localQuad)

    if (el.style.left !== leftPx) {
      el.style.left = leftPx
    }

    if (el.style.top !== topPx) {
      el.style.top = topPx
    }

    if (el.style.transform !== transform) {
      el.style.transform = transform
    }
  }
}

const syncDomAnchors = (
  stage: HTMLElement,
  cache: DomAnchorCache,
  anchors: ProjectedUiAnchors,
  updateCodeScale: boolean,
  isPortrait: boolean,
  guideOpen: boolean,
  guideStep: number,
  stepOverlayHidden: boolean
): void => {
  if (updateCodeScale) {
    syncCodeOverlayScale(stage, cache, anchors.codeQuad)
  }

  const codeOverlay = cachedElement(stage, cache, "code-screen-3d")

  if (codeOverlay !== null) {
    const nextOpacity = anchors.codeQuad === null ? "0" : "1"

    if (anchors.codeQuad !== null) {
      const transform = computeCssMatrix3d(cache.codeWidth, cache.codeHeight, anchors.codeQuad)

      if (transform !== cache.codeTransform) {
        cache.codeTransform = transform
        codeOverlay.style.transform = transform
      }
    }

    if (nextOpacity !== cache.codeOpacity || codeOverlay.style.opacity !== nextOpacity) {
      cache.codeOpacity = nextOpacity
      codeOverlay.style.opacity = nextOpacity
    }
  }

  syncPostitActions(stage, cache, anchors.noteActionQuads)

  for (const [id, box] of anchors.controls) {
    const el = cachedElement(stage, cache, id)

    if (el !== null) {
      writeBox(cache, id, el, box)
    }
  }

  const owner = anchors.controls.get("owner-manual")
  const cue = cachedElement(stage, cache, "rtfm")

  if (owner && cue && !isPortrait && !stage.classList.contains("inspecting")) {
    writeTransformPoint(cache, "rtfm", cue, owner.left - 12, Math.max(23, owner.top - 1))
  }

  syncCrtStepOverlay(stage, cache, anchors, isPortrait, stepOverlayHidden)

  if (guideOpen) {
    syncGuideTour(stage, cache, anchors, guideStep, isPortrait)
  }
}

const resetLaunchPortal = (stage: HTMLElement, cache: DomAnchorCache, portal: HTMLElement): void => {
  if (portal.dataset.portalIdle === "true") {
    return
  }

  portal.dataset.portalIdle = "true"
  portal.style.opacity = "0"
  portal.style.pointerEvents = "none"
  portal.style.clipPath = "none"
  portal.setAttribute("aria-hidden", "true")
  delete portal.dataset.phase
  delete portal.dataset.workId
  delete stage.dataset.launching

  const portalStage = cachedElement(stage, cache, "crt-portal-stage")
  const bezelBar = cachedElement(stage, cache, "crt-live-bezel-bar")
  const viewport = cachedElement(stage, cache, "crt-portal-viewport")
  const frame = cachedElement(stage, cache, "crt-portal-frame")
  const ejectBtn = cachedElement(stage, cache, "crt-eject-btn")

  if (portalStage !== null) {
    portalStage.style.opacity = "0"
    portalStage.style.clipPath = "none"
  }

  if (bezelBar !== null) {
    bezelBar.style.opacity = "0"
    bezelBar.style.pointerEvents = "none"
  }

  if (viewport !== null) {
    viewport.style.transform = "translate3d(0px, 0px, 0) scale(1)"
    viewport.style.filter = "none"
    viewport.style.pointerEvents = "none"
  }

  if (frame !== null) {
    frame.style.opacity = "0"
    frame.style.transform = "translate3d(0px, 0px, 0) scale(0.01, 0.01)"
    frame.style.setProperty("--crt-optics-strength", "0")
    frame.style.setProperty("--crt-phosphor-warmup", "0")
  }

  if (ejectBtn !== null) {
    ejectBtn.style.opacity = "0"
    ejectBtn.style.pointerEvents = "none"
    ejectBtn.tabIndex = -1
  }
}

const syncLaunchPortalLabels = (portal: HTMLElement, session: LiveCrtSession): void => {
  const labelEl = portal.querySelector("#crt-portal-label")

  if (labelEl instanceof HTMLElement) {
    labelEl.textContent = session.phase === "fullscreen" ? `${session.name} live` : `LOADING ${session.label}...`
  }

  const codeEl = portal.querySelector("#crt-portal-code")

  if (codeEl instanceof HTMLElement) {
    codeEl.textContent = `ROM LOCKED · ${session.code}`
  }

  const bezelCodeEl = portal.querySelector("#crt-bezel-cart-code")

  if (bezelCodeEl instanceof HTMLElement) {
    bezelCodeEl.textContent = session.code
  }

  const bezelNameEl = portal.querySelector("#crt-bezel-cart-name")

  if (bezelNameEl instanceof HTMLElement) {
    bezelNameEl.textContent = session.label
  }
}

const syncLaunchPhase = (stage: HTMLElement, portal: HTMLElement, session: LiveCrtSession): boolean => {
  if (portal.dataset.phase === session.phase && portal.dataset.workId === session.workId) {
    return session.phase !== "inserting" && session.phase !== "booting" && session.phase !== "ejecting"
  }

  delete portal.dataset.portalIdle
  stage.dataset.launching = session.phase
  portal.dataset.phase = session.phase
  portal.dataset.workId = session.workId
  portal.style.setProperty("--portal-accent", session.bandTop)
  syncLaunchPortalLabels(portal, session)

  return true
}

const syncLaunchPortal = (
  stage: HTMLElement,
  cache: DomAnchorCache,
  anchors: ProjectedUiAnchors,
  session: LiveCrtSession | null,
  clock: number
): void => {
  const portal = cachedElement(stage, cache, "crt-launch-portal")

  if (portal === null) {
    return
  }

  if (session === null) {
    resetLaunchPortal(stage, cache, portal)

    return
  }

  if (syncLaunchPhase(stage, portal, session)) {
    syncLaunchVisuals(stage, cache, portal, anchors, session, clock)
  }
}

const syncLaunchVisuals = (
  stage: HTMLElement,
  cache: DomAnchorCache,
  portal: HTMLElement,
  anchors: ProjectedUiAnchors,
  session: LiveCrtSession,
  clock: number
): void => {
  const stageW = Math.max(1, globalThis.innerWidth || cache.stageWidth)
  const stageH = Math.max(1, globalThis.innerHeight || cache.stageHeight)
  const crtRect = viewportCrtRectOf(stage, anchors)
  const visuals = computeLiveCrtVisuals(session, clock, crtRect, stageW, stageH)
  const portalVisible = visuals.portalOpacity > 0.001 || visuals.bezelOpacity > 0.001

  portal.style.setProperty("--live-crt-topbar", `${visuals.topBarPx}px`)
  portal.style.opacity = portalVisible ? "1" : "0"
  portal.style.clipPath = "none"
  portal.style.pointerEvents = visuals.interactive ? "auto" : "none"
  portal.setAttribute("aria-hidden", portalVisible ? "false" : "true")

  const portalStage = cachedElement(stage, cache, "crt-portal-stage")
  const bezelBar = cachedElement(stage, cache, "crt-live-bezel-bar")
  const viewport = cachedElement(stage, cache, "crt-portal-viewport")
  const frame = cachedElement(stage, cache, "crt-portal-frame")
  const rim = cachedElement(stage, cache, "crt-portal-rim")
  const ejectBtn = cachedElement(stage, cache, "crt-eject-btn")

  if (portalStage !== null) {
    portalStage.style.opacity = visuals.portalOpacity.toFixed(3)
    portalStage.style.clipPath = visuals.clipPath
  }

  if (bezelBar !== null) {
    bezelBar.style.opacity = visuals.bezelOpacity.toFixed(3)
    bezelBar.style.pointerEvents = visuals.showEjectPill ? "auto" : "none"
  }

  if (viewport !== null) {
    viewport.style.transform = visuals.viewportTransform
    viewport.style.filter = stage.dataset.layout === "portrait" ? "none" : visuals.viewportFilter
    viewport.style.pointerEvents = visuals.interactive ? "auto" : "none"
  }

  if (frame !== null) {
    frame.style.transform = visuals.frameTransform
    frame.style.opacity = visuals.opticsOpacity.toFixed(3)
    frame.style.setProperty("--crt-optics-strength", visuals.crtOpticsStrength.toFixed(3))
    frame.style.setProperty("--crt-phosphor-warmup", visuals.phosphorWarmup.toFixed(3))
  }

  if (rim !== null) {
    rim.style.borderRadius = `${visuals.borderRadiusPx}px`
  }

  if (ejectBtn !== null) {
    ejectBtn.style.opacity = visuals.bezelOpacity > 0.001 ? "1" : "0"
    ejectBtn.style.pointerEvents = visuals.showEjectPill ? "auto" : "none"
    ejectBtn.tabIndex = visuals.showEjectPill ? 0 : -1
  }
}

export const shouldApplyRackParallax = (pointerType: string): boolean => pointerType !== "touch"

const createRackReadout = (kind: string, profile: RackProfile) => {
  const pill = document.createElement("div")
  pill.id = "rack3d-perf"
  pill.setAttribute("aria-hidden", "true")
  pill.style.cssText =
    "position:fixed;inset:max(4px,env(safe-area-inset-top)) auto auto 50%;transform:translateX(-50%);z-index:2147483647;pointer-events:none;white-space:nowrap;background:#071215ed;color:#a0fde9;border:1px solid #42615c;border-radius:12px;padding:4px 7px;font:clamp(8px,2.4vw,11px)/1.25 monospace"
  document.body.append(pill)
  let since = performance.now()
  let frames = 0
  let work = 0
  let crt = 0

  return {
    dispose: () => {
      pill.remove()
    },
    sample: (start: number) => {
      const end = performance.now()
      const elapsed = end - since
      frames += 1
      work += end - start
      crt += profile.crtMs

      if (elapsed >= 500) {
        const fps = Math.round((frames * 1000) / elapsed)
        pill.textContent = `${kind} | ${fps}fps | ${(work / frames).toFixed(2)}ms | crt ${(crt / frames).toFixed(2)}ms | ${profile.mode} | ${Number(profile.dpr.toFixed(2))}× | ${profile.triangles} tris`
        since = end
        frames = 0
        work = 0
        crt = 0
      }
    },
  }
}

const MountRack3dCanvas = Mount.makeStream(
  "MountRack3dCanvas",
  { args: Rack3dMountArgs },
  (canvas: HTMLCanvasElement, initial, changes) =>
    Stream.callback<Rack3dGestureValue>(
      Effect.fnUntraced(function* attachRack3d(queue) {
        const stage = canvas.parentElement

        if (stage === null) {
          return
        }

        let triggerFontRepaint = (): void => {
          pendingCodeScale = true
        }

        const portraitQuery = globalThis.matchMedia(`(max-width: ${LiveCrtMobileBreakpointPx}px)`)

        const currentLayoutArgs = (update: typeof initial): typeof initial =>
          portraitQuery.matches && update.layoutMode === "landscape" ? { ...update, layoutMode: "portrait" } : update

        let args = currentLayoutArgs(initial)

        const renderer = yield* Effect.acquireRelease(
          createRack3dRenderer(canvas, args.layoutMode, () => {
            triggerFontRepaint()
          }),
          (instance) =>
            Effect.sync(() => {
              instance.dispose()
            })
        )

        const runCopy = Effect.runForkWith(yield* Effect.context())

        let noteIndex = 0
        let notePeel = 0
        let peeling = false
        let hoveredManual: ManualId | null = null
        const ownerLift = { value: 0, velocity: 0 }
        const serviceLift = { value: 0, velocity: 0 }
        let noteLift = 0
        let noteLiftVelocity = 0
        let notePeelHover = false
        let slotEntryProgress = 1
        let slotEntryPlayed = true

        let lastClock = 0
        let pendingCodeScale = false
        let frameHandle: number | null = null
        let lastFrameTs: number | null = null
        const readout = renderer.profile === null ? null : createRackReadout(renderer.kind, renderer.profile)
        let knobPreview: { readonly id: KnobId; readonly value: number } | null = null
        let knobPreviewReleasedAt: number | null = null
        let knobPending: { readonly id: KnobId; readonly value: number } | null = null
        let knobLastEmitMs = Number.NEGATIVE_INFINITY
        let knobFlushHandle: number | null = null
        const domCache = createDomAnchorCache()
        domCache.stageWidth = stage.clientWidth || 1280
        domCache.stageHeight = stage.clientHeight || 720
        let lastLaunchSeq = initial.launchSeq
        let lastCartridgeRequestSeq = initial.cartridgeRequestSeq
        let execPulseFlip = false
        let drag: CableDrag3D | null = null
        let activeKnob: RadialKnobDragState | null = null
        let hoverState: CartridgeHoverState = createCartridgeHoverState()
        let lastRawCartHit: WorkId | null = null
        let lastAnchors: ProjectedUiAnchors | null = null
        let liveSession: LiveCrtSession | null = null
        let liveIframe: HTMLIFrameElement | null = null
        let detachIframeHandlers: (() => void) | null = null
        let onLiveIframeLoad: (() => void) | null = null
        let pendingProgrammaticHistoryPop = 0
        let pendingReturnHistoryAction: LiveCrtHistoryReturnAction = "none"
        let historyVerifyRafA: number | null = null
        let historyVerifyRafB: number | null = null

        const clearHistoryVerifyRaf = (): void => {
          if (historyVerifyRafA !== null) {
            cancelAnimationFrame(historyVerifyRafA)
            historyVerifyRafA = null
          }

          if (historyVerifyRafB !== null) {
            cancelAnimationFrame(historyVerifyRafB)
            historyVerifyRafB = null
          }
        }

        const scheduleHistoryReturnVerify = (): void => {
          clearHistoryVerifyRaf()
          historyVerifyRafA = requestAnimationFrame(() => {
            historyVerifyRafA = null
            historyVerifyRafB = requestAnimationFrame(() => {
              historyVerifyRafB = null

              if (liveSession === null || liveSession.phase === "ejecting") {
                pendingProgrammaticHistoryPop = 0
                assertGalleryRootAndTitle()
              }
            })
          })
        }

        const executeDeferredHistoryReturn = (): void => {
          const action = pendingReturnHistoryAction
          pendingReturnHistoryAction = "none"

          if (globalThis.document !== undefined) {
            globalThis.document.title = GalleryDefaultTitle
          }

          if (action === "back") {
            pendingProgrammaticHistoryPop += 1

            try {
              globalThis.history?.back()
            } catch {
              pendingProgrammaticHistoryPop = Math.max(0, pendingProgrammaticHistoryPop - 1)
              restoreGalleryHistory()
            }

            scheduleHistoryReturnVerify()

            return
          }

          if (action === "replace") {
            restoreGalleryHistory()

            return
          }

          if (liveSession === null || liveSession.phase === "ejecting") {
            assertGalleryRootAndTitle()
          }
        }

        let pressedPart: PcbPart | null = null

        let orbitDrag: {
          readonly startX: number
          readonly startY: number
          readonly startYaw: number
          readonly startPitch: number
        } | null = null

        let activePointerId: number | null = null
        let downX = 0
        let downY = 0
        let downJack: JackId | null = null
        let movedEnough = false
        let heldButtonId: string | null = null
        let pulseButtonId: string | null = null
        let pulseUntilMs = 0

        const triggerButtonPulse = (buttonId: string): void => {
          pulseButtonId = buttonId
          pulseUntilMs = lastClock + ButtonPulseMs
        }

        const activePressedButtonId = (clock: number): string | null => {
          if (heldButtonId !== null) {
            return heldButtonId
          }

          if (pulseButtonId !== null && clock < pulseUntilMs) {
            return pulseButtonId
          }

          pulseButtonId = null

          return null
        }

        const prefetchedPaths = new Set<string>()

        const prefetchWorkPath = (workId: WorkId | null): void => {
          if (workId === null) {
            return
          }

          const work = workById(workId)

          if (work === undefined || prefetchedPaths.has(work.path)) {
            return
          }

          prefetchedPaths.add(work.path)

          const head = globalThis.document?.head

          if (head !== undefined) {
            const link = document.createElement("link")
            link.rel = "prefetch"
            link.as = "document"
            link.href = work.path
            head.append(link)
          }
        }

        const unmountLiveIframe = (): void => {
          if (detachIframeHandlers !== null) {
            detachIframeHandlers()
            detachIframeHandlers = null
          }

          if (liveIframe !== null) {
            releaseLiveIframeFocus(liveIframe, canvas)

            if (onLiveIframeLoad !== null) {
              liveIframe.removeEventListener("load", onLiveIframeLoad)
              onLiveIframeLoad = null
            }

            liveIframe.src = "about:blank"
            liveIframe.remove()
            liveIframe = null
          }
        }

        let triggerLiveReturn: ((fromPopstate: boolean) => void) | null = null

        const invokeLiveReturn = (fromPopstate: boolean): void => {
          triggerLiveReturn?.(fromPopstate)
        }

        const mountLiveIframe = (session: LiveCrtSession): void => {
          unmountLiveIframe()
          const viewport = cachedElement(stage, domCache, "crt-portal-viewport")

          if (viewport === null) {
            return
          }

          const iframe = document.createElement("iframe")
          iframe.id = "crt-live-iframe"
          iframe.className = "crt-portal-iframe"
          iframe.title = `${session.name} — live ForkScript app`
          iframe.setAttribute("allow", "clipboard-write")

          const handleLoad = (): void => {
            if (liveIframe !== iframe || liveSession === null) {
              return
            }

            const loadedPath = sameOriginIframePathname(iframe)

            if (
              (loadedPath === "/" || loadedPath === "/index.html") &&
              (liveSession.phase === "fullscreen" ||
                liveSession.phase === "zooming-in" ||
                liveSession.phase === "crt-live")
            ) {
              invokeLiveReturn(false)

              return
            }

            if (detachIframeHandlers !== null) {
              detachIframeHandlers()
            }

            detachIframeHandlers = attachIframeReturnHandlers(iframe, () => {
              invokeLiveReturn(false)
            })

            if (liveSession.phase === "fullscreen") {
              focusLiveIframe(iframe)
            }

            requestAnimationFrame(() => {
              if (liveIframe === iframe && liveSession !== null) {
                liveSession = markLiveCrtIframeReady(liveSession)

                if (liveSession.phase === "fullscreen") {
                  focusLiveIframe(iframe)
                }

                requestRender()
              }
            })
          }

          onLiveIframeLoad = handleLoad
          iframe.addEventListener("load", handleLoad)
          iframe.src = session.href
          liveIframe = iframe
          viewport.append(iframe)
        }

        const playFoley = (cue: FoleyCue, workId: WorkId | null): void => {
          Queue.offerUnsafe(queue, Rack3dGesture.PlayedFoley({ cue, workId }))
        }

        const badgeMotion = createBadgeMotion(renderer, () => {
          playFoley("sticker-stick", null)
        })

        const beginCartridgeLaunch = (workId: WorkId, fromHistoryForward = false): void => {
          const work = workById(workId)

          if (work === undefined || liveSession !== null) {
            return
          }

          prefetchWorkPath(work.id)
          let created = createLiveCrtSession(work, lastClock, args.reducedMotion)

          if (fromHistoryForward) {
            created = markLiveCrtHistoryPushed(created, true)
          }

          liveSession = created

          if (!renderer.isTouchNarrow || created.phase !== "inserting") {
            mountLiveIframe(created)
          }

          Queue.offerUnsafe(queue, Rack3dGesture.StartedCartridgeLaunch({ workId: work.id }))
          const layout = getRackLayout(args.layoutMode)
          const cart = layout.cartridges.find((candidate) => candidate.id === work.id)
          slotEntryPlayed = created.phase !== "inserting" || cart === undefined
          slotEntryProgress = cart === undefined ? 1 : cartridgeSlotEntryProgress(cart, 1, layout)

          if (created.phase === "fullscreen") {
            setLiveCrtDocumentLock(true)

            if (!created.pushedHistory && pushLiveCrtHistory(created.workId, created.href)) {
              liveSession = markLiveCrtHistoryPushed(created, true)
            }

            if (globalThis.document !== undefined) {
              globalThis.document.title = `${created.name} · ForkScript`
            }

            focusLiveIframe(liveIframe)
            renderNow(lastClock, false)

            return
          }

          ensureFrameLoop()
        }

        const launchSceneOf = (clock: number): LaunchingCartridge3D | null => {
          if (liveSession === null) {
            return null
          }

          return liveCrtScenePose(liveSession, clock)
        }

        const committedKnobValue = (id: KnobId): number => (id === "limit" ? args.budgetLimit : args.samples)

        const knobValueOf = (id: KnobId): number => {
          if (knobPreview === null || knobPreview.id !== id) {
            return committedKnobValue(id)
          }

          const committed = committedKnobValue(id)

          if (
            knobPreviewReleasedAt !== null &&
            (committed === knobPreview.value || performance.now() - knobPreviewReleasedAt > KnobPreviewHoldMs)
          ) {
            knobPreview = null

            return committed
          }

          return knobPreview.value
        }

        const sceneStateOf = (clock: number): RackSceneState => ({
          noteIndex,
          notePeel,
          noteLift,
          notePeelHover: peeling ? false : notePeelHover,
          noteCopied: args.copiedTarget,
          chassisOpen: args.chassisOpen,
          pcbState: args.pcbState,
          chassisDrawerOffset: args.layoutMode === "portrait" ? 0 : 1,
          layoutMode: args.layoutMode,
          programId: args.programId,
          wiring: args.wiring,
          budgetLimit: knobValueOf("limit"),
          samples: knobValueOf("samples"),
          branchMode: args.branchMode,
          singleBias: sceneBiasOf(args.singleBias),
          traceScope: args.traceScope,
          audioEnabled: args.audioEnabled,
          ownerLift: ownerLift.value,
          serviceLift: serviceLift.value,
          mobileCodeOpen: args.mobileCodeOpen,
          selectedOutput: args.selectedOutput,
          hoveredCartridge: args.hoveredCartridge,
          launchingCartridge: launchSceneOf(clock),
          pressedButtonId: activePressedButtonId(clock),
          hoveredTraceId: args.hoveredTraceId,
          selectedTraceId: args.selectedTraceId,
          failure: args.failure,
          run: args.run,
          drag,
          knobDragging: activeKnob !== null,
          clock,
          reducedMotion: args.reducedMotion,
        })

        const isFullscreenIdle = (): boolean => liveSession !== null && liveSession.phase === "fullscreen"

        const stepLiveCrtSession = (clock: number, dtSec: number): void => {
          if (liveSession === null) {
            return
          }

          const previousPhase = liveSession.phase
          const sessionWorkId = liveSession.workId

          if (previousPhase === "inserting" && !slotEntryPlayed) {
            const insertNow = (clock - liveSession.phaseStartedAtMs + dtSec * 500) / LiveCrtInsertMs

            if (insertNow >= slotEntryProgress) {
              slotEntryPlayed = true
              playFoley("cartridge-slot", sessionWorkId)
            }
          }

          const stepped = advanceLiveCrtSession(liveSession, clock)
          liveSession = stepped.session

          if (stepped.enteredPhase === "booting" && liveSession !== null && liveIframe === null) {
            mountLiveIframe(liveSession)
          }

          const cue = liveCrtFoleyCueOf(previousPhase, stepped.enteredPhase)

          if (cue !== null) {
            playFoley(cue, sessionWorkId)
          }

          if (stepped.shouldUnmountIframe) {
            unmountLiveIframe()
            executeDeferredHistoryReturn()
          }

          if (stepped.enteredPhase === "zooming-in") {
            setLiveCrtDocumentLock(true)
          } else if (stepped.enteredPhase === "fullscreen" && liveSession !== null) {
            setLiveCrtDocumentLock(true)

            if (!liveSession.pushedHistory && pushLiveCrtHistory(liveSession.workId, liveSession.href)) {
              liveSession = markLiveCrtHistoryPushed(liveSession, true)
            }

            if (globalThis.document !== undefined) {
              globalThis.document.title = `${liveSession.name} · ForkScript`
            }

            focusLiveIframe(liveIframe)
          } else if (stepped.enteredPhase === "ejecting" && liveSession !== null) {
            setLiveCrtDocumentLock(false)
            hoverState = createCartridgeHoverState()
            lastRawCartHit = null
            Queue.offerUnsafe(queue, Rack3dGesture.StartedCartridgeEject({ workId: liveSession.workId }))
          } else if (stepped.enteredPhase === "idle") {
            setLiveCrtDocumentLock(false)
            assertGalleryRootAndTitle()
            hoverState = createCartridgeHoverState()
            lastRawCartHit = null
            Queue.offerUnsafe(queue, Rack3dGesture.ResetLaunch())
          }
        }

        const stepNoteLift = (target: number, dtSec: number): void => {
          if (args.reducedMotion) {
            noteLift = target
            noteLiftVelocity = 0

            return
          }

          const steps = Math.max(1, Math.ceil(dtSec / 0.008))
          const h = dtSec / steps

          for (let i = 0; i < steps; i += 1) {
            noteLiftVelocity += (NoteLiftStiffness * (target - noteLift) - NoteLiftDamping * noteLiftVelocity) * h
            noteLift += noteLiftVelocity * h
          }

          if (Math.abs(noteLift - target) < 0.0005 && Math.abs(noteLiftVelocity) < 0.01) {
            noteLift = target
            noteLiftVelocity = 0
          }
        }

        const renderNow = (clock: number, updateCodeScale = false) => {
          const frameStart = readout === null ? 0 : performance.now()
          const syncCodeScale = updateCodeScale || pendingCodeScale
          pendingCodeScale = false
          const dtSec = Math.min(0.05, Math.max(0, (clock - lastClock) * 0.001))
          lastClock = clock

          stepLiveCrtSession(clock, dtSec)

          if (liveSession === null) {
            const steppedHover = stepCartridgeHover(hoverState, lastRawCartHit, clock)
            hoverState = steppedHover.next

            if (steppedHover.changed) {
              prefetchWorkPath(steppedHover.workId)
              Queue.offerUnsafe(queue, Rack3dGesture.HoveredCartridge({ workId: steppedHover.workId }))
            }
          }

          if (isFullscreenIdle() && lastAnchors !== null && !syncCodeScale) {
            syncLaunchPortal(stage, domCache, lastAnchors, liveSession, clock)

            return
          }

          if (peeling) {
            notePeel = args.reducedMotion ? 1 : Math.min(1, notePeel + dtSec / NotePeelDurationSec)

            if (notePeel >= 1) {
              peeling = false
              notePeel = 0
              noteLift = 0
              noteLiftVelocity = 0
              notePeelHover = false
              noteIndex = (noteIndex + 1) % PostitNoteCount
              Queue.offerUnsafe(queue, Rack3dGesture.AdvancedNote({ noteIndex }))
            }
          } else {
            stepNoteLift(notePeelHover ? 1 : 0, dtSec)
          }

          stepManualLift(ownerLift, hoveredManual === "owner-manual", dtSec, args.reducedMotion)
          stepManualLift(serviceLift, hoveredManual === "service-manual", dtSec, args.reducedMotion)
          const badgePoses = badgeMotion.step(args.activeBadge, args.reducedMotion, dtSec)
          const anchors = selectNotePage(renderer.render({ ...sceneStateOf(clock), badgePoses }, dtSec), noteIndex)
          lastAnchors = anchors

          const stepHidden =
            args.guideOpen ||
            liveSession !== null ||
            args.hoveredCartridge !== null ||
            args.activeBadge !== null ||
            badgePoses.some((pose) => pose.travel > 0)

          if (liveSession !== null && args.layoutMode === "portrait") {
            syncCrtStepOverlay(stage, domCache, anchors, true, true)
          } else {
            syncDomAnchors(
              stage,
              domCache,
              anchors,
              syncCodeScale,
              args.layoutMode === "portrait",
              args.guideOpen,
              args.guideStep,
              stepHidden
            )
          }

          syncLaunchPortal(stage, domCache, anchors, liveSession, clock)
          readout?.sample(frameStart)
        }

        const frameDue = createRackFramePacer()

        const drawFrame = (ts: number, touchMove = false) => {
          if (!frameDue(ts, renderer.isTouchNarrow, touchMove)) {
            return
          }

          const delta = lastFrameTs === null ? 16 : ts - lastFrameTs
          lastFrameTs = ts
          renderNow(lastClock + Math.min(Math.max(delta, 0), 40))
        }

        let inView = true

        const canAnimate = () =>
          !args.reducedMotion &&
          !isFullscreenIdle() &&
          !document.hidden &&
          (inView || liveSession !== null || args.activeBadge !== null)

        const onFrame = (ts: number) => {
          frameHandle = null

          if (!canAnimate()) {
            lastFrameTs = null

            return
          }

          frameHandle = requestAnimationFrame(onFrame)

          drawFrame(ts)
        }

        const ensureFrameLoop = () => {
          if (frameHandle === null && canAnimate()) {
            frameHandle = requestAnimationFrame(onFrame)
          }
        }

        const requestRender = () => {
          if (args.reducedMotion || isFullscreenIdle()) {
            renderNow(lastClock + 16)
          } else {
            ensureFrameLoop()
          }
        }

        triggerLiveReturn = (fromPopstate: boolean): void => {
          if (liveSession === null) {
            return
          }

          if (liveSession.phase === "zooming-out" || liveSession.phase === "ejecting") {
            return
          }

          if (globalThis.document !== undefined) {
            globalThis.document.title = GalleryDefaultTitle
          }

          const historyAction = planLiveCrtHistoryReturn({
            fromPopstate,
            pushedHistory: liveSession.pushedHistory,
            sessionWorkId: liveSession.workId,
            currentHistoryWorkId: readLiveCartridgeHistoryWorkId(),
            pathname: globalThis.location?.pathname ?? "/",
          })

          pendingReturnHistoryAction = historyAction
          liveSession = markLiveCrtHistoryPushed(liveSession, false)

          const returningWorkId = liveSession.workId
          const returningFrom = liveSession.phase
          const next = requestLiveCrtReturn(liveSession, lastClock)
          slotEntryPlayed = true

          if (next === null) {
            unmountLiveIframe()
            liveSession = null
            executeDeferredHistoryReturn()
            setLiveCrtDocumentLock(false)
            hoverState = createCartridgeHoverState()
            lastRawCartHit = null
            Queue.offerUnsafe(queue, Rack3dGesture.StartedCartridgeEject({ workId: returningWorkId }))
            playFoley("cartridge-eject", returningWorkId)
            Queue.offerUnsafe(queue, Rack3dGesture.ResetLaunch())
            renderer.resize()
            renderNow(lastClock, true)

            return
          }

          liveSession = next

          if (next.phase === "ejecting") {
            unmountLiveIframe()
            executeDeferredHistoryReturn()
            setLiveCrtDocumentLock(false)
            hoverState = createCartridgeHoverState()
            lastRawCartHit = null
            Queue.offerUnsafe(queue, Rack3dGesture.StartedCartridgeEject({ workId: next.workId }))
            playFoley(liveCrtFoleyCueOf(returningFrom, "ejecting") ?? "cartridge-eject", next.workId)
          }

          renderer.resize()
          renderNow(lastClock, true)
          ensureFrameLoop()
        }

        triggerFontRepaint = () => {
          if (stage.isConnected) {
            renderNow(lastClock)
            requestRender()
          }
        }

        const startNotePeel = (): void => {
          if (peeling) {
            return
          }

          notePeelHover = false
          Queue.offerUnsafe(queue, Rack3dGesture.PeeledNote())

          if (args.reducedMotion) {
            notePeel = 0
            noteLift = 0
            noteIndex = (noteIndex + 1) % PostitNoteCount
            Queue.offerUnsafe(queue, Rack3dGesture.AdvancedNote({ noteIndex }))
            renderNow(lastClock + 16)

            return
          }

          peeling = true
          notePeel = 0
          ensureFrameLoop()
        }

        const copyInstallCommand = (target: CopyTarget): void => {
          const command = target === "npm" ? NpmInstallCommand : CargoInstallCommand
          const clipboard = globalThis.navigator?.clipboard

          if (clipboard !== undefined) {
            runCopy(
              Effect.tryPromise({
                try: () => clipboard.writeText(command),
                catch: () => null,
              }).pipe(Effect.ignore)
            )
          }

          Queue.offerUnsafe(queue, Rack3dGesture.CopiedInstallCommand({ target }))
        }

        const activateNote = (event: MouseEvent): void => {
          if (!(event.target instanceof Element)) {
            return
          }

          if (event.target.closest("#crt-eject-btn") !== null) {
            event.preventDefault()
            invokeLiveReturn(false)

            return
          }

          const actionEl = event.target.closest("[data-note-action]")

          if (!(actionEl instanceof HTMLElement)) {
            return
          }

          const action = actionEl.dataset.noteAction

          if (action === "peel") {
            event.preventDefault()
            startNotePeel()

            return
          }

          if (action === "copy-npm" || action === "copy-cargo") {
            event.preventDefault()
            copyInstallCommand(action === "copy-npm" ? "npm" : "cargo")
          }
        }

        const flushKnob = () => {
          if (knobFlushHandle !== null) {
            cancelAnimationFrame(knobFlushHandle)
            knobFlushHandle = null
          }

          if (knobPending === null) {
            return
          }

          const pending = knobPending
          knobPending = null
          knobLastEmitMs = performance.now()
          Queue.offerUnsafe(
            queue,
            pending.id === "limit"
              ? Rack3dGesture.ChangedBudgetLimit({ value: pending.value })
              : Rack3dGesture.ChangedSamples({ value: pending.value })
          )
        }

        const pumpKnob = () => {
          knobFlushHandle = null

          if (knobPending === null) {
            return
          }

          if (performance.now() - knobLastEmitMs >= KnobEmitIntervalMs) {
            flushKnob()

            return
          }

          knobFlushHandle = requestAnimationFrame(pumpKnob)
        }

        const setKnobValue = (id: KnobId, value: number) => {
          if (knobPreview !== null && knobPreview.id === id && knobPreview.value === value) {
            return
          }

          knobPreview = { id, value }
          knobPreviewReleasedAt = null
          knobPending = { id, value }
          const wait = KnobEmitIntervalMs - (performance.now() - knobLastEmitMs)

          if (wait <= 0) {
            flushKnob()
          } else {
            knobFlushHandle ??= requestAnimationFrame(pumpKnob)
          }

          requestRender()
        }

        const releaseKnobPreview = () => {
          flushKnob()

          if (knobPreview !== null) {
            knobPreviewReleasedAt = performance.now()
          }
        }

        const visibilityChanged = () => {
          if (canAnimate()) {
            ensureFrameLoop()
          } else if (frameHandle !== null) {
            cancelAnimationFrame(frameHandle)
            frameHandle = null
            lastFrameTs = null
          }
        }

        const visibility =
          typeof IntersectionObserver === "undefined"
            ? null
            : new IntersectionObserver((entries) => {
                inView = entries.at(-1)?.isIntersecting ?? true
                visibilityChanged()
              })

        visibility?.observe(canvas)
        document.addEventListener("visibilitychange", visibilityChanged)

        renderer.resize()
        renderNow(0, true)
        ensureFrameLoop()

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            visibility?.disconnect()
            document.removeEventListener("visibilitychange", visibilityChanged)
            readout?.dispose()
            clearHistoryVerifyRaf()
            unmountLiveIframe()
            setLiveCrtDocumentLock(false)

            if (frameHandle !== null) {
              cancelAnimationFrame(frameHandle)
              frameHandle = null
            }

            if (knobFlushHandle !== null) {
              cancelAnimationFrame(knobFlushHandle)
              knobFlushHandle = null
            }
          })
        )

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const observer = new ResizeObserver((entries) => {
              const entry = entries.at(-1)

              if (entry !== undefined) {
                domCache.stageWidth = entry.contentRect.width || domCache.stageWidth
                domCache.stageHeight = entry.contentRect.height || domCache.stageHeight
              }

              renderer.resize()
              renderNow(lastClock, true)
            })

            observer.observe(stage)

            return observer
          }),
          (observer) =>
            Effect.sync(() => {
              observer.disconnect()
            })
        )

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const cardObserver = new ResizeObserver((entries) => {
              let changed = false

              for (const entry of entries) {
                if (entry.target instanceof HTMLElement) {
                  const [box] = entry.borderBoxSize
                  const w = box === undefined ? entry.contentRect.width : box.inlineSize
                  const h = box === undefined ? entry.contentRect.height : box.blockSize

                  if (w > 0 && h > 0) {
                    domCache.cardSizes.set(entry.target, { w, h })
                    changed = true
                  }
                }
              }

              if (changed && args.guideOpen) {
                renderNow(lastClock, false)
              }
            })

            domCache.guideCardObserver = cardObserver

            return cardObserver
          }),
          (cardObserver) =>
            Effect.sync(() => {
              cardObserver.disconnect()
              domCache.guideCardObserver = null
              domCache.observedGuideCard = null
            })
        )

        const toLocal = (event: PointerEvent | MouseEvent) => {
          const rect = canvas.getBoundingClientRect()

          return {
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
            w: Math.max(1, rect.width),
            h: Math.max(1, rect.height),
          }
        }

        const startJackDrag = (jackId: JackId, localX: number, localY: number): CableDrag3D | null => {
          const worldPos = renderer.dragWorldAt(localX, localY)

          if (worldPos === null) {
            return null
          }

          const layout = renderer.getLayout()

          if (isOutputJack(jackId)) {
            return {
              cableId: cableForOutput(jackId),
              from: jackId,
              worldPos,
              hoveredTarget: nearestCompatibleJack3D(jackId, worldPos, layout),
            }
          }

          const plugged = cableConnectedToInput(args.wiring, jackId)

          if (plugged === undefined) {
            return null
          }

          const from: OutputJackId = plugged === "orange" ? "code-out" : "cap-thru"

          return {
            cableId: plugged,
            from,
            worldPos,
            hoveredTarget: jackId,
          }
        }

        const startKnobDrag = (knobId: KnobId, localX: number, localY: number) => {
          const startValue = knobValueOf(knobId)
          const projected = lastAnchors?.knobCenters.get(knobId)
          const centerX = projected?.x ?? localX
          const centerY = projected?.y ?? localY

          activeKnob = startRadialKnobDrag({
            id: knobId,
            centerX,
            centerY,
            pointerX: localX,
            pointerY: localY,
            startValue,
          })
        }

        const capturePointer = (pointerId: number) => {
          activePointerId = pointerId

          try {
            stage.setPointerCapture(pointerId)
          } catch {
            activePointerId = pointerId
          }
        }

        const beginOrbit = (event: PointerEvent) => {
          const currentOrbit = renderer.getOrbitOffset()
          orbitDrag = {
            startX: event.clientX,
            startY: event.clientY,
            startYaw: currentOrbit.yaw,
            startPitch: currentOrbit.pitch,
          }
          capturePointer(event.pointerId)
        }

        const beginJackPress = (
          jackId: JackId,
          local: { readonly x: number; readonly y: number },
          event: PointerEvent
        ) => {
          event.preventDefault()
          downX = local.x
          downY = local.y
          downJack = jackId
          movedEnough = false
          drag = startJackDrag(jackId, local.x, local.y)

          if (drag !== null) {
            Queue.offerUnsafe(queue, Rack3dGesture.GrabbedPlug())
            stage.dataset.draggingCable = "true"
          }

          capturePointer(event.pointerId)
        }

        const beginKnobPress = (
          knobId: "limit" | "samples",
          local: { readonly x: number; readonly y: number },
          event: PointerEvent
        ) => {
          event.preventDefault()
          startKnobDrag(knobId, local.x, local.y)
          capturePointer(event.pointerId)
        }

        const dispatchButtonHitDown = (hit: ReturnType<typeof renderer.pick>): boolean => {
          if (hit.kind === "badge") {
            const button = cachedElement(stage, domCache, `badge-${hit.badge}`)
            button?.focus({ preventScroll: true })
            button?.click()

            return true
          }

          if (hit.kind === "audioToggle") {
            if (args.layoutMode === "portrait") {
              triggerButtonPulse("audio-toggle")
            }

            Queue.offerUnsafe(queue, Rack3dGesture.ToggledAudio())

            return true
          }

          if (hit.kind === "service-manual") {
            Queue.offerUnsafe(queue, Rack3dGesture.OpenedAlchemyChassis())

            return true
          }

          if (hit.kind === "owner-manual") {
            Queue.offerUnsafe(queue, Rack3dGesture.ToggledGuide())

            return true
          }

          if (hit.kind === "mobileCodeToggle") {
            triggerButtonPulse("mobile-code-toggle")
            Queue.offerUnsafe(queue, Rack3dGesture.ToggledMobileCode())

            return true
          }

          if (hit.kind === "mobileProgramCycle") {
            triggerButtonPulse("mobile-prog-cycle")
            Queue.offerUnsafe(queue, Rack3dGesture.CycledProgram())

            return true
          }

          if (hit.kind === "programTab") {
            triggerButtonPulse(`prog-${hit.programId}`)
            Queue.offerUnsafe(queue, Rack3dGesture.SelectedProgram({ programId: hit.programId }))

            return true
          }

          if (hit.kind === "resetPatch") {
            triggerButtonPulse("reset-patch")
            Queue.offerUnsafe(queue, Rack3dGesture.ResetDefaultPatch())

            return true
          }

          if (hit.kind === "reseedMc") {
            triggerButtonPulse("reseed-mc")
            Queue.offerUnsafe(queue, Rack3dGesture.ReseededMonteCarlo())

            return true
          }

          if (hit.kind === "rerollSingle") {
            triggerButtonPulse("reroll-single")
            Queue.offerUnsafe(queue, Rack3dGesture.RerolledSingleRun())

            return true
          }

          if (hit.kind === "traceScopeToggle") {
            triggerButtonPulse("trace-scope-toggle")
            Queue.offerUnsafe(queue, Rack3dGesture.ToggledTraceScope())

            return true
          }

          if (hit.kind === "branchMode") {
            triggerButtonPulse(`branch-${hit.mode}`)
            Queue.offerUnsafe(queue, Rack3dGesture.SelectedBranchMode({ mode: hit.mode }))

            return true
          }

          if (hit.kind === "singleBias") {
            const mappedBias: SingleBias = hit.bias === "low" ? "step" : "first"
            triggerButtonPulse(hit.bias === "low" ? "bias-low" : "bias-high")
            Queue.offerUnsafe(queue, Rack3dGesture.ToggledSingleBias({ bias: mappedBias }))

            return true
          }

          return false
        }

        const dispatchCanvasHitDown = (
          local: { readonly x: number; readonly y: number },
          event: PointerEvent
        ): void => {
          const hit = renderer.pick(local.x, local.y)

          if (hit.kind === "jack") {
            beginJackPress(hit.jackId, local, event)

            return
          }

          if (hit.kind === "knob") {
            beginKnobPress(hit.knobId, local, event)

            return
          }

          if (dispatchButtonHitDown(hit)) {
            return
          }

          if (hit.kind === "crt") {
            const traceId = renderer.pickCrtTrace(hit.u, hit.v, sceneStateOf(lastClock))
            const trace = traceId === null ? undefined : args.run?.result.traces.find((t) => t.id === traceId)
            Queue.offerUnsafe(queue, Rack3dGesture.SelectedTrace({ traceId, clipped: trace?.status === "clipped" }))

            return
          }

          if (hit.kind === "cartridge") {
            beginCartridgeLaunch(hit.workId)

            return
          }

          if (hit.kind === "chassis" && args.layoutMode === "landscape") {
            beginOrbit(event)
          }
        }

        const handleDomHitDown = (
          target: EventTarget | null,
          local: { readonly x: number; readonly y: number },
          event: PointerEvent
        ): boolean => {
          if (!(target instanceof Element)) {
            return false
          }

          const jackEl = target.closest("[data-jack]")

          if (jackEl instanceof HTMLElement && jackEl.dataset.jack !== undefined && isJackId(jackEl.dataset.jack)) {
            beginJackPress(jackEl.dataset.jack, local, event)

            return true
          }

          const knobEl = target.closest("[data-knob]")
          const rawKnob = knobEl instanceof HTMLElement ? knobEl.dataset.knob : undefined

          if (rawKnob === "limit" || rawKnob === "samples") {
            beginKnobPress(rawKnob, local, event)

            return true
          }

          const hitBtn = target.closest(".rack3d-hit-btn")

          if (hitBtn instanceof HTMLElement && hitBtn.id !== "") {
            heldButtonId = hitBtn.id
            triggerButtonPulse(hitBtn.id)
            requestRender()

            return true
          }

          return target.closest(".rack3d-hit, #postit-controls") !== null
        }

        const onPointerDown = (event: PointerEvent) => {
          if (liveSession !== null) {
            return
          }

          const local = toLocal(event)

          if (event.button === 2) {
            event.preventDefault()
            beginOrbit(event)

            return
          }

          if (event.button !== 0 || isOverlayTarget(event.target)) {
            return
          }

          if (args.chassisOpen) {
            const hit = renderer.pick(local.x, local.y)
            pressedPart = hit.kind === "pcb-part" ? hit.part : null
            beginOrbit(event)

            return
          }

          if (handleDomHitDown(event.target, local, event)) {
            return
          }

          dispatchCanvasHitDown(local, event)
        }

        const updateActiveKnobDrag = (localX: number, localY: number) => {
          if (activeKnob === null) {
            return
          }

          const isLimit = activeKnob.id === "limit"
          const limitSpec = programSpecs[args.programId]

          const bounds = isLimit
            ? { min: limitSpec.minLimit, max: limitSpec.maxLimit, step: 1 }
            : { min: MinSamples, max: MaxSamples, step: 4 }

          const stepped = stepRadialKnobDrag(activeKnob, localX, localY, bounds)
          activeKnob = stepped.next

          if (stepped.emittedValue !== null) {
            setKnobValue(activeKnob.id, stepped.emittedValue)
          }
        }

        const hoverManual = (id: ManualId | null) => {
          if (id === hoveredManual) {
            return
          }

          hoveredManual = id
          canvas.style.cursor = id === null ? "" : "pointer"

          if (id !== null) {
            playFoley("paper-hover", null)
          }

          requestRender()
        }

        const updateHoverPick = (local: { readonly x: number; readonly y: number }, target: EventTarget | null) => {
          if (liveSession !== null || args.guideOpen || (target instanceof Element && target.closest("#rtfm"))) {
            hoverManual(null)

            return
          }

          if (
            target instanceof Element &&
            (target.closest("#code-screen-3d") !== null ||
              target.closest("#crt-step-controls") !== null ||
              target.closest("#mobile-code-sheet") !== null ||
              target.closest("#guide-overlay") !== null ||
              target.closest("#postit-controls") !== null)
          ) {
            lastRawCartHit = null
            hoverManual(null)

            return
          }

          const hit = renderer.pick(local.x, local.y)
          hoverManual(hit.kind === "owner-manual" || hit.kind === "service-manual" ? hit.kind : null)

          if (hit.kind === "crt") {
            const traceId = renderer.pickCrtTrace(hit.u, hit.v, sceneStateOf(lastClock))

            if (traceId !== args.hoveredTraceId) {
              Queue.offerUnsafe(queue, Rack3dGesture.HoveredTrace({ traceId }))
            }
          } else if (args.hoveredTraceId !== null) {
            Queue.offerUnsafe(queue, Rack3dGesture.HoveredTrace({ traceId: null }))
          }

          const nextCartHit = hit.kind === "cartridge" ? hit.workId : null
          lastRawCartHit = nextCartHit
          const steppedHover = stepCartridgeHover(hoverState, nextCartHit, lastClock)
          hoverState = steppedHover.next

          if (steppedHover.changed) {
            prefetchWorkPath(steppedHover.workId)
            Queue.offerUnsafe(queue, Rack3dGesture.HoveredCartridge({ workId: steppedHover.workId }))
          }
        }

        const drawCableMove = (event: PointerEvent) => {
          if (event.pointerType === "touch" && renderer.isTouchNarrow && !args.reducedMotion) {
            drawFrame(performance.now(), true)
          } else {
            requestRender()
          }
        }

        const updatePeelHover = (event: PointerEvent) => {
          const hoveringPeel =
            !peeling &&
            !args.guideOpen &&
            liveSession === null &&
            event.target instanceof Element &&
            event.target.closest("#postit-peel") !== null

          if (hoveringPeel !== notePeelHover) {
            notePeelHover = hoveringPeel

            if (hoveringPeel) {
              playFoley("paper-hover", null)
            }

            requestRender()
          }
        }

        const onPointerMove = (event: PointerEvent) => {
          badgeMotion.point(event)

          if (args.activeBadge !== null) {
            return
          }

          const local = toLocal(event)

          if (args.chassisOpen && orbitDrag === null) {
            canvas.style.cursor = renderer.pick(local.x, local.y).kind === "pcb-part" ? "pointer" : "grab"

            return
          }

          if (!args.chassisOpen && shouldApplyRackParallax(event.pointerType)) {
            renderer.setPointerParallax((local.x / local.w) * 2 - 1, (local.y / local.h) * 2 - 1)
          }

          updatePeelHover(event)

          const samePointer = activePointerId === null || event.pointerId === activePointerId

          if (orbitDrag !== null && samePointer) {
            if (Math.hypot(event.clientX - orbitDrag.startX, event.clientY - orbitDrag.startY) > 6) {
              pressedPart = null
            }

            const dx = (event.clientX - orbitDrag.startX) / local.w
            const dy = (event.clientY - orbitDrag.startY) / local.h
            renderer.setOrbitOffset(orbitDrag.startYaw + dx * 0.65, orbitDrag.startPitch + dy * 0.45)
            requestRender()

            return
          }

          if (activeKnob !== null && samePointer) {
            updateActiveKnobDrag(local.x, local.y)

            return
          }

          if (drag !== null && samePointer) {
            if (Math.hypot(local.x - downX, local.y - downY) > 7) {
              movedEnough = true
            }

            const worldPos = renderer.dragWorldAt(local.x, local.y)

            if (worldPos !== null) {
              drag = {
                ...drag,
                worldPos,
                hoveredTarget: nearestCompatibleJack3D(drag.from, worldPos, renderer.getLayout()),
              }
              drawCableMove(event)
            }

            return
          }

          updateHoverPick(local, event.target)
        }

        const releasePart = (event: PointerEvent, cancelled: boolean) => {
          if (pressedPart && !cancelled && args.chassisOpen) {
            const local = toLocal(event)
            const hit = renderer.pick(local.x, local.y)

            if (hit.kind === "pcb-part" && hit.part === pressedPart) {
              Queue.offerUnsafe(queue, Rack3dGesture.ActivatedPart({ part: pressedPart }))
            }
          }

          pressedPart = null
        }

        const finishPointer = (event: PointerEvent, cancelled: boolean) => {
          if (heldButtonId !== null) {
            heldButtonId = null
            requestRender()
          }

          if (activePointerId !== null && event.pointerId !== activePointerId) {
            return
          }

          if (activePointerId !== null) {
            try {
              if (stage.hasPointerCapture(activePointerId)) {
                stage.releasePointerCapture(activePointerId)
              }
            } catch {
              activePointerId = null
            }
          }

          releasePart(event, cancelled)

          const finishedDrag = drag
          const pressedJack = downJack
          const wasDrag = movedEnough

          if (activeKnob !== null) {
            releaseKnobPreview()
          }

          drag = null
          activeKnob = null
          orbitDrag = null
          activePointerId = null
          downJack = null
          movedEnough = false
          delete stage.dataset.draggingCable

          if (finishedDrag !== null && args.reducedMotion) {
            requestRender()
          }

          if (cancelled) {
            return
          }

          if (!wasDrag && pressedJack !== null) {
            Queue.offerUnsafe(queue, Rack3dGesture.ClickedJack({ jackId: pressedJack }))

            return
          }

          if (finishedDrag === null) {
            return
          }

          const local = toLocal(event)
          const worldPos = renderer.dragWorldAt(local.x, local.y)

          const dropTarget =
            worldPos === null ? null : nearestCompatibleJack3D(finishedDrag.from, worldPos, renderer.getLayout())

          if (dropTarget !== null) {
            Queue.offerUnsafe(queue, Rack3dGesture.Connected({ from: finishedDrag.from, to: dropTarget }))

            return
          }

          if (pressedJack !== null && isInputJack(pressedJack)) {
            Queue.offerUnsafe(queue, Rack3dGesture.Disconnected({ cableId: finishedDrag.cableId }))
          }
        }

        const onPointerUp = (event: PointerEvent) => {
          finishPointer(event, false)
        }

        const onPointerCancel = (event: PointerEvent) => {
          finishPointer(event, true)
        }

        const onPointerLeave = (event: PointerEvent) => {
          badgeMotion.leave()
          hoverManual(null)

          if (notePeelHover) {
            notePeelHover = false
            requestRender()
          }

          if (
            shouldApplyRackParallax(event.pointerType) &&
            drag === null &&
            activeKnob === null &&
            orbitDrag === null
          ) {
            renderer.setPointerParallax(0, 0)
          }

          lastRawCartHit = null

          if (args.hoveredTraceId !== null) {
            Queue.offerUnsafe(queue, Rack3dGesture.HoveredTrace({ traceId: null }))
          }
        }

        const onDoubleClick = (event: MouseEvent) => {
          const local = toLocal(event)
          const hit = renderer.pick(local.x, local.y)

          if (hit.kind === "chassis" || hit.kind === "none") {
            renderer.setOrbitOffset(0, 0)
            requestRender()
          }
        }

        const onWheel = (event: WheelEvent) => {
          const { target } = event
          const knobEl = target instanceof Element ? target.closest("[data-knob]") : null
          const rawKnob = knobEl instanceof HTMLElement ? knobEl.dataset.knob : undefined

          if (rawKnob !== "limit" && rawKnob !== "samples") {
            return
          }

          event.preventDefault()
          const dir = event.deltaY < 0 ? 1 : -1
          const current = knobValueOf(rawKnob)

          const next =
            rawKnob === "limit" ? clampBudgetLimitFor(args.programId, current + dir) : clampSamples(current + dir * 4)

          setKnobValue(rawKnob, next)
          releaseKnobPreview()
        }

        const onKeyDown = (event: KeyboardEvent) => {
          if (args.chassisOpen && event.key === "Escape") {
            Queue.offerUnsafe(queue, Rack3dGesture.ActivatedPart({ part: "door" }))

            return
          }

          if (event.key === "Escape" && liveSession !== null && !args.guideOpen && !args.mobileCodeOpen) {
            event.preventDefault()
            invokeLiveReturn(false)

            return
          }

          if (args.guideOpen) {
            if (event.key === "Escape") {
              Queue.offerUnsafe(queue, Rack3dGesture.ClosedGuide())

              return
            }

            if (event.key === "ArrowRight") {
              event.preventDefault()
              Queue.offerUnsafe(queue, Rack3dGesture.SteppedGuide({ delta: 1 }))

              return
            }

            if (event.key === "ArrowLeft") {
              event.preventDefault()
              Queue.offerUnsafe(queue, Rack3dGesture.SteppedGuide({ delta: -1 }))

              return
            }
          }

          if (event.key === "Escape" && args.mobileCodeOpen) {
            Queue.offerUnsafe(queue, Rack3dGesture.ClosedMobileCode())
          }
        }

        const onPopState = () => {
          if (pendingProgrammaticHistoryPop > 0) {
            pendingProgrammaticHistoryPop -= 1

            if (liveSession === null || liveSession.phase === "ejecting") {
              assertGalleryRootAndTitle()
            }

            return
          }

          if (liveSession !== null) {
            const path = globalThis.location?.pathname ?? "/"

            if (path === "/" || path === "/index.html") {
              invokeLiveReturn(true)
            }

            return
          }

          const forwardWorkId = readLiveCartridgeHistoryWorkId()

          if (forwardWorkId !== null) {
            beginCartridgeLaunch(forwardWorkId, true)
          }
        }

        const onPageShow = () => {
          if (args.chassisOpen) {
            return
          }

          pendingProgrammaticHistoryPop = 0
          pendingReturnHistoryAction = "none"
          clearHistoryVerifyRaf()
          unmountLiveIframe()
          setLiveCrtDocumentLock(false)
          assertGalleryRootAndTitle()
          liveSession = null
          hoverState = createCartridgeHoverState()
          lastRawCartHit = null

          if (lastAnchors !== null) {
            syncLaunchPortal(stage, domCache, lastAnchors, null, 0)
          }

          Queue.offerUnsafe(queue, Rack3dGesture.ResetLaunch())
        }

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            stage.addEventListener("click", activateNote)
            stage.addEventListener("pointerdown", onPointerDown)
            globalThis.addEventListener("pointermove", onPointerMove)
            globalThis.addEventListener("pointerup", onPointerUp)
            globalThis.addEventListener("pointercancel", onPointerCancel)
            stage.addEventListener("pointerleave", onPointerLeave)
            stage.addEventListener("contextmenu", preventContextMenu)
            stage.addEventListener("dblclick", onDoubleClick)
            stage.addEventListener("wheel", onWheel, { passive: false })
            globalThis.addEventListener("keydown", onKeyDown)
            globalThis.addEventListener("popstate", onPopState)
            globalThis.addEventListener("pageshow", onPageShow)
          }),
          () =>
            Effect.sync(() => {
              stage.removeEventListener("click", activateNote)
              stage.removeEventListener("pointerdown", onPointerDown)
              globalThis.removeEventListener("pointermove", onPointerMove)
              globalThis.removeEventListener("pointerup", onPointerUp)
              globalThis.removeEventListener("pointercancel", onPointerCancel)
              stage.removeEventListener("pointerleave", onPointerLeave)
              stage.removeEventListener("contextmenu", preventContextMenu)
              stage.removeEventListener("dblclick", onDoubleClick)
              stage.removeEventListener("wheel", onWheel)
              globalThis.removeEventListener("keydown", onKeyDown)
              globalThis.removeEventListener("popstate", onPopState)
              globalThis.removeEventListener("pageshow", onPageShow)
            })
        )

        const resetForLayoutChange = (): void => {
          domCache.elements.clear()
          domCache.boxes.clear()
          clearObservedGuideCard(domCache)

          domCache.stageWidth = stage.clientWidth || domCache.stageWidth
          domCache.stageHeight = stage.clientHeight || domCache.stageHeight
          renderer.resize()
          pendingCodeScale = true
          renderNow(lastClock, true)
          requestAnimationFrame(() => {
            domCache.elements.clear()
            domCache.boxes.clear()
            renderer.resize()
            renderNow(lastClock, true)
          })
        }

        const resetChassisGesture = (next: typeof initial) => {
          const open = next.chassisOpen

          if (args.layoutMode !== next.layoutMode || open || next.guideOpen || next.launchWorkId !== null) {
            hoverManual(null)
          }

          if (args.chassisOpen !== open) {
            pressedPart = null
            orbitDrag = null
            lastRawCartHit = null
            canvas.style.cursor = ""
            renderer.setPointerParallax(0, 0)
            renderer.setOrbitOffset(0, 0)
            pendingCodeScale = true
          }
        }

        yield* Stream.runForEach(changes, (update) =>
          Effect.sync(() => {
            const nextArgs = currentLayoutArgs(update)
            const layoutChanged = args.layoutMode !== nextArgs.layoutMode
            const guideChanged = args.guideOpen !== nextArgs.guideOpen || args.guideStep !== nextArgs.guideStep
            const copyChanged = args.copiedTarget !== nextArgs.copiedTarget
            const stepOverlayChanged = stepOverlayArgsChanged(args, nextArgs)
            const deferredOverlayChanged = deferredOverlayArgsChanged(args, nextArgs)
            const runChanged = nextArgs.run !== null && nextArgs.run !== args.run

            if (args.programId !== nextArgs.programId || guideChanged) {
              clearObservedGuideCard(domCache)
              domCache.boxes.delete("guide-tour-card")
              domCache.boxes.delete("guide-spotlight-frame")
            }

            if (stepOverlayChanged) {
              domCache.elements.delete("crt-step-controls")
              domCache.boxes.delete("crt-step-controls")
            }

            resetChassisGesture(nextArgs)

            args = nextArgs

            if (runChanged && !nextArgs.reducedMotion) {
              execPulseFlip = !execPulseFlip
              pulseCodeScreens(stage, domCache, execPulseFlip ? "a" : "b")
            }

            if (nextArgs.launchSeq !== lastLaunchSeq) {
              lastLaunchSeq = nextArgs.launchSeq

              if (nextArgs.launchWorkId !== null) {
                beginCartridgeLaunch(nextArgs.launchWorkId)
              }
            }

            if (nextArgs.cartridgeRequestSeq !== lastCartridgeRequestSeq) {
              lastCartridgeRequestSeq = nextArgs.cartridgeRequestSeq

              if (nextArgs.cartridgeRequest !== null) {
                beginCartridgeLaunch(nextArgs.cartridgeRequest)
              }
            }

            if (layoutChanged) {
              resetForLayoutChange()
            }

            if (guideChanged) {
              pendingCodeScale = true
            }

            if (deferredOverlayChanged) {
              requestAnimationFrame(() => {
                renderNow(lastClock, false)
              })
            }

            if (copyChanged || deferredOverlayChanged || nextArgs.reducedMotion || frameHandle === null) {
              renderNow(lastClock, false)
            }

            ensureFrameLoop()
          })
        ).pipe(Effect.forkScoped)
      })
    )
)

export const Rack3dStagePropsSchema = Schema.Struct({
  chassisOpen: Schema.Boolean,
  pcbState: PcbStateSchema,
  layoutMode: LayoutModeSchema,
  programId: ProgramIdSchema,
  codeTab: CodeScreenTabSchema,
  hostStyle: HostStyleSchema,
  activeBadge: Schema.NullOr(BadgeSchema),
  guideOpen: Schema.Boolean,
  mobileCodeOpen: Schema.Boolean,
  copiedTarget: Schema.NullOr(CopyTargetSchema),
  wiring: PatchWiringSchema,
  budgetLimit: Schema.Int,
  samples: Schema.Int,
  branchMode: BranchModeSchema,
  singleBias: SingleBiasSchema,
  stepChoices: Schema.Array(Schema.Int),
  traceScope: Schema.Boolean,
  audioEnabled: Schema.Boolean,
  selectedOutput: Schema.NullOr(OutputJackIdSchema),
  hoveredCartridge: Schema.NullOr(WorkIdSchema),
  cartridgeRequest: Schema.NullOr(WorkIdSchema),
  cartridgeRequestSeq: Schema.Int,
  hoveredTraceId: Schema.NullOr(Schema.Int),
  selectedTraceId: Schema.NullOr(Schema.Int),
  failure: Schema.NullOr(Schema.String),
  run: Schema.NullOr(PatchRunSchema),
})

type Rack3dStageProps = typeof Rack3dStagePropsSchema.Type

const Rack3dStageModelSchema = Schema.Struct({
  reducedMotion: Schema.Boolean,
  launchWorkId: Schema.NullOr(WorkIdSchema),
  launchSeq: Schema.Int,
  guideStep: Schema.Int,
  guidePrevLimit: Schema.NullOr(Schema.Int),
  noteIndex: Schema.Int,
})

type Rack3dStageModel = typeof Rack3dStageModelSchema.Type

const Rack3dStageMessage = UiSchema.TaggedEnum({
  ChangedMotion: { reduce: Schema.Boolean },
  Gesture: { gesture: Rack3dGesture },
  ClickedTab: { programId: Schema.String },
  ClickedCycleProgram: {},
  ClickedCodeTab: { tab: CodeScreenTabSchema },
  ClickedHostStyle: { style: HostStyleSchema },
  ClickedBadge: { badge: BadgeSchema },
  ClickedAudio: {},
  ClickedServiceManual: {},
  ClickedGuide: {},
  DismissedGuide: {},
  SelectedGuideStep: { step: Schema.Int },
  SteppedGuide: { delta: Schema.Int },
  TourToggledMonteCarlo: {},
  TourToggledLimitCap: {},
  ClickedMobileCode: {},
  DismissedMobileCode: {},
  ClickedReset: {},
  ClickedReseed: {},
  ClickedRerollSingle: {},
  ClickedBranchMode: { mode: BranchModeSchema },
  ClickedBias: { bias: SingleBiasSchema },
  ClickedStepChoice: { choiceIndex: Schema.Int, expectedDepth: Schema.Int },
  ClickedStepRewind: {},
  ClickedStepRestart: {},
  ClickedTraceScope: {},
  KeyKnob: { knobId: Schema.Literals(["limit", "samples"]), value: Schema.Int },
  KeyJack: { jackId: Schema.String },
  HoverCart: { workId: Schema.NullOr(Schema.String) },
  ClickCart: { workId: WorkIdSchema, href: Schema.String },
})

type Rack3dStageMessageType = typeof Rack3dStageMessage.Type

export const Rack3dStageEvents = UiSchema.TaggedEnum({
  ActivatedPart: { part: PcbPartSchema },
  GrabbedPlug: {},
  Connected: { from: OutputJackIdSchema, to: InputJackIdSchema },
  Disconnected: { cableId: CableIdSchema },
  ClickedJack: { jackId: JackIdSchema },
  ChangedBudgetLimit: { value: Schema.Int },
  ChangedSamples: { value: Schema.Int },
  ToggledAudio: {},
  OpenedAlchemyChassis: {},
  ToggledGuide: {},
  ClosedGuide: {},
  ToggledMobileCode: {},
  ClosedMobileCode: {},
  SelectedProgram: { programId: ProgramIdSchema },
  CycledProgram: {},
  SelectedCodeTab: { tab: CodeScreenTabSchema },
  SelectedHostStyle: { style: HostStyleSchema },
  OpenedBadge: { badge: BadgeSchema },
  ResetDefaultPatch: {},
  ReseededMonteCarlo: {},
  RerolledSingleRun: {},
  SelectedBranchMode: { mode: BranchModeSchema },
  ToggledSingleBias: { bias: SingleBiasSchema },
  ChoseStep: { choiceIndex: Schema.Int, expectedDepth: Schema.Int },
  RewoundStep: {},
  RestartedStep: {},
  ToggledTraceScope: {},
  HoveredTrace: { traceId: Schema.NullOr(Schema.Int) },
  SelectedTrace: { traceId: Schema.NullOr(Schema.Int), clipped: Schema.Boolean },
  HoveredCartridge: { workId: Schema.NullOr(WorkIdSchema) },
  StartedCartridgeLaunch: { workId: WorkIdSchema },
  StartedCartridgeEject: { workId: WorkIdSchema },
  CompletedCartridgeLaunch: { href: Schema.String },
  ClickedCartridge: { href: Schema.String },
  PeeledNote: {},
  PlayedFoley: { cue: FoleyCueSchema, workId: Schema.NullOr(WorkIdSchema) },
  CopiedInstallCommand: { target: CopyTargetSchema },
  ClearedCopyFeedback: {},
})

const ariaBool = (flag: boolean): "true" | "false" => (flag ? "true" : "false")

type TapTone = "cyan" | "cyan-dim" | "orange" | "orange-dim"

interface LineTapPresentation {
  readonly lineClass: string | null
  readonly ledTone: TapTone | null
  readonly tagText: string | null
  readonly tagTone: TapTone | null
}

type TokenGroup =
  | { readonly kind: "single"; readonly token: CodeToken }
  | { readonly kind: "tap"; readonly id: string; readonly tap: SignalTapKind; readonly tokens: readonly CodeToken[] }

const primaryTapTag = (codeTab: CodeScreenTab, flags: ActiveCodeFlags): string | null => {
  if (codeTab === "branch") {
    return flags.aStar ? "← A*" : "← BRANCH"
  }

  if (codeTab === "mc") {
    return "← MONTE"
  }

  if (codeTab === "single") {
    return "← SINGLE"
  }

  if (flags.branchActive) {
    return flags.aStar ? "← A*" : "← BRANCH"
  }

  if (flags.mcActive) {
    return "← MONTE"
  }

  if (flags.singleActive) {
    return "← SINGLE"
  }

  return null
}

const isPrimaryTapLive = (codeTab: CodeScreenTab, flags: ActiveCodeFlags): boolean => {
  if (codeTab === "branch") {
    return flags.branchActive
  }

  if (codeTab === "mc") {
    return flags.mcActive
  }

  if (codeTab === "single") {
    return flags.singleActive
  }

  return flags.isPatched
}

const lineTapPresentation = (
  role: HighlightedLine["role"],
  codeTab: CodeScreenTab,
  flags: ActiveCodeFlags
): LineTapPresentation => {
  if (role === "pick") {
    const live = isPrimaryTapLive(codeTab, flags)
    const tagText = primaryTapTag(codeTab, flags)

    return {
      lineClass: live ? "is-tap-primary" : "is-tap-primary-dim",
      ledTone: live ? "cyan" : "cyan-dim",
      tagText,
      tagTone: live ? "cyan" : "cyan-dim",
    }
  }

  if (role === "post") {
    return {
      lineClass: flags.capActive ? "is-tap-middleware" : "is-tap-middleware-dim",
      ledTone: flags.capActive ? "orange" : "orange-dim",
      tagText: "← CAP",
      tagTone: flags.capActive ? "orange" : "orange-dim",
    }
  }

  return { lineClass: null, ledTone: null, tagText: null, tagTone: null }
}

const groupLineTokens = (tokens: readonly CodeToken[]): readonly TokenGroup[] => {
  const groups: TokenGroup[] = []
  let index = 0

  while (index < tokens.length) {
    const token = tokens[index]

    if (token === undefined) {
      break
    }

    if (token.tap === undefined) {
      groups.push({ kind: "single", token })
      index += 1
      continue
    }

    const { tap } = token
    const run: CodeToken[] = [token]
    index += 1

    while (index < tokens.length) {
      const next = tokens[index]

      if (next === undefined || next.tap !== tap) {
        break
      }

      run.push(next)
      index += 1
    }

    groups.push({ kind: "tap", id: `tap-${token.id}`, tap, tokens: run })
  }

  return groups
}

const tapChipClass = (tap: SignalTapKind, primaryLive: boolean, capActive: boolean): string => {
  if (tap === "primary") {
    return primaryLive ? "is-chip-primary" : "is-chip-primary-dim"
  }

  return capActive ? "is-chip-middleware" : "is-chip-middleware-dim"
}

const isPlainClick = (click: Html.PointerPayload): boolean =>
  click.button === 0 && !click.shift && !click.ctrl && !click.alt && !click.meta

const knobKeyNext = (key: string, value: number, min: number, max: number, step: number): number | undefined => {
  if (key === "ArrowUp" || key === "ArrowRight") {
    return Math.min(max, value + step)
  }

  if (key === "ArrowDown" || key === "ArrowLeft") {
    return Math.max(min, value - step)
  }

  if (key === "PageUp") {
    return Math.min(max, value + step * 5)
  }

  if (key === "PageDown") {
    return Math.max(min, value - step * 5)
  }

  if (key === "Home") {
    return min
  }

  if (key === "End") {
    return max
  }

  return undefined
}

const telemetryTextOf = (
  wiring: PatchWiring,
  run: PatchRun | null,
  hoveredTraceId: number | null,
  selectedTraceId: number | null,
  hoveredCartridge: string | null
): string => {
  if (hoveredCartridge !== null && isWorkId(hoveredCartridge)) {
    const work = workById(hoveredCartridge)

    if (work !== undefined) {
      return `${work.label} · ${work.category} — ${work.preview}`
    }
  }

  const resolved = resolvePatch(wiring)

  if (resolved.status !== "patched") {
    return resolved.reason
  }

  if (run === null) {
    return "Running ForkScript VM…"
  }

  const focusId = hoveredTraceId ?? selectedTraceId
  const focused = focusId === null ? undefined : run.result.traces.find((t) => t.id === focusId)
  const spec = programSpecs[run.request.programId]

  if (focused !== undefined) {
    return `${formatTracePath(focused.log)} · ${spec.metricLabel}: ${formatBudgetValue(run.request.programId, focused.balance)}`
  }

  if (run.request.handler === "branchAll") {
    const mode = isAStar(run.request) ? "A* SEARCH" : "BRANCH ALL"

    return `${mode} · ${searchCounts(run)} · ${run.result.clippedCount} CLIPPED`
  }

  return `Hover trace to inspect state · ${run.result.forks} forks · ${Math.max(1, Math.round(run.elapsedMs))}ms`
}

type CodeDotTone = "live" | "orange" | "cyan" | "gold" | "silver" | "standby"

type CodePipTone = "live" | "orange" | "cyan" | "gold" | "silver" | "muted"

interface ActiveCodeFlags {
  readonly isPatched: boolean
  readonly capActive: boolean
  readonly branchActive: boolean
  readonly aStar: boolean
  readonly mcActive: boolean
  readonly singleActive: boolean
}

interface CodeTabMeta {
  readonly label: string
  readonly dotTone: CodeDotTone
  readonly isActiveChannel: boolean
  readonly headerPrefix: string
  readonly headerSignature: string
  readonly headerRight: string
  readonly headerRightTone: CodePipTone
}

const handlerTabMeta = (
  label: string,
  headerPrefix: string,
  headerSignature: string,
  active: boolean,
  activeTone: "orange" | "cyan" | "gold" | "silver",
  inactiveLabel: string
): CodeTabMeta => ({
  label,
  dotTone: active ? activeTone : "standby",
  isActiveChannel: active,
  headerPrefix,
  headerSignature,
  headerRight: active ? "ACTIVE" : inactiveLabel,
  headerRightTone: active ? activeTone : "muted",
})

const singleBiasHeaderText = (bias: Rack3dStageProps["singleBias"], stepDepth: number): string => {
  const mode = uiSingleModeOf(bias)

  if (mode === "step") {
    return stepDepth > 0 ? `singleStep(${stepDepth})` : "singleStep()"
  }

  return mode === "random" ? 'singleRun("random")' : 'singleRun("first")'
}

const liveExecutionBadge = (programId: ProgramId, count: number): string => {
  if (count <= 0) {
    return "LIVE"
  }

  if (programId === "race") {
    return `LIVE · ${count} ${count === 1 ? "SCHEDULE" : "SCHEDULES"}`
  }

  if (programId === "odds") {
    return `LIVE · ${count} ${count === 1 ? "ROLLOUT" : "ROLLOUTS"}`
  }

  if (programId === "color") {
    return `LIVE · ${count} ${count === 1 ? "TRACE" : "TRACES"}`
  }

  return `LIVE · ${count} ${count === 1 ? "FORK" : "FORKS"}`
}

const executionBadge = (props: Rack3dStageProps, isPatched: boolean): string => {
  if (!isPatched) {
    return "STANDBY"
  }

  if (props.run !== null && isAStar(props.run.request)) {
    return `A* · ${props.run.result.forks} FORKS`
  }

  return liveExecutionBadge(props.programId, props.run?.result.traces.length ?? 0)
}

const codeRunBadge = (props: Rack3dStageProps, flags: ActiveCodeFlags): string => {
  if (flags.branchActive && props.run !== null && props.run.request.handler === "branchAll") {
    const { expansions } = props.run.result
    const mode = isAStar(props.run.request) ? "A*" : "ALL"

    return `${mode} · ${expansionLabel(expansions)}`
  }

  return executionBadge(props, flags.isPatched)
}

const codeTabMeta = (tab: CodeScreenTab, props: Rack3dStageProps, flags: ActiveCodeFlags): CodeTabMeta => {
  const spec = programSpecs[props.programId]
  const limitFmt = formatBudgetValue(props.programId, props.budgetLimit)

  if (tab === "code") {
    return {
      label: "CODE",
      dotTone: flags.isPatched ? "live" : "standby",
      isActiveChannel: flags.isPatched,
      headerPrefix: "EFFECT",
      headerSignature: `${spec.effectName} (${spec.fnName})`,
      headerRight: codeRunBadge(props, flags),
      headerRightTone: flags.isPatched ? "live" : "muted",
    }
  }

  if (tab === "cap") {
    return handlerTabMeta("CAP", "CAP", `budgetCap(${limitFmt})`, flags.capActive, "orange", "BYPASSED")
  }

  if (tab === "branch") {
    return handlerTabMeta(
      flags.aStar ? "A*" : "BRANCH",
      "HANDLER",
      flags.aStar ? `aStar · ${spec.effectName}.${spec.forkMethod}` : `${spec.effectName}.${spec.forkMethod}`,
      flags.branchActive,
      "cyan",
      "STANDBY"
    )
  }

  if (tab === "mc") {
    return handlerTabMeta("MONTE", "HANDLER", `monteCarlo(${props.samples})`, flags.mcActive, "gold", "STANDBY")
  }

  if (tab === "host") {
    return handlerTabMeta("HOST", "HOST", spec.fnName, props.codeTab === "host", "cyan", "STANDBY")
  }

  const singleSig = singleBiasHeaderText(props.singleBias, props.stepChoices.length)

  return handlerTabMeta("SINGLE", "HANDLER", singleSig, flags.singleActive, "silver", "STANDBY")
}

const lineColumnWidth = (line: HighlightedLine): number => {
  let total = 0

  for (const token of line.tokens) {
    total += token.text.length
  }

  return total + (line.role === "pick" || line.role === "post" ? 10 : 0)
}

const codeDensityOf = (lines: readonly HighlightedLine[]): "airy" | "comfortable" | "standard" => {
  let maxCols = 0

  for (const line of lines) {
    const cols = lineColumnWidth(line)

    if (cols > maxCols) {
      maxCols = cols
    }
  }

  if (lines.length >= 29 || maxCols > 62) {
    return "standard"
  }

  if (lines.length >= 26 || maxCols > 54) {
    return "comfortable"
  }

  return "airy"
}

const renderCodeScreenBody = (h: Html.H<Rack3dStageMessageType>, props: Rack3dStageProps, idPrefix: string) => {
  const resolved = resolvePatch(props.wiring)
  const isPatched = resolved.status === "patched"
  const capActive = isPatched && resolved.middleware === "budgetCap"
  const branchActive = isPatched && resolved.handler === "branchAll"
  const mcActive = isPatched && resolved.handler === "monteCarlo"
  const singleActive = isPatched && resolved.handler === "singleRun"
  const traceCount = props.run?.result.traces.length ?? 0
  const aStar = props.branchMode === "astar"
  const flags: ActiveCodeFlags = { isPatched, capActive, branchActive, aStar, mcActive, singleActive }
  const primaryLive = isPrimaryTapLive(props.codeTab, flags)

  const activeSource = Match.value(props.codeTab).pipe(
    Match.when("code", () => programSources[props.programId]),
    Match.when("host", () => formatHostSnippet({ ...props, stepDepth: props.stepChoices.length })),
    Match.orElse((tab) =>
      formatHandlerSnippet(tab, handlerSources[tab === "branch" && aStar ? "aStar" : tab], {
        programId: props.programId,
        budgetLimit: props.budgetLimit,
        samples: props.samples,
        branchMode: props.branchMode,
        singleBias: props.singleBias,
        stepDepth: props.stepChoices.length,
        capActive,
        traceScope: props.traceScope,
        activeHandler: isPatched ? resolved.handler : null,
        wiringStatus: resolved.status,
      })
    )
  )

  const lines = highlightTypeScript(activeSource)
  const meta = codeTabMeta(props.codeTab, props, flags)
  const density = codeDensityOf(lines)
  const isScrollable = idPrefix !== "" && props.codeTab !== "host" && lines.length > 21

  return [
    h.span.class("code-lcd-sweep").attr("aria-hidden", "true"),
    h.div
      .class("code-tab-strip")
      .attrs({ role: "tablist", "aria-label": "Program, effect handlers and host code" })
      .children(
        codeScreenTabs.map((tab) => {
          const item = codeTabMeta(tab, props, flags)
          const selected = props.codeTab === tab

          return h.button
            .key(`${idPrefix}-tab-${tab}`)
            .class("code-tab-btn", selected && "is-selected", item.isActiveChannel && "is-channel-live")
            .attrs({
              type: "button",
              role: "tab",
              id: `${idPrefix}code-tab-${tab}`,
              "data-code-tab": tab,
              "data-channel": tab,
              "aria-selected": ariaBool(selected),
            })
            .on("click", Rack3dStageMessage.ClickedCodeTab({ tab }))
            .children(
              h.span.class("code-tab-dot", `is-${item.dotTone}`).attr("aria-hidden", "true"),
              h.span.class("code-tab-label").children(item.label)
            )
        })
      ),
    h.div
      .class("code-status-row")
      .attrs({ "data-channel": props.codeTab })
      .children(
        h.span
          .class("code-effect-tag")
          .children(
            h.span.class("code-effect-prefix").children(meta.headerPrefix),
            h.span.class("code-effect-sep").attr("aria-hidden", "true").children("·"),
            h.span.class("code-effect-sig").children(meta.headerSignature)
          ),
        props.codeTab === "host"
          ? h.div
              .class("host-switch")
              .attrs({ role: "group", "aria-label": "Host implementation" })
              .children(
                hostStyles.map((style) =>
                  h.button
                    .key(style)
                    .attrs({
                      type: "button",
                      id: `${idPrefix}host-${style}`,
                      "aria-pressed": ariaBool(props.hostStyle === style),
                    })
                    .on("click", Rack3dStageMessage.ClickedHostStyle({ style }))
                    .children(style === "effect" ? "EFFECT v4" : "PLAIN TS")
                )
              )
          : h.span
              .class("code-setup-pip", `is-tone-${meta.headerRightTone}`)
              .attrs({ "data-trace-count": String(traceCount) })
              .children(meta.headerRight)
      ),
    h.pre
      .class("code-pre")
      .attrs({
        id: `${idPrefix}code-view`,
        tabindex: "0",
        "data-density": density,
        "data-scrollable": isScrollable ? "true" : "false",
      })
      .children(
        h.code.class("code-lines").children(
          lines.map((line) => {
            const tap = lineTapPresentation(line.role, props.codeTab, flags)
            const isBlank = line.tokens.length === 0
            const groups = groupLineTokens(line.tokens)

            return h.span
              .key(`${idPrefix}-ln-${props.programId}-${props.codeTab}-${line.lineNo}`)
              .class("code-line", tap.lineClass, isBlank && "is-blank")
              .attrs({ "data-line": String(line.lineNo), "data-role": line.role })
              .children(
                h.span
                  .class("code-gutter")
                  .attr("aria-hidden", "true")
                  .children(
                    h.span.class("code-tap-led", tap.ledTone !== null && `is-led-${tap.ledTone}`),
                    h.span.class("code-num").children(String(line.lineNo).padStart(2, "0"))
                  ),
                h.span.class("code-body").children(
                  groups.map((group) =>
                    group.kind === "single"
                      ? h.span.key(group.token.id).class(`tok-${group.token.kind}`).children(group.token.text)
                      : h.span
                          .key(group.id)
                          .class("code-tap-chip", tapChipClass(group.tap, primaryLive, capActive))
                          .children(
                            group.tokens.map((tok) => h.span.key(tok.id).class(`tok-${tok.kind}`).children(tok.text))
                          )
                  )
                ),
                tap.tagText !== null && tap.tagTone !== null
                  ? h.span
                      .class("code-tap-tag", `is-tag-${tap.tagTone}`)
                      .attr("aria-hidden", "true")
                      .children(tap.tagText)
                  : null
              )
          })
        )
      ),
    isScrollable ? h.div.class("code-scroll-fade").attr("aria-hidden", "true") : null,
  ]
}

const TourBoostLimits: Readonly<Record<ProgramId, number>> = {
  maze: 65,
  race: 50,
  odds: 16,
  color: 26,
}

interface TourStepMeta {
  readonly indexLabel: string
  readonly figLabel: string
  readonly section: string
  readonly title: string
  readonly body: string
}

const tourStepMeta = (step: number, props: Rack3dStageProps): TourStepMeta => {
  const spec = programSpecs[props.programId]
  const isPortrait = props.layoutMode === "portrait"

  if (step === 0) {
    return {
      indexLabel: "01 / 05",
      figLabel: "FIG. 01",
      section: "01 · OWNER'S MANUAL",
      title: "OWNER'S MANUAL",
      body: "",
    }
  }

  if (step === 1) {
    return {
      indexLabel: "02 / 05",
      figLabel: "FIG. 02",
      section: "02 · PLAIN CODE, ONE EFFECT",
      title: "Start with ordinary code.",
      body: isPortrait
        ? `Tap CODE / SRC above to read ${spec.fnName} — plain JS with no recursion, no manual cloning, no undo stack. Its tapped calls (${spec.effectName}.${spec.forkMethod}, ${spec.effectName}.${spec.recordMethod}) pause execution and ask the patched handler what to do next.`
        : `The function on the left (${spec.fnName}) is plain JS — no recursion, no manual cloning, no undo stack. The tapped calls (${spec.effectName}.${spec.forkMethod}, ${spec.effectName}.${spec.recordMethod}) pause execution and ask the patched handler what to do next.`,
    }
  }

  if (step === 2) {
    return {
      indexLabel: "03 / 05",
      figLabel: "FIG. 03",
      section: "03 · SWAP HANDLERS WITH A CABLE",
      title: "Hot-swap how it runs with a cable.",
      body: "ALL explores every path. A* resumes the most promising branch first and stops at the goal. Watch the fork count change. Replug into MONTE CARLO for samples or SINGLE RUN to step, pause, and rewind the same loop.",
    }
  }

  if (step === 3) {
    return {
      indexLabel: "04 / 05",
      figLabel: "FIG. 04",
      section: "04 · PRUNE MID-LOOP & TRACE",
      title: "Prune dead branches & trace.",
      body: isPortrait
        ? "The orange cable intercepts steps mid-loop and drops branches whenever budget falls below LIMIT, without adding a single if-check to your function. Tap TRACE below to toggle .use(trace()) live."
        : "The orange cable intercepts steps mid-loop and drops branches whenever budget falls below LIMIT, without adding a single if-check to your function. Flip TRACE to toggle .use(trace()) live.",
    }
  }

  return {
    indexLabel: "05 / 05",
    figLabel: "FIG. 05",
    section: "05 · 10 LIVE APPS & INSTALL",
    title: "Boot 10 full apps built on the same VM.",
    body: isPortrait
      ? "The 5×2 walnut rack below holds 10 full ForkScript apps — from model checking to probabilistic inference. Tap any cartridge to boot it, or scroll below for the MIT Specification Plate and install commands."
      : "The 2×5 walnut rack holds 10 full interactive ForkScript apps — model checker, tactics game, race fuzzer, probabilistic inference, deck solver, level gen, detective RPG, workflows, parser, and 50-scenario policy sim. Click any cartridge to load it into the top ROM bay, or use the sticky note below for npm/Cargo install and links.",
  }
}

const postitCopiedStatusText = (copiedTarget: CopyTarget | null): string => {
  if (copiedTarget === "npm") {
    return `Copied ${NpmInstallCommand}`
  }

  if (copiedTarget === "cargo") {
    return `Copied ${CargoInstallCommand}`
  }

  return ""
}

const noteHitControl = (
  h: Html.H<Rack3dStageMessageType>,
  zone: PostitHitZone,
  noteIndex: number,
  copiedTarget: CopyTarget | null
) => {
  if (zone.kind === "peel") {
    const nextPage = ((noteIndex + 1) % PostitNoteCount) + 1

    return h.button
      .key(`note-${noteIndex}-peel`)
      .class("postit-action", "is-peel")
      .attrs({
        type: "button",
        id: "postit-peel",
        "data-note-action": "peel",
        "aria-label": `Peel sticky note to page ${nextPage} of ${PostitNoteCount}`,
      })
      .children(postitActionLabel(zone))
  }

  if (zone.kind === "copy-npm" || zone.kind === "copy-cargo") {
    const target: CopyTarget = zone.kind === "copy-npm" ? "npm" : "cargo"
    const command = target === "npm" ? NpmInstallCommand : CargoInstallCommand
    const copied = copiedTarget === target
    const label = copied ? `Copied ${command}` : zone.label

    return h.button
      .key(`note-${noteIndex}-${zone.id}`)
      .class("postit-action", "is-copy", copied && "is-copied")
      .attrs({
        type: "button",
        id: `postit-${zone.id}`,
        "data-note-action": zone.kind,
        "data-copied": ariaBool(copied),
        "aria-label": label,
      })
      .children(postitActionLabel(zone))
  }

  const label = postitActionLabel(zone)

  return h.a
    .key(`note-${noteIndex}-${zone.id}`)
    .class("postit-action", "is-link")
    .attrs({
      id: `postit-${zone.id}`,
      "data-note-action": zone.id,
      "aria-label": label,
      href: zone.href ?? ForkScriptRepository,
      target: "_blank",
      rel: "noopener noreferrer",
    })
    .children(label)
}

const postitControls = (
  h: Html.H<Rack3dStageMessageType>,
  props: Rack3dStageProps,
  noteIndex: number,
  isPortrait: boolean
) => {
  if (isPortrait) {
    return null
  }

  const zones = getPostitHitZones(noteIndex)
  const statusText = postitCopiedStatusText(props.copiedTarget)

  return h.div
    .class("postit-controls")
    .attrs({
      id: "postit-controls",
      role: "group",
      "aria-label": `Workbench sticky note (${noteIndex + 1} of ${PostitNoteCount})`,
      "data-note-index": String(noteIndex),
      "data-note-page": `${noteIndex + 1}/${PostitNoteCount}`,
    })
    .children(
      h.span
        .class("sr-only")
        .attrs({ id: "postit-status", role: "status", "aria-live": "polite" })
        .children(statusText),
      ...zones.map((zone) => noteHitControl(h, zone, noteIndex, props.copiedTarget))
    )
}

interface StepDoneHeadline {
  readonly label: string
  readonly tone: "ok" | "warn" | "alert"
}

const stepDoneHeadline = (props: Rack3dStageProps): StepDoneHeadline => {
  const trace = props.run?.result.traces[0]

  if (trace === undefined) {
    return { label: "STEP COMPLETE", tone: "ok" }
  }

  if (trace.status === "clipped") {
    return {
      label: `PRUNED BY CAP · ${formatBudgetValue(props.programId, trace.balance)}`,
      tone: "alert",
    }
  }

  if (props.programId === "race") {
    return trace.balance < 0
      ? { label: `DOUBLE SPEND · ${formatBudgetValue("race", trace.balance)}`, tone: "alert" }
      : { label: `SAFE SCHEDULE · ${formatBudgetValue("race", trace.balance)}`, tone: "ok" }
  }

  if (props.programId === "maze") {
    return trace.log.at(-1) === "D4" && trace.balance > 0
      ? { label: `EXIT REACHED · ${trace.balance}⚡`, tone: "ok" }
      : { label: `DEAD END @ ${trace.log.at(-1) ?? "A1"}`, tone: "warn" }
  }

  if (props.programId === "color") {
    return trace.balance > 0
      ? { label: `VALID COLORING · ${trace.balance} pt`, tone: "ok" }
      : { label: "REGISTER CLASH · REWIND TO FIX", tone: "alert" }
  }

  return trace.balance > 0
    ? { label: `DRAGON SLAIN · ${trace.balance} HP`, tone: "ok" }
    : { label: "DRAGON SURVIVED · REWIND TO RE-ROLL", tone: "warn" }
}

const isStepRunCurrent = (props: Rack3dStageProps): boolean => {
  if (props.run === null) {
    return false
  }

  const req = props.run.request

  if (req.programId !== props.programId || req.handler !== "singleRun" || req.singleBias !== "step") {
    return false
  }

  const reqChoices = req.stepChoices ?? []

  return (
    reqChoices.length === props.stepChoices.length &&
    reqChoices.every((choice, idx) => choice === props.stepChoices[idx])
  )
}

interface StepControlsViewState {
  readonly runCurrent: boolean
  readonly pending: PendingStep | null
  readonly depth: number
  readonly statusTone: "ok" | "warn" | "alert"
  readonly headerText: string
}

const resolveStepControlsViewState = (props: Rack3dStageProps): StepControlsViewState => {
  const runCurrent = isStepRunCurrent(props)
  const rawPending: PendingStep | null = props.run?.result.pendingStep ?? null
  const depth = props.stepChoices.length
  const pending = runCurrent && rawPending !== null && rawPending.stepIndex === depth ? rawPending : null

  if (pending !== null) {
    return { runCurrent, pending, depth, statusTone: "warn", headerText: pending.prompt }
  }

  if (runCurrent) {
    const doneInfo = stepDoneHeadline(props)

    return { runCurrent, pending: null, depth, statusTone: doneInfo.tone, headerText: doneInfo.label }
  }

  return { runCurrent, pending: null, depth, statusTone: "ok", headerText: "RUNNING STEP…" }
}

const CrtStepControlsView = (h: Html.H<Rack3dStageMessageType>, props: Rack3dStageProps, isSingle: boolean) => {
  if (!isSingle || uiSingleModeOf(props.singleBias) !== "step") {
    return null
  }

  const { runCurrent, pending, depth, statusTone, headerText } = resolveStepControlsViewState(props)
  const isPaused = pending !== null

  return h.div
    .class("crt-step-controls", isPaused ? "is-paused" : "is-done", props.layoutMode === "portrait" && "is-portrait")
    .attrs({
      id: "crt-step-controls",
      role: "region",
      "aria-label": "Interactive continuation step controls",
      "data-step-state": isPaused ? "paused" : "done",
      "data-step-depth": String(depth),
    })
    .children(
      h.div.class("crt-step-header").children(
        h.div
          .class("crt-step-title-group")
          .children(
            h.span.class("crt-step-dot", `is-tone-${statusTone}`).attr("aria-hidden", "true"),
            h.span.class("crt-step-prompt").children(headerText)
          ),
        h.div.class("crt-step-nav").children(
          h.button
            .key("step-rewind")
            .class("crt-step-action", "is-rewind", depth > 0 && "is-ready")
            .attrs({
              type: "button",
              id: "step-rewind",
              "aria-label": "Rewind one continuation step",
            })
            .attr("disabled", depth === 0 ? "" : undefined)
            .on("click", Rack3dStageMessage.ClickedStepRewind())
            .children("↺ REWIND"),
          h.button
            .key("step-restart")
            .class("crt-step-action", "is-restart")
            .attrs({
              type: "button",
              id: "step-restart",
              "aria-label": "Restart from step 0",
            })
            .attr("disabled", depth === 0 ? "" : undefined)
            .on("click", Rack3dStageMessage.ClickedStepRestart())
            .children("↻ RESTART")
        )
      ),
      isPaused
        ? h.div.class("crt-step-choices", pending.choices.length >= 4 && "is-dense").children(
            pending.choices.map((choice, idx) =>
              h.button
                .key(`choice-${pending.stepIndex}-${choice.index}-${choice.label}`)
                .class("crt-step-choice", `is-tone-${choice.tone ?? "cyan"}`)
                .attrs({
                  type: "button",
                  id: `step-choice-${idx}`,
                  "data-step-choice": String(choice.index),
                })
                .on(
                  "click",
                  Rack3dStageMessage.ClickedStepChoice({ choiceIndex: choice.index, expectedDepth: pending.stepIndex })
                )
                .children(
                  h.span
                    .class("crt-step-choice-head")
                    .children(
                      h.span.class("crt-step-key").children(String(idx + 1)),
                      h.span.class("crt-step-label").children(choice.label)
                    ),
                  choice.detail === undefined ? null : h.span.class("crt-step-detail").children(choice.detail)
                )
            )
          )
        : h.div
            .class("crt-step-complete-bar")
            .children(
              h.span
                .class("crt-step-complete-note")
                .children(
                  runCurrent
                    ? "Continuation settled — hit ↺ REWIND to back up and branch another way"
                    : "Evaluating continuation step…"
                )
            )
    )
}

const ManualCoverRows: readonly {
  readonly num: string
  readonly heading: string
  readonly body: string
  readonly mobileBody?: string
  readonly link?: { readonly id: string; readonly href: string; readonly label: string }
}[] = [
  {
    num: "01 ·",
    heading: "FORKSCRIPT",
    body: "A JavaScript/TypeScript VM (in TS & Rust) where running code can pause mid-loop and fork into multiple isolated timelines.",
  },
  {
    num: "02 ·",
    heading: "ALGEBRAIC EFFECTS",
    body: "Like try / catch, except the handler can resume right where you paused — zero times to prune, once to step, or 10× in parallel with copy-on-write memory.",
  },
  {
    num: "03 ·",
    heading: "THIS PATCHBAY",
    body: "Plain JS runs on the left screen. Plugging cables below swaps handlers live without changing a single line of code.",
    mobileBody:
      "Tap CODE / SRC to read the plain JS loop. Plugging cables below swaps handlers live without changing a single line of code.",
  },
  {
    num: "04 ·",
    heading: "JS SUBSET & SANDBOX",
    body: "Runs a confined ES/TS interpreter with async/await, classes, generators, Map/Set, and Fx — no eval, Proxy, #private, fetch, fs, or timers unless injected by the host. ",
    link: {
      id: "guide-support-matrix-link",
      href: "https://github.com/sbking/forkscript/blob/main/interpreter-support.md",
      label: "Support matrix ↗",
    },
  },
]

const renderManualDiagramSvg = (h: Html.H<Rack3dStageMessageType>) =>
  h.svg
    .class("manual-diagram-svg")
    .attrs({
      viewBox: "0 0 284 188",
      role: "img",
      "aria-label": "Diagram showing code calling Fx.pick() branching into fork A, fork B, and prune",
    })
    .children(
      h.svgText
        .attrs({
          x: "10",
          y: "99",
          fill: "#16191e",
          "font-family": "IBM Plex Mono, ui-monospace, monospace",
          "font-size": "14.5",
          "font-weight": "600",
        })
        .children("code → Fx.pick()"),
      h.path.attrs({
        d: "M 164 94 H 176 V 34 H 196",
        fill: "none",
        stroke: "#d94e1f",
        "stroke-width": "1.9",
        "stroke-linecap": "square",
        "stroke-linejoin": "miter",
      }),
      h.path.attrs({
        d: "M 190 29.5 L 197 34 L 190 38.5",
        fill: "none",
        stroke: "#d94e1f",
        "stroke-width": "1.8",
        "stroke-linecap": "square",
        "stroke-linejoin": "miter",
      }),
      h.path.attrs({
        d: "M 164 94 H 196",
        fill: "none",
        stroke: "#d94e1f",
        "stroke-width": "1.9",
        "stroke-linecap": "square",
      }),
      h.path.attrs({
        d: "M 190 89.5 L 197 94 L 190 98.5",
        fill: "none",
        stroke: "#d94e1f",
        "stroke-width": "1.8",
        "stroke-linecap": "square",
        "stroke-linejoin": "miter",
      }),
      h.path.attrs({
        d: "M 176 94 V 154 H 196",
        fill: "none",
        stroke: "#1f737a",
        "stroke-width": "1.9",
        "stroke-linecap": "square",
        "stroke-linejoin": "miter",
      }),
      h.path.attrs({
        d: "M 190 149.5 L 197 154 L 190 158.5",
        fill: "none",
        stroke: "#1f737a",
        "stroke-width": "1.8",
        "stroke-linecap": "square",
        "stroke-linejoin": "miter",
      }),
      h.line.attrs({ x1: "204", y1: "19", x2: "268", y2: "19", stroke: "#d94e1f", "stroke-width": "1.6" }),
      h.line.attrs({ x1: "204", y1: "49", x2: "268", y2: "49", stroke: "#d94e1f", "stroke-width": "1.6" }),
      h.svgText
        .attrs({
          x: "236",
          y: "39",
          "text-anchor": "middle",
          fill: "#16191e",
          "font-family": "IBM Plex Mono, ui-monospace, monospace",
          "font-size": "14",
          "font-weight": "600",
        })
        .children("fork A"),
      h.line.attrs({ x1: "204", y1: "79", x2: "268", y2: "79", stroke: "#d94e1f", "stroke-width": "1.6" }),
      h.line.attrs({ x1: "204", y1: "109", x2: "268", y2: "109", stroke: "#d94e1f", "stroke-width": "1.6" }),
      h.svgText
        .attrs({
          x: "236",
          y: "99",
          "text-anchor": "middle",
          fill: "#16191e",
          "font-family": "IBM Plex Mono, ui-monospace, monospace",
          "font-size": "14",
          "font-weight": "600",
        })
        .children("fork B"),
      h.line.attrs({ x1: "204", y1: "139", x2: "268", y2: "139", stroke: "#1f737a", "stroke-width": "1.6" }),
      h.line.attrs({ x1: "204", y1: "169", x2: "268", y2: "169", stroke: "#1f737a", "stroke-width": "1.6" }),
      h.svgText
        .attrs({
          x: "236",
          y: "159",
          "text-anchor": "middle",
          fill: "#16191e",
          "font-family": "IBM Plex Mono, ui-monospace, monospace",
          "font-size": "14",
          "font-weight": "600",
        })
        .children("prune")
    )

const guideCloseLabel = (isPortrait: boolean): string => (isPortrait ? "[ CLOSE ]" : "[ ESC ]")

const guideOverlayClasses = (isPortrait: boolean, isCover: boolean, step: number): (string | false)[] => [
  "guide-overlay",
  isPortrait && "is-portrait",
  isCover && "is-cover-step",
  step >= 2 && "is-top-dock",
  step === 4 && "is-tray-step",
]

const manualCoverRowBody = (
  row: { readonly body: string; readonly mobileBody?: string },
  isPortrait: boolean
): string => (isPortrait && row.mobileBody !== undefined ? row.mobileBody : row.body)

const GuideOverlayView = (h: Html.H<Rack3dStageMessageType>, props: Rack3dStageProps, model: Rack3dStageModel) => {
  if (!props.guideOpen) {
    return null
  }

  const step = Math.max(0, Math.min(TourStepCount - 1, model.guideStep))
  const meta = tourStepMeta(step, props)
  const resolved = resolvePatch(props.wiring)
  const isMonteCarlo = resolved.status === "patched" && resolved.handler === "monteCarlo"
  const boostLimit = TourBoostLimits[props.programId]
  const limitBoosted = model.guidePrevLimit !== null && props.budgetLimit === boostLimit
  const isPortrait = props.layoutMode === "portrait"
  const isCover = step === 0

  const step3Action =
    step === 2
      ? h.div.class("guide-tour-actions").children(
          h.button
            .class("guide-tour-cta", isMonteCarlo && "is-active")
            .attrs({ type: "button", id: "guide-action-mc" })
            .on("click", Rack3dStageMessage.TourToggledMonteCarlo())
            .children(
              h.span.class("guide-cta-dot").attr("aria-hidden", "true"),
              isMonteCarlo ? "REPLUG BACK TO BRANCH ALL ↺" : "TRY REPLUGGING TO MONTE CARLO →"
            )
        )
      : null

  const step4Action =
    step === 3
      ? h.div.class("guide-tour-actions").children(
          h.button
            .class("guide-tour-cta", "is-orange", limitBoosted && "is-active")
            .attrs({ type: "button", id: "guide-action-cap" })
            .on("click", Rack3dStageMessage.TourToggledLimitCap())
            .children(
              h.span.class("guide-cta-dot").attr("aria-hidden", "true"),
              limitBoosted && model.guidePrevLimit !== null
                ? `RESTORE LIMIT (${formatBudgetValue(props.programId, model.guidePrevLimit)}) ↺`
                : `RAISE LIMIT TO ${formatBudgetValue(props.programId, boostLimit)} →`
            ),
          h.button
            .class("guide-tour-pill-toggle", props.traceScope && "is-on")
            .attrs({ type: "button", id: "guide-action-trace", "aria-pressed": ariaBool(props.traceScope) })
            .on("click", Rack3dStageMessage.ClickedTraceScope())
            .children(props.traceScope ? "TRACE: ON · .use(trace())" : "TRACE: OFF")
        )
      : null

  const bodyContent = isCover
    ? [
        h.h2.class("manual-cover-title").children(meta.title),
        h.div.class("manual-cover-grid").children(
          h.div.class("manual-spec-list").children(
            ManualCoverRows.map((row) =>
              h.div
                .key(row.heading)
                .class("manual-spec-row")
                .children(
                  h.span.class("manual-spec-num").children(row.num),
                  h.div.class("manual-spec-copy").children(
                    h.h3.class("manual-spec-heading").children(row.heading),
                    h.p.class("manual-spec-body").children(
                      manualCoverRowBody(row, isPortrait),
                      row.link === undefined
                        ? null
                        : h.a
                            .class("manual-colophon-link")
                            .attrs({
                              id: row.link.id,
                              href: row.link.href,
                              target: "_blank",
                              rel: "noopener noreferrer",
                            })
                            .children(row.link.label)
                    )
                  )
                )
            )
          ),
          h.div.class("manual-diagram-col").children(
            h.div.class("manual-diagram-box").children(renderManualDiagramSvg(h)),
            h.p.class("manual-colophon").children(
              "Independent, MIT-licensed fork of ",
              h.a
                .class("manual-colophon-link")
                .attrs({
                  id: "guide-psychoscript-link",
                  href: "https://github.com/anomalyco/psychoscript",
                  target: "_blank",
                  rel: "noopener noreferrer",
                })
                .children("PsychoScript"),
              "."
            )
          )
        ),
      ]
    : [
        h.p.class("manual-section-kicker").children(meta.section),
        h.h2.class("guide-tour-title").children(meta.title),
        h.p.class("guide-tour-body").children(meta.body),
        step3Action,
        step4Action,
      ]

  const renderPrimaryAction = () => {
    if (step === 0) {
      return h.button
        .class("guide-nav-btn", "is-primary")
        .attrs({ type: "button", id: "guide-next-btn" })
        .on("click", Rack3dStageMessage.SteppedGuide({ delta: 1 }))
        .children("WALK THE HARDWARE →")
    }

    if (step < TourStepCount - 1) {
      return h.button
        .class("guide-nav-btn", "is-primary")
        .attrs({ type: "button", id: "guide-next-btn" })
        .on("click", Rack3dStageMessage.SteppedGuide({ delta: 1 }))
        .children("NEXT →")
    }

    return h.button
      .class("guide-nav-btn", "is-primary")
      .attrs({ type: "button", id: "guide-done-btn" })
      .on("click", Rack3dStageMessage.DismissedGuide())
      .children("DONE")
  }

  const primaryAction = renderPrimaryAction()

  return h.div
    .class(...guideOverlayClasses(isPortrait, isCover, step))
    .attrs({
      id: "guide-overlay",
      role: "dialog",
      "aria-modal": "false",
      "aria-label": "FORKSCRIPT OWNER'S MANUAL",
      "data-step": String(step + 1),
    })
    .children(
      h.svg
        .class("guide-spotlight-svg")
        .attrs({ id: "guide-spotlight-svg", "aria-hidden": "true" })
        .children(
          h.path
            .class("guide-mask-path")
            .attrs({ id: "guide-mask-path", "fill-rule": "evenodd", d: "" })
            .on("click", Rack3dStageMessage.DismissedGuide())
        ),
      h.div
        .class("guide-spotlight-frame")
        .attrs({ id: "guide-spotlight-frame", "aria-hidden": "true" })
        .children(
          h.span.class("guide-bracket", "is-tl"),
          h.span.class("guide-bracket", "is-tr"),
          h.span.class("guide-bracket", "is-bl"),
          h.span.class("guide-bracket", "is-br"),
          h.span.class("guide-fig-tag").children(meta.figLabel)
        ),
      h.article
        .class("guide-tour-card", isCover && "is-cover", isPortrait && "is-portrait")
        .attrs({ id: "guide-tour-card" })
        .children(
          h.span.class("manual-reg", "is-tl").attr("aria-hidden", "true"),
          h.span.class("manual-reg", "is-tr").attr("aria-hidden", "true"),
          h.span.class("manual-reg", "is-bl").attr("aria-hidden", "true"),
          h.span.class("manual-reg", "is-br").attr("aria-hidden", "true"),
          h.div.class("manual-orange-bar").attr("aria-hidden", "true"),
          h.div.class("guide-tour-top").children(
            h.span.class("guide-tour-eyebrow").children("FORKSCRIPT OWNER'S MANUAL"),
            h.div.class("manual-meta-right").children(
              h.span.class("manual-page-counter").children(meta.indexLabel),
              h.button
                .class("guide-tour-close")
                .attrs({
                  type: "button",
                  id: "guide-close-btn",
                  "aria-label": "Close ForkScript Owner's Manual",
                })
                .on("click", Rack3dStageMessage.DismissedGuide())
                .children(guideCloseLabel(isPortrait))
            )
          ),
          ...bodyContent,
          h.div.class("guide-tour-footer").children(
            h.div
              .class("guide-step-pills")
              .attrs({ role: "tablist", "aria-label": "Owner's Manual pages" })
              .children(
                [0, 1, 2, 3, 4].map((idx) =>
                  h.button
                    .key(`gstep-${idx}`)
                    .class("guide-step-pill", idx === step && "is-current")
                    .attrs({
                      type: "button",
                      id: `guide-step-${idx}`,
                      role: "tab",
                      "aria-selected": ariaBool(idx === step),
                      "aria-label": `Manual page ${idx + 1} of 5`,
                    })
                    .on("click", Rack3dStageMessage.SelectedGuideStep({ step: idx }))
                    .children(String(idx + 1).padStart(2, "0"))
                )
              ),
            h.div.class("guide-nav-btns").children(
              step > 0
                ? h.button
                    .class("guide-nav-btn")
                    .attrs({ type: "button", id: "guide-prev-btn" })
                    .on("click", Rack3dStageMessage.SteppedGuide({ delta: -1 }))
                    .children("← PREV")
                : null,
              primaryAction
            )
          )
        )
    )
}

const MobileCodeSheetView = (h: Html.H<Rack3dStageMessageType>, props: Rack3dStageProps) => {
  if (props.layoutMode !== "portrait" || !props.mobileCodeOpen) {
    return null
  }

  return h.div
    .class("mobile-code-sheet")
    .attrs({ id: "mobile-code-sheet", role: "dialog", "aria-label": "Program, effect handlers and host code" })
    .children(
      h.div.class("mobile-sheet-bar").children(
        h.div.class("mobile-sheet-progs").children(
          programIds.map((pid) => {
            const spec = programSpecs[pid]
            const active = pid === props.programId

            return h.button
              .key(`mprog-${pid}`)
              .class("mobile-prog-pill", active && "is-active")
              .attrs({ type: "button", id: `mobile-prog-${pid}`, "aria-pressed": ariaBool(active) })
              .on("click", Rack3dStageMessage.ClickedTab({ programId: pid }))
              .children(`${spec.code} ${spec.label}`)
          })
        ),
        h.div
          .class("mobile-sheet-actions")
          .children(
            h.button
              .class("mobile-sheet-reset")
              .attrs({ type: "button", id: "mobile-reset-patch" })
              .on("click", Rack3dStageMessage.ClickedReset())
              .children("DEFAULT PATCH"),
            h.button
              .class("mobile-sheet-close")
              .attrs({ type: "button", id: "mobile-code-close", "aria-label": "Close code panel" })
              .on("click", Rack3dStageMessage.DismissedMobileCode())
              .children("×")
          )
      ),
      h.div.class("mobile-sheet-screen").children(...renderCodeScreenBody(h, props, "mobile-"))
    )
}

const renderPeakOrMeanNode = (h: Html.H<Rack3dStageMessageType>, props: Rack3dStageProps, isPatched: boolean) => {
  if (!isPatched || props.run === null) {
    return null
  }

  if (isAStar(props.run.request)) {
    return h.span.attrs({ "data-crt-stat": "peak" }).children(searchOutcome(props.run))
  }

  const peak = peakTraceOf(props.run.result.traces)

  if (peak !== undefined) {
    return h.span
      .attrs({ "data-crt-stat": "peak" })
      .children(`BEST ${formatBudgetValue(props.programId, peak.balance)}`)
  }

  const mean = meanBalanceOf(props.run.result.traces)

  if (mean !== undefined) {
    return h.span.attrs({ "data-crt-stat": "mean" }).children(`MEAN ${formatBudgetValue(props.programId, mean)}`)
  }

  return null
}

const isJackPluggedFor = (wiring: PatchWiring, jackId: JackId): boolean => {
  if (isOutputJack(jackId)) {
    return jackId === "code-out" ? wiring.orange !== null : wiring.cyan !== null
  }

  return cableConnectedToInput(wiring, jackId) !== undefined
}

export const Rack3dStage = Html.component({
  name: "Rack3dStage",
  props: Rack3dStagePropsSchema,
  model: Rack3dStageModelSchema,
  message: Rack3dStageMessage,
  events: Rack3dStageEvents,
  restore: false,
}).make({
  init: () => ({
    reducedMotion: false,
    launchWorkId: null,
    launchSeq: 0,
    guideStep: 0,
    guidePrevLimit: null,
    noteIndex: 0,
  }),
  update: {
    ChangedMotion: ($, { reduce }) => $.evolve({ reducedMotion: reduce }),
    ClickedTab: ($, { programId }) =>
      isProgramId(programId)
        ? $.evolve({ guidePrevLimit: null }).emit(Rack3dStageEvents.SelectedProgram({ programId }))
        : $.model,
    ClickedCycleProgram: ($) => $.evolve({ guidePrevLimit: null }).emit(Rack3dStageEvents.CycledProgram()),
    ClickedBadge: ($, { badge }) => $.emit(Rack3dStageEvents.OpenedBadge({ badge })),
    ClickedHostStyle: ($, { style }) => $.emit(Rack3dStageEvents.SelectedHostStyle({ style })),
    ClickedCodeTab: ($, { tab }) => $.emit(Rack3dStageEvents.SelectedCodeTab({ tab })),
    ClickedAudio: ($) => $.emit(Rack3dStageEvents.ToggledAudio()),
    ClickedServiceManual: ($) => $.emit(Rack3dStageEvents.OpenedAlchemyChassis()),
    ClickedGuide: ($) => $.evolve({ guideStep: 0, guidePrevLimit: null }).emit(Rack3dStageEvents.ToggledGuide()),
    DismissedGuide: ($) => $.evolve({ guideStep: 0, guidePrevLimit: null }).emit(Rack3dStageEvents.ClosedGuide()),
    SelectedGuideStep: ($, { step }) => $.evolve({ guideStep: Math.max(0, Math.min(TourStepCount - 1, step)) }),
    SteppedGuide: ($, { delta }) =>
      $.evolve({ guideStep: Math.max(0, Math.min(TourStepCount - 1, $.model.guideStep + delta)) }),
    TourToggledMonteCarlo: ($) => {
      const resolved = resolvePatch($.props.wiring)
      const isMc = resolved.status === "patched" && resolved.handler === "monteCarlo"
      const from: OutputJackId = $.props.wiring.orange === "cap-in" ? "cap-thru" : "code-out"
      const to = isMc ? "branch-in" : "mc-in"

      return $.emit(Rack3dStageEvents.Connected({ from, to }))
    },
    TourToggledLimitCap: ($) => {
      const boost = TourBoostLimits[$.props.programId]

      if ($.model.guidePrevLimit !== null && $.props.budgetLimit === boost) {
        const restore = $.model.guidePrevLimit

        return $.evolve({ guidePrevLimit: null }).emit(Rack3dStageEvents.ChangedBudgetLimit({ value: restore }))
      }

      return $.evolve({ guidePrevLimit: $.props.budgetLimit }).emit(
        Rack3dStageEvents.ChangedBudgetLimit({ value: boost })
      )
    },
    ClickedMobileCode: ($) => $.emit(Rack3dStageEvents.ToggledMobileCode()),
    DismissedMobileCode: ($) => $.emit(Rack3dStageEvents.ClosedMobileCode()),
    ClickedReset: ($) => $.emit(Rack3dStageEvents.ResetDefaultPatch()),
    ClickedReseed: ($) => $.emit(Rack3dStageEvents.ReseededMonteCarlo()),
    ClickedRerollSingle: ($) => $.emit(Rack3dStageEvents.RerolledSingleRun()),
    ClickedBranchMode: ($, { mode }) => $.emit(Rack3dStageEvents.SelectedBranchMode({ mode })),
    ClickedBias: ($, { bias }) => $.emit(Rack3dStageEvents.ToggledSingleBias({ bias })),
    ClickedStepChoice: ($, { choiceIndex, expectedDepth }) => {
      const pending = $.props.run?.result.pendingStep ?? null

      if (
        !isStepRunCurrent($.props) ||
        pending === null ||
        pending.stepIndex !== expectedDepth ||
        expectedDepth !== $.props.stepChoices.length
      ) {
        return $.model
      }

      return $.emit(Rack3dStageEvents.ChoseStep({ choiceIndex, expectedDepth }))
    },
    ClickedStepRewind: ($) => $.emit(Rack3dStageEvents.RewoundStep()),
    ClickedStepRestart: ($) => $.emit(Rack3dStageEvents.RestartedStep()),
    ClickedTraceScope: ($) => $.emit(Rack3dStageEvents.ToggledTraceScope()),
    KeyKnob: ($, { knobId, value }) =>
      knobId === "limit"
        ? $.emit(Rack3dStageEvents.ChangedBudgetLimit({ value }))
        : $.emit(Rack3dStageEvents.ChangedSamples({ value })),
    KeyJack: ($, { jackId }) => (isJackId(jackId) ? $.emit(Rack3dStageEvents.ClickedJack({ jackId })) : $.model),
    HoverCart: ($, { workId }) =>
      $.emit(Rack3dStageEvents.HoveredCartridge({ workId: workId !== null && isWorkId(workId) ? workId : null })),
    ClickCart: ($, { workId }) =>
      $.evolve({
        launchWorkId: workId,
        launchSeq: $.model.launchSeq + 1,
      }),
    Gesture: ($, { gesture }) =>
      Match.valueTags(gesture, {
        ActivatedPart: ({ part }) => $.emit(Rack3dStageEvents.ActivatedPart({ part })),
        GrabbedPlug: () => $.emit(Rack3dStageEvents.GrabbedPlug()),
        Connected: ({ from, to }) => $.emit(Rack3dStageEvents.Connected({ from, to })),
        Disconnected: ({ cableId }) => $.emit(Rack3dStageEvents.Disconnected({ cableId })),
        ClickedJack: ({ jackId }) => $.emit(Rack3dStageEvents.ClickedJack({ jackId })),
        ChangedBudgetLimit: ({ value }) => $.emit(Rack3dStageEvents.ChangedBudgetLimit({ value })),
        ChangedSamples: ({ value }) => $.emit(Rack3dStageEvents.ChangedSamples({ value })),
        ToggledAudio: () => $.emit(Rack3dStageEvents.ToggledAudio()),
        OpenedAlchemyChassis: () => $.emit(Rack3dStageEvents.OpenedAlchemyChassis()),
        ToggledGuide: () => $.evolve({ guideStep: 0, guidePrevLimit: null }).emit(Rack3dStageEvents.ToggledGuide()),
        ClosedGuide: () => $.evolve({ guideStep: 0, guidePrevLimit: null }).emit(Rack3dStageEvents.ClosedGuide()),
        SteppedGuide: ({ delta }) =>
          $.evolve({ guideStep: Math.max(0, Math.min(TourStepCount - 1, $.model.guideStep + delta)) }),
        ToggledMobileCode: () => $.emit(Rack3dStageEvents.ToggledMobileCode()),
        ClosedMobileCode: () => $.emit(Rack3dStageEvents.ClosedMobileCode()),
        SelectedProgram: ({ programId }) => $.emit(Rack3dStageEvents.SelectedProgram({ programId })),
        CycledProgram: () => $.emit(Rack3dStageEvents.CycledProgram()),
        ResetDefaultPatch: () => $.emit(Rack3dStageEvents.ResetDefaultPatch()),
        ReseededMonteCarlo: () => $.emit(Rack3dStageEvents.ReseededMonteCarlo()),
        RerolledSingleRun: () => $.emit(Rack3dStageEvents.RerolledSingleRun()),
        SelectedBranchMode: ({ mode }) => $.emit(Rack3dStageEvents.SelectedBranchMode({ mode })),
        ToggledSingleBias: ({ bias }) => $.emit(Rack3dStageEvents.ToggledSingleBias({ bias })),
        ToggledTraceScope: () => $.emit(Rack3dStageEvents.ToggledTraceScope()),
        HoveredTrace: ({ traceId }) => $.emit(Rack3dStageEvents.HoveredTrace({ traceId })),
        SelectedTrace: ({ traceId, clipped }) => $.emit(Rack3dStageEvents.SelectedTrace({ traceId, clipped })),
        HoveredCartridge: ({ workId }) => $.emit(Rack3dStageEvents.HoveredCartridge({ workId })),
        StartedCartridgeLaunch: ({ workId }) => $.emit(Rack3dStageEvents.StartedCartridgeLaunch({ workId })),
        StartedCartridgeEject: ({ workId }) => $.emit(Rack3dStageEvents.StartedCartridgeEject({ workId })),
        CompletedCartridgeLaunch: ({ href }) => $.emit(Rack3dStageEvents.CompletedCartridgeLaunch({ href })),
        ClickedCartridge: ({ href }) => $.emit(Rack3dStageEvents.ClickedCartridge({ href })),
        PeeledNote: () => $.emit(Rack3dStageEvents.PeeledNote()),
        PlayedFoley: ({ cue, workId }) => $.emit(Rack3dStageEvents.PlayedFoley({ cue, workId })),
        AdvancedNote: ({ noteIndex }) =>
          noteIndex === 1
            ? $.evolve({ noteIndex }).emit(Rack3dStageEvents.ClearedCopyFeedback())
            : $.evolve({ noteIndex }),
        CopiedInstallCommand: ({ target }) => $.emit(Rack3dStageEvents.CopiedInstallCommand({ target })),
        ResetLaunch: () => $.evolve({ launchWorkId: null }),
      }),
  },
  subscriptions: () => [
    HtmlSubscription.onMediaQuery("(prefers-reduced-motion: reduce)", (reduce) =>
      Rack3dStageMessage.ChangedMotion({ reduce })
    ),
  ],
  view: (h, model) => {
    const { props } = h
    const resolved = resolvePatch(props.wiring)
    const isPatched = resolved.status === "patched"
    const mcActive = isPatched && resolved.handler === "monteCarlo"
    const singleActive = isPatched && resolved.handler === "singleRun"
    const singleMode = uiSingleModeOf(props.singleBias)
    const setupText = executionBadge(props, isPatched)
    const isPortrait = props.layoutMode === "portrait"

    const expr = handlerExpression({
      wiring: props.wiring,
      programId: props.programId,
      budgetLimit: props.budgetLimit,
      samples: props.samples,
      branchMode: props.branchMode,
      singleBias: props.singleBias,
      stepDepth: props.stepChoices.length,
      traceScope: props.traceScope,
    })

    const peakOrMeanNode = renderPeakOrMeanNode(h, props, isPatched)

    const telemetryText = telemetryTextOf(
      props.wiring,
      props.run,
      props.hoveredTraceId,
      props.selectedTraceId,
      props.hoveredCartridge
    )

    return h.div
      .class("rack3d-stage", isPortrait && "is-portrait", props.chassisOpen && "inspecting")
      .attrs({
        id: "rack-3d-stage",
        "data-layout": props.layoutMode,
        "data-mode": isPatched ? resolved.handler : "standby",
        "data-branch-mode": props.branchMode,
        "data-middleware": isPatched ? resolved.middleware : "none",
      })
      .children(
        h.div
          .class("sr-only")
          .children(
            h.h1.attr("id", "rack-headline").children("Fork running code mid-loop."),
            h.p.children("One plain JS loop. Drag a cable to branch, fuzz, or prune every path."),
            h.code.attr("id", "handler-expr").children(expr),
            h.span.attrs({ "data-crt-stat": "setup" }).children(setupText),
            peakOrMeanNode,
            h.div.attr("id", "crt-telemetry").children(telemetryText)
          ),
        h.canvas
          .class("rack3d-canvas")
          .attrs({
            id: "rack3d-canvas",
            role: "img",
            "aria-label": props.chassisOpen
              ? "Opened Alchemy PCB. Drag to orbit the board."
              : "Interactive 3D ForkScript Eurorack Effect Patchbay",
          })
          .onMount(
            MountRack3dCanvas({
              chassisOpen: props.chassisOpen,
              pcbState: props.pcbState,
              layoutMode: props.layoutMode,
              programId: props.programId,
              wiring: props.wiring,
              budgetLimit: props.budgetLimit,
              samples: props.samples,
              branchMode: props.branchMode,
              singleBias: props.singleBias,
              stepChoices: props.stepChoices,
              traceScope: props.traceScope,
              audioEnabled: props.audioEnabled,
              activeBadge: props.activeBadge,
              guideOpen: props.guideOpen,
              guideStep: model.guideStep,
              mobileCodeOpen: props.mobileCodeOpen,
              copiedTarget: props.copiedTarget,
              noteIndex: model.noteIndex,
              selectedOutput: props.selectedOutput,
              hoveredCartridge: props.hoveredCartridge,
              hoveredTraceId: props.hoveredTraceId,
              selectedTraceId: props.selectedTraceId,
              failure: props.failure,
              run: props.run,
              reducedMotion: model.reducedMotion,
              launchWorkId: model.launchWorkId,
              launchSeq: model.launchSeq,
              cartridgeRequest: props.cartridgeRequest,
              cartridgeRequestSeq: props.cartridgeRequestSeq,
            }).pipe(Mount.map((gesture) => Rack3dStageMessage.Gesture({ gesture })))
          ),
        h.div
          .class("code-screen-3d", isPatched && "is-live")
          .attrs({ id: "code-screen-3d" })
          .children(...renderCodeScreenBody(h, props, "")),
        h.button
          .class("rack3d-hit", "rtfm")
          .attrs({
            type: "button",
            id: "rtfm",
            "aria-label": "RTFM — Open ForkScript Owner's Manual",
            "aria-hidden": ariaBool(props.chassisOpen || isPortrait),
            "aria-haspopup": "dialog",
          })
          .disabled(props.chassisOpen || isPortrait || props.guideOpen)
          .on("click", Rack3dStageMessage.ClickedGuide())
          .children(
            h.span.children("RTFM"),
            h.svg
              .attrs({
                viewBox: "0 0 64 28",
                fill: "none",
                stroke: "currentColor",
                "stroke-width": "1.8",
                "stroke-linecap": "round",
                "stroke-linejoin": "round",
                "aria-hidden": "true",
              })
              .children(h.path.attr("d", "M2 7C21 4 40 7 60 23M53 10Q57 19 61 24Q53 22 45 23"))
          ),
        h.div.class("rack3d-controls").children(
          h.div.class("manual-controls").children(
            h.button
              .class("rack3d-hit", "manual-trigger")
              .attrs({
                type: "button",
                id: "owner-manual",
                "aria-label": "Open ForkScript Owner's Manual",
                "aria-hidden": ariaBool(props.chassisOpen),
                "aria-haspopup": "dialog",
              })
              .disabled(props.chassisOpen || props.guideOpen)
              .on("click", Rack3dStageMessage.ClickedGuide())
              .children(h.span.children("Owner's Manual")),
            h.button
              .class("rack3d-hit", "manual-trigger")
              .attrs({
                type: "button",
                id: "service-manual",
                "aria-label": "Open Service & Repair Guide (flip chassis to 3D Alchemy PCB)",
                "aria-hidden": ariaBool(props.chassisOpen),
              })
              .disabled(props.chassisOpen)
              .on("click", Rack3dStageMessage.ClickedServiceManual())
              .children(h.span.children("Service & Repair Guide"))
          ),
          ...(isPortrait
            ? []
            : programIds.map((pid) => {
                const spec = programSpecs[pid]
                const active = pid === props.programId

                return h.button
                  .key(`tab-${pid}`)
                  .class("rack3d-hit", "rack3d-hit-btn")
                  .attrs({
                    type: "button",
                    role: "tab",
                    id: `prog-${pid}`,
                    "data-program": pid,
                    "aria-selected": ariaBool(active),
                    "aria-label": `${spec.code} ${spec.label} program`,
                  })
                  .on("click", Rack3dStageMessage.ClickedTab({ programId: pid }))
              })),
          BadgeSchema.literals.map((badge) =>
            h.button
              .key(`badge-${badge}`)
              .class("rack3d-hit", "rack-badge")
              .attrs({
                type: "button",
                id: `badge-${badge}`,
                "aria-label": `${badgeTitles[badge]} component specifications`,
                "aria-haspopup": "dialog",
              })
              .on("click", Rack3dStageMessage.ClickedBadge({ badge }))
          ),
          isPortrait
            ? h.button
                .key("mobile-code-toggle")
                .class("rack3d-hit", "rack3d-hit-btn")
                .attrs({
                  type: "button",
                  id: "mobile-code-toggle",
                  "aria-pressed": ariaBool(props.mobileCodeOpen),
                  "aria-label": props.mobileCodeOpen ? "Close code and handlers panel" : "Open code and handlers panel",
                })
                .on("click", Rack3dStageMessage.ClickedMobileCode())
            : null,
          isPortrait
            ? h.button
                .key("mobile-prog-cycle")
                .class("rack3d-hit", "rack3d-hit-btn")
                .attrs({
                  type: "button",
                  id: "mobile-prog-cycle",
                  "aria-label": `Cycle active program (currently ${programSpecs[props.programId].code} ${programSpecs[props.programId].label})`,
                })
                .on("click", Rack3dStageMessage.ClickedCycleProgram())
            : null,
          h.button
            .key("audio-toggle")
            .class("rack3d-hit", "rack3d-hit-btn")
            .attrs({
              type: "button",
              id: "audio-toggle",
              role: "switch",
              "aria-checked": ariaBool(props.audioEnabled),
              "aria-label": props.audioEnabled ? "Audio feedback on" : "Audio feedback off",
            })
            .on("click", Rack3dStageMessage.ClickedAudio()),
          h.button
            .key("reset-patch")
            .class("rack3d-hit", "rack3d-hit-btn")
            .attrs({
              type: "button",
              id: "reset-patch",
              "aria-label": "Restore default CODE -> BUDGET CAP -> BRANCH ALL wiring",
            })
            .on("click", Rack3dStageMessage.ClickedReset()),
          h.button
            .key("reseed-mc")
            .class("rack3d-hit", "rack3d-hit-btn")
            .attrs({
              type: "button",
              id: "reseed-mc",
              "aria-label": "Reseed Monte Carlo sampler",
            })
            .attr("disabled", mcActive ? undefined : "")
            .on("click", Rack3dStageMessage.ClickedReseed()),
          ...branchModes.map((mode) =>
            h.button
              .key(`branch-${mode}`)
              .class("rack3d-hit", "rack3d-hit-btn", "rack3d-branch-mode")
              .attrs({
                type: "button",
                id: `branch-${mode}`,
                "aria-pressed": ariaBool(props.branchMode === mode),
                "aria-label": branchModeDescription(mode),
              })
              .on("click", Rack3dStageMessage.ClickedBranchMode({ mode }))
          ),
          h.button
            .key("bias-low")
            .class("rack3d-hit", "rack3d-hit-btn")
            .attrs({
              type: "button",
              id: "bias-low",
              "aria-pressed": ariaBool(singleMode === "step"),
              "aria-label": "Single Run interactive step mode",
            })
            .on("click", Rack3dStageMessage.ClickedBias({ bias: "step" })),
          h.button
            .key("bias-high")
            .class("rack3d-hit", "rack3d-hit-btn")
            .attrs({
              type: "button",
              id: "bias-high",
              "aria-pressed": ariaBool(singleMode === "first"),
              "aria-label": "Single Run first-choice mode",
            })
            .on("click", Rack3dStageMessage.ClickedBias({ bias: "first" })),
          h.button
            .key("reroll-single")
            .class("rack3d-hit", "rack3d-hit-btn")
            .attrs({
              type: "button",
              id: "reroll-single",
              "aria-pressed": ariaBool(singleMode === "random"),
              "aria-label": "Single Run random walk mode (click again to reroll)",
            })
            .on("click", Rack3dStageMessage.ClickedRerollSingle()),
          h.button
            .key("trace-scope-toggle")
            .class("rack3d-hit", "rack3d-hit-btn")
            .attrs({
              type: "button",
              id: "trace-scope-toggle",
              "aria-pressed": ariaBool(props.traceScope),
              "aria-label": props.traceScope
                ? "Live execution trace active (.use(trace()) — click to hold)"
                : "Execution trace paused (click to enable .use(trace()))",
            })
            .on("click", Rack3dStageMessage.ClickedTraceScope()),
          ...Knobs.map((knob) => {
            const isLimit = knob.id === "limit"
            const limitSpec = programSpecs[props.programId]
            const val = isLimit ? props.budgetLimit : props.samples
            const min = isLimit ? limitSpec.minLimit : MinSamples
            const max = isLimit ? limitSpec.maxLimit : MaxSamples
            const step = isLimit ? 1 : 4
            const valueText = isLimit ? formatBudgetValue(props.programId, val) : `${val}×`

            return h.button
              .key(`knob-${knob.id}`)
              .class("rack3d-hit", "rack3d-hit-knob")
              .attrs({
                type: "button",
                id: knob.domId,
                "data-knob": knob.id,
                role: "slider",
                "aria-label": knob.label,
                "aria-valuemin": String(min),
                "aria-valuemax": String(max),
                "aria-valuenow": String(val),
                "aria-valuetext": valueText,
              })
              .on("keydown", (event) => {
                const next = knobKeyNext(event.key, val, min, max, step)

                return next === undefined ? undefined : Rack3dStageMessage.KeyKnob({ knobId: knob.id, value: next })
              })
          }),
          ...Jacks.map((jack) => {
            const isSelected = props.selectedOutput === jack.id
            const plugged = isJackPluggedFor(props.wiring, jack.id)

            return h.button
              .key(`jack-${jack.id}`)
              .class("rack3d-hit", "rack3d-hit-jack")
              .attrs({
                type: "button",
                id: `jack-${jack.id}`,
                "data-jack": jack.id,
                "aria-label": `${jack.label} jack (${jack.id}), ${plugged ? "connected" : "empty"}`,
                "aria-pressed": ariaBool(isSelected),
              })
              .on("keydown", (event) =>
                event.key === "Enter" || event.key === " " ? Rack3dStageMessage.KeyJack({ jackId: jack.id }) : undefined
              )
          }),
          ...works.map((work) =>
            h.a
              .key(`cart-${work.id}`)
              .class("rack3d-hit", "rack3d-hit-cart", props.hoveredCartridge === work.id && "is-lifted")
              .attrs({
                href: work.path,
                id: `cart-${work.id}`,
                "data-cartridge": work.id,
                "aria-label": `${work.name} — insert to launch: ${work.preview}`,
              })
              .on("focus", Rack3dStageMessage.HoverCart({ workId: work.id }))
              .on("blur", Rack3dStageMessage.HoverCart({ workId: null }))
              .on(
                "click",
                (click) =>
                  isPlainClick(click) ? Rack3dStageMessage.ClickCart({ workId: work.id, href: work.path }) : undefined,
                {
                  preventDefault: true,
                }
              )
          )
        ),
        postitControls(h, props, model.noteIndex, isPortrait),
        h.div
          .key("crt-step-slot")
          .class("rack3d-overlay-slot")
          .children(CrtStepControlsView(h, props, singleActive)),
        h.div
          .key("guide-slot")
          .class("rack3d-overlay-slot")
          .children(GuideOverlayView(h, props, model)),
        h.div.key("mobile-sheet-slot").class("rack3d-overlay-slot").children(MobileCodeSheetView(h, props)),
        h.div
          .key("crt-launch-portal")
          .class("crt-launch-portal")
          .attrs({ id: "crt-launch-portal", "aria-hidden": "true" })
          .children(
            h.div
              .class("crt-live-bezel-bar")
              .attrs({ id: "crt-live-bezel-bar" })
              .children(
                h.div
                  .class("crt-bezel-left")
                  .attr("aria-hidden", "true")
                  .children(
                    h.span.class("crt-bezel-dot"),
                    h.span.class("crt-bezel-code").attr("id", "crt-bezel-cart-code").children(""),
                    h.span.class("crt-bezel-name").attr("id", "crt-bezel-cart-name").children("")
                  ),
                h.button
                  .class("crt-eject-pill")
                  .attrs({
                    type: "button",
                    id: "crt-eject-btn",
                    tabindex: "-1",
                    "aria-label": "Eject cartridge and return to ForkScript rack",
                  })
                  .children(
                    h.span.class("crt-eject-led").attr("aria-hidden", "true"),
                    h.span.class("crt-eject-icon").attr("aria-hidden", "true").children("⏏"),
                    h.span.class("crt-eject-label").children("EJECT"),
                    h.kbd.class("crt-eject-kbd").attr("aria-hidden", "true").children("ESC")
                  ),
                h.div
                  .class("crt-bezel-right")
                  .attr("aria-hidden", "true")
                  .children(h.span.class("crt-bezel-brand").children("FORKSCRIPT"))
              ),
            h.div
              .class("crt-portal-stage")
              .attrs({ id: "crt-portal-stage" })
              .children(
                h.div.class("crt-portal-viewport").attrs({ id: "crt-portal-viewport" }),
                h.div
                  .class("crt-portal-frame")
                  .attrs({ id: "crt-portal-frame", "aria-hidden": "true" })
                  .children(
                    h.div.class("crt-portal-optics").attrs({ id: "crt-portal-optics", "aria-hidden": "true" }),
                    h.div.class("crt-portal-scan").attrs({ id: "crt-portal-scan", "aria-hidden": "true" }),
                    h.div.class("crt-portal-warmup").attrs({ id: "crt-portal-warmup", "aria-hidden": "true" }),
                    h.div.class("crt-portal-rim").attrs({ id: "crt-portal-rim", "aria-hidden": "true" })
                  )
              ),
            h.span.class("crt-portal-code", "sr-only").attr("id", "crt-portal-code").children(""),
            h.span.class("crt-portal-label", "sr-only").attr("id", "crt-portal-label").children("")
          )
      )
  },
})
