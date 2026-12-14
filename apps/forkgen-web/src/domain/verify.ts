import type { Constraints, SheetId } from "./sheet.ts"
import { isInteriorWall, sheets } from "./sheet.ts"
import type { Snapshot, Verification } from "./solve.ts"

const check = (label: string, ok: boolean) => ({ label, ok })

const verdict = (checks: readonly { readonly label: string; readonly ok: boolean }[]): Verification => ({
  ok: checks.every((entry) => entry.ok),
  checks,
})

const adjacent = (width: number, a: number, b: number): boolean =>
  (Math.abs(a - b) === 1 && Math.floor(a / width) === Math.floor(b / width)) || Math.abs(a - b) === width

export const tileMask = (char: string | undefined): number | null =>
  char !== undefined && /^[0-9a-f]$/u.test(char) ? Number.parseInt(char, 16) : null

export const superposition = (char: string | undefined): number =>
  char === undefined || char.length === 0 ? 0 : Math.max(0, (char.codePointAt(0) ?? 0) - 103)

export const hasPort = (mask: number, bit: number): boolean => Math.floor(mask / bit) % 2 === 1

const sides = [
  { bit: 1, back: 4, dx: 0, dy: -1 },
  { bit: 2, back: 8, dx: 1, dy: 0 },
  { bit: 4, back: 1, dx: 0, dy: 1 },
  { bit: 8, back: 2, dx: -1, dy: 0 },
] as const

export const flowCells = (snapshot: Snapshot, width: number, height: number): ReadonlySet<number> => {
  const { inlet } = snapshot.marks
  const seen = new Set<number>()

  if (inlet === undefined || snapshot.marks.valve !== undefined) {
    return seen
  }

  const inletMask = tileMask(snapshot.cells[inlet])

  if (inletMask === null || !hasPort(inletMask, 8)) {
    return seen
  }

  const queue = [inlet]
  seen.add(inlet)

  for (const cell of queue) {
    const mask = tileMask(snapshot.cells[cell]) ?? 0

    for (const side of sides) {
      if (!hasPort(mask, side.bit)) {
        continue
      }

      const x = (cell % width) + side.dx
      const y = Math.floor(cell / width) + side.dy

      if (x < 0 || y < 0 || x >= width || y >= height) {
        continue
      }

      const next = y * width + x

      if (seen.has(next) || !hasPort(tileMask(snapshot.cells[next]) ?? 0, side.back)) {
        continue
      }

      seen.add(next)
      queue.push(next)
    }
  }

  return seen
}

const checkJoints = (masks: readonly (number | null)[], inlet: number, outlet: number) => {
  const { height, width } = sheets.wfc
  let consistent = masks.every((mask) => mask !== null)

  for (let cell = 0; cell < width * height && consistent; cell += 1) {
    const mask = masks[cell] ?? 0
    const x = cell % width
    const y = Math.floor(cell / width)

    for (const side of sides) {
      const nx = x + side.dx
      const ny = y + side.dy
      const outward = hasPort(mask, side.bit)

      if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
        const port = (cell === inlet && side.bit === 8) || (cell === outlet && side.bit === 2)

        if (outward !== port) {
          consistent = false
        }

        continue
      }

      if (outward !== hasPort(masks[ny * width + nx] ?? 0, side.back)) {
        consistent = false
      }
    }
  }

  return consistent
}

