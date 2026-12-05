import { Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Rhythm } from "@forkscript-website/forkscript-runtime"
import { Effect, Option, Queue, Stream } from "effect"

/**
 * The 24px vertical and 24px horizontal Swiss rhythm system, live in the page.
 *
 * - Snapping, always on: each `[data-rhythm-snap]` block gets bottom padding that rounds its height up to whole
 *   24px units, and each `[data-rhythm-dock-align]` bar gets floor padding that lands it on `y ≡ 0 (mod 24)`.
 * - The grid overlay, when on: each visible `[data-rhythm-surface]` draws the 24px baseline (and, in Swiss mode,
 *   the 24px columns) behind its content, and every rendered text line is measured against `y ≡ 5 (mod 24)` with a
 *   DOM baseline probe. Drifting lines get a heat band; the badge shows the score.
 * - Audits, always: `window.__forkcheckRhythmAudit()` measures every surface and returns the scored summary, and
 *   `window.__forkcheckHorizontalAudit()` reports overflow, clipped controls, plumb-line shear and the top bar's
 *   height. The Playwright rhythm gate calls both.
 *
 * The math is `Rhythm` from `@forkscript-website/forkscript-runtime`; this module does the measuring.
 */
import { RhythmGridMode } from "#domain/StudioState"

declare global {
  interface Window {
    __forkcheckRhythmAudit?: (tolerancePx?: number) => Rhythm.RhythmAuditSummary
    __forkcheckHorizontalAudit?: () => HorizontalAuditReport
  }
}

interface MeasuredSample extends Rhythm.RhythmSample {
  /** The line box's top in viewport coordinates, and its height. */
  readonly rectTop: number
  readonly rectHeight: number
  /** The surface's horizontal extent in viewport coordinates, where a heat band for the line is drawn. */
  readonly surfaceLeft: number
  readonly surfaceWidth: number
}

const round1 = (value: number) => Math.round(value * 10) / 10

// ---------------------------------------------------------------------------
// Baselines
// ---------------------------------------------------------------------------

/**
 * Measured baseline ratios by font. Each overlay mount owns one, so a cache never outlives its document, and the
 * mount clears it when web fonts finish loading.
 */
export type BaselineCache = Map<string, number>

/**
 * The alphabetic baseline's position in a line box of an element's font, as a fraction of the box's height. It is
 * measured with a zero-height inline-block strut next to "Hgpx", so canvas fingerprinting defences can't skew it.
 */
const baselineRatioOf = (element: Element, baselineRatios: BaselineCache): number => {
  const style = getComputedStyle(element)
  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  const cached = baselineRatios.get(font)
  if (cached !== undefined) return cached
  const probe = document.createElement("div")
  probe.setAttribute("aria-hidden", "true")
  probe.dataset["rhythmIgnore"] = "true"
  probe.style.cssText =
    "position:fixed;top:-9999px;left:-9999px;visibility:hidden;pointer-events:none;white-space:nowrap;line-height:normal;margin:0;padding:0;border:0;"
  probe.style.fontStyle = style.fontStyle
  probe.style.fontWeight = style.fontWeight
  probe.style.fontSize = style.fontSize
  probe.style.fontFamily = style.fontFamily
  const text = document.createTextNode("Hgpx")
  const strut = document.createElement("span")
  strut.style.cssText = "display:inline-block;width:0;height:0;vertical-align:baseline;"
  probe.append(text, strut)
  document.body.append(probe)
  const range = document.createRange()
  range.selectNodeContents(text)
  const textRect = range.getBoundingClientRect()
  const strutRect = strut.getBoundingClientRect()
  probe.remove()
  const ratio = textRect.height > 0 ? (strutRect.top - textRect.top) / textRect.height : Number.NaN
  const measured =
    ratio > 0.5 && ratio < 0.95
      ? ratio
      : style.fontFamily.includes("JetBrains") || style.fontFamily.includes("mono")
        ? 0.773
        : 0.8
  baselineRatios.set(font, measured)
  return measured
}

const describe = (element: Element): string => {
  const first = element.classList[0]
  const tag = element.tagName.toLowerCase()
  return first === undefined ? tag : `${tag}.${first}`
}

