import { createEditor } from './editor.js'
import { formatEncodedValue } from './browser-engine.js'
import { MODELS } from './models.js'
import { renderDecisionTreeView, renderStatBadges, resetTreeCamera } from './tree.js'
import { attachRhythmGridController, attachRhythmSnapController } from './rhythm-grid.js'

const $ = id => document.getElementById(id)
const esc = text =>
  String(text).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]))

const byId = new Map(MODELS.map(m => [m.id, m]))
const ACTOR_TONES = ['lane-0', 'lane-1', 'lane-2', 'lane-3', 'lane-4']

const state = {
  modelId: MODELS[0].id,
  variant: 'buggy',
  source: MODELS[0].variants.buggy.source,
  edited: false,
  strategy: 'bfs',
  maxBranches: 4096,
  maxDepth: 48,
  tab: 'swimlane',
  treeMode: 'tree',
  result: null,
  prefixStats: {},
  treeNodes: new Map(),
  collapsedKeys: new Set(),
  selectedKey: '',
  spine: null,
  probing: false,
  lastProbe: null,
  activeTrace: [],
  activeDecisions: [],
  activeFailure: null,
  selectedStep: 0,
  runId: 0,
  checkEpoch: 0,
  busy: false,
}

// ── Worker management ───────────────────────────────────────────────────────
let worker = null
const pendingCalls = new Map()

function bootWorker() {
  if (worker) worker.terminate()
  for (const [, pending] of pendingCalls) pending.resolve({ ok: false, cancelled: true })
  pendingCalls.clear()

  worker = new Worker(new URL('./check-worker.js', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data }) => {
    if (data.ready) {
      $('vm').dataset.state = 'ready'
      $('vm-text').textContent = 'ForkScript VM · running in this tab'
      return
    }
    const pending = pendingCalls.get(data.id)
    if (pending) {
      pendingCalls.delete(data.id)
      pending.resolve(data.result)
    }
  }
  worker.onerror = err => {
    $('vm').dataset.state = 'error'
    $('vm-text').textContent = 'Worker error'
    for (const [, pending] of pendingCalls) {
      pending.resolve({
        ok: false,
        status: 'ERROR',
        error: err.message,
        reasons: [],
        actors: [],
        counterexamples: [],
        prefixStats: {},
        metrics: { branches: 0, completed: 0, assumptionsPruned: 0, scheduleForks: 0, choiceForks: 0, maxDepthReached: 0, elapsedMs: 0 },
      })
    }
    pendingCalls.clear()
  }
}

function callWorker(payload, { cancelExisting = false } = {}) {
  if (cancelExisting && pendingCalls.size > 0) bootWorker()
  const id = ++state.runId
  return new Promise(resolve => {
    pendingCalls.set(id, { resolve })
    worker.postMessage({ id, ...payload })
  })
}

// ── Diff computation & source line matching ─────────────────────────────────
function diffLines(current, other) {
  const a = current.split('\n')
  const b = other.split('\n')
  const m = a.length
  const n = b.length
  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1))
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const changed = new Set()
  let i = 0
  let j = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) { i++; j++ }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { changed.add(i + 1); i++ }
    else j++
  }
  while (i < m) { changed.add(i + 1); i++ }
  return changed
}

function findSourceLine(source, kind, prompt) {
  if (!source) return 0
  const lines = source.split('\n')
  if (kind === 'choice' && prompt) {
    const exact = lines.findIndex(line => line.includes(prompt))
    if (exact >= 0) return exact + 1
    const words = prompt.split(/\s+/).slice(-2).join(' ')
    if (words.length >= 6) {
      const approx = lines.findIndex(
        line => (line.includes('m.maybe(') || line.includes('m.choose(')) && line.includes(words),
      )
      if (approx >= 0) return approx + 1
    }
  }
  if (kind === 'async') {
    const idx = lines.findIndex(line => line.includes('m.exploreAsync('))
    if (idx >= 0) return idx + 1
  }
  if (kind === 'fail') {
    const idx = lines.findIndex(line => line.includes('m.assert('))
    if (idx >= 0) return idx + 1
  }
  return 0
}

// ── Tree Data Helpers ───────────────────────────────────────────────────────
function keyOfPath(bp) {
  return bp && bp.length ? bp.join(',') : ''
}

function ancestorsOfKey(key) {
  const set = new Set([''])
  if (!key) return set
  const parts = key.split(',')
  for (let i = 1; i <= parts.length; i++) {
    set.add(parts.slice(0, i).join(','))
  }
  return set
}

function mergeTreeNodes(incoming) {
  for (const raw of incoming ?? []) {
    const prev = state.treeNodes.get(raw.key)
    if (!prev) {
      state.treeNodes.set(raw.key, { ...raw })
    } else {
      // Preserve richer metadata when merging deeper slices or spine nodes
      state.treeNodes.set(raw.key, {
        ...prev,
        ...raw,
        kind: raw.kind && raw.kind !== 'pending' ? raw.kind : prev.kind,
        prompt: raw.prompt || prev.prompt,
        message: raw.message || prev.message,
        edgeLabel: raw.edgeLabel || prev.edgeLabel,
        actor: raw.actor ?? prev.actor,
        isTrue: raw.isTrue || prev.isTrue,
        isFalse: raw.isFalse || prev.isFalse,
        childrenCount: Math.max(prev.childrenCount ?? 0, raw.childrenCount ?? 0),
        expanded: prev.expanded || raw.expanded,
      })
    }
  }
}

