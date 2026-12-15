import { HtmlKeyboard } from "@effect/ui/html"
import type { Html } from "@effect/ui/html"

import { atIndex } from "#domain/at-index"
import type { StoryId } from "#domain/seal-token"
import { endingsOf, passageInfo, storySpec } from "#domain/story-catalog"
import { inconclusiveCause, isReached, reachedEndings, verdictOf } from "#domain/story-types"
import type { EndingVerdict, StoryProof } from "#domain/story-types"

export const GraphWidth = 980

interface Box {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

interface PathGeometry {
  readonly d: string
  readonly badge: { readonly x: number; readonly y: number }
}

interface GraphEdge {
  readonly key: string
  readonly fromKey: string
  readonly toKey: string
  readonly fromName: string
  readonly toName: string
  readonly from: Box
  readonly to: Box
  readonly fromLayer: number
  readonly toLayer: number
  readonly toEnding: boolean
  readonly isLoop: boolean
  readonly labels: string[]
}

const verdictSuffix = (verdict: EndingVerdict): string => {
  if (verdict.kind === "reached") {
    return `${verdict.path.steps} ${verdict.path.steps === 1 ? "step" : "steps"}`
  }

  if (verdict.kind === "unreachable") {
    return "UNREACHABLE"
  }

  if (verdict.kind === "disproved") {
    return "disproved"
  }

  return "unverified"
}

const verdictAria = (name: string, verdict: EndingVerdict, proof: StoryProof): string => {
  if (verdict.kind === "reached") {
    return `${name}: reachable in ${verdict.path.steps} steps`
  }

  if (verdict.kind === "unreachable") {
    return `${name}: unreachable`
  }

  if (verdict.kind === "disproved") {
    return `${name}: disproved, its shortest path replayed from a fresh start reached ${verdict.instead}`
  }

  return `${name}: unverified, ${unverifiedWhy(proof)}`
}

export const unverifiedWhy = (proof: StoryProof): string => {
  const cause = inconclusiveCause(proof)

  if (cause === null) {
    return "the proof is inconclusive"
  }

  return {
    budget: "the search budget ran out first",
    cancelled: "the search was cancelled first",
    "shared state": "the story shares state across branches",
    "clock or randomness": "the story reads the clock or randomness",
    "cross-branch state": "state crosses branches",
    witness: "a witness did not replay",
  }[cause]
}

const truncateLabel = (text: string, maxChars: number): string =>
  text.length <= maxChars ? text : `${text.slice(0, maxChars - 1).trimEnd()}…`

const computeLayers = (passages: readonly string[], transitions: StoryProof["transitions"]) => {
  const [root] = passages
  const depthOf = new Map<string, number>()

  if (root !== undefined) {
    depthOf.set(root, 0)
    const adj = new Map<string, string[]>()

    for (const t of transitions) {
      if (t.ending) {
        continue
      }

      const list = adj.get(t.from) ?? []

      if (!list.includes(t.to)) {
        list.push(t.to)
      }

      adj.set(t.from, list)
    }

    const queue: string[] = [root]

    for (const current of queue) {
      const nextDepth = (depthOf.get(current) ?? 0) + 1

      for (const target of adj.get(current) ?? []) {
        if (!depthOf.has(target)) {
          depthOf.set(target, nextDepth)
          queue.push(target)
        }
      }
    }
  }

  let maxDepth = 0

  for (const d of depthOf.values()) {
    if (d > maxDepth) {
      maxDepth = d
    }
  }

  for (const passage of passages) {
    if (!depthOf.has(passage)) {
      maxDepth += 1
      depthOf.set(passage, maxDepth)
    }
  }

  const layers: string[][] = Array.from({ length: maxDepth + 1 }, () => [])

  for (const passage of passages) {
    const layerIdx = depthOf.get(passage) ?? 0
    atIndex(layers, layerIdx).push(passage)
  }

  return { layers, depthOf }
}

const cubicPoint = (
  p0: readonly [number, number],
  p1: readonly [number, number],
  p2: readonly [number, number],
  p3: readonly [number, number],
  t: number
) => {
  const u = 1 - t
  const x = u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0]
  const y = u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]

  return { x, y }
}

interface LoopSlot {
  readonly above: boolean
  readonly inner: boolean
  readonly lane: number
}