const verifyWfc = (constraints: Constraints, snapshot: Snapshot): Verification => {
  const { height, width } = sheets.wfc
  const masks = Array.from({ length: width * height }, (_, cell) => tileMask(snapshot.cells[cell]))
  const inlet = snapshot.marks.inlet ?? -1
  const outlet = snapshot.marks.outlet ?? -1
  const consistent = checkJoints(masks, inlet, outlet)
  const caps = masks.filter((mask) => mask !== null && [1, 2, 4, 8].includes(mask)).length
  const flow = flowCells(snapshot, width, height)

  const ported =
    inlet >= 0 &&
    inlet % width === 0 &&
    hasPort(masks[inlet] ?? 0, 8) &&
    outlet >= 0 &&
    outlet % width === width - 1 &&
    hasPort(masks[outlet] ?? 0, 2)

  const { valve } = snapshot.marks
  const shut = valve !== undefined && inlet >= 0 && valve === inlet

  const flowRequired = constraints.continuousFlow === true || constraints.blockInlet === true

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
    ...(constraints.noOpenEnds === true ? [check("No open pipe ends", caps === 0)] : []),
    ...(constraints.requireCross === true ? [check("A cross junction survives", masks.includes(15))] : []),
    ...(constraints.blockInlet === true ? [check("Inlet valve shut", shut)] : []),
    ...(constraints.blockInlet !== true && valve !== undefined ? [check("Inlet valve open", false)] : []),
  ])
}

const exteriorDoors = (entry: number, exit: number, width: number) =>
  entry >= 0 && entry % width === 0 && exit >= 0 && exit % width === width - 1

const verifyDungeon = (constraints: Constraints, snapshot: Snapshot): Verification => {
  const { width } = sheets.dungeon
  const route = snapshot.paths[0] ?? []
  const mark = (name: string) => snapshot.marks[name] ?? -1
  const entry = mark("entry")
  const exit = mark("exit")
  const position = (cell: number) => (cell < 0 ? -1 : route.indexOf(cell))
  const walkable = route.every((cell) => /^[.EXKGV]$/u.test(snapshot.cells[cell] ?? ""))

  const continuous =
    route.every((cell, index) => index === 0 || adjacent(width, route[index - 1] ?? -1, cell)) &&
    new Set(route).size === route.length

  const gateCell = mark("gate")
  const gate = position(gateCell)
  const keyCell = mark("key")
  const key = position(keyCell)
  const vaultCell = mark("vault")
  const vault = position(vaultCell)

  const glyphAt = (cell: number, glyph: string) => cell >= 0 && snapshot.cells[cell] === glyph

  const drawn =
    glyphAt(entry, "E") &&
    glyphAt(exit, "X") &&
    glyphAt(keyCell, "K") &&
    ((vaultCell < 0 && constraints.vaultDetour !== true) || glyphAt(vaultCell, "V"))

  const landmarks = new Map(Object.entries({ E: entry, X: exit, K: keyCell, G: gateCell, V: vaultCell }))

  const unique = snapshot.cells.split("").every((glyph, cell) => {
    const owner = landmarks.get(glyph)

    return owner === undefined || owner === cell
  })

  const beyond = Array.from({ length: snapshot.cells.length }, (_, cell) => cell).filter(
    (cell) => cell % width > 7 && cell % width < width - 1
  )

  const doors = exteriorDoors(entry, exit, width)

  return verdict([
    check("Route runs ENTRY → EXIT", route.length > 1 && route[0] === entry && route.at(-1) === exit),
    check("Entry on the west edge, exit on the east", doors),
    check("Corridor is continuous and cut", walkable && continuous),
    check("Route passes the LOCKED GATE", gate > 0 && snapshot.cells[gateCell] === "G"),
    check("Entry, exit, key and vault drawn in place", drawn),
    check("Each landmark drawn once, on its own mark", unique),
    ...(constraints.keyBeforeGate === true ? [check("Key collected before the gate", key > 0 && key < gate)] : []),
    ...(constraints.minPath === true ? [check("Verified path ≥ 14 moves", route.length - 1 >= 14)] : []),

    ...(constraints.vaultDetour === true
      ? [
          check(
            "Vault west of the gate, visited before it",
            vault > 0 && vault < gate && vaultCell % width < gateCell % width
          ),
        ]
      : []),
    ...(constraints.sealCorridors === true
      ? [
          check(
            "Hall beyond the gate sealed",
            beyond.every((cell) => snapshot.cells[cell] === "R")
          ),
        ]
      : []),
  ])
}

