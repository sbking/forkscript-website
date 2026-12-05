/**
 * The host's own check of a solved plate. The solver only knows that the generator stopped calling `g.fail`; these
 * checks read the finished board and test every constraint the plate was asked for, so an edited generator that
 * skips a rule shows up as UNVERIFIED instead of VERIFIED.
 */
import type { Constraints, SheetId } from "./Sheet.ts"
import { sheets } from "./Sheet.ts"
import type { Snapshot, Verification } from "./Solve.ts"

const check = (label: string, ok: boolean) => ({ label, ok })

const verdict = (checks: ReadonlyArray<{ readonly label: string; readonly ok: boolean }>): Verification => ({
  ok: checks.every((entry) => entry.ok),
  checks,
})

const adjacent = (width: number, a: number, b: number): boolean =>
  (Math.abs(a - b) === 1 && Math.floor(a / width) === Math.floor(b / width)) || Math.abs(a - b) === width

// ---------------------------------------------------------------------------------------------------------------
// 02 · WFC pipes: masks and flow, shared with the renderer
// ---------------------------------------------------------------------------------------------------------------

/** The pipe mask a collapsed WFC cell holds (N=1, E=2, S=4, W=8), or `null` while it is in superposition. */
export const tileMask = (char: string | undefined): number | null =>
  char !== undefined && /^[0-9a-f]$/.test(char) ? Number.parseInt(char, 16) : null

/** How many tiles an uncollapsed WFC cell may still become. */
export const superposition = (char: string | undefined): number =>
  char === undefined || char.length === 0 ? 0 : Math.max(0, char.charCodeAt(0) - 103)

const sides = [
  { bit: 1, back: 4, dx: 0, dy: -1 },
  { bit: 2, back: 8, dx: 1, dy: 0 },
  { bit: 4, back: 1, dx: 0, dy: 1 },
  { bit: 8, back: 2, dx: -1, dy: 0 },
] as const

/** The collapsed pipe cells pressure reaches from the inlet valve (none when the valve is shut). */
export const flowCells = (snapshot: Snapshot, width: number, height: number): ReadonlySet<number> => {
  const inlet = snapshot.marks["inlet"]
  const seen = new Set<number>()
  if (inlet === undefined || snapshot.marks["valve"] !== undefined) return seen
  const inletMask = tileMask(snapshot.cells[inlet])
  if (inletMask === null || (inletMask & 8) === 0) return seen
  const queue = [inlet]
  seen.add(inlet)
  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head]!
    const mask = tileMask(snapshot.cells[cell]) ?? 0
    for (const side of sides) {
      if ((mask & side.bit) === 0) continue
      const x = (cell % width) + side.dx
      const y = Math.floor(cell / width) + side.dy
      if (x < 0 || y < 0 || x >= width || y >= height) continue
      const next = y * width + x
      if (seen.has(next) || ((tileMask(snapshot.cells[next]) ?? 0) & side.back) === 0) continue
      seen.add(next)
      queue.push(next)
    }
  }
  return seen
}