const desktopEdgeGeometry = (
  edge: GraphEdge,
  outOffset: number,
  inOffset: number,
  loopSlot: LoopSlot,
  skipSlot: { readonly above: boolean; readonly lane: number },
  contentTop: number,
  contentBottom: number
): PathGeometry => {
  const { from, to } = edge

  if (from === to) {
    const cx = from.x + from.w / 2
    const top = from.y
    const p0 = [cx - 14, top] as const
    const p1 = [cx - 28, top - 30] as const
    const p2 = [cx + 28, top - 30] as const
    const p3 = [cx + 14, top - 1] as const

    return {
      d: `M ${p0[0]} ${p0[1]} C ${p1[0]} ${p1[1]}, ${p2[0]} ${p2[1]}, ${p3[0]} ${p3[1]}`,
      badge: cubicPoint(p0, p1, p2, p3, 0.5),
    }
  }

  if (edge.isLoop) {
    if (loopSlot.inner) {
      const startX = from.x
      const endX = to.x + to.w + 1
      const midX = (startX + endX) / 2

      if (loopSlot.above) {
        const startY = from.y + 10
        const endY = to.y + 9
        const liftY = Math.min(startY, endY) - 4
        const p0 = [startX, startY] as const
        const p1 = [midX + 10, liftY] as const
        const p2 = [midX - 10, liftY] as const
        const p3 = [endX, endY] as const

        return {
          d: `M ${p0[0]} ${p0[1]} C ${p1[0]} ${p1[1]}, ${p2[0]} ${p2[1]}, ${p3[0]} ${p3[1]}`,
          badge: cubicPoint(p0, p1, p2, p3, 0.42),
        }
      }

      const startY = from.y + from.h - 10
      const endY = to.y + to.h - 9
      const dipY = Math.max(startY, endY) + 4
      const p0 = [startX, startY] as const
      const p1 = [midX + 10, dipY] as const
      const p2 = [midX - 10, dipY] as const
      const p3 = [endX, endY] as const

      return {
        d: `M ${p0[0]} ${p0[1]} C ${p1[0]} ${p1[1]}, ${p2[0]} ${p2[1]}, ${p3[0]} ${p3[1]}`,
        badge: cubicPoint(p0, p1, p2, p3, 0.42),
      }
    }

    const spread = loopSlot.lane * 12

    if (loopSlot.above) {
      const startX = from.x + 24 + loopSlot.lane * 10
      const startY = from.y
      const endX = to.x + to.w - 22 - loopSlot.lane * 8
      const endY = to.y - 1
      const archY = Math.min(startY, endY, contentTop) - 20 - spread
      const p0 = [startX, startY] as const
      const p1 = [startX - 20, archY] as const
      const p2 = [endX + 20, archY] as const
      const p3 = [endX, endY] as const

      return {
        d: `M ${p0[0]} ${p0[1]} C ${p1[0]} ${p1[1]}, ${p2[0]} ${p2[1]}, ${p3[0]} ${p3[1]}`,
        badge: cubicPoint(p0, p1, p2, p3, 0.5),
      }
    }

    const startX = from.x + 24 + loopSlot.lane * 10
    const startY = from.y + from.h
    const endX = to.x + to.w - 22 - loopSlot.lane * 8
    const endY = to.y + to.h + 1
    const archY = Math.max(startY, endY, contentBottom) + 20 + spread
    const p0 = [startX, startY] as const
    const p1 = [startX - 20, archY] as const
    const p2 = [endX + 20, archY] as const
    const p3 = [endX, endY] as const

    return {
      d: `M ${p0[0]} ${p0[1]} C ${p1[0]} ${p1[1]}, ${p2[0]} ${p2[1]}, ${p3[0]} ${p3[1]}`,
      badge: cubicPoint(p0, p1, p2, p3, 0.5),
    }
  }

  if (edge.fromLayer === edge.toLayer) {
    const x1 = from.x + from.w
    const y1 = from.y + from.h / 2
    const x2 = to.x + to.w
    const y2 = to.y + to.h / 2
    const bulgeX = x1 + 26
    const p0 = [x1, y1] as const
    const p1 = [bulgeX, y1] as const
    const p2 = [bulgeX, y2] as const
    const p3 = [x2 + 1, y2] as const

    return {
      d: `M ${p0[0]} ${p0[1]} C ${p1[0]} ${p1[1]}, ${p2[0]} ${p2[1]}, ${p3[0]} ${p3[1]}`,
      badge: cubicPoint(p0, p1, p2, p3, 0.5),
    }
  }

  if (edge.toLayer > edge.fromLayer + 1) {
    const ax = from.x + from.w
    const ay = from.y + from.h / 2 + outOffset
    const bx = to.x - 1
    const by = to.y + to.h / 2 + inOffset
    const railY = skipSlot.above ? contentTop - 16 - skipSlot.lane * 11 : contentBottom + 18 + skipSlot.lane * 11
    const enterX = ax + 18
    const exitX = bx - 22
    const r = 10
    const dirStart = railY < ay ? -1 : 1
    const dirEnd = by > railY ? 1 : -1

    const d =
      `M ${ax} ${ay} L ${enterX - r} ${ay} ` +
      `Q ${enterX} ${ay}, ${enterX} ${ay + dirStart * r} ` +
      `L ${enterX} ${railY - dirStart * r} ` +
      `Q ${enterX} ${railY}, ${enterX + r} ${railY} ` +
      `L ${exitX - r} ${railY} ` +
      `Q ${exitX} ${railY}, ${exitX} ${railY + dirEnd * r} ` +
      `L ${exitX} ${by - dirEnd * r} ` +
      `Q ${exitX} ${by}, ${exitX + r} ${by} L ${bx} ${by}`

    return {
      d,
      badge: { x: (enterX + exitX) / 2, y: railY },
    }
  }

  const ax = from.x + from.w
  const ay = from.y + from.h / 2 + outOffset
  const bx = to.x - 1
  const by = to.y + to.h / 2 + inOffset
  const dx = Math.max(20, (bx - ax) * 0.52)
  const p0 = [ax, ay] as const
  const p1 = [ax + dx, ay] as const
  const p2 = [bx - dx, by] as const
  const p3 = [bx, by] as const
  const steep = Math.abs(by - ay) > 70

  return {
    d: `M ${p0[0]} ${p0[1]} C ${p1[0]} ${p1[1]}, ${p2[0]} ${p2[1]}, ${p3[0]} ${p3[1]}`,
    badge: cubicPoint(p0, p1, p2, p3, steep ? 0.68 : 0.5),
  }
}

