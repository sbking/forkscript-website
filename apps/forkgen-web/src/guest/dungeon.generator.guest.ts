/**
 * 01 · Lock-and-Key Dungeon: the generator the Imperative Code tab shows, as plain imperative code.
 *
 * `scripts/build-guest.ts` keeps only `generate`, stripped of its types, and the solver runs it under its handler.
 */
import type { Gen, GenConfig } from "./GuestTypes.ts"

function generate(gen: Gen, config: GenConfig) {
  // 11 × 8 masonry plate (A–K × 1–8). choose/sample fork; fail rewinds writes.
  const GRID_WIDTH = 11
  const GRID_HEIGHT = 8
  const GATE_COLUMN = 7
  const CELL_MASONRY = "#"
  const CELL_FLOOR = "."
  const CELL_WALL = "|"
  const CELL_BEDROCK = "R"
  const CELL_ENTRY = "E"
  const CELL_EXIT = "X"
  const CELL_KEY = "K"
  const CELL_GATE = "G"
  const CELL_VAULT = "V"
  const BEDROCK_COUNT = 13
  const MIN_PATH_MOVES = 14
  const MAX_SPREAD_PICKS = 6
  const MIN_ALCOVE_SPACING = 2
  const BEND_DETOUR_SLACK = 6
  const COLUMN_LETTERS = "ABCDEFGHIJK"
  const INNER_GATE_ROWS = [1, 2, 3, 4, 5, 6]
  const CORRIDOR_STYLES = ["direct", "winding"]

  const rules = config.constraints
  const cells = Array(GRID_WIDTH * GRID_HEIGHT).fill(CELL_MASONRY)
  const route = [] as Array<number>
  // snapshot board for replay and verification
  gen.track(cells, [route])
  const [entry, exit] = survey()

  for (const cell of config.pinnedWalls ?? []) {
    const inside = row(cell) > 0 && row(cell) < GRID_HEIGHT - 1 && col(cell) > 0 && col(cell) < GRID_WIDTH - 1
    if (Number.isInteger(cell) && inside && cell !== entry && cell !== exit && col(cell) !== GATE_COLUMN) {
      cells[cell] = CELL_BEDROCK
    }
  }

  // 1. LOCKED GATE: any inner wall row.
  const gates = gen.shuffle(doorways())
  const gate = gen.choose("gate", gates, GATE_COLUMN)
  put(gate, CELL_GATE, "gate")
  if (rules.sealCorridors) checkSealed(gate)

  // 2. KEY ALCOVE: sampled on either side.
  const spots = spread(alcoves())
  const key = gen.sample("key", spots, entry)
  const beyondGate = col(key) > GATE_COLUMN
  if (rules.keyBeforeGate && beyondGate) {
    gen.fail(`KEY ${name(key)} lies past the GATE`, key)
  }
  put(key, CELL_KEY, "key")

  // 3. VAULT west of the wall, as a detour.
  const vault = rules.vaultDetour ? gen.sample("vault", spread(rooms()), key) : -1
  if (vault >= 0) put(vault, CELL_VAULT, "vault")

  // 4. Walk it in the order the key allows.
  route.push(entry)
  if (!beyondGate) {
    carveLeg(entry, key, "KEY")
    if (vault >= 0) carveLeg(key, vault, "VAULT")
  } else if (vault >= 0) {
    carveLeg(entry, vault, "VAULT")
  }
  joinRoute(gate, "GATE")
  if (beyondGate) joinRoute(key, "KEY")
  joinRoute(exit, "EXIT")

  const moves = route.length - 1
  if (rules.minPath && moves < MIN_PATH_MOVES) {
    gen.fail(`path ${moves} moves, under ${MIN_PATH_MOVES}`, exit)
  }
  // \u00A0 keeps each label on its coordinate.
  const keyAt = `key\u00A0${name(key)}`
  const gateAt = `gate\u00A0${name(gate)}`
  return { caption: `${moves} moves · ${keyAt} · ${gateAt}` }

  // Sealed: no corridor at all gets past the GATE.
  function checkSealed(gateCell: number) {
    if (corridor(gateCell, exit) !== null) return
    // Prove impossible: no route can pass.
    gen.unsat(`sealed hall: no way past ${name(gateCell)}`, exit)
  }

  // One leg: direct, or winding through a bend.
  function carveLeg(from: number, to: number, targetLabel: string) {
    const style = gen.sample("corridor", CORRIDOR_STYLES, to)
    if (style === "winding") {
      const bends = [] as Array<number>
      for (let cell = 0; cell < GRID_WIDTH * GRID_HEIGHT; cell++) {
        const detour = apart(cell, from) + apart(cell, to)
        const isSolid = cells[cell] === CELL_MASONRY
        const isNear = detour <= apart(from, to) + BEND_DETOUR_SLACK
        if (isSolid && col(cell) !== GATE_COLUMN && isNear) {
          bends.push(cell)
        }
      }
      const bend = bends.length === 0 ? undefined : bends[gen.int(bends.length)]
      const firstSegment = bend === undefined ? null : corridor(from, bend)
      if (firstSegment === null || bend === undefined) {
        gen.fail(`no bend on the way to ${targetLabel}`, to)
      }
      cut(firstSegment)
      from = bend
    }
    const path = corridor(from, to)
    if (path === null) {
      gen.fail(`${targetLabel} ${name(to)} walled off`, to)
    }
    cut(path)
  }

  // Digs on from the route's end, or fails.
  function joinRoute(to: number, targetLabel: string) {
    const routeEnd = route[route.length - 1]
    const path = routeEnd === undefined ? null : corridor(routeEnd, to)
    if (path === null) {
      gen.fail(`no corridor reaches ${targetLabel} ${name(to)}`, to)
    }
    cut(path)
  }

  // The wall, ENTRY, EXIT, and 13 bedrock cells no pick cuts.
  function survey() {
    for (let rowIndex = 0; rowIndex < GRID_HEIGHT; rowIndex++) {
      cells[at(GATE_COLUMN, rowIndex)] = CELL_WALL
    }
    const startCell = at(0, 1 + gen.int(GRID_HEIGHT - 2))
    const endCell = at(GRID_WIDTH - 1, 1 + gen.int(GRID_HEIGHT - 2))
    put(startCell, CELL_ENTRY, "entry")
    put(endCell, CELL_EXIT, "exit")
    for (let rockCount = 0; rockCount < BEDROCK_COUNT; ) {
      const candidate = at(1 + gen.int(GRID_WIDTH - 2), gen.int(GRID_HEIGHT))
      if (cells[candidate] === CELL_MASONRY && apart(candidate, startCell) > 1 && apart(candidate, endCell) > 1) {
        cells[candidate] = CELL_BEDROCK
        rockCount++
      }
    }
    if (rules.sealCorridors) {
      for (let rowIndex = 0; rowIndex < GRID_HEIGHT; rowIndex++) {
        for (let colIndex = GATE_COLUMN + 1; colIndex < GRID_WIDTH - 1; colIndex++) {
          cells[at(colIndex, rowIndex)] = CELL_BEDROCK
        }
      }
    }
    return [startCell, endCell] as const
  }

  // Masonry for the KEY ALCOVE, clear of the ENTRY.
  function alcoves() {
    const candidates = [] as Array<number>
    for (let cell = 0; cell < GRID_WIDTH * GRID_HEIGHT; cell++) {
      const isInterior = col(cell) > 0 && col(cell) < GRID_WIDTH - 1
      if (cells[cell] === CELL_MASONRY && isInterior && apart(cell, entry) > MIN_ALCOVE_SPACING) {
        candidates.push(cell)
      }
    }
    return candidates
  }

  // Masonry for the VAULT: west of the gate, clear of the KEY.
  function rooms() {
    const candidates = [] as Array<number>
    for (let cell = 0; cell < GRID_WIDTH * GRID_HEIGHT; cell++) {
      const isWest = col(cell) > 1 && col(cell) < GATE_COLUMN - 1
      if (cells[cell] === CELL_MASONRY && isWest && apart(cell, key) > MIN_ALCOVE_SPACING) {
        candidates.push(cell)
      }
    }
    return candidates
  }

  // Up to six picks, at least three cells apart.
  function spread(pool: Array<number>) {
    const chosen = [] as Array<number>
    for (const candidate of gen.shuffle(pool)) {
      const isSpaced = chosen.every((existing) => apart(existing, candidate) > MIN_ALCOVE_SPACING)
      if (chosen.length < MAX_SPREAD_PICKS && isSpaced) chosen.push(candidate)
    }
    return chosen
  }

  // Shortest dig through uncut masonry, or null.
  function corridor(from: number, to: number) {
    const prev = Array(GRID_WIDTH * GRID_HEIGHT).fill(-1)
    prev[from] = from
    const queue = [from]
    for (let queueIndex = 0; queueIndex < queue.length; queueIndex++) {
      if (prev[to] >= 0) break
      const current = queue[queueIndex]
      if (current === undefined) continue
      for (const neighbor of around(current)) {
        if (prev[neighbor] >= 0) continue
        if (neighbor !== to && cells[neighbor] !== CELL_MASONRY) continue
        prev[neighbor] = current
        queue.push(neighbor)
      }
    }
    if (prev[to] < 0) return null
    const path = [] as Array<number>
    for (let cursor = to; cursor !== from; cursor = prev[cursor]) {
      path.unshift(cursor)
    }
    return path
  }

  // Cuts a corridor and extends the route.
  function cut(path: Array<number>) {
    for (const cell of path) {
      if (cells[cell] === CELL_MASONRY) cells[cell] = CELL_FLOOR
      route.push(cell)
    }
  }

  function put(cell: number, symbol: string, markName: string) {
    cells[cell] = symbol
    gen.mark(markName, cell)
  }

  function around(cell: number) {
    const neighbors = [] as Array<number>
    if (row(cell) > 0) neighbors.push(cell - GRID_WIDTH)
    if (col(cell) < GRID_WIDTH - 1) neighbors.push(cell + 1)
    if (row(cell) < GRID_HEIGHT - 1) neighbors.push(cell + GRID_WIDTH)
    if (col(cell) > 0) neighbors.push(cell - 1)
    return neighbors
  }

  function doorways() {
    return INNER_GATE_ROWS.map((rowIndex) => at(GATE_COLUMN, rowIndex))
  }

  function at(colIndex: number, rowIndex: number) {
    return rowIndex * GRID_WIDTH + colIndex
  }

  function col(cell: number) {
    return cell % GRID_WIDTH
  }

  function row(cell: number) {
    return Math.floor(cell / GRID_WIDTH)
  }

  function name(cell: number) {
    return COLUMN_LETTERS[col(cell)] + String(row(cell) + 1)
  }

  function apart(firstCell: number, secondCell: number) {
    return Math.abs(col(firstCell) - col(secondCell)) + Math.abs(row(firstCell) - row(secondCell))
  }
}

/** The entry function, by the name the program calls it. */
export interface DungeonEntry {
  readonly generate: typeof generate
}
