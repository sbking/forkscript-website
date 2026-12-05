// True Symmetric Expandable Top-Down Decision Tree (plus optional Timeline view).
// Backed by ForkScript's lazy prefix replay & on-demand subtree expansion so it
// renders complete small trees at a glance and expands arbitrarily deep on
// 600-branch or 10,000,000-branch models without a fixed node cap.

const NS = 'http://www.w3.org/2000/svg'
const esc = text =>
  String(text).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]))

const ACTOR_TONES = ['lane-0', 'lane-1', 'lane-2', 'lane-3', 'lane-4']
const ACTOR_COLORS = ['#8fb4ff', '#62c48d', '#edb04c', '#d396f0', '#f0896f']

function svgEl(tag, attrs = {}, text) {
  const node = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== false) node.setAttribute(k, String(v))
  }
  if (text !== undefined) node.textContent = text
  return node
}

function formatCount(n) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 10_000) return `${Math.round(n / 1000)}k`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(n)
}

export function renderStatBadges(stat, { compact = false } = {}) {
  if (!stat) {
    return `<span class="sbadge sbadge-unprobed" title="Not yet explored in global search — click to expand or probe">${compact ? 'explore' : 'unprobed'}</span>`
  }
  const parts = []
  if (stat.fail > 0) {
    parts.push(`<span class="sbadge sbadge-fail" title="${stat.fail} violation(s) in this subtree">${formatCount(stat.fail)} ✗</span>`)
  }
  if (stat.pass > 0) {
    parts.push(`<span class="sbadge sbadge-pass" title="${stat.pass} passing path(s) in this subtree">${formatCount(stat.pass)} ✓</span>`)
  }
  if (stat.pruned > 0 && stat.fail === 0 && stat.pass === 0) {
    parts.push(`<span class="sbadge sbadge-muted" title="${stat.pruned} pruned by assume()">${formatCount(stat.pruned)} ×</span>`)
  }
  if (stat.trunc > 0) {
    parts.push(`<span class="sbadge sbadge-warn" title="${stat.trunc} path(s) hit search budget">+${formatCount(stat.trunc)}…</span>`)
  }
  if (parts.length === 0) {
    return `<span class="sbadge sbadge-unprobed" title="Search frontier — click to expand or probe">frontier</span>`
  }
  return parts.join('')
}

function statPillMeta(stat) {
  if (!stat) return { text: '+ explore', tone: 'unprobed' }
  if (stat.fail > 0 && stat.pass > 0) {
    return { text: `+ ${formatCount(stat.fail)}✗ ${formatCount(stat.pass)}✓`, tone: 'fail' }
  }
  if (stat.fail > 0) return { text: `+ ${formatCount(stat.fail)} ✗`, tone: 'fail' }
  if (stat.pass > 0) {
    return { text: `+ ${formatCount(stat.pass)}${stat.trunc > 0 ? '+' : ''} ✓`, tone: 'pass' }
  }
  if (stat.pruned > 0) return { text: `+ ${formatCount(stat.pruned)} ×`, tone: 'muted' }
  if (stat.trunc > 0) return { text: `+ ${formatCount(stat.trunc)}…`, tone: 'warn' }
  return { text: '+ expand', tone: 'unprobed' }
}

function actorColorMap(actors) {
  const map = new Map()
  for (let i = 0; i < actors.length; i++) map.set(actors[i], ACTOR_COLORS[i % ACTOR_COLORS.length])
  return map
}

function actorToneMap(actors) {
  const map = new Map()
  for (let i = 0; i < actors.length; i++) map.set(actors[i], ACTOR_TONES[i % ACTOR_TONES.length])
  return map
}

// Persistent pan/zoom camera per viewport so clicking nodes never jolts the view
const camera = { x: 0, y: 0, scale: 1, initialized: false, userMoved: false }

export function resetTreeCamera() {
  camera.initialized = false
  camera.userMoved = false
}

function applyCamera(viewportG) {
  viewportG.setAttribute('transform', `translate(${camera.x.toFixed(1)} ${camera.y.toFixed(1)}) scale(${camera.scale.toFixed(3)})`)
}