const narrowEdgeGeometry = (
  edge: GraphEdge,
  endIndex: number,
  svgWidth: number,
  loopSlot: { readonly left: boolean; readonly lane: number },
  targetRow: number
): PathGeometry => {
  const { from, to } = edge

  if (from === to) {
    const x = from.x + from.w
    const y = from.y + from.h / 2

    return {
      d: `M ${x} ${y - 8} C ${x + 26} ${y - 20}, ${x + 26} ${y + 20}, ${x} ${y + 8}`,
      badge: { x: x + 20, y },
    }
  }

  if (edge.isLoop) {
    const r = 8
    const startY = from.y + from.h / 2
    const endY = to.y + to.h / 2 + (loopSlot.lane - 0.5) * 7

    if (loopSlot.left) {
      const railX = 11 + loopSlot.lane * 5

      return {
        d:
          `M ${from.x} ${startY} L ${railX + r} ${startY} ` +
          `Q ${railX} ${startY}, ${railX} ${startY - r} ` +
          `L ${railX} ${endY + r} Q ${railX} ${endY}, ${railX + r} ${endY} L ${to.x - 1} ${endY}`,
        badge: { x: railX + 2, y: (startY + endY) / 2 },
      }
    }

    const railX = svgWidth - 11 - loopSlot.lane * 5

    return {
      d:
        `M ${from.x + from.w} ${startY} L ${railX - r} ${startY} ` +
        `Q ${railX} ${startY}, ${railX} ${startY - r} ` +
        `L ${railX} ${endY + r} Q ${railX} ${endY}, ${railX - r} ${endY} L ${to.x + to.w + 1} ${endY}`,
      badge: { x: railX - 2, y: (startY + endY) / 2 },
    }
  }

  if (edge.toEnding) {
    const useLeft = endIndex % 2 === 1
    const r = 8
    const startY = from.y + from.h / 2
    const endY = to.y + to.h / 2

    if (useLeft) {
      const railX = 14 + (endIndex % 3) * 4

      return {
        d:
          `M ${from.x} ${startY} L ${railX + r} ${startY} ` +
          `Q ${railX} ${startY}, ${railX} ${startY + r} ` +
          `L ${railX} ${endY - r} Q ${railX} ${endY}, ${railX + r} ${endY} L ${to.x - 1} ${endY}`,
        badge: { x: railX + 2, y: (startY + endY) / 2 },
      }
    }

    const railX = svgWidth - 14 - (endIndex % 3) * 4

    return {
      d:
        `M ${from.x + from.w} ${startY} L ${railX - r} ${startY} ` +
        `Q ${railX} ${startY}, ${railX} ${startY + r} ` +
        `L ${railX} ${endY - r} Q ${railX} ${endY}, ${railX - r} ${endY} L ${to.x + to.w + 1} ${endY}`,
      badge: { x: railX - 2, y: (startY + endY) / 2 },
    }
  }

  if (targetRow > 0 && to.w < 150) {
    const centerX = Math.round(svgWidth / 2)
    const ay = from.y + from.h
    const isLeftCard = to.x + to.w / 2 < centerX
    const bx = isLeftCard ? to.x + to.w - 14 : to.x + 14
    const by = to.y - 1
    const alleyY = to.y - 12
    const r = 8
    const dir = isLeftCard ? -1 : 1

    const d =
      `M ${centerX} ${ay} L ${centerX} ${alleyY - r} ` +
      `Q ${centerX} ${alleyY}, ${centerX + dir * r} ${alleyY} ` +
      `L ${bx - dir * r} ${alleyY} Q ${bx} ${alleyY}, ${bx} ${by}`

    return {
      d,
      badge: { x: centerX, y: Math.round((ay + alleyY) / 2) + 8 },
    }
  }

  const ax = from.x + from.w / 2
  const ay = from.y + from.h
  const bx = to.x + to.w / 2
  const by = to.y - 1
  const midY = (ay + by) / 2
  const p0 = [ax, ay] as const
  const p1 = [ax, midY] as const
  const p2 = [bx, midY] as const
  const p3 = [bx, by] as const

  return {
    d: `M ${p0[0]} ${p0[1]} C ${p1[0]} ${p1[1]}, ${p2[0]} ${p2[1]}, ${p3[0]} ${p3[1]}`,
    badge: cubicPoint(p0, p1, p2, p3, 0.5),
  }
}