const labelOf = (surface: HTMLElement): string => surface.dataset["rhythmLabel"] ?? describe(surface)

const skippedClasses = ["visually-hidden", "splitter", "stree-viewport", "ed-input", "rhythm-grid-badge"]
const skippedTags: ReadonlySet<string> = new Set(["SVG", "svg", "SCRIPT", "STYLE", "NOSCRIPT", "OPTION"])

const isSkipped = (element: Element, surface: HTMLElement): boolean => {
  if (!(element instanceof HTMLElement)) return true
  if (element !== surface && element.dataset["rhythmActive"] === "true") return true
  if (element.dataset["rhythmIgnore"] === "true") return true
  // Visual layers marked for audit, such as the editor's highlighted code, count even though they're aria-hidden.
  if (element.getAttribute("aria-hidden") === "true" && element.dataset["rhythmAudit"] !== "true") return true
  if (skippedClasses.some((name) => element.classList.contains(name))) return true
  if (skippedTags.has(element.tagName)) return true
  const style = getComputedStyle(element)
  return style.display === "none" || style.visibility === "hidden" || style.opacity === "0"
}

const isScrollableY = (element: HTMLElement) => {
  const overflow = getComputedStyle(element).overflowY
  return overflow === "auto" || overflow === "scroll"
}

/** A scroll surface's content height from its children, so overlays never extend its scroll range. */
const contentHeightOf = (surface: HTMLElement): number => {
  const surfaceRect = surface.getBoundingClientRect()
  const paddingBottom = Number.parseFloat(getComputedStyle(surface).paddingBottom) || 0
  let bottom = surface.clientHeight
  for (const child of surface.children) {
    if (!(child instanceof HTMLElement)) continue
    const style = getComputedStyle(child)
    if (style.display === "none" || style.position === "fixed") continue
    const rect = child.getBoundingClientRect()
    if (rect.height <= 0 && rect.width <= 0) continue
    const marginBottom = Number.parseFloat(style.marginBottom) || 0
    bottom = Math.max(bottom, rect.bottom - surfaceRect.top + surface.scrollTop + marginBottom + paddingBottom)
  }
  return Math.max(surface.clientHeight, Math.floor(bottom))
}

/** Marks which surfaces draw the grid: every visible chrome bar, and every scroll surface with content. */
export const syncSurfaces = (root: HTMLElement, mode: RhythmGridMode): void => {
  for (const surface of root.querySelectorAll<HTMLElement>("[data-rhythm-surface]")) {
    const rect = surface.getBoundingClientRect()
    const visible = mode !== "off" && rect.width > 0 && rect.height > 0 && getComputedStyle(surface).display !== "none"
    const kind = surface.dataset["rhythmSurface"]
    if (!visible || (kind === "scroll" && !isScrollableY(surface) && surface.scrollHeight <= 0)) {
      delete surface.dataset["rhythmActive"]
      surface.style.removeProperty("--rhythm-surface-h")
      continue
    }
    surface.dataset["rhythmActive"] = "true"
    if (kind === "scroll") {
      const height = `${contentHeightOf(surface)}px`
      if (surface.style.getPropertyValue("--rhythm-surface-h") !== height) {
        surface.style.setProperty("--rhythm-surface-h", height)
      }
    } else {
      surface.style.removeProperty("--rhythm-surface-h")
    }
  }
}