const keepOutCells = [34, 35, 44, 45]

export const hopsOf = (path: readonly number[], width: number): readonly number[] =>
  path.flatMap((cell, index) => {
    if (index === 0) {
      return []
    }

    const prev = path[index - 1]

    if (prev === undefined) {
      return []
    }

    const straight =
      (Math.abs(cell - prev) === 2 && Math.floor(cell / width) === Math.floor(prev / width)) ||
      Math.abs(cell - prev) === 2 * width

    return straight ? [(cell + prev) / 2] : []
  })

const segmentOf = (width: number, a: number, b: number): { readonly via: number | null } | null => {
  const dx = (b % width) - (a % width)
  const dy = Math.floor(b / width) - Math.floor(a / width)

  if (Math.abs(dx) + Math.abs(dy) === 1) {
    return { via: null }
  }

  if ((Math.abs(dx) === 2 && dy === 0) || (dx === 0 && Math.abs(dy) === 2)) {
    return { via: (a + b) / 2 }
  }

  return null
}

const edgesOf = (width: number, height: number, cell: number | undefined) => ({
  west: cell !== undefined && cell % width === 0,
  east: cell !== undefined && cell % width === width - 1,
  north: cell !== undefined && cell >= 0 && cell < width,
  south: cell !== undefined && cell >= width * (height - 1) && cell < width * height,
})

const padsOppose = (snapshot: Snapshot) => {
  const { width, height } = sheets.pcb
  const at = (id: string) => edgesOf(width, height, snapshot.marks[id])
  const a1 = at("A1")
  const a2 = at("A2")
  const e1 = at("E1")
  const e2 = at("E2")

  return ((a1.west && a2.east) || (a1.east && a2.west)) && ((e1.north && e2.south) || (e1.south && e2.north))
}

const inspectNet = (snapshot: Snapshot, net: string, index: number) => {
  const { width, height } = sheets.pcb
  const { cells, marks } = snapshot
  const path = snapshot.paths[index] ?? []
  const from = marks[`${net}1`]
  const to = marks[`${net}2`]
  const pad = (cell: number | undefined) => cell !== undefined && cells[cell] === net.toLowerCase()
  const joins = from !== to && path.length >= 2 && path[0] === from && path.at(-1) === to && pad(from) && pad(to)

  const valid = path.every((cell, step) => {
    if (!Number.isInteger(cell) || cell < 0 || cell >= width * height) {
      return false
    }

    if (step === 0) {
      return true
    }

    const previous = path[step - 1]

    if (previous === undefined) {
      return false
    }

    const segment = segmentOf(width, previous, cell)

    return segment !== null && (segment.via === null || cells[segment.via] === "*")
  })

  const copper = path.slice(1, -1).every((cell) => cells[cell] === net || cells[cell] === "*")

  return { net, path: new Set(path), hops: hopsOf(path, width), connected: joins && valid, copper }
}