function spliceSpineIntoTree(spineData) {
  if (!spineData) return
  const { spine, terminal } = spineData
  for (const fork of spine) {
    const fKey = keyOfPath(fork.prefixBefore)
    const parentKey = fork.prefixBefore.length > 0 ? keyOfPath(fork.prefixBefore.slice(0, -1)) : null
    mergeTreeNodes([
      {
        key: fKey,
        parentKey,
        branchPath: fork.prefixBefore.slice(),
        depth: fork.prefixBefore.length,
        kind: fork.kind,
        prompt: fork.prompt,
        childrenCount: fork.options.length,
        expanded: true,
        edgeLabel: state.treeNodes.get(fKey)?.edgeLabel ?? '',
        actor: state.treeNodes.get(fKey)?.actor ?? null,
        isTrue: state.treeNodes.get(fKey)?.isTrue ?? false,
        isFalse: state.treeNodes.get(fKey)?.isFalse ?? false,
        message: '',
      },
    ])
    for (const opt of fork.options) {
      const cBp = fork.prefixBefore.concat(opt.index)
      const cKey = keyOfPath(cBp)
      if (!state.treeNodes.has(cKey)) {
        state.treeNodes.set(cKey, {
          key: cKey,
          parentKey: fKey,
          branchPath: cBp,
          depth: cBp.length,
          kind: 'pending',
          edgeLabel: opt.label,
          prompt: '',
          actor: opt.actor ?? null,
          isTrue: Boolean(opt.isTrue),
          isFalse: Boolean(opt.isFalse),
          message: '',
          childrenCount: 0,
          expanded: false,
        })
      }
    }
  }

  const tBp = terminal.branchPath
  const tKey = keyOfPath(tBp)
  const tParent = tBp.length > 0 ? keyOfPath(tBp.slice(0, -1)) : null
  mergeTreeNodes([
    {
      key: tKey,
      parentKey: tParent,
      branchPath: tBp.slice(),
      depth: tBp.length,
      kind: terminal.kind,
      message: terminal.message,
      expanded: true,
      edgeLabel: state.treeNodes.get(tKey)?.edgeLabel ?? '',
      actor: state.treeNodes.get(tKey)?.actor ?? null,
      isTrue: state.treeNodes.get(tKey)?.isTrue ?? false,
      isFalse: state.treeNodes.get(tKey)?.isFalse ?? false,
      prompt: '',
      childrenCount: 0,
    },
  ])
}

// ── Editor setup ────────────────────────────────────────────────────────────
let liveTimer = null
const editor = createEditor($('editor'), {
  onChange(value) {
    state.source = value
    const bundled = byId.get(state.modelId).variants[state.variant].source
    state.edited = value !== bundled
    $('reset').hidden = !state.edited
    updateDiffMarks()
    if ($('live').checked) {
      clearTimeout(liveTimer)
      liveTimer = setTimeout(() => executeCheck(), 260)
    }
  },
  onRun: () => executeCheck(),
  onCursor(line, col) {
    $('cursor').textContent = `Ln ${line}, Col ${col}`
  },
})

function updateDiffMarks() {
  const model = byId.get(state.modelId)
  const otherKey = state.variant === 'buggy' ? 'fixed' : 'buggy'
  const diff = diffLines(state.source, model.variants[otherKey].source)
  const errLine = state.result?.errorLine ?? 0
  editor.setMarks({ diff, error: errLine })

  const note = $('diffnote')
  if (diff.size > 0 && !state.edited) {
    const first = Math.min(...diff)
    note.hidden = false
    note.textContent = `${diff.size} ${diff.size === 1 ? 'line differs' : 'lines differ'} from ${otherKey}`
    note.onclick = () => editor.revealLine(first, true)
    return first
  }
  note.hidden = true
  return 0
}

// ── Model & Variant loading ─────────────────────────────────────────────────
function populateModelSelect() {
  const sel = $('model')
  sel.innerHTML = MODELS.map(m => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')
}

function loadModel(modelId = state.modelId, variant = state.variant, { revealDiff = false } = {}) {
  const model = byId.get(modelId) ?? MODELS[0]
  state.modelId = model.id
  state.variant = variant === 'fixed' ? 'fixed' : 'buggy'
  state.source = model.variants[state.variant].source
  state.edited = false

  $('model').value = state.modelId
  $('file').textContent = model.variants[state.variant].file
  $('reset').hidden = true
  $('blurb').textContent = model.blurb
  $('blurb-variant').textContent = `${state.variant === 'buggy' ? 'Buggy' : 'Fixed'}: ${model.variants[state.variant].summary}`
  document.body.dataset.variant = state.variant

  for (const btn of $('variant').querySelectorAll('button')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.variant === state.variant))
  }

  editor.setValue(state.source)
  const firstDiff = updateDiffMarks()
  if (revealDiff && firstDiff) editor.revealLine(firstDiff)
  syncHash()
  executeCheck()
}

// ── Execution, Lazy Node Expansion, Replay & Subtree Probing ────────────────
function applyActiveSpine(spineData, selectKey) {
  state.spine = spineData
  if (!spineData) return
  spliceSpineIntoTree(spineData)

  if (selectKey !== undefined) state.selectedKey = selectKey
  state.activeTrace = spineData.trace ?? []
  state.activeDecisions = spineData.terminal.decisions ?? []
  state.activeFailure =
    spineData.terminal.kind === 'fail'
      ? {
          message: spineData.terminal.message,
          decisions: spineData.terminal.decisions,
          branchPath: spineData.terminal.branchPath,
          trace: spineData.trace,
        }
      : null
  state.selectedStep = Math.max(0, state.activeTrace.length - 1)
}

function rebuildInitialTree() {
  state.treeNodes = new Map()
  state.collapsedKeys = new Set()
  resetTreeCamera()
  if (state.result?.initialTreeNodes) mergeTreeNodes(state.result.initialTreeNodes)
  if (state.result?.initialSpine) spliceSpineIntoTree(state.result.initialSpine)
}

