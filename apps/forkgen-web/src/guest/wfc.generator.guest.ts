/**
 * 02 · Wave Function Collapse Pipes: the generator the Imperative Code tab shows, as plain imperative code.
 *
 * `scripts/build-guest.ts` keeps only `generate`, stripped of its types, and the solver runs it under its handler.
 */
import type { Gen, GenConfig } from "./GuestTypes.ts"

function generate(gen: Gen, config: GenConfig) {
  // 9 × 7 conduit plate using directional bitmasks (N=1, E=2, S=4, W=8).
  const GRID_WIDTH = 9
  const GRID_HEIGHT = 7
  const DIR_NORTH = 1
  const DIR_EAST = 2
  const DIR_SOUTH = 4
  const DIR_WEST = 8
  const EMPTY_TILE = 0
  const CROSS_TILE = 15
  const CLOSED_PIPE_TILES = [0, 5, 10, 3, 6, 12, 9, 7, 11, 13, 14, 15]
  const OPEN_CAP_TILES = [DIR_NORTH, DIR_EAST, DIR_SOUTH, DIR_WEST]
  const CELL_UNKNOWN = "?"
  const CELL_EMPTY = "0"
  const CELL_CROSS = "f"
  const ENTROPY_CHAR_BASE = 103
  const MAX_ENTROPY_DISPLAY = 15
  const EMPTY_LEAD_PROBABILITY = 0.6
  const MAX_JUNCTION_PICKS = 3
  const SENTINEL_ENTROPY = 99
  const COLUMN_LETTERS = "ABCDEFGHI"

  const rules = config.constraints
  const requireFlow = rules.continuousFlow || rules.blockInlet
  const cells = Array(GRID_WIDTH * GRID_HEIGHT).fill(CELL_UNKNOWN)
  // snapshot board for replay and verification
  gen.track(cells)
  const { domains, inlet, outlet, sides } = setupPlate()

  if (rules.requireCross) {
    const picks = gen.shuffle(crossSpots()).slice(0, MAX_JUNCTION_PICKS)
    const hub = gen.sample("junction", picks, inlet)
    gen.mark("junction", hub)
    collapse(hub, CROSS_TILE)
  }

  // 1. Lay inlet manifold where flow enters.
  const inletOptions = gen.shuffle(domain(inlet))
  const inletTile = gen.choose("manifold", inletOptions, inlet)
  collapse(inlet, inletTile)
  if (!hasFlow()) {
    gen.fail(`flow cut after ${name(inlet)}: outlet dry`, inlet)
  }

  // 2. Collapse the rest, fewest options first.
  while (true) {
    const nextCell = pickLowestEntropy()
    if (nextCell < 0) break
    const orderedOptions = orderTiles(nextCell)
    collapse(nextCell, gen.choose("tile", orderedOptions, nextCell))
    auditJoints()
    auditOrphanLoops(nextCell)
    if (!hasFlow()) {
      gen.fail(`flow cut after ${name(nextCell)}: outlet dry`, nextCell)
    }
  }

  if (rules.requireCross && !cells.includes(CELL_CROSS)) {
    gen.fail("no cross junction survived", inlet)
  }
  const laidCount = cells.filter((tileChar) => tileChar !== CELL_EMPTY).length
  // \u00A0 keeps each label on its coordinate.
  const fromLabel = `inlet\u00A0${name(inlet)}`
  const toLabel = `outlet\u00A0${name(outlet)}`
  return { caption: `${laidCount} pipe tiles · ${fromLabel} → ${toLabel}` }

  // Build initial tile superpositions and ports.
  function setupPlate() {
    const directions = [
      { bit: DIR_NORTH, back: DIR_SOUTH, dx: 0, dy: -1 },
      { bit: DIR_EAST, back: DIR_WEST, dx: 1, dy: 0 },
      { bit: DIR_SOUTH, back: DIR_NORTH, dx: 0, dy: 1 },
      { bit: DIR_WEST, back: DIR_EAST, dx: -1, dy: 0 },
    ]
    const allowOpenEnds = !rules.noOpenEnds
    const allTiles = CLOSED_PIPE_TILES.concat(allowOpenEnds ? OPEN_CAP_TILES : [])
    const inletCell = at(0, 1 + gen.int(GRID_HEIGHT - 2))
    const outletCell = at(GRID_WIDTH - 1, 1 + gen.int(GRID_HEIGHT - 2))
    gen.mark("inlet", inletCell)
    gen.mark("outlet", outletCell)
    // Impossible on purpose: inlet valve is shut.
    if (rules.blockInlet) gen.mark("valve", inletCell)

    const initialDomains = [] as Array<Array<number>>
    for (let cell = 0; cell < GRID_WIDTH * GRID_HEIGHT; cell++) {
      const colIndex = cell % GRID_WIDTH
      const rowIndex = Math.floor(cell / GRID_WIDTH)
      initialDomains.push(
        allTiles.filter(
          (mask) =>
            !(rowIndex === 0 && mask & DIR_NORTH) &&
            !(rowIndex === GRID_HEIGHT - 1 && mask & DIR_SOUTH) &&
            (cell === outletCell ? (mask & DIR_EAST) !== 0 : !(colIndex === GRID_WIDTH - 1 && mask & DIR_EAST)) &&
            (cell === inletCell ? (mask & DIR_WEST) !== 0 : !(colIndex === 0 && mask & DIR_WEST))
        )
      )
    }
    const board = { domains: initialDomains, inlet: inletCell, outlet: outletCell, sides: directions }
    for (let cell = 0; cell < GRID_WIDTH * GRID_HEIGHT; cell++) {
      propagateOn(board.domains, board.sides, cell)
    }
    paintOn(board.domains)
    return board
  }

  function domain(cell: number): Array<number> {
    return domains[cell] ?? []
  }

  function crossSpots(): Array<number> {
    const spots = [] as Array<number>
    for (let cell = 0; cell < GRID_WIDTH * GRID_HEIGHT; cell++) {
      if (domain(cell).includes(CROSS_TILE)) spots.push(cell)
    }
    return spots
  }

  // Cell with the fewest options (> 1), tie-broken by seed.
  function pickLowestEntropy(): number {
    let fewest = SENTINEL_ENTROPY
    for (const options of domains) {
      const optionCount = options.length
      if (optionCount > 1 && optionCount < fewest) fewest = optionCount
    }
    if (fewest === SENTINEL_ENTROPY) return -1
    const ties = [] as Array<number>
    for (let cell = 0; cell < GRID_WIDTH * GRID_HEIGHT; cell++) {
      if (domain(cell).length === fewest) ties.push(cell)
    }
    return ties[gen.int(ties.length)] ?? -1
  }

  // Empty ground leads 3 in 5 so the layout breathes.
  function orderTiles(cell: number): Array<number> {
    const all = domain(cell)
    const pipeMasks = all.filter((mask) => mask > EMPTY_TILE)
    const options = gen.shuffle(pipeMasks)
    if (all.includes(EMPTY_TILE)) {
      if (gen.random() < EMPTY_LEAD_PROBABILITY) options.unshift(EMPTY_TILE)
      else options.push(EMPTY_TILE)
    }
    return options
  }

  function paintOn(grid: Array<Array<number>>) {
    for (let cell = 0; cell < GRID_WIDTH * GRID_HEIGHT; cell++) {
      const options = grid[cell] ?? []
      const firstTile = options[0]
      const optionCount = options.length
      cells[cell] =
        optionCount === 1 && firstTile !== undefined
          ? firstTile.toString(16)
          : String.fromCharCode(ENTROPY_CHAR_BASE + Math.min(MAX_ENTROPY_DISPLAY, optionCount))
    }
  }

  function step(cell: number, side: (typeof sides)[0]) {
    const colIndex = (cell % GRID_WIDTH) + side.dx
    const rowIndex = Math.floor(cell / GRID_WIDTH) + side.dy
    const outOfBounds = colIndex < 0 || rowIndex < 0 || colIndex >= GRID_WIDTH || rowIndex >= GRID_HEIGHT
    return outOfBounds ? -1 : at(colIndex, rowIndex)
  }

  // Whether a settled cell's pipe opens on `bit`.
  function opens(cell: number, bit: number) {
    const tile = domain(cell)[0]
    return tile !== undefined && (tile & bit) !== 0
  }

  // Forward checking: neighbors keep only tiles whose facing side agrees with this cell.
  function propagateOn(grid: Array<Array<number>>, dirs: typeof sides, cell: number) {
    for (const side of dirs) {
      const neighbor = step(cell, side)
      if (neighbor < 0) continue
      const sourceOptions = grid[cell] ?? []
      const kept = (grid[neighbor] ?? []).filter((neighborMask) =>
        sourceOptions.some((sourceMask) => !(sourceMask & side.bit) === !(neighborMask & side.back))
      )
      if (kept.length === 0) {
        paintOn(grid)
        gen.fail(`no tile fits ${name(neighbor)} by ${name(cell)}`, neighbor)
      }
      grid[neighbor] = kept
    }
  }

  // Joint audit: catch two settled tiles that disagree on their shared edge.
  function auditJoints() {
    const eastAndSouth = sides.slice(1, 3)
    for (let cell = 0; cell < GRID_WIDTH * GRID_HEIGHT; cell++) {
      if (domain(cell).length !== 1) continue
      for (const side of eastAndSouth) {
        const neighbor = step(cell, side)
        if (neighbor < 0 || domain(neighbor).length !== 1) continue
        if (opens(cell, side.bit) === opens(neighbor, side.back)) continue
        gen.fail(`pipe joint ${name(cell)}|${name(neighbor)} doesn't meet`, neighbor)
      }
    }
  }

  function collapse(cell: number, tile: number) {
    domains[cell] = [tile]
    propagateOn(domains, sides, cell)
    paintOn(domains)
  }

  // Flow audit: pressure must still have a way from the inlet valve to the outlet.
  function hasFlow(): boolean {
    if (!requireFlow) return true
    const visited = Array(GRID_WIDTH * GRID_HEIGHT).fill(false)
    const queue = rules.blockInlet ? [] : [inlet]
    for (const cell of queue) visited[cell] = true
    for (let queueIndex = 0; queueIndex < queue.length; queueIndex++) {
      const cell = queue[queueIndex]
      if (cell === undefined) continue
      for (const side of sides) {
        const neighbor = step(cell, side)
        if (neighbor < 0 || visited[neighbor]) continue
        const flowsOut = domain(cell).some((mask) => mask & side.bit)
        const flowsIn = domain(neighbor).some((mask) => mask & side.back)
        if (!flowsOut || !flowsIn) continue
        visited[neighbor] = true
        queue.push(neighbor)
      }
    }
    if (visited[outlet]) return true
    if (rules.blockInlet) {
      gen.unsat(`inlet valve ${name(inlet)} shut: no flow`, inlet)
    }
    return false
  }

  // Orphan audit: a network closing on itself without reaching the inlet holds no pressure.
  function auditOrphanLoops(collapsedCell: number) {
    if (!rules.continuousFlow) return
    const visited = Array(GRID_WIDTH * GRID_HEIGHT).fill(false)
    for (let startCell = 0; startCell < GRID_WIDTH * GRID_HEIGHT; startCell++) {
      const tileOptions = domain(startCell)
      if (visited[startCell] || tileOptions.length !== 1) continue
      if (tileOptions[0] === EMPTY_TILE) continue
      visited[startCell] = true
      const queue = [startCell]
      let reachesOpenOrInlet = false
      for (let queueIndex = 0; queueIndex < queue.length; queueIndex++) {
        const cell = queue[queueIndex]
        if (cell === undefined) continue
        if (cell === inlet) reachesOpenOrInlet = true
        for (const side of sides) {
          const neighbor = step(cell, side)
          if (neighbor < 0 || !opens(cell, side.bit)) continue
          if (domain(neighbor).length > 1) reachesOpenOrInlet = true
          else if (!visited[neighbor]) {
            visited[neighbor] = true
            queue.push(neighbor)
          }
        }
      }
      if (!reachesOpenOrInlet) {
        gen.fail(`${queue.length} dry pipes loop by ${name(collapsedCell)}`, startCell)
      }
    }
  }

  function at(colIndex: number, rowIndex: number) {
    return rowIndex * GRID_WIDTH + colIndex
  }

  function name(cell: number) {
    const rowNumber = Math.floor(cell / GRID_WIDTH) + 1
    return COLUMN_LETTERS[cell % GRID_WIDTH] + String(rowNumber)
  }
}

/** The entry function, by the name the program calls it. */
export interface WfcEntry {
  readonly generate: typeof generate
}