const verifyWfc = (constraints: Constraints, snapshot: Snapshot): Verification => {
  const { height, width } = sheets.wfc
  const masks = Array.from({ length: width * height }, (_, cell) => tileMask(snapshot.cells[cell]))
  const inlet = snapshot.marks["inlet"] ?? -1
  const outlet = snapshot.marks["outlet"] ?? -1
  let consistent = masks.every((mask) => mask !== null)
  for (let cell = 0; cell < width * height && consistent; cell++) {
    const mask = masks[cell] ?? 0
    const x = cell % width
    const y = Math.floor(cell / width)
    for (const side of sides) {
      const nx = x + side.dx
      const ny = y + side.dy
      const outward = (mask & side.bit) !== 0
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
        const port = (cell === inlet && side.bit === 8) || (cell === outlet && side.bit === 2)
        if (outward !== port) consistent = false
        continue
      }
      if (outward !== (((masks[ny * width + nx] ?? 0) & side.back) !== 0)) consistent = false
    }
  }
  const caps = masks.filter((mask) => mask !== null && [1, 2, 4, 8].includes(mask)).length
  const flow = flowCells(snapshot, width, height)
  // The plate's two external ports: the inlet opens west off the west edge, the outlet east off the east edge. A loop
  // drawn in the middle of the plate with its marks on two of its own tiles is no pipework between them.
  const ported =
    inlet >= 0 &&
    inlet % width === 0 &&
    ((masks[inlet] ?? 0) & 8) !== 0 &&
    outlet >= 0 &&
    outlet % width === width - 1 &&
    ((masks[outlet] ?? 0) & 2) !== 0
  // The plate draws INLET · SHUT whenever a valve is marked, so a valve only counts as shut on the inlet itself.
  const valve = snapshot.marks["valve"]
  const shut = valve !== undefined && inlet >= 0 && valve === inlet
  // Blocking the inlet still asks for flow (the generator audits it under either switch), and `flowCells` lets no
  // pressure past a shut valve: a plate drawn with its inlet shut can't show the outlet pressurized.
  const flowRequired = constraints["continuousFlow"] === true || constraints["blockInlet"] === true
  return verdict([
    check("Every tile collapsed and every joint matches", consistent),
    check("Inlet opens on the west edge, outlet on the east", ported),
    ...(flowRequired
      ? [
          check("Pressure flows inlet → outlet", outlet >= 0 && flow.has(outlet)),
          check(
            "Every pipe pressurized, no orphan loops",
            masks.every((mask, cell) => mask === 0 || flow.has(cell))
          ),
        ]
      : []),
    ...(constraints["noOpenEnds"] === true ? [check("No open pipe ends", caps === 0)] : []),
    ...(constraints["requireCross"] === true ? [check("A cross junction survives", masks.includes(15))] : []),
    ...(constraints["blockInlet"] === true
      ? [check("Inlet valve shut", shut)]
      : valve !== undefined
        ? [check("Inlet valve open", valve === undefined)]
        : []),
  ])
}

// ---------------------------------------------------------------------------------------------------------------
// 01 · Dungeon
// ---------------------------------------------------------------------------------------------------------------

const verifyDungeon = (constraints: Constraints, snapshot: Snapshot): Verification => {
  const { width } = sheets.dungeon
  const route = snapshot.paths[0] ?? []
  const mark = (name: string) => snapshot.marks[name] ?? -1
  const entry = mark("entry")
  const exit = mark("exit")
  const position = (cell: number) => (cell < 0 ? -1 : route.indexOf(cell))
  const walkable = route.every((cell) => /^[.EXKGV]$/.test(snapshot.cells[cell] ?? ""))
  const continuous =
    route.every((cell, index) => index === 0 || adjacent(width, route[index - 1]!, cell)) &&
    new Set(route).size === route.length
  const gateCell = mark("gate")
  const gate = position(gateCell)
  const keyCell = mark("key")
  const key = position(keyCell)
  const vaultCell = mark("vault")
  const vault = position(vaultCell)
  // Every named feature is drawn on its own cell: ENTRY "E", EXIT "X", KEY "K", and the VAULT "V" when there is one.
  const glyphAt = (cell: number, glyph: string) => cell >= 0 && snapshot.cells[cell] === glyph
  const drawn =
    glyphAt(entry, "E") &&
    glyphAt(exit, "X") &&
    glyphAt(keyCell, "K") &&
    ((vaultCell < 0 && constraints["vaultDetour"] !== true) || glyphAt(vaultCell, "V"))
  // The plate draws a landmark on every cell holding its glyph, marked or not, so each glyph is drawn once, on its own
  // mark: a second LOCKED GATE ahead of the key, or a KEY or VAULT no mark names, is a landmark the route never met.
  const landmarks: Readonly<Record<string, number>> = { E: entry, X: exit, K: keyCell, G: gateCell, V: vaultCell }
  const unique = Array.from(snapshot.cells).every((glyph, cell) => {
    const owner = landmarks[glyph]
    return owner === undefined || owner === cell
  })
  const beyond = Array.from({ length: snapshot.cells.length }, (_, cell) => cell).filter(
    (cell) => cell % width > 7 && cell % width < width - 1
  )
  // The plate's two doors: the ENTRY on the west edge, the EXIT on the east, so the route has to cross the wall. An
  // exit moved onto the wall, or west of it, would make the sealed hall beyond the gate nothing to get past.
  const doors = entry >= 0 && entry % width === 0 && exit >= 0 && exit % width === width - 1
  return verdict([
    check("Route runs ENTRY → EXIT", route.length > 1 && route[0] === entry && route[route.length - 1] === exit),
    check("Entry on the west edge, exit on the east", doors),
    check("Corridor is continuous and cut", walkable && continuous),
    check("Route passes the LOCKED GATE", gate > 0 && snapshot.cells[gateCell] === "G"),
    check("Entry, exit, key and vault drawn in place", drawn),
    check("Each landmark drawn once, on its own mark", unique),
    ...(constraints["keyBeforeGate"] === true ? [check("Key collected before the gate", key > 0 && key < gate)] : []),
    ...(constraints["minPath"] === true ? [check("Verified path ≥ 14 moves", route.length - 1 >= 14)] : []),
    // The detour is west of the gate: a vault in the hall beyond it, reached before the gate, is no detour at all.
    ...(constraints["vaultDetour"] === true
      ? [
          check(
            "Vault west of the gate, visited before it",
            vault > 0 && vault < gate && vaultCell % width < gateCell % width
          ),
        ]
      : []),
    ...(constraints["sealCorridors"] === true
      ? [
          check(
            "Hall beyond the gate sealed",
            beyond.every((cell) => snapshot.cells[cell] === "R")
          ),
        ]
      : []),
  ])
}