function fitCameraToBox(viewW, viewH, bounds, { focusPt = null } = {}) {
  const padX = 24
  const padTop = 24
  const padBottom = 24
  const bw = Math.max(1, bounds.maxX - bounds.minX)
  const bh = Math.max(1, bounds.maxY - bounds.minY)
  const fitScale = Math.min((viewW - padX * 2) / bw, (viewH - padTop - padBottom) / bh, 1.0)
  const minReadable = 0.42
  const scale = Math.max(minReadable, fitScale)
  camera.scale = scale

  if (fitScale >= minReadable || !focusPt) {
    // Center the whole visible tree both horizontally and vertically in the viewport
    const cx = (bounds.minX + bounds.maxX) / 2
    const cy = (bounds.minY + bounds.maxY) / 2
    camera.x = viewW / 2 - cx * scale
    camera.y = Math.max(padTop - bounds.minY * scale, viewH / 2 - cy * scale)
  } else {
    // Huge expanded tree: frame around the active/failing node while clamping within bounds
    const minCamX = viewW - padX - bounds.maxX * scale
    const maxCamX = padX - bounds.minX * scale
    const targetX = viewW / 2 - focusPt.x * scale
    camera.x = Math.max(minCamX, Math.min(maxCamX, targetX))

    const minCamY = viewH - padBottom - bounds.maxY * scale
    const maxCamY = padTop - bounds.minY * scale
    const targetY = viewH * 0.55 - focusPt.y * scale
    camera.y = Math.max(minCamY, Math.min(maxCamY, targetY))
  }
  camera.initialized = true
}