const layerKickerLabel = (
  story: StoryId,
  layerIndex: number,
  totalLayers: number,
  nodes: readonly string[]
): string => {
  if (layerIndex === 0) {
    const [first] = nodes
    const tag = first === undefined ? undefined : passageInfo(story, first).stageTag

    return tag === "HUB · LOOP" ? "HUB · LOOP" : "OPENING"
  }

  if (layerIndex === totalLayers - 1 && totalLayers > 1) {
    return "CLIMAX"
  }

  if (nodes.length > 1) {
    return story === "glass-ledger" ? "FOUR WINGS" : "ACT II BRANCHES"
  }

  const [only] = nodes

  if (only !== undefined) {
    const tag = passageInfo(story, only).stageTag

    if (tag !== undefined) {
      return tag
    }
  }

  return `STAGE ${layerIndex + 1}`
}

type Stages = ReturnType<typeof computeLayers>

interface LayerLabel {
  readonly x: number
  readonly y: number
  readonly text: string
  readonly key: string
}

const edgeReserves = (proof: StoryProof, { depthOf, layers }: Stages) => {
  const endingLayer = layers.length
  let hasLoopEdges = false
  let hasSkipEdges = false

  for (const t of proof.transitions) {
    const fLayer = depthOf.get(t.from) ?? 0
    const tLayer = t.ending ? endingLayer : (depthOf.get(t.to) ?? 0)

    if (!t.ending && fLayer > tLayer) {
      hasLoopEdges = true
    }

    if (tLayer > fLayer + 1) {
      hasSkipEdges = true
    }
  }

  return { hasLoopEdges, hasSkipEdges }
}

const narrowLayout = (story: StoryId, { layers }: Stages, endingNames: readonly string[]) => {
  const boxes = new Map<string, Box>()
  const narrowRowOf = new Map<string, number>()
  const layerKickers: LayerLabel[] = []
  const width = 352
  const layerGap = 34
  const rowGap = 20
  const cardH = 44
  let curY = 34

  for (const [layerIdx, layerNodes] of layers.entries()) {
    layerKickers.push({
      key: JSON.stringify(layerNodes),
      x: 34,
      y: curY - 10,
      text: layerKickerLabel(story, layerIdx, layers.length, layerNodes),
    })

    if (layerNodes.length === 1) {
      const cardW = 224
      const first = atIndex(layerNodes, 0)
      narrowRowOf.set(first, 0)
      boxes.set(`p:${first}`, { x: Math.round((width - cardW) / 2), y: curY, w: cardW, h: cardH })
      curY += cardH + layerGap
    } else {
      const cardW = 132
      const colGap = 22
      const leftX = Math.round((width - (cardW * 2 + colGap)) / 2)
      const rightX = leftX + cardW + colGap
      const rows = Math.ceil(layerNodes.length / 2)

      for (const [idx, passage] of layerNodes.entries()) {
        const row = Math.floor(idx / 2)
        const col = idx % 2
        const isSingleLast = idx === layerNodes.length - 1 && layerNodes.length % 2 === 1
        let x = col === 0 ? leftX : rightX

        if (isSingleLast) {
          x = Math.round((width - 156) / 2)
        }

        const w = isSingleLast ? 156 : cardW
        narrowRowOf.set(passage, row)
        boxes.set(`p:${passage}`, { x, y: curY + row * (cardH + rowGap), w, h: cardH })
      }

      curY += rows * cardH + (rows - 1) * rowGap + layerGap
    }
  }

  const endTop = curY + 14
  const endW = 274
  const endH = 44
  const endGap = 8
  const endX = Math.round((width - endW) / 2)
  const endingsKicker = { x: endX, y: endTop - 10 }

  for (const [idx, name] of endingNames.entries()) {
    boxes.set(`e:${name}`, { x: endX, y: endTop + idx * (endH + endGap), w: endW, h: endH })
  }

  const height = endTop + endingNames.length * (endH + endGap) + 12

  return { boxes, width, height, layerKickers, endingsKicker, narrowRowOf }
}