// ---------------------------------------------------------------------------------------------------------------
// 03 · PCB
// ---------------------------------------------------------------------------------------------------------------

const keepOutCells = [34, 35, 44, 45]

/** The vias a net's route hops over: the midpoints of its two-cell straight jumps. */
export const hopsOf = (path: ReadonlyArray<number>, width: number): ReadonlyArray<number> =>
  path.flatMap((cell, index) => {
    if (index === 0) return []
    const prev = path[index - 1]!
    const straight =
      (Math.abs(cell - prev) === 2 && Math.floor(cell / width) === Math.floor(prev / width)) ||
      Math.abs(cell - prev) === 2 * width
    return straight ? [(cell + prev) / 2] : []
  })

/**
 * One step of a net's route: to an orthogonal neighbour, or a straight two-cell hop over the via at `via`. `null` for
 * anything else (a diagonal, a jump across a row's end, a longer leap).
 */
const segmentOf = (width: number, a: number, b: number): { readonly via: number | null } | null => {
  const dx = (b % width) - (a % width)
  const dy = Math.floor(b / width) - Math.floor(a / width)
  if (Math.abs(dx) + Math.abs(dy) === 1) return { via: null }
  if ((Math.abs(dx) === 2 && dy === 0) || (dx === 0 && Math.abs(dy) === 2)) return { via: (a + b) / 2 }
  return null
}

/** Where `cell` sits on the board's edges. */
const edgesOf = (width: number, height: number, cell: number | undefined) => ({
  west: cell !== undefined && cell % width === 0,
  east: cell !== undefined && cell % width === width - 1,
  north: cell !== undefined && cell >= 0 && cell < width,
  south: cell !== undefined && cell >= width * (height - 1) && cell < width * height,
})

/**
 * Reads the copper from both sides: each net's polyline in `paths`, and what `cells` holds under it. A plate whose
 * paths join the pads but whose cells hold no copper there (an emptied board, a forged snapshot) doesn't verify.
 */