async function executeCheck() {
  const epoch = ++state.checkEpoch
  state.busy = true
  state.probing = false
  state.lastProbe = null
  $('run-label').textContent = 'Running…'
  $('result').dataset.state = 'running'

  const result = await callWorker(
    {
      type: 'check',
      source: state.source,
      options: {
        strategy: state.strategy,
        maxBranches: state.maxBranches,
        maxDepth: state.maxDepth,
      },
    },
    { cancelExisting: true },
  )

  if (epoch !== state.checkEpoch || result?.cancelled) return

  state.busy = false
  $('run-label').textContent = 'Run Check'
  $('result').dataset.state = 'done'
  $('result').dataset.run = String(state.runId)
  state.result = result
  state.prefixStats = { ...(result.prefixStats ?? {}) }

  rebuildInitialTree()

  if (result.initialSpine) {
    const leafKey = keyOfPath(result.initialSpine.terminal.branchPath)
    applyActiveSpine(result.initialSpine, leafKey)
  } else if (result.counterexamples?.length > 0) {
    const cex = result.counterexamples[0]
    state.spine = null
    state.selectedKey = ''
    state.activeFailure = cex
    state.activeTrace = cex.trace
    state.activeDecisions = cex.decisions
    state.selectedStep = Math.max(0, cex.trace.length - 1)
  } else {
    state.spine = null
    state.selectedKey = ''
    state.activeFailure = null
    state.activeTrace = []
    state.activeDecisions = []
    state.selectedStep = 0
  }

  updateDiffMarks()
  renderAll()
  syncHash()
}

async function selectAndInspectNode(node) {
  if (!node) return
  state.selectedKey = node.key
  renderTree()
  renderInspector()

  const epoch = state.checkEpoch
  const stat = state.prefixStats[node.key]
  const replayPath = stat?.failPath ?? node.branchPath
  const res = await callWorker({
    type: 'inspect',
    source: state.source,
    branchPath: replayPath,
    options: { maxDepth: state.maxDepth },
  })
  if (epoch !== state.checkEpoch || !res?.ok || !res.spine) return
  applyActiveSpine(res.spine, node.key)
  renderTree()
  renderInspector()
  renderSwimlane()
  updateStepper()
}

async function expandTreeNode(node) {
  if (!node) return
  state.selectedKey = node.key
  state.collapsedKeys.delete(node.key)

  // If children were already fetched earlier and simply collapsed, just reveal them!
  const hasFetchedKids = Array.from(state.treeNodes.values()).some(n => n.parentKey === node.key)
  if (node.expanded && hasFetchedKids) {
    selectAndInspectNode(node)
    return
  }

  const epoch = state.checkEpoch
  const stat = state.prefixStats[node.key]
  const replayPath = stat?.failPath ?? node.branchPath
  const [expanded, inspected] = await Promise.all([
    callWorker({
      type: 'expand',
      source: state.source,
      branchPath: node.branchPath,
      options: { maxNodes: 18, maxDepth: state.maxDepth },
    }),
    callWorker({
      type: 'inspect',
      source: state.source,
      branchPath: replayPath,
      options: { maxDepth: state.maxDepth },
    }),
  ])
  if (epoch !== state.checkEpoch) return
  if (expanded?.ok) mergeTreeNodes(expanded.nodes)
  if (inspected?.ok && inspected.spine) applyActiveSpine(inspected.spine, node.key)
  renderTree()
  renderInspector()
  renderSwimlane()
  updateStepper()
}

function toggleCollapseNode(node) {
  if (!node || node.key === '') return
  if (state.collapsedKeys.has(node.key)) {
    state.collapsedKeys.delete(node.key)
  } else {
    state.collapsedKeys.add(node.key)
  }
  renderTree()
  renderInspector()
}

async function probeSubtree(prefixBranchPath) {
  if (state.probing) return
  const epoch = state.checkEpoch
  state.probing = true
  renderTree()
  renderInspector()

  const probeRes = await callWorker({
    type: 'probe',
    source: state.source,
    branchPath: prefixBranchPath,
    options: { maxBranches: 400, maxDepth: state.maxDepth },
  })
  if (epoch !== state.checkEpoch) return
  state.probing = false

  if (probeRes?.ok) {
    const targetKey = keyOfPath(prefixBranchPath)
    for (const [k, stat] of Object.entries(probeRes.prefixStats ?? {})) {
      if (targetKey === '' || k === targetKey || k.startsWith(targetKey + ',')) {
        state.prefixStats[k] = stat
      }
    }
    state.lastProbe = { key: targetKey, prefix: prefixBranchPath, ...probeRes }
  }
  renderTree()
  renderInspector()
}

// ── Rendering: Status Header ────────────────────────────────────────────────
function renderStatus() {
  const res = state.result
  const el = $('status')
  if (!res) { el.innerHTML = ''; return }

  let badge = '', subtitle = '', headline = '', tone = 'idle'
  if (res.status === 'COUNTEREXAMPLE') {
    const cex = res.counterexamples[0]
    tone = 'fail'
    badge = `COUNTEREXAMPLE · ${cex.depth} ${cex.depth === 1 ? 'DECISION' : 'DECISIONS'}`
    subtitle = 'ASSERTION FAILED'
    headline = cex.message
  } else if (res.status === 'PASS') {
    tone = 'pass'
    badge = 'PASS · EXHAUSTIVE'
    subtitle = 'NO INTERLEAVING OR FAULT VIOLATED AN ASSERTION'
    headline = `All ${res.metrics.completed} completed execution paths satisfied every assertion.`
  } else if (res.status === 'TRUNCATED') {
    tone = 'warn'
    badge = 'TRUNCATED · BOUNDED'
    subtitle = `STOPPED AT ${res.reasons.join(', ').toUpperCase()}`
    headline = 'No failure found within budget, but unexplored branches remain.'
  } else {
    tone = 'error'
    badge = 'ERROR'
    subtitle = 'EXECUTION FAILED'
    headline = res.error ?? 'Unknown error'
  }

  el.dataset.status = tone
  const replayText = res.counterexamples?.[0] ? res.counterexamples[0].decisions.join(',') : ''

  el.innerHTML = `
    <div class="status-top">
      <span class="badge badge-${tone}">${esc(badge)}</span>
      <span class="status-sub">${esc(subtitle)}</span>
    </div>
    <div class="status-msg">${esc(headline)}</div>
    <div class="metrics">
      <div class="metric"><span>BRANCHES</span><strong>${res.metrics.branches}</strong></div>
      <div class="metric"><span>COMPLETED</span><strong>${res.metrics.completed}</strong></div>
      <div class="metric"><span>SCHEDULE FORKS</span><strong>${res.metrics.scheduleForks}</strong></div>
      <div class="metric"><span>FAULT FORKS</span><strong>${res.metrics.choiceForks}</strong></div>
      <div class="metric"><span>ELAPSED MS</span><strong>${res.metrics.elapsedMs.toFixed(1)}</strong></div>
    </div>
    <div class="meta-strip">
      <span>${esc(state.strategy)}</span>
      <span>maxBranches <b>${state.maxBranches}</b></span>
      <span>maxDepth <b>${state.maxDepth}</b></span>
      <span>actors <b>${res.actors.length || 1}</b></span>
      ${replayText ? `<span>replay <code>${esc(replayText)}</code> <button type="button" class="copy-btn" id="copy-replay">copy</button></span>` : ''}
    </div>
  `

  const copyBtn = $('copy-replay')
  if (copyBtn) {
    copyBtn.onclick = () => {
      navigator.clipboard?.writeText(replayText)
      copyBtn.textContent = 'copied'
      setTimeout(() => { copyBtn.textContent = 'copy' }, 1100)
    }
  }
}