const desktopLayout = (story: StoryId, stages: Stages, endingNames: readonly string[], proof: StoryProof) => {
  const { layers } = stages
  const { hasLoopEdges, hasSkipEdges } = edgeReserves(proof, stages)
  const boxes = new Map<string, Box>()
  const layerKickers: LayerLabel[] = []
  const padX = 16
  const pH = 50
  const pGap = 18
  const eH = 44
  const eGap = 10
  const L = layers.length
  let pW = 136
  let colGap = 38
  let endChannel = 44

  if (L <= 3) {
    pW = 162
    colGap = 78
    endChannel = 68
  } else if (L === 4) {
    pW = 148
    colGap = 50
    endChannel = 52
  }

  const endW = L <= 3 ? 248 : 238

  const width = padX * 2 + L * pW + Math.max(0, L - 1) * colGap + endChannel + endW
  const maxNodesInLayer = Math.max(1, ...layers.map((layer) => layer.length))
  const passagesSpanH = maxNodesInLayer * pH + (maxNodesInLayer - 1) * pGap
  const endingsSpanH = endingNames.length * eH + Math.max(0, endingNames.length - 1) * eGap
  const innerH = Math.max(passagesSpanH, endingsSpanH)

  let topReserve = 22

  if (hasLoopEdges) {
    topReserve = 54
  } else if (hasSkipEdges) {
    topReserve = 38
  }

  const bottomReserve = hasLoopEdges || hasSkipEdges ? 58 : 22
  const contentTop = 26 + topReserve
  const contentBottom = contentTop + innerH
  const height = contentBottom + bottomReserve

  for (const [layerIdx, layerNodes] of layers.entries()) {
    const colX = padX + layerIdx * (pW + colGap)
    layerKickers.push({
      key: JSON.stringify(layerNodes),
      x: colX,
      y: 18,
      text: layerKickerLabel(story, layerIdx, L, layerNodes),
    })
    const colH = layerNodes.length * pH + Math.max(0, layerNodes.length - 1) * pGap
    const startY = contentTop + Math.round((innerH - colH) / 2)

    for (const [idx, passage] of layerNodes.entries()) {
      boxes.set(`p:${passage}`, { x: colX, y: startY + idx * (pH + pGap), w: pW, h: pH })
    }
  }

  const endX = width - padX - endW
  const endingsKicker = { x: endX, y: 18 }
  const endStartY = contentTop + Math.round((innerH - endingsSpanH) / 2)

  for (const [idx, name] of endingNames.entries()) {
    boxes.set(`e:${name}`, { x: endX, y: endStartY + idx * (eH + eGap), w: endW, h: eH })
  }

  return { boxes, width, height, layerKickers, endingsKicker, contentTop, contentBottom }
}

type GraphLayout = ReturnType<typeof narrowLayout> | ReturnType<typeof desktopLayout>

const stepsOf = (proof: StoryProof, selected: string | null) => {
  const chosen = selected === null || !isReached(proof, selected) ? undefined : proof.endings[selected]
  const stepsByEdge = new Map<string, number[]>()

  if (chosen !== undefined && selected !== null) {
    for (const [index, passage] of chosen.passages.entries()) {
      const next = chosen.passages[index + 1]
      const to = next === undefined ? `e:${selected}` : `p:${next}`
      const key = `p:${passage}>${to}`
      const numbers = stepsByEdge.get(key) ?? []
      numbers.push(index + 1)
      stepsByEdge.set(key, numbers)
    }
  }

  return { chosen, stepsByEdge }
}

