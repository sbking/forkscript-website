import { Option, Schema } from "effect"

/** The four generator sheets. */
export const SheetId = Schema.Literals(["dungeon", "wfc", "pcb", "roster"])
export type SheetId = typeof SheetId.Type

export const sheetIds: ReadonlyArray<SheetId> = ["dungeon", "wfc", "pcb", "roster"]

/** One hard constraint a sheet's generator reads from `config.constraints`. */
export interface ConstraintSpec {
  readonly key: string
  readonly label: string
  /** What it asks of the generator, for the inspector's fine print. */
  readonly detail: string
  /** The constraint that makes the sheet unsatisfiable on purpose, so the solver has to prove it. */
  readonly impossible: boolean
}

/** A sheet: what the tab, the plate and the inspector say about it. */
export interface SheetSpec {
  readonly id: SheetId
  readonly number: string
  readonly tab: string
  /** The tab's label where four tabs share a phone's width. */
  readonly short: string
  readonly title: string
  readonly width: number
  readonly height: number
  /** Column and row labels for the plate's marginal rulers. */
  readonly columns: ReadonlyArray<string>
  readonly rows: ReadonlyArray<string>
  readonly constraints: ReadonlyArray<ConstraintSpec>
  /** What the sheet's choices are, for the replay captions. */
  readonly unit: string
}

const letters = (count: number) => "ABCDEFGHIJKLMNOP".slice(0, count).split("")
const numbers = (count: number) => Array.from({ length: count }, (_, index) => String(index + 1))

/** The six staff of the roster sheet, in row order, as the generator lists them. */
export const rosterStaff: ReadonlyArray<{ readonly name: string; readonly roles: string }> = [
  { name: "Dr. Chen", roles: "LEAD/ICU" },
  { name: "Nurse Okafor", roles: "ICU" },
  { name: "Dr. Patel", roles: "LEAD/ER" },
  { name: "Nurse Lin", roles: "ER/SURG" },
  { name: "Dr. Novak", roles: "SURG" },
  { name: "Nurse Vega", roles: "ICU/ER" },
]

export const rosterDays: ReadonlyArray<string> = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

export const sheets: Readonly<Record<SheetId, SheetSpec>> = {
  dungeon: {
    id: "dungeon",
    number: "01",
    tab: "Dungeon",
    short: "Dungeon",
    title: "Lock-and-Key Dungeon",
    width: 11,
    height: 8,
    columns: letters(11),
    rows: numbers(8),
    unit: "placement",
    constraints: [
      {
        key: "keyBeforeGate",
        label: "Key Before Locked Gate",
        detail: "Reaches the key alcove before the locked gate",
        impossible: false,
      },
      {
        key: "minPath",
        label: "Min Path Length ≥ 14",
        detail: "At least 14 moves from entry to exit",
        impossible: false,
      },
      {
        key: "vaultDetour",
        label: "Require Vault Detour",
        detail: "Detours through a vault west of the gate",
        impossible: false,
      },
      {
        key: "sealCorridors",
        label: "Seal All Corridors (Prove Impossible)",
        detail: "Turns the hall past the gate into solid bedrock",
        impossible: true,
      },
    ],
  },
  wfc: {
    id: "wfc",
    number: "02",
    tab: "Pipes",
    short: "Pipes",
    title: "Pipe Network Blueprint",
    width: 9,
    height: 7,
    columns: letters(9),
    rows: numbers(7),
    unit: "tile",
    constraints: [
      {
        key: "continuousFlow",
        label: "Continuous Inlet→Outlet Flow",
        detail: "pressure travels from the inlet valve to the outlet, and no sealed loop is left unpressurized",
        impossible: false,
      },
      { key: "noOpenEnds", label: "No Open Pipe Ends", detail: "no tile is a dead-end cap", impossible: false },
      {
        key: "requireCross",
        label: "Require Cross Junction",
        detail: "a four-way cross junction survives the collapse",
        impossible: false,
      },
      {
        key: "blockInlet",
        label: "Block Inlet Valve (Prove Impossible)",
        detail: "the inlet valve is shut while flow is still required",
        impossible: true,
      },
    ],
  },
  pcb: {
    id: "pcb",
    number: "03",
    tab: "Circuit",
    short: "Circuit",
    title: "Circuit Trace Router",
    width: 10,
    height: 8,
    columns: letters(10),
    rows: numbers(8),
    unit: "route",
    constraints: [
      {
        key: "strictNonCrossing",
        label: "Strict Non-Crossing Nets",
        detail: "a trace crosses another only through a via",
        impossible: false,
      },
      { key: "maxOneVia", label: "Max 1 Via Per Net", detail: "no net uses more than one via", impossible: false },
      {
        key: "protectKeepOut",
        label: "Protect Central Keep-Out",
        detail: "no copper inside the central 2 × 2 keep-out",
        impossible: false,
      },
      {
        key: "zeroViaCrossover",
        label: "Zero-Via Crossover (Prove Impossible)",
        detail: "net A spans the board edge to edge and net E must cross it with no via",
        impossible: true,
      },
    ],
  },
  roster: {
    id: "roster",
    number: "04",
    tab: "Shift Roster",
    short: "Roster",
    title: "Hospital Shift Roster",
    width: 14,
    height: 6,
    columns: Array.from({ length: 14 }, (_, slot) => `${rosterDays[slot >> 1]} ${slot % 2 === 0 ? "D" : "N"}`),
    rows: rosterStaff.map((staff) => staff.name),
    unit: "crew",
    constraints: [
      {
        key: "noBackToBack",
        label: "No Back-to-Back Shifts",
        detail: "nobody works two consecutive shifts",
        impossible: false,
      },
      {
        key: "leadIcuCoverage",
        label: "Full Lead + ICU Coverage",
        detail: "a LEAD on every day shift and ICU-qualified staff every night",
        impossible: false,
      },
      {
        key: "restAfterNight",
        label: "Rest Buffer After Night",
        detail: "a night shift is followed by two shifts off",
        impossible: false,
      },
      {
        key: "capOneShift",
        label: "Cap 1 Shift / Person (Prove Impossible)",
        detail: "six people, one shift each, against twenty-eight shift seats",
        impossible: true,
      },
    ],
  },
}