// ── Rendering: Actor Swimlane Timeline ──────────────────────────────────────
function actorsForTrace(trace) {
  const list = []
  for (const ev of trace) {
    if (ev.kind === 'step' && ev.actor && !list.includes(ev.actor)) list.push(ev.actor)
  }
  return list
}

function renderSwimlane() {
  const container = $('view-swimlane')
  const trace = state.activeTrace
  if (!state.result || state.result.status === 'ERROR') {
    container.innerHTML = `<div class="empty-msg">${esc(state.result?.error ?? 'Run a model to see its execution timeline.')}</div>`
    return
  }
  if (!trace.length) {
    container.innerHTML = `<div class="empty-msg">All ${state.result.metrics.completed} branches passed with no logged steps.</div>`
    return
  }

  const actors = actorsForTrace(trace)
  const actorTone = new Map(actors.map((a, idx) => [a, ACTOR_TONES[idx % ACTOR_TONES.length]]))
  const cols = Math.max(1, actors.length)

  const headerHtml = actors.length
    ? `<div class="swim-head" style="grid-template-columns: 34px repeat(${cols}, minmax(0, 1fr))">
         <div class="swim-num">#</div>
         ${actors.map(a => `<div class="swim-actor ${actorTone.get(a)}"><i class="lane-dot"></i>${esc(a)}</div>`).join('')}
       </div>`
    : ''

  let stepCounter = 0
  const rowsHtml = trace
    .map((ev, idx) => {
      const selected = idx === state.selectedStep ? ' is-selected' : ''
      if (ev.kind === 'step') {
        stepCounter++
        const colIndex = actors.indexOf(ev.actor)
        const cells = actors
          .map((a, c) => {
            if (c !== colIndex) return '<div class="swim-cell is-empty"><span class="swim-wire"></span></div>'
            const detail = ev.detail ? `<span class="swim-detail">${esc(ev.detail)}</span>` : ''
            const compactDiffs = (ev.snapshot?.diffs ?? []).filter(d => !d.startsWith('initial:'))
            const diffBadge = compactDiffs.length > 0 ? `<div class="swim-diff">${esc(compactDiffs.join('; '))}</div>` : ''
            return `<div class="swim-cell"><div class="swim-card ${actorTone.get(a)}"><div class="swim-ev">${esc(ev.event)} ${detail}</div>${diffBadge}</div></div>`
          })
          .join('')
        return `<div class="swim-row${selected}" data-idx="${idx}" style="grid-template-columns: 34px repeat(${cols}, minmax(0, 1fr))"><div class="swim-num">${stepCounter}</div>${cells}</div>`
      }
      if (ev.kind === 'choice') {
        return `<div class="swim-banner is-choice${selected}" data-idx="${idx}"><span class="pill pill-amber">FAULT / CHOICE</span><span class="banner-text">${esc(ev.label)} = <strong>${esc(ev.value)}</strong></span></div>`
      }
      if (ev.kind === 'schedule') {
        return `<div class="swim-banner is-sched${selected}" data-idx="${idx}"><span class="pill pill-blue">SCHEDULER</span><span class="banner-text">ran <strong>${esc(ev.actor)}</strong> <span class="muted">(ready: ${esc(ev.readyActors.join(', '))})</span></span></div>`
      }
      if (ev.kind === 'async') {
        return `<div class="swim-banner is-sched${selected}" data-idx="${idx}"><span class="pill pill-blue">ASYNC SCHEDULE</span><span class="banner-text">[${esc(ev.schedule.join(', '))}] → <code>${esc(ev.value)}</code></span></div>`
      }
      if (ev.kind === 'assert') {
        const diff = ev.snapshot?.diffs?.length ? `<div class="swim-diff">${esc(ev.snapshot.diffs.join(' · '))}</div>` : ''
        return `<div class="swim-banner is-assert${selected}" data-idx="${idx}"><span class="pill pill-red">✗ ASSERTION FAILED</span><div class="banner-text"><strong>${esc(ev.message)}</strong>${diff}</div></div>`
      }
      return ''
    })
    .join('')

  const traceLabel = state.activeFailure
    ? 'COUNTEREXAMPLE SWIMLANE'
    : 'PASSING EXECUTION TRACE (click any node in Decision Tree to inspect another branch)'

  container.innerHTML = `
    <div class="swim-bar"><span>${esc(traceLabel)}</span><span class="muted">← → to step</span></div>
    ${headerHtml}
    <div class="swim-rows">${rowsHtml}</div>
  `

  for (const row of container.querySelectorAll('[data-idx]')) {
    row.addEventListener('click', () => {
      state.selectedStep = Number(row.dataset.idx)
      renderSwimlane(); renderInspector(); updateStepper()
    })
  }
}