const edgesOf = (proof: StoryProof, { depthOf, layers }: Stages, boxes: ReadonlyMap<string, Box>) => {
  const endingLayer = layers.length
  const edges = new Map<string, GraphEdge>()

  for (const transition of proof.transitions) {
    const fromKey = `p:${transition.from}`
    const toKey = transition.ending ? `e:${transition.to}` : `p:${transition.to}`
    const from = boxes.get(fromKey)
    const to = boxes.get(toKey)

    if (from === undefined || to === undefined) {
      continue
    }

    const key = `${fromKey}>${toKey}`
    const known = edges.get(key)

    if (known === undefined) {
      const fromLayer = depthOf.get(transition.from) ?? 0
      const toLayer = transition.ending ? endingLayer : (depthOf.get(transition.to) ?? 0)
      edges.set(key, {
        key,
        fromKey,
        toKey,
        fromName: transition.from,
        toName: transition.to,
        from,
        to,
        fromLayer,
        toLayer,
        toEnding: transition.ending,
        isLoop: !transition.ending && fromLayer > toLayer,
        labels: [transition.label],
      })
    } else if (!known.labels.includes(transition.label)) {
      known.labels.push(transition.label)
    }
  }

  return [...edges.values()]
}

const nextLane = () => {
  let first = 0
  let second = 0

  return (useFirst: boolean) => {
    if (useFirst) {
      first += 1

      return first - 1
    }

    second += 1

    return second - 1
  }
}

const narrowPaths = (
  edges: readonly GraphEdge[],
  layout: ReturnType<typeof narrowLayout>,
  endingNames: readonly string[]
) => {
  const { width, narrowRowOf } = layout
  const endingIndex = new Map(endingNames.map((name, index) => [name, index]))
  const lane = nextLane()

  return edges.map((edge) => {
    const left = edge.from.x + edge.from.w / 2 < width / 2
    const slot = { left, lane: edge.isLoop ? lane(left) : 0 }
    const targetRow = edge.toEnding ? 0 : (narrowRowOf.get(edge.toName) ?? 0)
    const geometry = narrowEdgeGeometry(edge, endingIndex.get(edge.toName) ?? 0, width, slot, targetRow)

    return { edge, geometry }
  })
}

interface Connector {
  readonly key: string
  readonly y: number
}

const edgeOffsets = (groups: ReadonlyMap<string, readonly Connector[]>, maxSpan: number) => {
  const offsets = new Map<string, number>()

  for (const items of groups.values()) {
    const count = items.length
    const span = Math.min(maxSpan, (count - 1) * 7)

    for (const [index, item] of items.toSorted((a, b) => a.y - b.y).entries()) {
      offsets.set(item.key, count <= 1 ? 0 : Math.round((index / (count - 1) - 0.5) * span))
    }
  }

  return offsets
}

const desktopSlots = (edges: readonly GraphEdge[], { layers }: Stages, contentMidY: number) => {
  const innerNodes = new Set(layers.flatMap((layer) => layer.slice(1, -1)))
  const loops = new Map<string, LoopSlot>()
  const skips = new Map<string, { readonly above: boolean; readonly lane: number }>()
  const byFrom = new Map<string, Connector[]>()
  const byTo = new Map<string, Connector[]>()
  const loopLane = nextLane()
  const skipLane = nextLane()

  for (const edge of edges) {
    const { key, fromKey, toKey } = edge
    const sourceY = edge.from.y + edge.from.h / 2
    const targetY = edge.to.y + edge.to.h / 2

    if (edge.isLoop) {
      const above = sourceY <= contentMidY
      const inner = innerNodes.has(edge.fromName)
      loops.set(key, { above, inner, lane: inner ? 0 : loopLane(above) })
      continue
    }

    if (edge.toLayer > edge.fromLayer + 1) {
      const above = targetY < contentMidY
      skips.set(key, { above, lane: skipLane(above) })
    }

    const outgoing = byFrom.get(fromKey) ?? []
    outgoing.push({ key, y: targetY })
    byFrom.set(fromKey, outgoing)
    const incoming = byTo.get(toKey) ?? []
    incoming.push({ key, y: sourceY })
    byTo.set(toKey, incoming)
  }

  return { loops, skips, outOffsets: edgeOffsets(byFrom, 28), inOffsets: edgeOffsets(byTo, 24) }
}

const desktopPaths = (edges: readonly GraphEdge[], layout: ReturnType<typeof desktopLayout>, stages: Stages) => {
  const { contentTop, contentBottom } = layout
  const { loops, skips, outOffsets, inOffsets } = desktopSlots(edges, stages, (contentTop + contentBottom) / 2)

  return edges.map((edge) => {
    const { key } = edge

    const geometry = desktopEdgeGeometry(
      edge,
      outOffsets.get(key) ?? 0,
      inOffsets.get(key) ?? 0,
      loops.get(key) ?? { above: true, inner: false, lane: 0 },
      skips.get(key) ?? { above: false, lane: 0 },
      contentTop,
      contentBottom
    )

    return { edge, geometry }
  })
}