/** Measures every rendered text line on the active surfaces against the 24px baseline grid. */
export const measureBaselines = (root: HTMLElement, cache: BaselineCache): ReadonlyArray<MeasuredSample> => {
  const samples: Array<MeasuredSample> = []
  const range = document.createRange()
  for (const surface of root.querySelectorAll<HTMLElement>('[data-rhythm-active="true"]')) {
    const surfaceRect = surface.getBoundingClientRect()
    if (surfaceRect.width <= 0 || surfaceRect.height <= 0) continue
    const scrolls = surface.dataset["rhythmSurface"] !== "chrome"
    const scrollTop = scrolls ? surface.scrollTop : 0
    const scrollLeft = scrolls ? surface.scrollLeft : 0
    const label = labelOf(surface)
    const seen = new Set<string>()
    const walker = document.createTreeWalker(surface, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        if (node instanceof Element)
          return isSkipped(node, surface) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
        const text = node.textContent ?? ""
        return text.trim() === "" || text === "​" ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
      },
    })
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (node.nodeType !== Node.TEXT_NODE) continue
      const parent = node.parentElement
      if (parent === null || isSkipped(parent, surface)) continue
      const ratio = baselineRatioOf(parent, cache)
      range.selectNodeContents(node)
      const snippet = (node.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 56)
      for (const rect of range.getClientRects()) {
        if (rect.width < 1 || rect.height < 6) continue
        if (rect.right < surfaceRect.left - 2 || rect.left > surfaceRect.right + 2) continue
        const top = rect.top - surfaceRect.top + scrollTop
        const left = rect.left - surfaceRect.left + scrollLeft
        const baselineY = top + rect.height * ratio
        const bucket = `${Math.round(baselineY / 4)}:${Math.round(left / 120)}`
        if (seen.has(bucket)) continue
        seen.add(bucket)
        samples.push({
          surface: label,
          selector: describe(parent),
          text: snippet,
          baselineY: round1(baselineY),
          driftPx: round1(Rhythm.baselineDriftPx(baselineY)),
          rectTop: round1(rect.top),
          rectHeight: Math.round(rect.height),
          surfaceLeft: Math.round(surfaceRect.left),
          surfaceWidth: Math.round(surfaceRect.width),
        })
      }
    }
  }
  return samples
}

/** Pads snap blocks to whole 24px units, and docked bars down onto the grid on desktop layouts. */
export const snapBlocks = (root: HTMLElement): void => {
  for (const block of root.querySelectorAll<HTMLElement>("[data-rhythm-snap]")) {
    const height = block.getBoundingClientRect().height
    if (height <= 0) continue
    // The pad is a bottom margin, outside the measured height.
    const next = `${Rhythm.snapPaddingForHeight(height)}px`
    if (block.style.getPropertyValue("--rhythm-snap-pad") !== next) block.style.setProperty("--rhythm-snap-pad", next)
  }
  const desktop = window.innerWidth > 860
  for (const dock of root.querySelectorAll<HTMLElement>("[data-rhythm-dock-align]")) {
    if (!desktop) {
      dock.style.removeProperty("--rhythm-dock-floor")
      continue
    }
    const rect = dock.getBoundingClientRect()
    if (rect.height <= 0) continue
    const floor = Number.parseFloat(dock.style.getPropertyValue("--rhythm-dock-floor")) || 0
    const next = `${Rhythm.dockFloorPaddingForTop(rect.top + floor)}px`
    if (dock.style.getPropertyValue("--rhythm-dock-floor") !== next) dock.style.setProperty("--rhythm-dock-floor", next)
  }
}

// ---------------------------------------------------------------------------
// Horizontal rhythm
// ---------------------------------------------------------------------------

export interface HorizontalAuditReport extends Rhythm.HorizontalAudit {
  readonly leftPlumbOrigin: number
  readonly rightOrigin: number
}

interface Box {
  readonly left: number
  readonly right: number
  readonly top: number
  readonly bottom: number
  readonly height: number
}

const boxOf = (selector: string): Option.Option<Box> => {
  const element = document.querySelector(selector)
  if (element === null) return Option.none()
  const style = getComputedStyle(element)
  if (style.display === "none" || style.visibility === "hidden") return Option.none()
  const rect = element.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return Option.none()
  return Option.some({
    left: round1(rect.left),
    right: round1(rect.right),
    top: round1(rect.top),
    bottom: round1(rect.bottom),
    height: round1(rect.height),
  })
}

const leftOf = (box: Option.Option<Box>) => Option.map(box, (b) => b.left)