// ── Rendering: Inspector (Synced to Selected Tree Node) ─────────────────────
function renderSnapshotFields(currentSnap, prevSnap) {
  if (!currentSnap?.canonical) {
    return '<div class="insp-empty">Add <code>m.watch(() => ({ ... }))</code> to inspect watched state.</div>'
  }
  const parsed = JSON.parse(currentSnap.canonical)
  const prevParsed = prevSnap?.canonical ? JSON.parse(prevSnap.canonical) : null
  const prevMap = prevParsed?.[0] === 'object' ? new Map(prevParsed[1]) : new Map()

  if (parsed[0] !== 'object') {
    return `<div class="insp-field"><span class="insp-key">value</span><span class="insp-val"><code>${esc(formatEncodedValue(parsed))}</code></span></div>`
  }

  return parsed[1]
    .map(([key, val]) => {
      const curStr = formatEncodedValue(val)
      const prevVal = prevMap.get(key)
      const prevStr = prevVal !== undefined ? formatEncodedValue(prevVal) : undefined
      const changed = prevParsed !== null && prevStr !== curStr
      return `<div class="insp-field${changed ? ' is-changed' : ''}">
        <span class="insp-key">${esc(key)}</span>
        <span class="insp-val"><code>${esc(curStr)}</code>${changed ? `<small>was ${esc(prevStr ?? '∅')}</small>` : ''}</span>
      </div>`
    })
    .join('')
}

function openNodeInSwimlane(node) {
  if (!state.spine) return
  const depth = node?.depth ?? state.spine.spine.length
  const { spine, trace } = state.spine
  if (depth < spine.length) {
    state.selectedStep = Math.max(0, Math.min(trace.length - 1, spine[depth].traceIndex))
  } else {
    state.selectedStep = Math.max(0, trace.length - 1)
  }
  setTab('swimlane')
  renderAll()
}

