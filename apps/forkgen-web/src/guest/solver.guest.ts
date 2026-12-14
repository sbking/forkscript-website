/**
 * Forkgen's solver: the ForkScript handler every generator runs under, inside the VM.
 *
 * The host never imports this file. `scripts/build-guest.ts` strips its types (keeping every line where it is) and
 * checks `solve`'s JavaScript in as a string literal in `solver.guest.bundle.ts`, which is what the VM runs, followed
 * by one generator's `function generate(gen, config)` and `return solve(request, generate)`.
 *
 * Everything a generator mutates lives inside `Fx.use(search)`, where each `k.resume(value)` runs in its own
 * copy-on-write world and `k.abort()` discards a failed world cleanly. Only `telemetry` (`Fx.shared`) outlives
 * rewinds, storing primitives and JSON strings so no object leaks across worlds.
 */
import type { Continuation, FxGlobal, SharedCell } from "@forkscript-website/forkscript-runtime"
import type {
  ChoiceValue,
  Gen,
  Generate,
  GenSummary,
  GuestEvent,
  GuestSnapshot,
  GuestSolveResult,
  SolveRequestBinding,
} from "./GuestTypes.ts"

declare const Fx: FxGlobal

/** What a world reports back up the stack to the choice that forked it. */
type Branch =
  | { readonly kind: "solved"; readonly snap: string; readonly caption: string | null }
  | { readonly kind: "failed" }
  | { readonly kind: "budget" }

/** What a finished generator world hands the handler's `return` clause. */
interface Solved {
  readonly snap: string
  readonly caption: string | null
}

/** One choice operation performed by a generator. */
interface ChoiceOp<T extends ChoiceValue> {
  readonly label: string
  readonly options: ReadonlyArray<T>
  readonly cell: number
  readonly snap: string
  readonly sampled: boolean
}

/** One conflict operation performed by a generator. */
interface FailOp {
  readonly reason: string
  readonly cell: number
  readonly snap: string
  readonly proof: boolean
}

/** The lexical Search operations a generator's `gen` performs, one argument each. */
type SearchOps = {
  choose<T extends ChoiceValue>(op: ChoiceOp<T>): T
  fail(op: FailOp): never
}

interface TelemetryState {
  nodes: number
  backtracks: number
  undone: number
  depth: number
  maxDepth: number
  budget: boolean
  sampled: boolean
  proved: boolean
  cursor: string
  at: number
  events: Array<string>
  snaps: Array<string>
  heat: Record<string, number>
}