// ── Symmetric Top-Down Expandable SVG Tree ──────────────────────────────────
function mountSymmetricTree(
  host,
  {
    treeNodes,
    collapsedKeys,
    selectedKey,
    failingKeys,
    activePathKeys,
    actors,
    prefixStats,
    onSelectNode,
    onExpandNode,
    onToggleCollapse,
    onOpenLeaf,
  },
) {
  const root = treeNodes.get('')
  if (!root) {
    host.innerHTML = '<div class="empty-msg">No decision tree recorded for this run.</div>'
    return { visibleCount: 0, fitNow: () => {} }
  }

  // Build visible children lists respecting user-collapsed subtrees
  const childrenMap = new Map()
  for (const node of treeNodes.values()) {
    if (node.parentKey === null) continue
    if (!childrenMap.has(node.parentKey)) childrenMap.set(node.parentKey, [])
    childrenMap.get(node.parentKey).push(node)
  }
  for (const list of childrenMap.values()) {
    list.sort((a, b) => (a.branchPath[a.branchPath.length - 1] ?? 0) - (b.branchPath[b.branchPath.length - 1] ?? 0))
  }

  const visibleNodes = []
  const visibleKids = new Map()
  function collect(node) {
    visibleNodes.push(node)
    const rawKids = childrenMap.get(node.key) ?? []
    const isCollapsed = collapsedKeys.has(node.key) || !node.expanded
    const kids = isCollapsed ? [] : rawKids
    visibleKids.set(node.key, kids)
    for (const child of kids) collect(child)
  }
  collect(root)

  // Symmetric tidy leaf-slot layout
  const gapX = 88
  const gapY = 88
  const positions = new Map()
  let nextSlot = 0

  function layout(node, depth) {
    const kids = visibleKids.get(node.key) ?? []
    if (kids.length === 0) {
      const slot = nextSlot++
      positions.set(node.key, { x: slot * gapX, y: depth * gapY })
      return slot
    }
    const childSlots = kids.map(c => layout(c, depth + 1))
    const mid = (childSlots[0] + childSlots[childSlots.length - 1]) / 2
    positions.set(node.key, { x: mid * gapX, y: depth * gapY })
    return mid
  }
  layout(root, 0)

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
  for (const [key, pt] of positions) {
    const topPad = key === '' ? 38 : 22
    if (pt.x - 48 < minX) minX = pt.x - 48
    if (pt.x + 48 > maxX) maxX = pt.x + 48
    if (pt.y - topPad < minY) minY = pt.y - topPad
    if (pt.y + 42 > maxY) maxY = pt.y + 42
  }
  const bounds = { minX, maxX, minY, maxY }

  const viewW = Math.max(320, Math.floor(host.clientWidth || 440))
  const viewH = Math.max(240, Math.floor(host.clientHeight || 420))

  const svg = svgEl('svg', {
    class: 'stree-svg',
    width: '100%',
    height: '100%',
    viewBox: `0 0 ${viewW} ${viewH}`,
    role: 'img',
    'aria-label': 'Interactive decision tree',
  })

  const worldG = svgEl('g', { class: 'stree-world' })
  const edgeLayer = svgEl('g', { class: 'stree-edges' })
  const labelLayer = svgEl('g', { class: 'stree-labels' })
  const nodeLayer = svgEl('g', { class: 'stree-nodes' })

  const colors = actorColorMap(actors)
  const r = 13

  // Draw edges & short crisp edge labels
  for (const node of visibleNodes) {
    if (node.parentKey === null) continue
    const from = positions.get(node.parentKey)
    const to = positions.get(node.key)
    if (!from || !to) continue

    const onFail = failingKeys.has(node.key) && failingKeys.has(node.parentKey)
    const onActive = !onFail && activePathKeys.has(node.key) && activePathKeys.has(node.parentKey)

    const y1 = from.y + r
    const y2 = to.y - r
    const midY = (y1 + y2) / 2
    const d = `M${from.x},${y1} C${from.x},${midY} ${to.x},${midY} ${to.x},${y2}`

    const edgeTone = onFail
      ? ' is-fail'
      : onActive
        ? ' is-active'
        : node.kind === 'pass'
          ? ' is-pass'
          : ''

    edgeLayer.append(svgEl('path', { d, class: `stree-edge${edgeTone}` }))

    if (node.edgeLabel) {
      const short = node.edgeLabel.length > 12 ? node.edgeLabel.slice(0, 11) + '…' : node.edgeLabel
      // Place label along the lower half of the Bezier where sibling curves have cleanly diverged
      const t = 0.66
      const lx = from.x + (to.x - from.x) * t
      const ly = y1 + (y2 - y1) * 0.62
      const hasDot = Boolean(node.actor)
      const pillW = Math.max(32, short.length * 5.8 + (hasDot ? 20 : 12))
      const pillCls = [
        'stree-pill',
        onFail ? 'is-fail' : onActive ? 'is-active' : '',
        node.isTrue ? 'is-true' : node.isFalse ? 'is-false' : '',
      ]
        .filter(Boolean)
        .join(' ')

      const g = svgEl('g', { class: pillCls })
      g.append(
        svgEl('rect', {
          x: lx - pillW / 2,
          y: ly - 8,
          width: pillW,
          height: 16,
          rx: 4,
          class: 'stree-pill-bg',
        }),
      )
      if (hasDot) {
        g.append(
          svgEl('circle', {
            cx: lx - pillW / 2 + 8,
            cy: ly,
            r: 2.8,
            fill: colors.get(node.actor) ?? '#8fb4ff',
          }),
          svgEl(
            'text',
            { x: lx - pillW / 2 + 14, y: ly + 3.2, class: 'stree-pill-text' },
            short,
          ),
        )
      } else {
        g.append(
          svgEl(
            'text',
            { x: lx, y: ly + 3.2, 'text-anchor': 'middle', class: 'stree-pill-text' },
            short,
          ),
        )
      }
      labelLayer.append(g)
    }
  }

  // Draw nodes
  for (const node of visibleNodes) {
    const pt = positions.get(node.key)
    const isSelected = node.key === selectedKey
    const onFail = failingKeys.has(node.key)
    const onActive = activePathKeys.has(node.key)
    const isLeaf = node.kind === 'pass' || node.kind === 'fail' || node.kind === 'pruned' || node.kind === 'truncated'
    const rawKids = childrenMap.get(node.key) ?? []
    const isCollapsed = !isLeaf && (collapsedKeys.has(node.key) || !node.expanded || rawKids.length === 0)
    const stat = prefixStats[node.key]

    const nodeCls = [
      'stree-node',
      `kind-${node.kind}`,
      node.key === '' ? 'is-root' : '',
      onFail ? 'is-fail' : onActive ? 'is-active' : '',
      isSelected ? 'is-selected' : '',
      isCollapsed ? 'is-collapsed' : '',
    ]
      .filter(Boolean)
      .join(' ')

    const g = svgEl('g', {
      class: nodeCls,
      transform: `translate(${pt.x} ${pt.y})`,
      tabindex: 0,
      role: 'button',
      'aria-label': `${node.kind}: ${node.prompt || node.edgeLabel || node.message || 'start'}`,
    })

    if (isSelected) {
      g.append(svgEl('circle', { r: r + 5, class: 'node-ring' }))
    }
    g.append(svgEl('circle', { r, class: 'stree-dot' }))

    if (node.kind === 'pass') {
      g.append(
        svgEl('path', {
          d: 'M-4.2,0.4 L-1.2,3.4 L4.6,-3.0',
          class: 'tree-icon tree-icon-pass',
        }),
      )
    } else if (node.kind === 'fail') {
      g.append(
        svgEl('path', {
          d: 'M-3.6,-3.6 L3.6,3.6 M3.6,-3.6 L-3.6,3.6',
          class: 'tree-icon tree-icon-fail',
        }),
      )
    } else {
      const glyph =
        node.kind === 'choice'
          ? '?'
          : node.kind === 'async'
            ? 'A'
            : node.kind === 'pruned'
              ? '×'
              : node.kind === 'truncated'
                ? '…'
                : node.kind === 'schedule'
                  ? 'S'
                  : '·'
      g.append(
        svgEl('text', { class: 'stree-glyph', 'text-anchor': 'middle', dy: '0.36em' }, glyph),
      )
    }

    // Subtle root badge above root node
    if (node.key === '') {
      const rootMeta = statPillMeta(stat)
      const rootText = rootMeta.text.replace(/^\+\s*/, '')
      g.append(
        svgEl('text', { y: -r - 7, 'text-anchor': 'middle', class: 'stree-root-label' }, `start · ${rootText}`),
      )
    }

    // Collapsed internal node: crisp clickable "+ 219 ✓" / "+ 1 ✗" / "+ explore" badge below circle
    if (isCollapsed) {
      const meta = statPillMeta(stat)
      const bw = Math.max(44, meta.text.length * 5.6 + 12)
      const by = isSelected ? r + 9 : r + 6
      g.append(
        svgEl('rect', {
          x: -bw / 2,
          y: by,
          width: bw,
          height: 16,
          rx: 4,
          class: `sib-badge-bg tone-${meta.tone}`,
        }),
        svgEl(
          'text',
          { y: by + 11, 'text-anchor': 'middle', class: `sib-badge-text tone-${meta.tone}` },
          meta.text,
        ),
      )
    }

    const tipLines = [
      node.edgeLabel ? `Branch: ${node.edgeLabel}` : 'Start (root)',
      node.prompt ? `Fork: ${node.prompt}` : '',
      node.message ? node.message : '',
      isCollapsed ? 'Click to expand this subtree' : !isLeaf ? 'Double-click to collapse' : 'Double-click to open Swimlane',
    ].filter(Boolean)
    g.append(svgEl('title', {}, tipLines.join('\n')))

    g.addEventListener('click', ev => {
      ev.stopPropagation()
      if (isCollapsed) onExpandNode?.(node)
      else onSelectNode?.(node)
    })
    g.addEventListener('dblclick', ev => {
      ev.stopPropagation()
      if (isLeaf) onOpenLeaf?.(node)
      else onToggleCollapse?.(node)
    })
    g.addEventListener('keydown', ev => {
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault()
        if (isCollapsed) onExpandNode?.(node)
        else onSelectNode?.(node)
      }
    })
    nodeLayer.append(g)
  }

  worldG.append(edgeLayer, labelLayer, nodeLayer)
  svg.append(worldG)
  host.replaceChildren(svg)

  const focusNode =
    (selectedKey !== null && positions.get(selectedKey)) ||
    visibleNodes.find(n => n.kind === 'fail') && positions.get(visibleNodes.find(n => n.kind === 'fail').key) ||
    positions.get('')

  if (!camera.initialized || !camera.userMoved) {
    fitCameraToBox(viewW, viewH, bounds, { focusPt: focusNode })
  }
  applyCamera(worldG)

  // Pan & mouse-wheel zoom directly on the SVG viewport (zero scrollbars!)
  svg.addEventListener(
    'wheel',
    ev => {
      ev.preventDefault()
      camera.userMoved = true
      const rect = svg.getBoundingClientRect()
      const mx = ev.clientX - rect.left
      const my = ev.clientY - rect.top
      const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12
      const nextScale = Math.max(0.22, Math.min(2.4, camera.scale * factor))
      const ratio = nextScale / camera.scale
      camera.x = mx - (mx - camera.x) * ratio
      camera.y = my - (my - camera.y) * ratio
      camera.scale = nextScale
      applyCamera(worldG)
    },
    { passive: false },
  )

  svg.addEventListener('pointerdown', ev => {
    if (ev.target.closest('.stree-node')) return
    const startX = ev.clientX
    const startY = ev.clientY
    const origX = camera.x
    const origY = camera.y
    svg.classList.add('is-panning')
    svg.setPointerCapture(ev.pointerId)
    const onMove = moved => {
      if (Math.abs(moved.clientX - startX) > 2 || Math.abs(moved.clientY - startY) > 2) {
        camera.userMoved = true
      }
      camera.x = origX + (moved.clientX - startX)
      camera.y = origY + (moved.clientY - startY)
      applyCamera(worldG)
    }
    const onStop = () => {
      svg.classList.remove('is-panning')
      svg.removeEventListener('pointermove', onMove)
    }
    svg.addEventListener('pointermove', onMove)
    svg.addEventListener('pointerup', onStop, { once: true })
    svg.addEventListener('pointercancel', onStop, { once: true })
  })

  return {
    visibleCount: visibleNodes.length,
    fitNow() {
      camera.userMoved = false
      const rw = Math.max(320, Math.floor(host.clientWidth || 440))
      const rh = Math.max(240, Math.floor(host.clientHeight || 420))
      fitCameraToBox(rw, rh, bounds, { focusPt: null })
      applyCamera(worldG)
    },
    zoomBy(factor) {
      camera.userMoved = true
      const rw = Math.max(320, Math.floor(host.clientWidth || 440))
      const rh = Math.max(240, Math.floor(host.clientHeight || 420))
      const cx = rw / 2
      const cy = rh / 2
      const nextScale = Math.max(0.22, Math.min(2.4, camera.scale * factor))
      const ratio = nextScale / camera.scale
      camera.x = cx - (cx - camera.x) * ratio
      camera.y = cy - (cy - camera.y) * ratio
      camera.scale = nextScale
      applyCamera(worldG)
    },
  }
}