const verifyPcb = (constraints: Constraints, snapshot: Snapshot): Verification => {
  const { cells, marks } = snapshot
  const nets = "ABCDE".split("").map((net, index) => inspectNet(snapshot, net, index))
  const impossible = constraints.zeroViaCrossover === true
  const strict = constraints.strictNonCrossing === true || impossible
  const capped = constraints.maxOneVia === true || impossible
  const tracks = nets.flatMap((net) => [...net.path])
  const disjoint = new Set(tracks).size === tracks.length
  const hops = new Set(nets.flatMap((net) => net.hops))
  const glyphs = cells.split("")

  const padsOk = glyphs.every((char, cell) => {
    if (!/^[a-e]$/u.test(char)) {
      return true
    }

    const net = char.toUpperCase()

    return marks[`${net}1`] === cell || marks[`${net}2`] === cell
  })

  const copperOk = glyphs.every((char, cell) => {
    if (char === "*") {
      return hops.has(cell)
    }

    const trace = nets.find((net) => net.net === char)

    return trace === undefined || trace.path.has(cell)
  })

  const keepOutClear = keepOutCells.every(
    (cell) => !tracks.includes(cell) && !hops.has(cell) && !/^[A-Ea-e*]$/u.test(cells[cell] ?? "")
  )

  const keepOutExact =
    keepOutCells.every((cell) => cells[cell] === "#") &&
    glyphs.every((char, cell) => char !== "#" || keepOutCells.includes(cell))

  const limit = capped ? 1 : 2
  const viasOk = impossible ? hops.size === 0 && !cells.includes("*") : nets.every((net) => net.hops.length <= limit)
  const viaLabel = capped ? "At most 1 via per net" : "At most 2 vias per net"

  return verdict([
    check(
      "Every net joins its two pads",
      nets.every((net) => net.connected)
    ),
    check("No stray pad glyphs", padsOk),
    ...(impossible ? [check("Pads A and E on opposing edges", padsOppose(snapshot))] : []),
    check(
      "Every routed cell holds copper",
      nets.every((net) => net.copper)
    ),
    check("No stray copper or unused vias", copperOk),
    ...(strict ? [check("Nets cross only through vias", disjoint)] : []),
    ...(strict || capped ? [check(impossible ? "Zero vias anywhere" : viaLabel, viasOk)] : []),
    ...(constraints.protectKeepOut === true
      ? [check("Central keep-out clear", keepOutClear), check("Keep-out covers exact central 2 × 2", keepOutExact)]
      : []),
  ])
}

const leads = [0, 2]

const icu = [0, 1, 5]

const verifyRoster = (constraints: Constraints, snapshot: Snapshot): Verification => {
  const { height: staff, width: slots } = sheets.roster

  const on = (person: number, slot: number) =>
    slot >= 0 && slot < slots && snapshot.cells[person * slots + slot] === "1"

  const valid = snapshot.cells.length === staff * slots && /^[01x]*$/u.test(snapshot.cells)
  const crewOf = (slot: number) => Array.from({ length: staff }, (_, person) => person).filter((p) => on(p, slot))
  const slotsList = Array.from({ length: slots }, (_, slot) => slot)
  const people = Array.from({ length: staff }, (_, person) => person)
  const cap = constraints.capOneShift === true ? 1 : 6

  return verdict([
    check("Valid shift cells only", valid),
    check(
      "Every shift has a crew of two",
      slotsList.every((slot) => crewOf(slot).length === 2)
    ),
    ...(constraints.leadIcuCoverage === true
      ? [
          check(
            "LEAD every day, ICU every night",
            slotsList.every((slot) => crewOf(slot).some((p) => (slot % 2 === 0 ? leads : icu).includes(p)))
          ),
        ]
      : []),
    ...(constraints.noBackToBack === true
      ? [
          check(
            "No back-to-back shifts",
            people.every((p) => slotsList.every((s) => !(on(p, s) && on(p, s + 1))))
          ),
        ]
      : []),
    ...(constraints.restAfterNight === true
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

const verifiers = {
  dungeon: verifyDungeon,
  wfc: verifyWfc,
  pcb: verifyPcb,
  roster: verifyRoster,
}

export const verify = (
  sheet: SheetId,
  constraints: Constraints,
  snapshot: Snapshot,
  pinnedWalls: readonly number[] = []
): Verification => {
  const { height, width } = sheets[sheet]
  const dimensionsCheck = check(`Plate holds all ${width * height} cells`, snapshot.cells.length === width * height)
  const rest = verifiers[sheet](constraints, snapshot)
  const pins = sheet === "dungeon" ? pinnedWalls.filter(isInteriorWall) : []

  const walls =
    pins.length === 0
      ? []
      : [
          check(
            "Pinned walls remain bedrock",
            pins.every((cell) => snapshot.cells[cell] === "R" && !snapshot.paths.some((path) => path.includes(cell)))
          ),
        ]

  return verdict([dimensionsCheck, ...rest.checks, ...walls])
}

export const unverified: Verification = { ok: false, checks: [] }