/** Overflow, controls clipped by the viewport's right edge, plumb-line shear between aligned controls, top bar height. */
export const auditHorizontal = (): HorizontalAuditReport => {
  const width = window.innerWidth
  const height = window.innerHeight
  const unit = Rhythm.columnUnitForViewport(width)
  const desktop = width > 860
  // The left plumb line: the back link's text, which the scenario picker and the editor footer's note line up under.
  const plumb = leftOf(boxOf(".back-link > span:first-child"))
  const badge = leftOf(boxOf(".status .badge"))
  const resultPane = boxOf(".pane-result")
  const rightOrigin = Option.match(resultPane, { onNone: () => 0, onSome: (box) => box.left })
  const shear = (a: Option.Option<number>, b: Option.Option<number>) => Option.getOrNull(Rhythm.shearPx(a, b))
  const leftShears = {
    selectVsPlumb: shear(leftOf(boxOf(".pane-head .select")), plumb),
    footNoteVsPlumb: shear(leftOf(boxOf(".editor-foot > :first-child")), plumb),
    plumbVsColUnit: shear(plumb, Option.some(unit)),
  }
  const treeToggle = leftOf(boxOf(".spine-bar .seg"))
  const rightShears = {
    paneOriginModUnit: desktop ? Rhythm.columnDistancePx(rightOrigin, unit) : 0,
    badgeVsExpected: shear(badge, Option.some(rightOrigin + unit)),
    tabVsBadge: shear(leftOf(boxOf('[role="tab"]')), badge),
    treeToggleVsBadge: Option.isSome(treeToggle) ? shear(treeToggle, badge) : null,
  }
  const clipped = []
  for (const element of document.querySelectorAll(
    ".topbar button, .topbar a, .pane-head > *, .editor-foot > *, .status-top > *, .tabs button, .playbar > *, .spine-bar button, .graph-foot > *"
  )) {
    const style = getComputedStyle(element)
    if (style.display === "none" || style.visibility === "hidden") continue
    const rect = element.getBoundingClientRect()
    if (rect.width === 0 || rect.height === 0 || rect.right <= width + 1.5) continue
    clipped.push({
      selector: describe(element),
      right: round1(rect.right),
      vw: width,
      text: (element.textContent ?? "").trim().slice(0, 32),
    })
  }
  const shears = [...Object.values(leftShears), ...Object.values(rightShears)].filter((value) => value !== null)
  return {
    viewport: { width, height },
    colUnit: unit,
    topbarHeight: Option.match(boxOf(".topbar"), { onNone: () => 0, onSome: (box) => box.height }),
    overflowX: Math.max(0, Math.round(document.documentElement.scrollWidth - width)),
    clippedCount: clipped.length,
    clipped: clipped.slice(0, 8),
    leftShears,
    rightShears,
    maxShearPx: round1(Math.max(0, ...shears)),
    leftPlumbOrigin: Option.getOrElse(plumb, () => unit),
    rightOrigin,
  }
}

// ---------------------------------------------------------------------------
// Heat bands
// ---------------------------------------------------------------------------

/** Draws a band over each drifting line, in a fixed layer of its own outside the app's DOM. */
const paintHeat = (layer: HTMLElement, samples: ReadonlyArray<MeasuredSample>, summary: Rhythm.RhythmAuditSummary) => {
  const drifting = new Set(summary.offenders.map((offender) => `${offender.surface}:${offender.baselineY}`))
  const rows = new Set<number>()
  let lastLabeled = -Infinity
  const bands: Array<HTMLElement> = []
  for (const sample of [...samples].sort((a, b) => a.rectTop - b.rectTop)) {
    if (!drifting.has(`${sample.surface}:${sample.baselineY}`)) continue
    const row = Math.round(sample.rectTop / 12)
    if (rows.has(row)) continue
    rows.add(row)
    const tier = Rhythm.classifyRhythmDrift(sample.driftPx)
    const band = document.createElement("div")
    band.className = `rhythm-heat-band rhythm-heat-${tier}`
    band.style.top = `${Math.round(sample.rectTop - 3)}px`
    band.style.left = `${sample.surfaceLeft}px`
    band.style.width = `${sample.surfaceWidth}px`
    band.style.height = `${Math.max(18, sample.rectHeight + 4)}px`
    if (sample.rectTop - lastLabeled >= 36) {
      lastLabeled = sample.rectTop
      const tag = document.createElement("span")
      tag.className = "rhythm-heat-tag"
      tag.textContent = `${sample.driftPx >= 0 ? "+" : ""}${sample.driftPx}px · ${Rhythm.lineScoreFromDrift(sample.driftPx)}`
      band.append(tag)
    }
    bands.push(band)
  }
  layer.replaceChildren(...bands)
}