// ── Optional Linear Timeline View ───────────────────────────────────────────
const PASS_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.4 6.6 11.4 12.6 4.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
const FAIL_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5 11.5 11.5M11.5 4.5 4.5 11.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'

function renderTimelineInto(host, { spineData, actors, prefixStats, selectedKey, formatEncodedValue, onSelectPrefix, onChooseBranch, onOpenLeaf }) {
  if (!spineData) {
    host.innerHTML = '<div class="empty-msg">Select a node in the tree to view its timeline.</div>'
    return
  }
  const { spine, terminal } = spineData
  const tones = actorToneMap(actors)
  const leafTone = terminal.kind === 'fail' ? 'is-fail' : terminal.kind === 'pass' ? 'is-pass' : 'is-warn'
  const leafKey = terminal.branchPath.join(',')

  const renderSteps = steps => {
    if (!steps?.length) return ''
    const rows = steps
      .map(s => `<div class="auto-step"><span class="auto-actor ${tones.get(s.actor) ?? 'lane-0'}"><i class="lane-dot"></i>${esc(s.actor)}</span><span class="auto-ev">${esc(s.event)}</span></div>`)
      .join('')
    return `<div class="spine-row spine-row-auto"><div class="spine-rail"><span class="rail-tick"></span></div><div class="auto-strip">${rows}</div></div>`
  }

  const forksHtml = spine
    .map((fork, idx) => {
      const fKey = fork.prefixBefore.join(',')
      const isSelected = selectedKey === fKey
      const dot = fork.kind === 'choice' ? '?' : fork.kind === 'async' ? 'A' : 'S'
      const dotCls = fork.kind === 'choice' ? 'dot-choice' : fork.kind === 'async' ? 'dot-async' : 'dot-sched'
      const tag = fork.kind === 'choice' ? 'FAULT' : fork.kind === 'async' ? 'ASYNC' : 'SCHED'
      const tagCls = fork.kind === 'choice' ? 'tag-amber' : 'tag-blue'
      const chips = fork.options
        .slice(0, 8)
        .map(opt => {
          const isChosen = opt.index === fork.chosenIndex
          const pKey = fork.prefixBefore.concat(opt.index).join(',')
          const stat = prefixStats[pKey]
          const cls = ['branch-chip', isChosen ? `is-chosen ${leafTone}` : 'is-sibling', opt.isTrue ? 'is-true' : '', opt.actor ? tones.get(opt.actor) ?? 'lane-0' : ''].filter(Boolean).join(' ')
          const lead = opt.actor ? '<i class="lane-dot"></i>' : isChosen ? '<span class="chip-mark">▸</span>' : '<span class="chip-mark">↱</span>'
          return `<button type="button" class="${cls}" data-tl-fork="${idx}" data-tl-opt="${opt.index}">${lead}<span class="chip-label">${esc(opt.label)}</span><span class="chip-stat">${renderStatBadges(stat, { compact: true })}</span></button>`
        })
        .join('')
      return `${renderSteps(fork.stepsBefore)}
        <div class="spine-row spine-row-fork${isSelected ? ' is-selected' : ''}" data-tl-key="${esc(fKey)}">
          <div class="spine-rail"><span class="rail-dot ${dotCls}">${dot}</span></div>
          <div class="spine-card fork-card">
            <div class="card-head">
              <span class="kind-pill ${tagCls}">${tag}</span>
              <span class="fork-prompt">${esc(fork.prompt)}</span>
              <span class="depth-tag">d${idx + 1}</span>
            </div>
            <div class="branch-chips">${chips}</div>
          </div>
        </div>`
    })
    .join('')

  const leafIcon = terminal.kind === 'pass' ? PASS_SVG : terminal.kind === 'fail' ? FAIL_SVG : '…'
  const leafTitle = terminal.kind === 'pass' ? 'PASSED BRANCH' : terminal.kind === 'fail' ? 'ASSERTION FAILED' : terminal.kind.toUpperCase()
  const leafHtml = `${renderSteps(terminal.stepsBefore)}
    <div class="spine-row spine-row-leaf ${leafTone}${selectedKey === leafKey ? ' is-selected' : ''}" data-tl-key="${esc(leafKey)}">
      <div class="spine-rail"><span class="rail-dot dot-leaf ${leafTone}">${leafIcon}</span></div>
      <div class="spine-card leaf-card ${leafTone}">
        <div class="card-head">
          <span class="leaf-title ${leafTone}">${leafTitle}</span>
          <button type="button" class="leaf-open-btn" id="tl-open-swim">Open in Swimlane →</button>
        </div>
        <div class="leaf-msg">${esc(terminal.message)}</div>
      </div>
    </div>`

  host.innerHTML = `<div class="spine-list ${leafTone}">${forksHtml}${leafHtml}</div>`
  for (const row of host.querySelectorAll('[data-tl-key]')) {
    row.addEventListener('click', ev => {
      if (ev.target.closest('button[data-tl-opt], #tl-open-swim')) return
      onSelectPrefix?.(row.dataset.tlKey)
    })
  }
  for (const btn of host.querySelectorAll('button[data-tl-opt]')) {
    btn.addEventListener('click', ev => {
      ev.stopPropagation()
      onChooseBranch?.(Number(btn.dataset.tlFork), Number(btn.dataset.tlOpt))
    })
  }
  const openBtn = host.querySelector('#tl-open-swim')
  if (openBtn) openBtn.onclick = ev => { ev.stopPropagation(); onOpenLeaf?.() }
}

