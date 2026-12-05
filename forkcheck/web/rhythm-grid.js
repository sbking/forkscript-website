// Per-surface 24px Vertical & 24px Horizontal Swiss Grid controller, true DOM
// inline-layout baseline auditor, live drift heatmap renderer, always-on block
// height snap & dock floor alignment, and horizontal plumb/clipping diagnostics.

import {
  baselineDriftPx,
  classifyRhythmDrift,
  dockFloorPaddingForTop,
  lineScoreFromDrift,
  RHYTHM_LOCKED_MAX_PX,
  snapPaddingForHeight,
  summarizeRhythmAudit,
} from './rhythm.js'

// Measure true alphabetic baseline ratio (`ascent / boxHeight`) via DOM inline
// layout (zero-height `vertical-align: baseline` strut next to "Hgpx").
// Immune to Canvas2D fingerprinting farbling in privacy browsers like Brave.
const fontBaselineRatioCache = new Map()

function trueBaselineRatioForElement(el) {
  const cs = getComputedStyle(el)
  const fontSpec = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
  const cached = fontBaselineRatioCache.get(fontSpec)
  if (cached !== undefined) return cached

  if (typeof document !== 'undefined' && document.body) {
    const probe = document.createElement('div')
    probe.dataset.rhythmIgnore = 'true'
    probe.setAttribute('aria-hidden', 'true')
    probe.style.cssText =
      'position:fixed;top:-9999px;left:-9999px;visibility:hidden;pointer-events:none;white-space:nowrap;line-height:normal;margin:0;padding:0;border:0;'
    probe.style.fontStyle = cs.fontStyle
    probe.style.fontWeight = cs.fontWeight
    probe.style.fontSize = cs.fontSize
    probe.style.fontFamily = cs.fontFamily

    const textNode = document.createTextNode('Hgpx')
    const strut = document.createElement('span')
    strut.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline;'
    probe.append(textNode, strut)
    document.body.append(probe)

    const range = document.createRange()
    range.selectNodeContents(textNode)
    const textRect = range.getBoundingClientRect()
    const strutRect = strut.getBoundingClientRect()
    probe.remove()

    if (textRect.height > 0 && Number.isFinite(strutRect.top) && Number.isFinite(textRect.top)) {
      const ratio = (strutRect.top - textRect.top) / textRect.height
      if (ratio > 0.5 && ratio < 0.95) {
        fontBaselineRatioCache.set(fontSpec, ratio)
        return ratio
      }
    }
  }

  const fallback =
    cs.fontFamily.includes('JetBrains') || cs.fontFamily.includes('mono') ? 0.773 : 0.8
  fontBaselineRatioCache.set(fontSpec, fallback)
  return fallback
}

function isScrollableY(el) {
  const overflowY = getComputedStyle(el).overflowY
  return overflowY === 'auto' || overflowY === 'scroll'
}

// Measure scrollable surface content height from real children without reading
// scrollHeight so injected overlays can never inflate scrollable range.
function measureSurfaceContentHeight(el) {
  const surfaceRect = el.getBoundingClientRect()
  const cs = getComputedStyle(el)
  const padBottom = Number.parseFloat(cs.paddingBottom) || 0
  let maxBottom = el.clientHeight

  for (const child of el.children) {
    if (!(child instanceof HTMLElement)) continue
    if (child.classList.contains('rhythm-heatmap-layer')) continue
    const childStyle = getComputedStyle(child)
    if (childStyle.display === 'none' || childStyle.position === 'fixed') continue
    const childRect = child.getBoundingClientRect()
    if (childRect.height <= 0 && childRect.width <= 0) continue
    const marginBottom = Number.parseFloat(childStyle.marginBottom) || 0
    const bottomInContent =
      childRect.bottom - surfaceRect.top + el.scrollTop + marginBottom + padBottom
    if (bottomInContent > maxBottom) maxBottom = bottomInContent
  }

  return Math.max(el.clientHeight, Math.floor(maxBottom))
}

function describeElement(el) {
  const tag = el.tagName.toLowerCase()
  const firstClass = el.classList[0]
  return firstClass ? `${tag}.${firstClass}` : tag
}

function surfaceLabel(el) {
  return el.dataset.rhythmLabel ?? describeElement(el)
}