function renderTreeInspector(pane) {
  const node = state.treeNodes.get(state.selectedKey) ?? state.treeNodes.get('')
  if (!node) {
    pane.innerHTML = '<div class="insp-head">NODE INSPECTOR</div><div class="insp-empty">Run a model to explore its decision tree.</div>'
    return
  }

  const spineData = state.spine
  const spine = spineData?.spine ?? []
  const terminal = spineData?.terminal ?? null
  const actors = state.result?.actors?.length ? state.result.actors : spineData?.actors ?? []
  const tones = new Map(actors.map((a, i) => [a, ACTOR_TONES[i % ACTOR_TONES.length]]))

  const isLeaf = node.kind === 'pass' || node.kind === 'fail' || node.kind === 'pruned' || node.kind === 'truncated'
  const depth = node.depth
  const matchingFork =
    spine[depth] && keyOfPath(spine[depth].prefixBefore) === node.key ? spine[depth] : null
  const matchingLeaf =
    terminal && keyOfPath(terminal.branchPath) === node.key ? terminal : null

  const stat = state.prefixStats[node.key]
  const promptOrMsg = node.prompt || node.message || matchingFork?.prompt || matchingLeaf?.message || 'Root of explored execution tree'
  const srcLine = findSourceLine(state.source, node.kind, promptOrMsg)

  const kindLabel =
    node.kind === 'fail'
      ? 'violation'
      : node.kind === 'pass'
        ? 'passed branch'
        : node.kind === 'choice'
          ? 'fault / choice'
          : node.kind === 'async'
            ? 'async schedule'
            : node.kind === 'schedule'
              ? 'scheduler fork'
              : node.kind

  const kindTone =
    node.kind === 'fail'
      ? 'tag-red'
      : node.kind === 'pass'
        ? 'tag-green'
        : node.kind === 'choice'
          ? 'tag-amber'
          : node.kind === 'schedule' || node.kind === 'async'
            ? 'tag-blue'
            : ''

  // Snapshot & steps leading into this node (from active spine replay)
  const curSnap = matchingLeaf
    ? matchingLeaf.snapshot
    : matchingFork
      ? matchingFork.snapshotBefore
      : depth > 0 && spine[depth - 1]
        ? spine[depth - 1].snapshotBefore
        : null
  const prevSnap =
    matchingLeaf
      ? spine[spine.length - 1]?.snapshotBefore ?? null
      : depth > 0 && spine[depth - 1]
        ? spine[depth - 1].snapshotBefore
        : null
  const stepsHere = matchingLeaf ? matchingLeaf.stepsBefore : matchingFork ? matchingFork.stepsBefore : []

  const stepsHtml = stepsHere
    .map(step => `<div class="insp-step"><span class="auto-actor ${tones.get(step.actor) ?? 'lane-0'}"><i class="lane-dot"></i>${esc(step.actor)}</span><span>${esc(step.event)}</span></div>`)
    .join('')

  // Probe banner if user probed this exact node
  let probeHtml = ''
  if (state.lastProbe && state.lastProbe.key === node.key) {
    const p = state.lastProbe
    const foundFail = p.counterexamples?.length > 0
    probeHtml = `<div class="insp-probe ${foundFail ? 'is-fail' : 'is-pass'}">
      <div class="insp-probe-msg">Probed <b>${p.metrics.branches}</b> branches in ${p.metrics.elapsedMs}ms: ${foundFail ? `<b>${p.counterexamples.length} violation(s) found</b>` : `<b>${p.metrics.completed} passed</b>, 0 failures${p.truncated ? ' (more deeper)' : ' (exhaustive)'}`}</div>
      ${foundFail ? '<button type="button" class="copy-btn" id="insp-jump-probe-fail">Jump to violation →</button>' : ''}
    </div>`
  }

  // Children list (clickable branches out of this node)
  const kids = Array.from(state.treeNodes.values())
    .filter(n => n.parentKey === node.key)
    .sort((a, b) => (a.branchPath[a.branchPath.length - 1] ?? 0) - (b.branchPath[b.branchPath.length - 1] ?? 0))

  const isCollapsed = !isLeaf && (state.collapsedKeys.has(node.key) || !node.expanded || kids.length === 0)

  let branchesHtml = ''
  if (!isLeaf && kids.length > 0) {
    const rows = kids
      .map(child => {
        const cStat = state.prefixStats[child.key]
        return `<button type="button" class="insp-child" data-insp-child="${esc(child.key)}">
          <span>${esc(child.edgeLabel || child.kind)}</span>
          <span class="insp-child-badges">${renderStatBadges(cStat, { compact: true })}</span>
        </button>`
      })
      .join('')
    branchesHtml = `<div class="insp-section insp-section-gap">BRANCHES OUT (${kids.length})</div><div class="insp-children">${rows}</div>`
  } else if (isLeaf && spine.length > 0) {
    const decRows = spine
      .map(f => {
        const opt = f.options[f.chosenIndex]
        const k = keyOfPath(f.prefixBefore)
        return `<button type="button" class="insp-dec-btn${opt?.isTrue ? ' is-true' : ''}" data-insp-child="${esc(k)}">
          <span>${esc(opt?.label ?? f.chosenIndex)}</span>${f.kind === 'choice' ? ` · ${esc(f.prompt)}` : ''}
        </button>`
      })
      .join('')
    branchesHtml = `<div class="insp-section insp-section-gap">PATH TO THIS LEAF (${spine.length})</div><div class="insp-decs">${decRows}</div>`
  }

  pane.innerHTML = `
    <div class="insp-head">
      <span>${isLeaf ? 'LEAF INSPECTOR' : 'FORK INSPECTOR'}</span>
      <span class="muted">depth ${depth}</span>
    </div>
    <div class="insp-tags">
      <span class="tag ${kindTone}">${esc(kindLabel)}</span>
      ${node.branchPath.length ? `<span class="tag">path [${esc(node.branchPath.join(','))}]</span>` : '<span class="tag">root</span>'}
      ${srcLine ? `<button type="button" class="tag tag-link" id="insp-goto-line" title="Jump to source line in editor">Ln ${srcLine}</button>` : ''}
    </div>
    <div class="insp-event">${esc(promptOrMsg)}</div>
    <div class="insp-actions">
      <button type="button" class="insp-open" id="insp-open-swim">Open in Swimlane →</button>
      ${
        !isLeaf && node.key !== ''
          ? `<button type="button" class="insp-probe-btn" id="insp-toggle-exp">${isCollapsed ? 'Expand' : 'Collapse'}</button>`
          : ''
      }
      ${
        !isLeaf
          ? `<button type="button" class="insp-probe-btn" id="insp-run-probe"${state.probing ? ' disabled' : ''}>${state.probing ? 'Probing…' : 'Probe'}</button>`
          : ''
      }
    </div>
    ${probeHtml}
    ${stat ? `<div class="insp-substat"><span class="muted">Subtree paths:</span> ${renderStatBadges(stat)}</div>` : ''}
    <div class="insp-section">WATCHED STATE ${isLeaf ? '(FINAL)' : 'AT THIS FORK'}</div>
    <div class="insp-fields">${renderSnapshotFields(curSnap, prevSnap)}</div>
    ${stepsHtml ? `<div class="insp-section insp-section-gap">STEPS LEADING HERE (${stepsHere.length})</div><div class="insp-steps">${stepsHtml}</div>` : ''}
    ${branchesHtml}
  `

  const openBtn = $('insp-open-swim')
  if (openBtn) openBtn.onclick = () => openNodeInSwimlane(node)
  const gotoBtn = $('insp-goto-line')
  if (gotoBtn && srcLine) gotoBtn.onclick = () => editor.revealLine(srcLine, true)
  const toggleBtn = $('insp-toggle-exp')
  if (toggleBtn) toggleBtn.onclick = () => (isCollapsed ? expandTreeNode(node) : toggleCollapseNode(node))
  const probeBtn = $('insp-run-probe')
  if (probeBtn) probeBtn.onclick = () => probeSubtree(node.branchPath)
  const jumpFail = $('insp-jump-probe-fail')
  if (jumpFail && state.lastProbe?.counterexamples?.[0]) {
    jumpFail.onclick = () => {
      const bp = state.lastProbe.counterexamples[0].branchPath
      expandTreeNode({ key: keyOfPath(bp), branchPath: bp, depth: bp.length })
    }
  }
  for (const btn of pane.querySelectorAll('[data-insp-child]')) {
    btn.addEventListener('click', () => {
      const target = state.treeNodes.get(btn.dataset.inspChild)
      if (target) {
        const targetIsLeaf = target.kind === 'pass' || target.kind === 'fail' || target.kind === 'pruned' || target.kind === 'truncated'
        if (!targetIsLeaf && !target.expanded) expandTreeNode(target)
        else selectAndInspectNode(target)
      }
    })
  }
}

function renderInspector() {
  const pane = $('inspector')
  if (state.tab === 'tree') {
    renderTreeInspector(pane)
    return
  }

  const trace = state.activeTrace
  if (!trace.length) {
    pane.innerHTML = '<div class="insp-head">STATE INSPECTOR</div><div class="insp-empty">No watched state captured yet.</div>'
    return
  }

  const idx = Math.max(0, Math.min(state.selectedStep, trace.length - 1))
  const ev = trace[idx]
  let currentSnap = null, prevSnap = null
  for (let i = idx; i >= 0; i--) {
    const snap = trace[i].snapshot
    if (!snap) continue
    if (!currentSnap) currentSnap = snap
    else { prevSnap = snap; break }
  }

  const kindTag =
    ev.kind === 'assert' ? '<span class="tag tag-red">violation</span>'
      : ev.kind === 'choice' ? '<span class="tag tag-amber">fault / choice</span>'
        : ev.kind === 'schedule' ? '<span class="tag tag-blue">scheduler</span>'
          : ev.kind === 'async' ? '<span class="tag tag-blue">async</span>'
            : `<span class="tag">${esc(ev.actor)}</span>`

  const summary =
    ev.kind === 'step' ? ev.event
      : ev.kind === 'choice' ? `${ev.label} = ${ev.value}`
        : ev.kind === 'schedule' ? `scheduler picked ${ev.actor}`
          : ev.kind === 'async' ? `schedule [${ev.schedule.join(', ')}] → ${ev.value}`
            : ev.message

  pane.innerHTML = `
    <div class="insp-head"><span>STATE INSPECTOR</span><span class="muted">event ${idx + 1} / ${trace.length}</span></div>
    <div class="insp-tags">${kindTag}</div>
    <div class="insp-event">${esc(summary)}</div>
    <div class="insp-section">WATCHED STATE</div>
    <div class="insp-fields">${renderSnapshotFields(currentSnap, prevSnap)}</div>
  `
}