const graphPaths = (
  proof: StoryProof,
  stages: Stages,
  layout: GraphLayout,
  endingNames: readonly string[],
  steps: ReadonlyMap<string, readonly number[]>
) => {
  const edges = edgesOf(proof, stages, layout.boxes)
  const paths = "narrowRowOf" in layout ? narrowPaths(edges, layout, endingNames) : desktopPaths(edges, layout, stages)

  return paths.toSorted((a, b) => Number(steps.has(a.edge.key)) - Number(steps.has(b.edge.key)))
}

const nodeBox = (boxes: ReadonlyMap<string, Box>, key: string) => {
  const box = boxes.get(key)

  if (box === undefined) {
    throw new RangeError(`No position for graph node ${key}`)
  }

  return box
}

const graphMarkers = <M>(h: Html.H<M>, narrow: boolean) =>
  h.defs.children(
    h.marker
      .attrs({
        id: "arrow",
        viewBox: "0 0 8 8",
        refX: "7",
        refY: "4",
        markerUnits: "userSpaceOnUse",
        markerWidth: narrow ? "6.5" : "7.5",
        markerHeight: narrow ? "6.5" : "7.5",
        orient: "auto-start-reverse",
      })
      .children(h.path.attrs({ d: "M 0 0 L 8 4 L 0 8 z", fill: "#6f675b" })),
    h.marker
      .attrs({
        id: "arrow-loop",
        viewBox: "0 0 8 8",
        refX: "7",
        refY: "4",
        markerUnits: "userSpaceOnUse",
        markerWidth: narrow ? "6.5" : "7.5",
        markerHeight: narrow ? "6.5" : "7.5",
        orient: "auto-start-reverse",
      })
      .children(h.path.attrs({ d: "M 0 0 L 8 4 L 0 8 z", fill: "#2c617d" })),
    h.marker
      .attrs({
        id: "arrow-lit",
        viewBox: "0 0 8 8",
        refX: "7",
        refY: "4",
        markerUnits: "userSpaceOnUse",
        markerWidth: narrow ? "7.5" : "9",
        markerHeight: narrow ? "7.5" : "9",
        orient: "auto-start-reverse",
      })
      .children(h.path.attrs({ d: "M 0 0 L 8 4 L 0 8 z", fill: "#8c1d2c" }))
  )