const verifyPcb = (constraints: Constraints, snapshot: Snapshot): Verification => {
  const { height, width } = sheets.pcb
  const size = width * height
  const cells = snapshot.cells
  const nets = "ABCDE".split("")
  const impossible = constraints["zeroViaCrossover"] === true
  const strict = constraints["strictNonCrossing"] === true || impossible
  const capped = constraints["maxOneVia"] === true || impossible
  const allowance = impossible ? 0 : capped ? 1 : 2
  const owner = new Map<number, number>()
  const netCells = nets.map(() => new Set<number>())
  const hopCells = new Set<number>()
  let disjoint = true
  let connected = true
  let padsOk = true
  let strayPadsOk = true
  let copperOk = true
  let noStrayCopper = true
  let viasOk = true
  let keepOutClear = true
  let keepOutExact = true
  nets.forEach((net, index) => {
    const path = snapshot.paths[index] ?? []
    const from = snapshot.marks[`${net}1`]
    const to = snapshot.marks[`${net}2`]
    // Two distinct pads: a route that leaves a pad and doubles back onto it joins nothing.
    if (from === to || path.length < 2 || path[0] !== from || path[path.length - 1] !== to) connected = false
    // Each pad sits on its own net's pad character.
    for (const pad of [from, to]) if (pad === undefined || cells[pad] !== net.toLowerCase()) padsOk = false
    const hops: Array<number> = []
    path.forEach((cell, step) => {
      if (!Number.isInteger(cell) || cell < 0 || cell >= size) connected = false
      if (step > 0) {
        // Each step on its own: a neighbour, or a straight hop whose own midpoint is a via.
        const segment = segmentOf(width, path[step - 1]!, cell)
        if (segment === null) connected = false
        else if (segment.via !== null) hops.push(segment.via)
      }
      // Between its pads, a trace runs on its own copper, or on a via another trace drilled through it.
      if (step > 0 && step < path.length - 1 && cells[cell] !== net && cells[cell] !== "*") copperOk = false
      if (owner.has(cell) && owner.get(cell) !== index) disjoint = false
      owner.set(cell, index)
      netCells[index]!.add(cell)
      if (keepOutCells.includes(cell)) keepOutClear = false
    })
    for (const cell of hops) {
      hopCells.add(cell)
      if (cells[cell] !== "*") connected = false
      if (keepOutCells.includes(cell)) keepOutClear = false
    }
    if (hops.length > allowance && (strict || capped)) viasOk = false
  })
  // Every copper or via cell on the board belongs to the trace it names, or to a via a trace hops: no stray copper,
  // no unused via.
  for (let cell = 0; cell < cells.length; cell++) {
    const char = cells[cell]!
    if (/^[A-E]$/.test(char) && !netCells["ABCDE".indexOf(char)]!.has(cell)) noStrayCopper = false
    if (char === "*" && !hopCells.has(cell)) noStrayCopper = false
    // A pad glyph sits only on one of its own net's two pads.
    if (/^[a-e]$/.test(char)) {
      const net = char.toUpperCase()
      if (snapshot.marks[`${net}1`] !== cell && snapshot.marks[`${net}2`] !== cell) strayPadsOk = false
    }
  }
  if (impossible && cells.includes("*")) viasOk = false
  // The zero-via plate is impossible because of where its pads sit: net A spans the west edge to the east, net E the
  // north edge to the south, so A's route always cuts E's pads apart. Pads anywhere else aren't that plate.
  const placementOk =
    !impossible ||
    (() => {
      const [a1, a2, e1, e2] = ["A1", "A2", "E1", "E2"].map((name) => edgesOf(width, height, snapshot.marks[name]))
      return (
        ((a1!.west && a2!.east) || (a1!.east && a2!.west)) && ((e1!.north && e2!.south) || (e1!.south && e2!.north))
      )
    })()
  // Two keep-out checks, each on its own: no route, hop, copper, pad or via inside the four central cells; and the
  // plate draws the keep-out around every "#" cell, so "#" fills exactly those four cells and nothing else.
  if (constraints["protectKeepOut"] === true) {
    if (keepOutCells.some((cell) => /^[A-Ea-e*]$/.test(cells[cell] ?? ""))) keepOutClear = false
    if (keepOutCells.some((cell) => cells[cell] !== "#")) keepOutExact = false
    if (Array.from(cells).some((char, cell) => char === "#" && !keepOutCells.includes(cell))) keepOutExact = false
  }
  return verdict([
    check("Every net joins its two pads", connected && padsOk),
    check("No stray pad glyphs", strayPadsOk),
    ...(impossible ? [check("Pads A and E on opposing edges", placementOk)] : []),
    check("Every routed cell holds copper", copperOk),
    check("No stray copper or unused vias", noStrayCopper),
    ...(strict ? [check("Nets cross only through vias", disjoint)] : []),
    ...(capped || impossible
      ? [check(impossible ? "Zero vias anywhere" : "At most 1 via per net", viasOk)]
      : strict
        ? [check("At most 2 vias per net", viasOk)]
        : []),
    ...(constraints["protectKeepOut"] === true
      ? [check("Central keep-out clear", keepOutClear), check("Keep-out covers exact central 2 × 2", keepOutExact)]
      : []),
  ])
}