// ── Rendering: Decision Tree Tab ────────────────────────────────────────────
function renderTree() {
  if ($('view-tree').hidden) return
  const canvas = $('tree-canvas')
  const foot = $('tree-foot')

  const cex = state.result?.counterexamples?.[0]
  const failingKeys = cex ? ancestorsOfKey(keyOfPath(cex.branchPath)) : new Set()
  const activeLeafKey = state.spine ? keyOfPath(state.spine.terminal.branchPath) : state.selectedKey
  const activePathKeys = ancestorsOfKey(activeLeafKey)

  const { visibleCount } = renderDecisionTreeView(canvas, {
    mode: state.treeMode,
    result: state.result,
    treeNodes: state.treeNodes,
    collapsedKeys: state.collapsedKeys,
    selectedKey: state.selectedKey,
    failingKeys,
    activePathKeys,
    spineData: state.spine,
    prefixStats: state.prefixStats,
    probing: state.probing,
    formatEncodedValue,
    onModeChange(mode) {
      state.treeMode = mode === 'timeline' ? 'timeline' : 'tree'
      renderTree()
    },
    onSelectNode(node) {
      selectAndInspectNode(node)
    },
    onExpandNode(node) {
      expandTreeNode(node)
    },
    onToggleCollapse(node) {
      toggleCollapseNode(node)
    },
    onOpenLeaf(node) {
      openNodeInSwimlane(node)
    },
    onResetView() {
      rebuildInitialTree()
      renderTree()
      renderInspector()
    },
    onProbeSelected() {
      const node = state.treeNodes.get(state.selectedKey) ?? state.treeNodes.get('')
      probeSubtree(node?.branchPath ?? [])
    },
    onSelectPrefix(key) {
      const target = state.treeNodes.get(key)
      if (target) selectAndInspectNode(target)
    },
    onChooseBranch(forkIdx, optIdx) {
      if (!state.spine) return
      const fork = state.spine.spine[forkIdx]
      if (!fork) return
      const nextBp = fork.prefixBefore.concat(optIdx)
      const k = keyOfPath(nextBp)
      const target = state.treeNodes.get(k) ?? { key: k, branchPath: nextBp, depth: nextBp.length }
      expandTreeNode(target)
    },
  })

  const totalBranches = state.result?.metrics?.branches ?? 0
  const caption =
    state.treeMode === 'tree'
      ? `${visibleCount} nodes shown (${totalBranches} branches) · click + to expand · scroll to zoom · drag to pan`
      : `active path [${activeLeafKey}] · ${totalBranches} branches`

  foot.innerHTML = `
    <span class="graph-caption">${esc(caption)}</span>
    <span class="legend">
      <span class="lg"><i class="lg-node lg-sched"></i>S sched</span>
      <span class="lg"><i class="lg-node lg-fault"></i>? fault</span>
      <span class="lg"><i class="lg-node lg-ok"></i>✓ pass</span>
      <span class="lg"><i class="lg-node lg-violation"></i>✗ fail</span>
    </span>
  `
}

function updateStepper() {
  const stepper = $('stepper')
  const len = state.activeTrace.length
  stepper.hidden = len === 0 || state.tab !== 'swimlane'
  if (!stepper.hidden) {
    $('step-pos').textContent = `${state.selectedStep + 1} / ${len}`
    $('prev').disabled = state.selectedStep <= 0
    $('next').disabled = state.selectedStep >= len - 1
  }
}

function renderAll() {
  renderStatus()
  renderSwimlane()
  renderInspector()
  renderTree()
  updateStepper()
}

// ── Tabs, Controls & Hash ───────────────────────────────────────────────────
function setTab(tab) {
  state.tab = tab === 'tree' ? 'tree' : 'swimlane'
  $('body').dataset.tab = state.tab
  $('view-swimlane').hidden = state.tab !== 'swimlane'
  $('view-tree').hidden = state.tab !== 'tree'
  $('tab-swimlane').setAttribute('aria-selected', String(state.tab === 'swimlane'))
  $('tab-tree').setAttribute('aria-selected', String(state.tab === 'tree'))
  if (state.tab === 'tree') renderTree()
  renderInspector()
  updateStepper()
  syncHash()
}

function syncHash() {
  const params = new URLSearchParams()
  params.set('model', state.modelId)
  params.set('variant', state.variant)
  params.set('tab', state.tab)
  history.replaceState(null, '', '#' + params.toString())
}

// Wire controls
$('model').addEventListener('change', e => loadModel(e.target.value, state.variant, { revealDiff: false }))
$('variant').addEventListener('click', e => {
  const btn = e.target.closest('button[data-variant]')
  if (btn) loadModel(state.modelId, btn.dataset.variant, { revealDiff: true })
})
$('reset').addEventListener('click', () => loadModel(state.modelId, state.variant, { revealDiff: false }))
$('run').addEventListener('click', () => executeCheck())
$('strategy').addEventListener('click', e => {
  const btn = e.target.closest('button[data-strategy]')
  if (!btn) return
  state.strategy = btn.dataset.strategy
  for (const item of $('strategy').querySelectorAll('button')) {
    item.setAttribute('aria-pressed', String(item.dataset.strategy === state.strategy))
  }
  executeCheck()
})
$('max-branches').addEventListener('change', e => {
  state.maxBranches = Math.max(1, Number(e.target.value) || 4096)
  executeCheck()
})
$('max-depth').addEventListener('change', e => {
  state.maxDepth = Math.max(0, Number(e.target.value) || 48)
  executeCheck()
})
$('tab-swimlane').addEventListener('click', () => setTab('swimlane'))
$('tab-tree').addEventListener('click', () => setTab('tree'))
$('prev').addEventListener('click', () => {
  if (state.selectedStep > 0) {
    state.selectedStep--
    renderSwimlane(); renderInspector(); updateStepper()
  }
})
$('next').addEventListener('click', () => {
  if (state.selectedStep < state.activeTrace.length - 1) {
    state.selectedStep++
    renderSwimlane(); renderInspector(); updateStepper()
  }
})
$('theme').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
  document.documentElement.dataset.theme = next
  try { localStorage.setItem('forkcheck-theme', next) } catch {}
})