function shouldSkipSubtree(el, ownerSurface) {
  if (!(el instanceof HTMLElement)) return true
  if (el !== ownerSurface && el.dataset.rhythmActive === 'true') return true
  if (el.dataset.rhythmIgnore === 'true') return true
  // Allow explicitly marked visual layers (e.g. highlighted code <pre class="ed-hl">) to be audited
  if (el.getAttribute('aria-hidden') === 'true' && el.dataset.rhythmAudit !== 'true') return true
  if (
    el.classList.contains('rhythm-grid-badge') ||
    el.classList.contains('rhythm-heatmap-layer') ||
    el.classList.contains('visually-hidden') ||
    el.classList.contains('splitter') ||
    el.classList.contains('stree-viewport') ||
    el.classList.contains('ed-input')
  ) {
    return true
  }
  const tag = el.tagName
  if (tag === 'SVG' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'OPTION') {
    return true
  }
  const cs = getComputedStyle(el)
  if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return true
  return false
}

function clearAllHeatmaps(root) {
  for (const layer of root.querySelectorAll('.rhythm-heatmap-layer')) layer.remove()
}

export function syncRhythmSurfaces(root, mode) {
  const surfaces = root.querySelectorAll('[data-rhythm-surface]')
  if (mode === 'off') {
    clearAllHeatmaps(root)
    for (const el of surfaces) {
      delete el.dataset.rhythmActive
      el.style.removeProperty('--rhythm-surface-h')
    }
    return
  }

  for (const el of surfaces) {
    const kind = el.dataset.rhythmSurface
    const rect = el.getBoundingClientRect()
    const visible = rect.width > 0 && rect.height > 0 && getComputedStyle(el).display !== 'none'

    if (!visible) {
      delete el.dataset.rhythmActive
      el.style.removeProperty('--rhythm-surface-h')
      el.querySelector(':scope > .rhythm-heatmap-layer')?.remove()
      continue
    }

    if (kind === 'chrome') {
      el.dataset.rhythmActive = 'true'
      el.style.removeProperty('--rhythm-surface-h')
      continue
    }

    if (kind === 'scroll') {
      if (isScrollableY(el) || el.scrollHeight > 0) {
        el.dataset.rhythmActive = 'true'
        const contentH = `${measureSurfaceContentHeight(el)}px`
        if (el.style.getPropertyValue('--rhythm-surface-h') !== contentH) {
          el.style.setProperty('--rhythm-surface-h', contentH)
        }
      } else {
        delete el.dataset.rhythmActive
        el.style.removeProperty('--rhythm-surface-h')
        el.querySelector(':scope > .rhythm-heatmap-layer')?.remove()
      }
    }
  }
}

export function auditRhythm(root, tolerancePx = RHYTHM_LOCKED_MAX_PX) {
  const activeSurfaces = root.querySelectorAll('[data-rhythm-active="true"]')
  const samples = []
  const range = document.createRange()

  for (const surface of activeSurfaces) {
    const surfaceRect = surface.getBoundingClientRect()
    if (surfaceRect.width <= 0 || surfaceRect.height <= 0) continue
    const isScroll = surface.dataset.rhythmSurface !== 'chrome'
    const scrollTop = isScroll ? surface.scrollTop : 0
    const scrollLeft = isScroll ? surface.scrollLeft : 0
    const label = surfaceLabel(surface)
    const seenLineBuckets = new Set()

    const walker = document.createTreeWalker(
      surface,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (node instanceof Element) {
            return shouldSkipSubtree(node, surface)
              ? NodeFilter.FILTER_REJECT
              : NodeFilter.FILTER_ACCEPT
          }
          const text = node.textContent
          if (!text || text.trim().length === 0 || text === '\u200b') {
            return NodeFilter.FILTER_REJECT
          }
          return NodeFilter.FILTER_ACCEPT
        },
      },
    )

    let current = walker.nextNode()
    while (current) {
      if (current.nodeType === Node.TEXT_NODE) {
        const parentEl = current.parentElement
        if (parentEl && !shouldSkipSubtree(parentEl, surface)) {
          const baselineRatio = trueBaselineRatioForElement(parentEl)
          range.selectNodeContents(current)
          const rects = range.getClientRects()
          const snippet = (current.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 56)
          const selector = describeElement(parentEl)

          for (const rect of rects) {
            if (rect.width < 1 || rect.height < 6) continue
            if (rect.right < surfaceRect.left - 2 || rect.left > surfaceRect.right + 2) continue

            const rectTop = rect.top - surfaceRect.top + scrollTop
            const rectLeft = rect.left - surfaceRect.left + scrollLeft
            const baselineY = rectTop + rect.height * baselineRatio

            const rowBucket = `${Math.round(baselineY / 4)}:${Math.round(rectLeft / 120)}`
            if (seenLineBuckets.has(rowBucket)) continue
            seenLineBuckets.add(rowBucket)

            const driftPx = Math.round(baselineDriftPx(baselineY) * 10) / 10
            const score = lineScoreFromDrift(driftPx)
            const tier = classifyRhythmDrift(driftPx, tolerancePx)

            samples.push({
              surface: label,
              selector,
              text: snippet,
              baselineY: Math.round(baselineY * 10) / 10,
              driftPx,
              score,
              tier,
              rectTop: Math.round(rectTop * 10) / 10,
              rectLeft: Math.round(rectLeft * 10) / 10,
              rectWidth: Math.round(rect.width),
              rectHeight: Math.round(rect.height),
            })
          }
        }
      }
      current = walker.nextNode()
    }
  }

  return summarizeRhythmAudit(samples, tolerancePx)
}