// ---------------------------------------------------------------------------
// The mount
// ---------------------------------------------------------------------------

/** What the overlay reports: the latest audit while the grid is on, `null` when it's off. */
export type RhythmReport = Rhythm.RhythmAuditSummary | null

const auditOf = (
  root: HTMLElement,
  cache: BaselineCache,
  mode: RhythmGridMode,
  tolerancePx = Rhythm.RHYTHM_LOCKED_MAX_PX
) => {
  snapBlocks(root)
  syncSurfaces(root, mode === "off" ? "baseline" : mode)
  const samples = measureBaselines(root, cache)
  const summary = Rhythm.summarizeRhythmAudit(samples, tolerancePx)
  if (mode === "off") syncSurfaces(root, "off")
  return { samples, summary }
}

const signatureOf = (summary: RhythmReport) =>
  summary === null
    ? "off"
    : `${summary.score}:${summary.totalLines}:${summary.offGridCount}:${summary.severeCount}:${summary.maxAbsDriftPx}`

/** Content that changes as the user types, moves the caret or pans: it never moves a rhythm surface. */
const QUIET_REGIONS = ".ed-gutter, .ed-hl, .stree-viewport, .tip-positioner"
const RHYTHM_ELEMENTS = "[data-rhythm-surface], [data-rhythm-snap], [data-rhythm-dock-align]"

const inQuietRegion = (node: Node): boolean => {
  const element = node instanceof Element ? node : node.parentElement
  return element !== null && element.closest(QUIET_REGIONS) !== null
}

/** Whether a mutation added or removed a surface, a snap block or a docked bar. */
const movesRhythmElements = (record: MutationRecord): boolean =>
  [...record.addedNodes, ...record.removedNodes].some(
    (node) => node instanceof Element && (node.matches(RHYTHM_ELEMENTS) || node.querySelector(RHYTHM_ELEMENTS) !== null)
  )

/**
 * Keeps the app shell on the rhythm grid: snaps blocks whenever the DOM or viewport changes, draws the grid and heat
 * bands in `mode`, installs the window audit hooks, and reports each new audit summary for the badge.
 *
 * Everything it holds is its own: the baseline cache, the observers, the heat layer, and the audit hooks, which it
 * removes on unmount only if they are still the ones it installed. Mutations inside the editor's highlight and
 * gutter and the tree's viewport are ignored, and with the grid off only structural changes re-snap, so typing,
 * caret moves and panning never schedule layout passes.
 */