// ---------------------------------------------------------------------------------------------------------------
// 04 · Roster
// ---------------------------------------------------------------------------------------------------------------

const leads = [0, 2]
const icu = [0, 1, 5]

const verifyRoster = (constraints: Constraints, snapshot: Snapshot): Verification => {
  const { height: staff, width: slots } = sheets.roster
  const on = (person: number, slot: number) =>
    slot >= 0 && slot < slots && snapshot.cells[person * slots + slot] === "1"
  // Every cell decided: "1" on duty, "0" off, "x" on leave. Anything else is no answer.
  const valid = snapshot.cells.length === staff * slots && /^[01x]*$/.test(snapshot.cells)
  const crewOf = (slot: number) => Array.from({ length: staff }, (_, person) => person).filter((p) => on(p, slot))
  const slotsList = Array.from({ length: slots }, (_, slot) => slot)
  const people = Array.from({ length: staff }, (_, person) => person)
  const cap = constraints["capOneShift"] === true ? 1 : 6
  return verdict([
    check("Valid shift cells only", valid),
    check(
      "Every shift has a crew of two",
      slotsList.every((slot) => crewOf(slot).length === 2)
    ),
    ...(constraints["leadIcuCoverage"] === true
      ? [
          check(
            "LEAD every day, ICU every night",
            slotsList.every((slot) => crewOf(slot).some((p) => (slot % 2 === 0 ? leads : icu).includes(p)))
          ),
        ]
      : []),
    ...(constraints["noBackToBack"] === true
      ? [
          check(
            "No back-to-back shifts",
            people.every((p) => slotsList.every((s) => !(on(p, s) && on(p, s + 1))))
          ),
        ]
      : []),
    ...(constraints["restAfterNight"] === true
      ? [
          check(
            "Two shifts off after a night",
            people.every((p) => slotsList.every((s) => s % 2 === 0 || !on(p, s) || (!on(p, s + 1) && !on(p, s + 2))))
          ),
        ]
      : []),
    check(
      cap === 1 ? "At most 1 shift per person" : "At most 6 shifts per person",
      people.every((p) => slotsList.filter((s) => on(p, s)).length <= cap)
    ),
  ])
}

const verifySheet = (sheet: SheetId, constraints: Constraints, snapshot: Snapshot): Verification => {
  switch (sheet) {
    case "dungeon":
      return verifyDungeon(constraints, snapshot)
    case "wfc":
      return verifyWfc(constraints, snapshot)
    case "pcb":
      return verifyPcb(constraints, snapshot)
    case "roster":
      return verifyRoster(constraints, snapshot)
  }
}

/** Checks a solved plate against the constraints it was asked for, starting with its shape: one char per cell. */
export const verify = (sheet: SheetId, constraints: Constraints, snapshot: Snapshot): Verification => {
  const { height, width } = sheets[sheet]
  const shaped = check(`Plate holds all ${width * height} cells`, snapshot.cells.length === width * height)
  const rest = verifySheet(sheet, constraints, snapshot)
  return verdict([shaped, ...rest.checks])
}

/** A plate that didn't solve has nothing to verify. */
export const unverified: Verification = { ok: false, checks: [] }