// ── Main Entry Point ────────────────────────────────────────────────────────
export function renderDecisionTreeView(
  container,
  {
    mode = 'tree',
    result,
    treeNodes,
    collapsedKeys,
    selectedKey,
    failingKeys,
    activePathKeys,
    spineData,
    prefixStats,
    probing,
    formatEncodedValue,
    onModeChange,
    onSelectNode,
    onExpandNode,
    onToggleCollapse,
    onOpenLeaf,
    onResetView,
    onProbeSelected,
    onSelectPrefix,
    onChooseBranch,
  },
) {
  if (!result || result.status === 'ERROR') {
    container.innerHTML = `<div class="empty-msg">${esc(result?.error ?? 'Run a model to explore its decision tree.')}</div>`
    return { visibleCount: 0 }
  }

  const actors = result.actors?.length ? result.actors : spineData?.actors ?? []

  container.innerHTML = `
    <div class="spine-bar" data-rhythm-surface="chrome" data-rhythm-label="tree-bar">
      <div class="seg seg-xs" role="group" aria-label="View mode">
        <button type="button" data-tree-mode="tree" aria-pressed="${mode === 'tree'}">Tree</button>
        <button type="button" data-tree-mode="timeline" aria-pressed="${mode === 'timeline'}">Timeline</button>
      </div>
      <div class="tree-tools">
        ${
          mode === 'tree'
            ? `<button type="button" class="exp-btn" id="btn-zoom-out" title="Zoom out">−</button>
               <button type="button" class="exp-btn" id="btn-fit" title="Fit tree to viewport">Fit</button>
               <button type="button" class="exp-btn" id="btn-zoom-in" title="Zoom in">+</button>
               <button type="button" class="exp-btn" id="btn-tree-reset" title="Reset expanded branches">Reset</button>`
            : ''
        }
        <button type="button" class="exp-btn" id="btn-probe-cur"${probing ? ' disabled' : ''} title="Run a bounded 400-branch ForkScript search rooted at the selected node">${probing ? 'Probing…' : 'Probe'}</button>
      </div>
    </div>
    <div class="${mode === 'tree' ? 'stree-viewport' : 'spine-scroll'}" id="tree-viewport" ${mode === 'tree' ? 'data-rhythm-ignore="true"' : 'data-rhythm-surface="scroll" data-rhythm-label="timeline"'}></div>
  `

  const viewport = container.querySelector('#tree-viewport')
  let visibleCount = 0

  if (mode === 'tree') {
    const api = mountSymmetricTree(viewport, {
      treeNodes,
      collapsedKeys,
      selectedKey,
      failingKeys,
      activePathKeys,
      actors,
      prefixStats,
      onSelectNode,
      onExpandNode,
      onToggleCollapse,
      onOpenLeaf,
    })
    visibleCount = api.visibleCount
    const fitBtn = container.querySelector('#btn-fit')
    if (fitBtn) fitBtn.onclick = () => api.fitNow()
    const zIn = container.querySelector('#btn-zoom-in')
    if (zIn) zIn.onclick = () => api.zoomBy(1.22)
    const zOut = container.querySelector('#btn-zoom-out')
    if (zOut) zOut.onclick = () => api.zoomBy(1 / 1.22)
    const resetBtn = container.querySelector('#btn-tree-reset')
    if (resetBtn) resetBtn.onclick = () => onResetView?.()
  } else {
    renderTimelineInto(viewport, {
      spineData,
      actors,
      prefixStats,
      selectedKey,
      formatEncodedValue,
      onSelectPrefix,
      onChooseBranch,
      onOpenLeaf: () => onOpenLeaf?.(treeNodes.get(selectedKey)),
    })
    visibleCount = spineData?.spine?.length ?? 0
  }

  for (const btn of container.querySelectorAll('button[data-tree-mode]')) {
    btn.addEventListener('click', () => onModeChange?.(btn.dataset.treeMode))
  }
  const probeBtn = container.querySelector('#btn-probe-cur')
  if (probeBtn) probeBtn.onclick = () => onProbeSelected?.()

  return { visibleCount }
}