/** Each constraint's value, by key. */
export const Constraints = Schema.Record(Schema.String, Schema.Boolean)
export type Constraints = typeof Constraints.Type

/** A sheet's defaults: every real constraint on, the impossible one off. */
export const defaultConstraints = (sheet: SheetId): Constraints =>
  Object.fromEntries(sheets[sheet].constraints.map((spec) => [spec.key, !spec.impossible]))

/** Whether `constraints` are exactly the sheet's defaults. */
export const isDefaultConstraints = (sheet: SheetId, constraints: Constraints): boolean =>
  sheets[sheet].constraints.every((spec) => (constraints[spec.key] ?? !spec.impossible) === !spec.impossible)

/** The seed a fresh plate opens with: one where every sheet's default solve backtracks before it verifies. */
export const defaultSeed = 58

export const minSeed = 1
export const maxSeed = 9999

/** Wraps any integer onto the seed dial. */
export const wrapSeed = (seed: number): number => {
  const span = maxSeed - minSeed + 1
  return ((((Math.trunc(seed) - minSeed) % span) + span) % span) + minSeed
}

const isSheetId = Schema.is(SheetId)

/** A sheet named in a URL, leniently: anything unknown is the first sheet. */
export const sheetOfParam = (raw: string | undefined): SheetId =>
  raw !== undefined && isSheetId(raw) ? raw : "dungeon"

/** A seed named in a URL, leniently: anything that isn't a whole number on the dial is the default seed. */
export const seedOfParam = (raw: string | undefined): number =>
  Option.match(Option.fromNullishOr(raw === undefined ? undefined : /^\d{1,4}$/.test(raw) ? Number(raw) : undefined), {
    onNone: () => defaultSeed,
    onSome: (seed) => (seed >= minSeed && seed <= maxSeed ? seed : defaultSeed),
  })

/** The inspector's tabs. */
export const InspectorTab = Schema.Literals(["spec", "code"])
export type InspectorTab = typeof InspectorTab.Type

const isInspectorTab = Schema.is(InspectorTab)

export const tabOfParam = (raw: string | undefined): InspectorTab =>
  raw !== undefined && isInspectorTab(raw) ? raw : "spec"

/** A cell's plate coordinate, such as `G3`, or for the roster a person's shift. */
export const cellName = (sheet: SheetId, cell: number): string => {
  const spec = sheets[sheet]
  if (cell < 0) return "—"
  const column = cell % spec.width
  const row = Math.floor(cell / spec.width)
  if (sheet === "roster") return `${spec.rows[row] ?? "?"} · ${spec.columns[column] ?? "?"}`
  return `${spec.columns[column] ?? "?"}${spec.rows[row] ?? "?"}`
}