/**
 * Horizontal Swiss Rhythm, Plumb Shear, Overflow & Right-Edge Clipping Audit.
 */
export function auditHorizontalRhythm() {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const colUnit = vw <= 640 ? 16 : 24
  const isDesktop = vw > 860

  const rectOf = sel => {
    const el = document.querySelector(sel)
    if (!el) return null
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || cs.visibility === 'hidden') return null
    const r = el.getBoundingClientRect()
    if (r.width === 0 && r.height === 0) return null
    return {
      left: Number(r.left.toFixed(1)),
      right: Number(r.right.toFixed(1)),
      top: Number(r.top.toFixed(1)),
      bottom: Number(r.bottom.toFixed(1)),
      width: Number(r.width.toFixed(1)),
      height: Number(r.height.toFixed(1)),
    }
  }

  const modDist = (val, unit) => {
    const rem = ((val % unit) + unit) % unit
    return Number(Math.min(rem, unit - rem).toFixed(1))
  }

  const topbar = rectOf('.topbar')
  const brandMark = rectOf('.brand-mark')
  const select = rectOf('.pane-head .select')
  const blurb = rectOf('.blurb')
  const runBtn = rectOf('#run')
  const resultPane = rectOf('.pane-result')
  const statusBadge = rectOf('.status .badge')
  const firstTab = rectOf('[role="tab"]')
  const firstMetric = rectOf('.metrics > .metric:first-child')
  const treeBarFirst = rectOf('.spine-bar .seg')

  const leftPlumbOrigin = brandMark?.left ?? colUnit
  const shear = (a, b) =>
    a !== undefined && b !== undefined ? Number(Math.abs(a - b).toFixed(1)) : null

  const leftShears = {
    selectVsBrand: shear(select?.left, brandMark?.left),
    runBtnVsBrand: shear(runBtn?.left, brandMark?.left),
    brandVsColUnit: shear(brandMark?.left, colUnit),
  }

  const rightOrigin = resultPane?.left ?? 0
  const rightExpected = rightOrigin + colUnit
  const rightShears = {
    paneOriginModUnit: isDesktop ? modDist(rightOrigin, colUnit) : 0,
    badgeVsExpected: shear(statusBadge?.left, rightExpected),
    tabVsBadge: shear(firstTab?.left, statusBadge?.left),
    treeToggleVsBadge: treeBarFirst ? shear(treeBarFirst.left, statusBadge?.left) : null,
  }

  // Detect any visible chrome or control clipped past viewport right edge
  const clipped = []
  const checkEls = document.querySelectorAll(
    '.topbar button, .pane-head > *, .runbar > *, .status-top > *, .tabs button, .spine-bar button, .graph-foot > *',
  )
  for (const el of checkEls) {
    const cs = getComputedStyle(el)
    if (cs.display === 'none' || cs.visibility === 'hidden') continue
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) continue
    if (r.right > vw + 1.5) {
      clipped.push({
        selector: describeElement(el),
        right: Number(r.right.toFixed(1)),
        vw,
        text: (el.textContent ?? '').trim().slice(0, 32),
      })
    }
  }

  const overflowX = Math.max(0, Math.round(document.documentElement.scrollWidth - vw))
  const maxShearPx = Math.max(
    0,
    ...Object.values(leftShears).filter(v => v !== null),
    ...Object.values(rightShears).filter(v => v !== null),
  )

  return {
    viewport: { width: vw, height: vh },
    colUnit,
    topbarHeight: topbar?.height ?? 0,
    overflowX,
    clippedCount: clipped.length,
    clipped: clipped.slice(0, 8),
    leftPlumbOrigin,
    leftShears,
    rightOrigin,
    rightShears,
    maxShearPx: Number(maxShearPx.toFixed(1)),
    boxes: {
      topbar,
      brandMark,
      select,
      blurb,
      runBtn,
      resultPane,
      statusBadge,
      firstTab,
      firstMetric,
    },
  }
}