export const AttachRhythmOverlay = Mount.makeStream(
  "AttachRhythmOverlay",
  { args: { mode: RhythmGridMode } },
  (root: HTMLElement, { mode: initial }, changes) =>
    Stream.callback<RhythmReport>(
      Effect.fnUntraced(function* (queue) {
        let mode: RhythmGridMode = initial
        let frame = 0
        let settle: ReturnType<typeof setTimeout> | undefined
        let reported = ""
        let mounted = true
        const cache: BaselineCache = new Map()
        const layer = document.createElement("div")
        layer.className = "rhythm-heatmap-layer"
        layer.setAttribute("aria-hidden", "true")

        const report = (summary: RhythmReport) => {
          const signature = signatureOf(summary)
          if (signature === reported) return
          reported = signature
          Queue.offerUnsafe(queue, summary)
        }
        // Both the frame and the settle timer land here; each clears only its own handle, so neither loses track of
        // the other and unmount can always cancel whatever is still pending.
        const sync = () => {
          if (!mounted) return
          if (mode === "off") {
            snapBlocks(root)
            syncSurfaces(root, "off")
            layer.replaceChildren()
            report(null)
            return
          }
          const { samples, summary } = auditOf(root, cache, mode)
          paintHeat(layer, samples, summary)
          report(summary)
        }
        const schedule = () => {
          if (!mounted) return
          if (frame === 0) frame = requestAnimationFrame(onFrame)
          if (settle !== undefined) clearTimeout(settle)
          settle = setTimeout(onSettle, 160)
        }
        const onFrame = () => {
          frame = 0
          sync()
        }
        const onSettle = () => {
          settle = undefined
          sync()
        }
        const resizes = new ResizeObserver(schedule)
        const observe = () => {
          resizes.disconnect()
          resizes.observe(root)
          for (const surface of root.querySelectorAll("[data-rhythm-surface], [data-rhythm-snap]"))
            resizes.observe(surface)
        }
        const mutations = new MutationObserver((records) => {
          const relevant = records.filter((record) => !inQuietRegion(record.target))
          if (relevant.length === 0) return
          // With the grid off, only a surface or snap block coming or going (or one shown or hidden) can move the grid.
          if (
            mode === "off" &&
            !relevant.some((record) => record.type === "attributes" || movesRhythmElements(record))
          ) {
            return
          }
          observe()
          schedule()
        })
        const audit = (tolerancePx?: number) => {
          const { samples, summary } = auditOf(root, cache, mode, tolerancePx)
          if (mode !== "off") paintHeat(layer, samples, summary)
          return summary
        }
        const onResize = () => schedule()

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            document.body.append(layer)
            mutations.observe(root, {
              childList: true,
              subtree: true,
              attributes: true,
              attributeFilter: ["hidden", "data-rhythm-surface", "data-tab"],
            })
            window.addEventListener("resize", onResize, { passive: true })
            window.visualViewport?.addEventListener("resize", onResize, { passive: true })
            // Web fonts change every baseline once they load; a mount that has ended by then does nothing.
            void document.fonts?.ready.then(() => {
              if (!mounted) return
              cache.clear()
              schedule()
            })
            window.__forkcheckRhythmAudit = audit
            window.__forkcheckHorizontalAudit = auditHorizontal
            observe()
            schedule()
          }),
          () =>
            Effect.sync(() => {
              mounted = false
              if (frame !== 0) cancelAnimationFrame(frame)
              if (settle !== undefined) clearTimeout(settle)
              frame = 0
              settle = undefined
              resizes.disconnect()
              mutations.disconnect()
              window.removeEventListener("resize", onResize)
              window.visualViewport?.removeEventListener("resize", onResize)
              // A newer mount may have installed its own hooks since: leave those.
              if (window.__forkcheckRhythmAudit === audit) delete window.__forkcheckRhythmAudit
              if (
                window.__forkcheckHorizontalAudit === auditHorizontal &&
                window.__forkcheckRhythmAudit === undefined
              ) {
                delete window.__forkcheckHorizontalAudit
              }
              syncSurfaces(root, "off")
              cache.clear()
              layer.remove()
            })
        )
        yield* Stream.runForEach(changes, (args) =>
          Effect.sync(() => {
            if (args.mode === mode) return
            mode = args.mode
            schedule()
          })
        ).pipe(Effect.forkScoped)
      })
    )
)

export interface RhythmBadgeOptions {
  readonly mode: RhythmGridMode
  readonly summary: RhythmReport
}

/** The score badge in the corner while the grid is on. */
export const RhythmBadge = <M>(h: Html.H<M>, options: RhythmBadgeOptions) => {
  const summary = options.summary
  const shown = options.mode !== "off" && summary !== null
  return h.div
    .class(
      "rhythm-grid-badge",
      shown && summary.severeCount > 0 && "rhythm-badge-severe",
      shown && summary.severeCount === 0 && summary.offGridCount > 0 && "rhythm-badge-drift"
    )
    .attrs({ id: "rhythm-grid-badge", "aria-live": "off", hidden: shown ? undefined : "" })
    .children(
      shown
        ? `${options.mode === "swiss" ? "Swiss 24×24" : "24px"} · ${summary.score}/100 · ${summary.offGridCount} off`
        : ""
    )
}
