/**
 * 03 · PCB Trace Router: the generator the Imperative Code tab shows, as plain imperative code.
 *
 * `scripts/build-guest.ts` keeps only `generate`, stripped of its types, and the solver runs it under its handler.
 */
import type { Gen, GenConfig } from "./GuestTypes.ts"

function generate(gen: Gen, config: GenConfig) {
  // 10 × 8 copper plate: pads a–e, traces A–E, "*" via, "#" central keep-out.
  const BOARD_WIDTH = 10
  const BOARD_HEIGHT = 8
  const NET_COUNT = 5
  const NET_LABELS = "ABCDE"
  const NET_A = 0
  const NET_E = 4
  const ALL_NETS = [0, 1, 2, 3, 4]
  const IMPOSSIBLE_NET_ORDER = [0, 4, 1, 2, 3]
  const ROUTE_STYLES = ["direct", "north", "south", "via"]
  const CELL_OPEN = "."
  const CELL_KEEP_OUT = "#"
  const CELL_VIA = "*"
  const MIN_PAD_SPAN = 4
  const MAX_PAD_SPAN = 7
  const VIA_JUMP_SPAN = 2
  const COLUMN_LETTERS = "ABCDEFGHIJ"
  const CARDINAL_DIRS = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ] as const

  const rules = config.constraints
  const cells = Array(BOARD_WIDTH * BOARD_HEIGHT).fill(CELL_OPEN)
  const traces = [[], [], [], [], []] as Array<Array<number>>
  // snapshot board for replay and verification
  gen.track(cells, traces)
  const { viaCap, impossible, pads, strict } = setupBoard()

  // Route longest nets first; dead ends rewind every copper trace and via automatically.
  for (const net of netOrder()) {
    const [fromPad, toPad] = padPair(net)
    const style = gen.sample("route", ROUTE_STYLES, fromPad)
    const allowVias = style === "via" || !strict
    const maxVias = allowVias ? viaCap : 0
    const path = routeNet(net, fromPad, toPad, style, maxVias)
    if (path === null) {
      const gap = `${name(fromPad)} → ${name(toPad)}`
      if (impossible && net === NET_E) {
        // Proves impossible: stops search.
        gen.unsat(`net E can't cross net A: ${gap}`, toPad)
      }
      gen.fail(`net ${netChar(net)} blocked ${style}: ${gap}`, toPad)
    }
    layCopper(net, path)
  }

  const viaCount = cells.filter((cellChar) => cellChar === CELL_VIA).length
  let copperCells = 0
  for (const trace of traces) copperCells += trace.length
  return { caption: `${NET_COUNT} nets routed · ${copperCells} copper cells · ${viaCount} vias` }

  // Keep-out, via budget, and two pads per net.
  function setupBoard() {
    const keepOut = [at(4, 3), at(5, 3), at(4, 4), at(5, 4)]
    if (rules.protectKeepOut) {
      for (const cell of keepOut) cells[cell] = CELL_KEEP_OUT
    }
    const isImpossible = Boolean(rules.zeroViaCrossover)
    const isStrict = Boolean(rules.strictNonCrossing) || isImpossible
    const cap = isImpossible ? 0 : rules.maxOneVia ? 1 : isStrict ? 2 : 4
    const placedPads = placePads(keepOut, isImpossible)
    return { viaCap: cap, impossible: isImpossible, pads: placedPads, strict: isStrict }
  }

  // Two pads per net, far enough apart to route.
  function placePads(keepOut: Array<number>, forceTrap: boolean) {
    const pairs = [] as Array<Array<number>>
    for (let net = 0; net < NET_COUNT; net++) pairs.push([])
    const placePad = (cell: number, net: number) => {
      const label = netChar(net)
      const list = pairs[net]
      if (list === undefined) return
      cells[cell] = label.toLowerCase()
      gen.mark(label + (list.length + 1), cell)
      list.push(cell)
    }
    if (forceTrap) {
      // Impossible on purpose: net A spans west to east, cutting net E's two pads apart.
      placePad(at(0, 3), NET_A)
      placePad(at(BOARD_WIDTH - 1, 3), NET_A)
      placePad(at(7, 0), NET_E)
      placePad(at(7, BOARD_HEIGHT - 1), NET_E)
    }
    for (let net = 0; net < NET_COUNT; net++) {
      const list = pairs[net]
      if (list === undefined) continue
      while (list.length < 2) {
        const cell = gen.int(BOARD_WIDTH * BOARD_HEIGHT)
        if (!isFreePadCell(cell, keepOut)) continue
        const firstPad = list[0]
        const distance = firstPad === undefined ? MIN_PAD_SPAN : span(cell, firstPad)
        if (distance < MIN_PAD_SPAN || distance > MAX_PAD_SPAN) continue
        placePad(cell, net)
      }
    }
    return pairs
  }

  function isFreePadCell(cell: number, keepOut: Array<number>) {
    const neighbors = [
      cell - BOARD_WIDTH,
      cell + BOARD_WIDTH,
      col(cell) > 0 ? cell - 1 : -1,
      col(cell) < BOARD_WIDTH - 1 ? cell + 1 : -1,
    ]
    return (
      cells[cell] === CELL_OPEN &&
      !keepOut.includes(cell) &&
      neighbors.every(
        (neighbor) =>
          neighbor < 0 ||
          neighbor >= BOARD_WIDTH * BOARD_HEIGHT ||
          cells[neighbor] === CELL_OPEN ||
          cells[neighbor] === CELL_KEEP_OUT
      )
    )
  }

  function netOrder() {
    if (impossible) return IMPOSSIBLE_NET_ORDER
    const netSpan = (net: number) => {
      const [startPad, endPad] = padPair(net)
      return span(startPad, endPad)
    }
    return ALL_NETS.slice().sort((leftNet, rightNet) => netSpan(rightNet) - netSpan(leftNet))
  }

  function padPair(net: number): [number, number] {
    const list = pads[net]
    return [list?.[0] ?? 0, list?.[1] ?? 0]
  }

  function routeNet(net: number, from: number, to: number, style: string, maxVias: number) {
    if (style !== "north" && style !== "south") {
      return searchRoute(from, to, maxVias)
    }
    const edgeRow = style === "north" ? 0 : BOARD_HEIGHT - 1
    const bend = findBend(from, to, edgeRow)
    const firstLeg = bend < 0 ? null : searchRoute(from, bend, maxVias)
    if (firstLeg === null) return null
    layCopper(net, firstLeg)
    // Both legs share the net's via budget.
    return searchRoute(bend, to, maxVias - countVias(firstLeg))
  }

  function findBend(from: number, to: number, edgeRow: number) {
    const midCol = Math.round((col(from) + col(to)) / 2)
    for (let offset = 0; offset < BOARD_WIDTH; offset++) {
      for (const candidateCol of [midCol - offset, midCol + offset]) {
        if (candidateCol < 0 || candidateCol >= BOARD_WIDTH) continue
        if (cells[at(candidateCol, edgeRow)] === CELL_OPEN) {
          return at(candidateCol, edgeRow)
        }
      }
    }
    return -1
  }

  // Breadth-first routing. A hop jumps over another net's trace and leaves a via under it.
  function searchRoute(from: number, to: number, maxVias: number) {
    const hopLevels = maxVias + 1
    const prev = Array(BOARD_WIDTH * BOARD_HEIGHT * hopLevels).fill(-1)
    const startState = from * hopLevels
    const queue = [startState]
    prev[startState] = startState
    let foundState = -1
    for (let queueIndex = 0; queueIndex < queue.length; queueIndex++) {
      if (foundState >= 0) break
      const state = queue[queueIndex]
      if (state === undefined) continue
      const cell = Math.floor(state / hopLevels)
      const usedVias = state % hopLevels
      for (const [dx, dy] of CARDINAL_DIRS) {
        let nextCol = col(cell) + dx
        let nextRow = row(cell) + dy
        if (!onBoard(nextCol, nextRow)) continue
        let nextCell = at(nextCol, nextRow)
        let viaCost = 0
        if (nextCell !== to && cells[nextCell] !== CELL_OPEN) {
          const obstacle = cells[nextCell] ?? ""
          if (usedVias >= maxVias) continue
          if (obstacle < "A" || obstacle > "E") continue
          nextCol += dx
          nextRow += dy
          if (!onBoard(nextCol, nextRow)) continue
          nextCell = at(nextCol, nextRow)
          if (nextCell !== to && cells[nextCell] !== CELL_OPEN) continue
          viaCost = 1
        }
        const nextState = nextCell * hopLevels + usedVias + viaCost
        if (prev[nextState] !== -1) continue
        prev[nextState] = state
        queue.push(nextState)
        if (nextCell === to) foundState = nextState
      }
    }
    if (foundState < 0) return null
    const path = [] as Array<number>
    let cursorState = foundState
    while (cursorState !== prev[cursorState]) {
      path.unshift(Math.floor(cursorState / hopLevels))
      cursorState = prev[cursorState]
    }
    return [from].concat(path)
  }

  // The vias a route jumps: its two-cell hops.
  function countVias(path: Array<number>) {
    let viaCount = 0
    for (let stepIndex = 1; stepIndex < path.length; stepIndex++) {
      const prevCell = path[stepIndex - 1]
      const currCell = path[stepIndex]
      if (prevCell !== undefined && currCell !== undefined && span(prevCell, currCell) === VIA_JUMP_SPAN) {
        viaCount++
      }
    }
    return viaCount
  }

  // Lays a route as copper; nothing is un-laid manually.
  function layCopper(net: number, path: Array<number>) {
    const trace = traces[net]
    if (trace === undefined) return
    const label = netChar(net)
    for (let stepIndex = 0; stepIndex < path.length; stepIndex++) {
      const cell = path[stepIndex]
      if (cell === undefined) continue
      const prevCell = stepIndex > 0 ? path[stepIndex - 1] : undefined
      if (prevCell !== undefined && span(prevCell, cell) === VIA_JUMP_SPAN) {
        cells[(prevCell + cell) / 2] = CELL_VIA
      }
      if (cells[cell] === CELL_OPEN) cells[cell] = label
      if (trace[trace.length - 1] !== cell) trace.push(cell)
    }
  }

  function netChar(net: number) {
    return NET_LABELS[net] ?? "A"
  }

  function at(colIndex: number, rowIndex: number) {
    return rowIndex * BOARD_WIDTH + colIndex
  }

  function col(cell: number) {
    return cell % BOARD_WIDTH
  }

  function row(cell: number) {
    return Math.floor(cell / BOARD_WIDTH)
  }

  function onBoard(colIndex: number, rowIndex: number) {
    return colIndex >= 0 && rowIndex >= 0 && colIndex < BOARD_WIDTH && rowIndex < BOARD_HEIGHT
  }

  function name(cell: number) {
    return COLUMN_LETTERS[col(cell)] + String(row(cell) + 1)
  }

  function span(firstCell: number, secondCell: number) {
    return Math.abs(col(firstCell) - col(secondCell)) + Math.abs(row(firstCell) - row(secondCell))
  }
}

/** The entry function, by the name the program calls it. */
export interface PcbEntry {
  readonly generate: typeof generate
}