function renderRhythmHeatmaps(root, summary) {
  const offendersBySurface = new Map()
  for (const off of summary.offenders) {
    let list = offendersBySurface.get(off.surface)
    if (!list) {
      list = []
      offendersBySurface.set(off.surface, list)
    }
    list.push(off)
  }

  for (const surface of root.querySelectorAll('[data-rhythm-active="true"]')) {
    const label = surfaceLabel(surface)
    const list = offendersBySurface.get(label)
    const existing = surface.querySelector(':scope > .rhythm-heatmap-layer')

    if (!list || list.length === 0) {
      existing?.remove()
      continue
    }

    const layer = existing ?? document.createElement('div')
    if (!existing) {
      layer.className = 'rhythm-heatmap-layer'
      layer.setAttribute('aria-hidden', 'true')
      surface.appendChild(layer)
    }

    const fragment = document.createDocumentFragment()
    let lastLabeledY = -999
    const renderedRows = new Set()
    const sorted = [...list].sort((a, b) => a.baselineY - b.baselineY)

    for (const off of sorted) {
      const top = off.rectTop ?? Math.max(0, off.baselineY - 14)
      const rowKey = Math.round(top / 12)
      if (renderedRows.has(rowKey)) continue
      renderedRows.add(rowKey)

      const band = document.createElement('div')
      band.className = `rhythm-heat-band rhythm-heat-${off.tier}`
      band.style.top = `${Math.max(0, Math.round(top - 3))}px`
      band.style.height = `${Math.max(18, Math.round((off.rectHeight ?? 18) + 4))}px`

      if (top - lastLabeledY >= 36) {
        lastLabeledY = top
        const tag = document.createElement('span')
        tag.className = 'rhythm-heat-tag'
        const sign = off.driftPx >= 0 ? '+' : ''
        tag.textContent = `${sign}${off.driftPx}px · ${off.score}`
        band.appendChild(tag)
      }
      fragment.appendChild(band)
    }

    layer.replaceChildren(fragment)
  }
}

export function snapRhythmBlocks(root) {
  for (const el of root.querySelectorAll('[data-rhythm-snap]')) {
    const rect = el.getBoundingClientRect()
    if (rect.height <= 0) continue
    const nextPad = snapPaddingForHeight(rect.height)
    const nextVal = `${nextPad}px`
    if (el.style.getPropertyValue('--rhythm-snap-pad') !== nextVal) {
      el.style.setProperty('--rhythm-snap-pad', nextVal)
    }
  }

  const isDesktopGrid = window.innerWidth > 860
  for (const dock of root.querySelectorAll('[data-rhythm-dock-align]')) {
    if (!isDesktopGrid) {
      if (dock.style.getPropertyValue('--rhythm-dock-floor') !== '') {
        dock.style.removeProperty('--rhythm-dock-floor')
      }
      continue
    }
    const rect = dock.getBoundingClientRect()
    if (rect.height <= 0) continue
    const currentFloor = Number.parseFloat(dock.style.getPropertyValue('--rhythm-dock-floor')) || 0
    const unpaddedTop = rect.top + currentFloor
    const nextFloor = dockFloorPaddingForTop(unpaddedTop)
    const nextVal = `${nextFloor}px`
    if (dock.style.getPropertyValue('--rhythm-dock-floor') !== nextVal) {
      dock.style.setProperty('--rhythm-dock-floor', nextVal)
    }
  }
}