function solve(request: SolveRequestBinding, generate: Generate): GuestSolveResult {
  const PRNG_SEED_MULTIPLIER = 2654435761
  const MULBERRY_INCREMENT = 0x6d2b79f5
  const UINT32_RANGE = 4294967296

  // Shared cell outlives rewinds: trace and conflict heat.
  const telemetry: SharedCell<TelemetryState> = Fx.shared(initState())

  // Lexical effect scoped to this solver run.
  const Search = Fx.define<SearchOps>("Search", { lexical: true })

  const search = Fx.handler(Search, {
    choose: (op, k): Branch => {
      const snapAt = enterChoice(op)
      let optionIndex = 0
      for (const value of op.options) {
        if (overBudget()) break
        recordDecide(op, value, optionIndex++, snapAt)
        // Fork mid-stack into an isolated copy-on-write world.
        const branch = k.resume(value)
        if (branch.kind !== "failed") {
          return finishChoice(k, branch)
        }
        recordRewind(op, value, snapAt)
      }
      return finishChoice(k, exhausted())
    },
    fail: (op, k): Branch => {
      recordFail(op)
      k.abort()
      return { kind: "failed" }
    },
    return: (solved: Solved): Branch => solvedBranch(solved),
  })

  const outcome = Fx.use(search).run((): Solved => {
    const { config, seed } = request
    const world = makeWorld(seed)
    const summary = generate(world.gen, config)
    return {
      snap: world.snap(),
      caption: readCaption(summary),
    }
  })

  return finish(outcome)

  function state(): TelemetryState {
    return telemetry.value
  }

  function finishChoice(k: Continuation<any, Branch>, result: Branch): Branch {
    state().depth--
    k.abort()
    return result
  }

  function exhausted(): Branch {
    return state().budget ? { kind: "budget" } : { kind: "failed" }
  }

  function solvedBranch(solved: Solved): Branch {
    return {
      kind: "solved",
      snap: solved.snap,
      caption: solved.caption,
    }
  }

  function overBudget(): boolean {
    if (state().nodes < request.maxNodes) return false
    state().budget = true
    return true
  }

  function initState(): TelemetryState {
    return {
      nodes: 0,
      backtracks: 0,
      undone: 0,
      depth: 0,
      maxDepth: 0,
      budget: false,
      sampled: false,
      proved: false,
      cursor: "",
      at: -1,
      events: [],
      snaps: [],
      heat: {},
    }
  }

  function enterChoice(op: ChoiceOp<ChoiceValue>): number {
    const snapAt = snapIndex(op.snap)
    state().cursor = op.snap
    state().at = snapAt
    if (op.sampled) state().sampled = true
    state().depth++
    state().maxDepth = Math.max(state().maxDepth, state().depth)
    return snapAt
  }

  function recordDecide(op: ChoiceOp<ChoiceValue>, value: ChoiceValue, optionIndex: number, snapAt: number) {
    state().nodes++
    record({
      k: "decide",
      l: op.label,
      v: value,
      c: op.cell,
      d: state().depth,
      i: optionIndex,
      n: op.options.length,
      s: snapAt,
    })
  }

  function recordRewind(op: ChoiceOp<ChoiceValue>, value: ChoiceValue, snapAt: number) {
    state().backtracks++
    const currentSnap = state().cursor
    const undone = writesBetween(currentSnap, op.snap)
    state().undone += undone
    state().cursor = op.snap
    state().at = snapAt
    record({
      k: "rewind",
      l: op.label,
      v: value,
      c: op.cell,
      d: state().depth,
      u: undone,
      s: snapAt,
    })
  }

  function recordFail(op: FailOp) {
    const snapAt = snapIndex(op.snap)
    state().cursor = op.snap
    state().at = snapAt
    if (op.proof) state().proved = true
    const key = String(op.cell)
    state().heat[key] = (state().heat[key] ?? 0) + 1
    record({
      k: "fail",
      proof: op.proof,
      r: op.reason,
      c: op.cell,
      d: state().depth,
      s: snapAt,
    })
  }

  function record(event: GuestEvent) {
    state().events.push(JSON.stringify(event))
  }

  function snapIndex(snap: string): number {
    const snaps = state().snaps
    const lastIndex = snaps.length - 1
    if (lastIndex >= 0 && snaps[lastIndex] === snap) {
      return lastIndex
    }
    snaps.push(snap)
    return snaps.length - 1
  }

  function writesBetween(fromJson: string, toJson: string): number {
    if (fromJson === "" || toJson === "") return 0
    const fromSnap: GuestSnapshot = JSON.parse(fromJson)
    const toSnap: GuestSnapshot = JSON.parse(toJson)
    let count = 0
    const cellCount = Math.max(fromSnap.cells.length, toSnap.cells.length)
    for (let cellIndex = 0; cellIndex < cellCount; cellIndex++) {
      if (fromSnap.cells[cellIndex] !== toSnap.cells[cellIndex]) count++
    }
    const pathCount = Math.max(fromSnap.paths.length, toSnap.paths.length)
    for (let pathIndex = 0; pathIndex < pathCount; pathIndex++) {
      const fromPath = fromSnap.paths[pathIndex] ?? []
      const toPath = toSnap.paths[pathIndex] ?? []
      const stepCount = Math.max(fromPath.length, toPath.length)
      for (let stepIndex = 0; stepIndex < stepCount; stepIndex++) {
        if (fromPath[stepIndex] !== toPath[stepIndex]) count++
      }
    }
    return count
  }

  function makeWorld(seed: number) {
    let prngState = (seed * PRNG_SEED_MULTIPLIER) >>> 0 || 1
    const board = {
      cells: [] as Array<string>,
      paths: [] as Array<Array<number>>,
    }
    const marks: Record<string, number> = {}
    const snap = () =>
      JSON.stringify({
        cells: board.cells.join(""),
        paths: board.paths,
        marks,
      })
    const random = () => {
      prngState = (prngState + MULBERRY_INCREMENT) | 0
      let mixed = Math.imul(prngState ^ (prngState >>> 15), 1 | prngState)
      mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
      return ((mixed ^ (mixed >>> 14)) >>> 0) / UINT32_RANGE
    }
    const gen: Gen = {
      seed,
      random,
      int: (limit) => Math.floor(random() * limit),
      shuffle: (items) => {
        const out = items.slice()
        for (let index = out.length - 1; index > 0; index--) {
          const swapIndex = Math.floor(random() * (index + 1))
          const currentItem = out[index]
          const swapItem = out[swapIndex]
          if (currentItem === undefined || swapItem === undefined) {
            continue
          }
          out[index] = swapItem
          out[swapIndex] = currentItem
        }
        return out
      },
      track: (cells, paths = []) => {
        board.cells = cells
        board.paths = paths
      },
      mark: (name, cell) => {
        marks[name] = cell
      },
      choose: (label, options, cell) =>
        Search.choose({
          label,
          options,
          cell,
          snap: snap(),
          sampled: false,
        }),
      sample: (label, options, cell) =>
        Search.choose({
          label,
          options,
          cell,
          snap: snap(),
          sampled: true,
        }),
      fail: (reason, cell) =>
        Search.fail({
          reason,
          cell,
          snap: snap(),
          proof: false,
        }),
      unsat: (reason, cell) =>
        Search.fail({
          reason,
          cell,
          snap: snap(),
          proof: true,
        }),
    }
    return { gen, snap }
  }

  function readCaption(summary: GenSummary): string | null {
    if (typeof summary === "string") return summary
    if (summary !== null && typeof summary === "object" && typeof summary.caption === "string") {
      return summary.caption
    }
    return null
  }

  function finish(outcome: Branch): GuestSolveResult {
    const solved = outcome.kind === "solved"
    const budget = outcome.kind === "budget"
    const final = solved ? snapIndex(outcome.snap) : Math.max(0, state().at)
    if (state().snaps.length === 0) {
      state().snaps.push(JSON.stringify({ cells: "", paths: [], marks: {} }))
    }
    record({
      k: solved ? "solved" : budget ? "budget" : "exhausted",
      s: final,
    })
    return {
      status: solved ? "solved" : budget ? "budget_exhausted" : "unsatisfiable",
      complete: solved || (outcome.kind === "failed" && (state().proved || !state().sampled)),
      sampled: state().sampled,
      nodes: state().nodes,
      forks: state().nodes,
      backtracks: state().backtracks,
      undone: state().undone,
      maxDepth: state().maxDepth,
      heat: JSON.parse(JSON.stringify(state().heat)),
      events: state().events.map((eventJson) => JSON.parse(eventJson)),
      snaps: state().snaps.map((snapJson) => JSON.parse(snapJson)),
      final,
      caption: solved ? outcome.caption : null,
    }
  }
}

/** The entry function, by the name the program calls it. */
export interface SolverEntry {
  readonly solve: typeof solve
}