export const ReachabilityGraph = <M>(
  h: Html.H<M>,
  options: {
    readonly story: StoryId
    readonly proof: StoryProof
    readonly selected: string | null
    readonly endings?: readonly string[]
    readonly narrow?: boolean
    readonly live?: boolean
    readonly onSelect: (ending: string) => M
  }
) => {
  const { live = true, narrow = false, proof, selected, story } = options
  const spec = storySpec(story)
  const canonicalEndings = endingsOf(story)
  const extras = Object.keys(proof.endings).filter((name) => !canonicalEndings.some((ending) => ending.name === name))
  const endingNames = options.endings ?? [...canonicalEndings.map((ending) => ending.name), ...extras]
  const passages = proof.passages.length === 0 ? [spec.openingsFallback] : proof.passages

  const stages = computeLayers(passages, proof.transitions)
  const { depthOf, layers } = stages
  const layout = narrow ? narrowLayout(story, stages, endingNames) : desktopLayout(story, stages, endingNames, proof)
  const { width, height, boxes, layerKickers, endingsKicker } = layout
  const { chosen, stepsByEdge } = stepsOf(proof, selected)
  const paths = graphPaths(proof, stages, layout, endingNames, stepsByEdge)
  const geometries = new Map(paths.map(({ edge, geometry }) => [edge.key, geometry]))

  const showStepBadges = (chosen?.steps ?? 0) > 1
  const reached = reachedEndings(proof).length
  let maxPassageChars = 16

  if (narrow) {
    maxPassageChars = 17
  } else if (layers.length <= 3) {
    maxPassageChars = 19
  }

  const maxEndingChars = narrow ? 30 : 27

  return h.svg
    .class("graph", narrow && "is-narrow")
    .attrs({
      viewBox: `0 0 ${width} ${height}`,
      role: "group",
      "aria-label": `${spec.title} reachability graph: ${passages.length} scenes across ${layers.length} stages, ${reached} endings reached`,
      "data-testid": "reachability-graph",
      "data-layers": String(layers.length),
    })
    .children(
      graphMarkers(h, narrow),
      layerKickers.map((kicker) =>
        h.svgText
          .key(`lk-${kicker.key}`)
          .class("graph-kicker")
          .attrs({ x: String(kicker.x), y: String(kicker.y) })
          .children(kicker.text)
      ),
      h.svgText
        .class("graph-kicker")
        .attrs({ x: String(endingsKicker.x), y: String(endingsKicker.y) })
        .children("ENDINGS"),
      paths.map(({ edge, geometry }) => {
        const { key } = edge
        const isLit = stepsByEdge.has(key)
        let marker = "url(#arrow)"

        if (isLit) {
          marker = "url(#arrow-lit)"
        } else if (edge.isLoop) {
          marker = "url(#arrow-loop)"
        }

        return h.path
          .key(key)
          .class("edge", edge.isLoop && "is-loop", isLit && "is-lit")
          .attrs({
            d: geometry.d,
            fill: "none",
            "marker-end": marker,
            "data-edge": key,
          })
      }),
      passages.map((passage) => {
        const box = nodeBox(boxes, `p:${passage}`)
        const info = passageInfo(story, passage)
        const onPath = chosen?.passages.includes(passage) === true
        const isHelper = info.stageTag === "NESTED FN"
        const isHub = info.stageTag === "HUB · LOOP"
        const kicker = info.stageTag ?? `STAGE ${(depthOf.get(passage) ?? 0) + 1}`
        const displayTitle = truncateLabel(info.shortTitle ?? info.title, maxPassageChars)

        return h.g
          .key(`p:${passage}`)
          .class("node", "passage", isHelper && "is-helper", isHub && "is-hub", onPath && "is-lit")
          .children(
            h.rect.attrs({ x: String(box.x), y: String(box.y), width: String(box.w), height: String(box.h) }),
            h.svgText
              .class("node-kicker")
              .attrs({ x: String(box.x + 10), y: String(box.y + 16) })
              .children(kicker),
            h.svgText
              .class("node-label")
              .attrs({ x: String(box.x + 10), y: String(box.y + (narrow ? 34 : 36)) })
              .children(displayTitle)
          )
      }),
      endingNames.map((name) => {
        const box = nodeBox(boxes, `e:${name}`)
        const verdict = verdictOf(proof, name)
        const isSelected = name === selected
        const info = canonicalEndings.find((ending) => ending.name === name)
        const statusLine = info?.secret === true ? `${verdictSuffix(verdict)} · secret` : verdictSuffix(verdict)

        return h.g
          .key(`e:${name}`)
          .class(
            "node",
            "ending",
            verdict.kind === "unreachable" && "is-unreachable",
            verdict.kind === "unverified" && "is-unverified",
            verdict.kind === "disproved" && "is-disproved",
            isSelected && "is-selected"
          )
          .attrs({
            role: "button",
            tabindex: live ? "0" : undefined,
            "aria-disabled": live ? undefined : "true",
            "aria-pressed": isSelected ? "true" : "false",
            "aria-label": verdictAria(name, verdict, proof),
            "data-ending": name,
            "data-verdict": verdict.kind,
          })
          .on("click", options.onSelect(name))
          .on(
            "keydown",
            HtmlKeyboard.shortcuts([
              { key: "Enter", message: options.onSelect(name) },
              { key: " ", message: options.onSelect(name) },
            ]),
            { preventDefault: true }
          )
          .children(
            h.rect.attrs({ x: String(box.x), y: String(box.y), width: String(box.w), height: String(box.h) }),
            h.svgText
              .class("node-label", "ending-title-line")
              .attrs({ x: String(box.x + 11), y: String(box.y + 18) })
              .children(h.tspan.class("node-title").children(truncateLabel(name, maxEndingChars))),
            h.svgText
              .class("node-status-line")
              .attrs({ x: String(box.x + 11), y: String(box.y + 34) })
              .children(statusLine)
          )
      }),
      showStepBadges &&
        [...stepsByEdge.entries()].map(([key, nums]) => {
          const geom = geometries.get(key)

          if (geom === undefined) {
            return null
          }

          const label = nums.join(",")
          const badgeW = label.length === 1 ? 18 : Math.max(22, label.length * 6 + 8)
          const badgeH = 18

          return h.g
            .key(`step:${key}`)
            .class("step-badge")
            .attr("aria-hidden", "true")
            .children(
              h.rect.attrs({
                x: String(Math.round((geom.badge.x - badgeW / 2) * 10) / 10),
                y: String(Math.round((geom.badge.y - badgeH / 2) * 10) / 10),
                width: String(badgeW),
                height: String(badgeH),
                rx: "9",
              }),
              h.svgText
                .attrs({
                  x: String(Math.round(geom.badge.x * 10) / 10),
                  y: String(Math.round((geom.badge.y + 3.8) * 10) / 10),
                  "text-anchor": "middle",
                })
                .children(label)
            )
        })
    )
}