document.addEventListener('keydown', e => {
  if (document.activeElement?.tagName === 'TEXTAREA' || document.activeElement?.tagName === 'INPUT') return
  if (state.tab !== 'swimlane') return
  if (e.key === 'ArrowLeft' && state.selectedStep > 0) {
    state.selectedStep--
    renderSwimlane(); renderInspector(); updateStepper()
  } else if (e.key === 'ArrowRight' && state.selectedStep < state.activeTrace.length - 1) {
    state.selectedStep++
    renderSwimlane(); renderInspector(); updateStepper()
  }
})

// Splitter drag (snapped to exact 24px horizontal Swiss grid multiples!)
const bench = $('workbench')
const splitter = $('splitter')
let userSplitRatio = 0.46

function syncQuantizedSplit() {
  if (window.innerWidth <= 860) {
    bench.style.removeProperty('--split')
    return
  }
  const w = bench.clientWidth || window.innerWidth
  const raw = w * userSplitRatio
  const minPx = 360
  const maxPx = Math.max(minPx, Math.floor((w - 432) / 24) * 24)
  const snapped = Math.max(minPx, Math.min(maxPx, Math.round(raw / 24) * 24))
  bench.style.setProperty('--split', `${snapped}px`)
}

splitter.addEventListener('pointerdown', ev => {
  ev.preventDefault()
  splitter.setPointerCapture(ev.pointerId)
  document.body.classList.add('is-resizing')
  const onMove = moved => {
    const w = bench.clientWidth
    const raw = moved.clientX - bench.getBoundingClientRect().left
    const maxPx = Math.max(360, Math.floor((w - 432) / 24) * 24)
    const snapped = Math.max(360, Math.min(maxPx, Math.round(raw / 24) * 24))
    userSplitRatio = snapped / Math.max(1, w)
    bench.style.setProperty('--split', `${snapped}px`)
  }
  const onStop = () => {
    splitter.removeEventListener('pointermove', onMove)
    document.body.classList.remove('is-resizing')
  }
  splitter.addEventListener('pointermove', onMove)
  splitter.addEventListener('pointerup', onStop, { once: true })
  splitter.addEventListener('pointercancel', onStop, { once: true })
})
window.addEventListener('resize', syncQuantizedSplit, { passive: true })

// ── 24px Vertical & Horizontal Swiss Rhythm Grid Controller ─────────────────
const appShell = $('app-shell')
const gridBtn = $('rhythm-grid-btn')
const gridBadge = $('rhythm-grid-badge')
const GRID_MODES = ['off', 'baseline', 'swiss']
let gridMode = 'off'
let detachGrid = null

function updateRhythmBadge(summary) {
  if (gridMode === 'off' || !summary) {
    gridBadge.hidden = true
    gridBadge.className = 'rhythm-grid-badge'
    return
  }
  const prefix = gridMode === 'swiss' ? 'Swiss 24×24' : '24px'
  gridBadge.hidden = false
  gridBadge.textContent = `${prefix} · ${summary.score}/100 · ${summary.offGridCount} off`
  gridBadge.className =
    summary.severeCount > 0
      ? 'rhythm-grid-badge rhythm-badge-severe'
      : summary.offGridCount > 0
        ? 'rhythm-grid-badge rhythm-badge-drift'
        : 'rhythm-grid-badge'
}

function setRhythmGridMode(nextMode) {
  gridMode = GRID_MODES.includes(nextMode) ? nextMode : 'off'
  gridBtn.dataset.mode = gridMode
  gridBtn.setAttribute('aria-pressed', String(gridMode !== 'off'))
  gridBtn.title = `Rhythm grid: ${gridMode} (click to cycle Off → Baseline → Swiss)`
  try { localStorage.setItem('forkcheck-rhythm-grid', gridMode) } catch {}
  detachGrid?.()
  detachGrid = attachRhythmGridController(appShell, gridMode, updateRhythmBadge)
}

gridBtn.addEventListener('click', () => {
  const next = GRID_MODES[(GRID_MODES.indexOf(gridMode) + 1) % GRID_MODES.length]
  setRhythmGridMode(next)
})

// Re-render SVG viewBox cleanly on resize (overflow:hidden viewport never oscillates!)
new ResizeObserver(() => {
  if (state.tab === 'tree' && state.treeMode === 'tree') renderTree()
}).observe($('view-tree'))

// Boot
if (!/Mac|iPhone|iPad/.test(navigator.platform ?? '')) $('run-kbd').textContent = 'Ctrl ↵'
try {
  const saved = localStorage.getItem('forkcheck-theme')
  if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved
} catch {}

syncQuantizedSplit()
attachRhythmSnapController(appShell)
let initGrid = 'off'
try {
  const savedGrid = localStorage.getItem('forkcheck-rhythm-grid')
  if (GRID_MODES.includes(savedGrid)) initGrid = savedGrid
} catch {}
setRhythmGridMode(initGrid)

populateModelSelect()
bootWorker()

const hashParams = new URLSearchParams(location.hash.slice(1))
const initModel = hashParams.get('model') || MODELS[0].id
const initVariant = hashParams.get('variant') || 'buggy'
const initTab = hashParams.get('tab') || 'swimlane'
setTab(initTab)
loadModel(initModel, initVariant)