export function attachRhythmSnapController(root) {
  let rafId = 0
  let settleTimer = 0
  let disposed = false

  const snapAll = () => {
    rafId = 0
    if (!disposed) snapRhythmBlocks(root)
  }

  const scheduleSnap = () => {
    if (disposed) return
    if (rafId === 0) rafId = requestAnimationFrame(snapAll)
    if (settleTimer !== 0) clearTimeout(settleTimer)
    settleTimer = setTimeout(() => {
      settleTimer = 0
      if (!disposed) snapRhythmBlocks(root)
    }, 140)
  }

  const resizeObserver = new ResizeObserver(scheduleSnap)
  const observeTargets = () => {
    resizeObserver.disconnect()
    for (const el of root.querySelectorAll('[data-rhythm-snap]')) resizeObserver.observe(el)
  }

  const mutationObserver = new MutationObserver(() => {
    observeTargets()
    scheduleSnap()
  })
  mutationObserver.observe(root, { childList: true, subtree: true })

  window.addEventListener('resize', scheduleSnap, { passive: true })
  window.visualViewport?.addEventListener('resize', scheduleSnap, { passive: true })
  observeTargets()
  scheduleSnap()

  return () => {
    disposed = true
    if (rafId !== 0) cancelAnimationFrame(rafId)
    if (settleTimer !== 0) clearTimeout(settleTimer)
    resizeObserver.disconnect()
    mutationObserver.disconnect()
    window.removeEventListener('resize', scheduleSnap)
    window.visualViewport?.removeEventListener('resize', scheduleSnap)
  }
}

export function attachRhythmGridController(root, mode, onAudit) {
  window.__forkcheckHorizontalAudit = () => auditHorizontalRhythm()

  if (mode === 'off') {
    delete root.dataset.rhythmGrid
    syncRhythmSurfaces(root, 'off')
    onAudit?.(undefined)
    window.__forkcheckRhythmAudit = tolerancePx => {
      snapRhythmBlocks(root)
      syncRhythmSurfaces(root, 'baseline')
      const summary = auditRhythm(root, tolerancePx)
      syncRhythmSurfaces(root, 'off')
      return summary
    }
    return () => {}
  }

  root.dataset.rhythmGrid = mode
  let rafId = 0
  let settleTimer = 0
  let disposed = false

  const runSync = () => {
    rafId = 0
    if (disposed) return
    snapRhythmBlocks(root)
    syncRhythmSurfaces(root, mode)
    const summary = auditRhythm(root)
    renderRhythmHeatmaps(root, summary)
    onAudit?.(summary)
  }

  const resizeObserver = new ResizeObserver(() => scheduleSync())
  const observeTargets = () => {
    resizeObserver.disconnect()
    resizeObserver.observe(root)
    for (const surface of root.querySelectorAll('[data-rhythm-surface]')) {
      resizeObserver.observe(surface)
      for (const child of surface.children) {
        if (child instanceof HTMLElement && !child.classList.contains('rhythm-heatmap-layer')) {
          resizeObserver.observe(child)
        }
      }
    }
  }

  const scheduleSync = (reobserve = false) => {
    if (disposed) return
    if (reobserve) observeTargets()
    if (rafId === 0) rafId = requestAnimationFrame(runSync)
    if (settleTimer !== 0) clearTimeout(settleTimer)
    settleTimer = setTimeout(() => {
      settleTimer = 0
      if (!disposed) {
        observeTargets()
        runSync()
      }
    }, 160)
  }

  window.__forkcheckRhythmAudit = tolerancePx => {
    snapRhythmBlocks(root)
    syncRhythmSurfaces(root, mode)
    const summary = auditRhythm(root, tolerancePx)
    renderRhythmHeatmaps(root, summary)
    onAudit?.(summary)
    return summary
  }

  const mutationObserver = new MutationObserver(records => {
    const relevant = records.some(rec => {
      if (rec.target instanceof HTMLElement && rec.target.classList.contains('rhythm-heatmap-layer')) return false
      for (const n of rec.addedNodes) {
        if (n instanceof HTMLElement && n.classList.contains('rhythm-heatmap-layer')) return false
      }
      for (const n of rec.removedNodes) {
        if (n instanceof HTMLElement && n.classList.contains('rhythm-heatmap-layer')) return false
      }
      return true
    })
    if (relevant) scheduleSync(true)
  })
  mutationObserver.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'hidden', 'data-rhythm-surface', 'data-tab'],
  })

  const onViewportResize = () => scheduleSync(true)
  window.addEventListener('resize', onViewportResize, { passive: true })
  window.visualViewport?.addEventListener('resize', onViewportResize, { passive: true })
  document.fonts?.ready.then(() => {
    fontBaselineRatioCache.clear()
    scheduleSync(true)
  })
  observeTargets()
  scheduleSync()

  return () => {
    disposed = true
    if (rafId !== 0) cancelAnimationFrame(rafId)
    if (settleTimer !== 0) clearTimeout(settleTimer)
    resizeObserver.disconnect()
    mutationObserver.disconnect()
    window.removeEventListener('resize', onViewportResize)
    window.visualViewport?.removeEventListener('resize', onViewportResize)
    syncRhythmSurfaces(root, 'off')
  }
}
