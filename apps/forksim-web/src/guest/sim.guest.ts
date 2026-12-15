/**
 * forksim's simulation engine: the guest program that runs inside the ForkScript VM, on the TypeScript VM in the
 * browser worker and on the Rust VM behind the server's API, byte for byte the same text.
 *
 * Focused helper, suite, and report modules live under `src/guest/engine/`:
 * - `types.ts` — canonical `@forkscript-website/forkscript-runtime` VM types and internal domain shapes
 * - `helpers.guest.ts` — deterministic RNG, rounding, formatting, cloning, and invariant checks
 * - `suites.guest.ts` — the four 50-scenario stress suites, row formatters, and graders
 * - `reports.guest.ts` — stress and auto-tune report builders
 */
import type { FxGlobal } from "@forkscript-website/forkscript-runtime"
import type { HelpersModule } from "./engine/helpers.guest.ts"
import type { ReportsModule } from "./engine/reports.guest.ts"
import type { SuitesModule } from "./engine/suites.guest.ts"
import type {
  ParamValues,
  Policy,
  PolicyFactory,
  Scenario,
  SimClauses,
  SimRequestBinding,
  Telemetry,
  WorldResult,
} from "./engine/types.ts"

declare const Fx: FxGlobal
declare const fmt2: HelpersModule["fmt2"]
declare const fmtCheck: HelpersModule["fmtCheck"]
declare const cloneJson: HelpersModule["cloneJson"]
declare const range: HelpersModule["range"]
declare const scenarioAt: HelpersModule["scenarioAt"]
declare const buildSuite: SuitesModule["buildSuite"]
declare const rowsOf: SuitesModule["rowsOf"]
declare const assessOf: SuitesModule["assessOf"]
declare const buildStressReport: ReportsModule["buildStressReport"]
declare const buildAutotuneReport: ReportsModule["buildAutotuneReport"]

/** The engine. `policyFactory` evaluates the user's compiled policy module; `request` is bound by the host. */
function runSim(policyFactory: PolicyFactory, request: SimRequestBinding): unknown {
  // ---- The effect --------------------------------------------------------------------------------------------
  // `Fx.define` is type-only (no runtime arity): each handler clause's formal parameters determine where `k` lands.
  const Sim = Fx.define<{
    choose(
      label: string,
      options: ReadonlyArray<number>
    ): number
    guard(
      ok: boolean,
      label: string,
      detail: WorldResult
    ): void
    trace(line: string): void
  }>("Sim")

  // ---- State every world shares -------------------------------------------------------------------------------
  // `Fx.shared` cells are the one thing copy-on-write leaves alone: telemetry every world adds to.
  const stats = Fx.shared({
    setupRuns: 0,
    worldsForked: 0,
    aborts: 0,
    finallyRuns: 0,
    catchRuns: 0,
    ops: 0,
    cowLeaks: 0, // state isolation leaks
  })

  // ---- The multi-shot handler ---------------------------------------------------------------------------------
  function simClauses(): SimClauses {
    return {
      // Each fork returns its own results.
      return: (value) => [value],
      choose: (_label, options, k) => {
        stats.value.ops++
        const worlds: Array<WorldResult> = []
        for (const option of options) {
          stats.value.worldsForked++
          // Resume from the same snapshot.
          const branch = k.resume(option)
          for (const world of branch) {
            worlds.push(world)
          }
        }
        return worlds
      },
      guard: (ok, label, detail, k) => {
        stats.value.ops++
        if (ok) return k.resume(undefined)
        // An abort still runs finally.
        stats.value.aborts++
        k.abort(label)
        const note =
          `k.abort("${label}") · world unwound`
        const trace = [...detail.trace, note]
        return [{ ...detail, aborted: true, trace }]
      },
      trace: (line, k) => {
        stats.value.ops++
        const branch = k.resume(undefined)
        const traced: Array<WorldResult> = []
        for (const world of branch) {
          const trace = [line, ...world.trace]
          traced.push({ ...world, trace })
        }
        return traced
      },
    }
  }

  /** One scenario under one parameter value, inside its own world. */
  function evaluate(
    policy: Policy,
    scenario: Scenario,
    candidate: number,
    ledger: { writes: number },
    options: { readonly guarded: boolean }
  ): WorldResult {
    const { guarded } = options
    // The ledger was allocated once, before any fork: a write here lands in this world's copy only.
    const ledgerSeen = ledger.writes
    ledger.writes = ledger.writes + 1
    if (ledgerSeen !== 0) stats.value.cowLeaks++
    // The report's rows come from the canonical input, read before the policy gets its own copy.
    const rows = guarded ? [] : rowsOf(request.domain, scenario.input)
    Sim.trace(scenario.id + " · world forked after setup #" + stats.value.setupRuns)
    Sim.trace("policy(" + scenario.id + ", { " + request.paramName + ": " + fmt2(candidate) + " })")
    const params: ParamValues = {}
    params[request.paramName] = candidate
    let raw: unknown = null
    let error: string | null = null
    try {
      // A branch-local deep copy: a policy that rewrites its input can't change what it is graded against.
      raw = policy(cloneJson(scenario.input), params)
    } catch (thrown) {
      error = String(thrown)
    }
    const assessment = assessOf(request.domain, scenario.input, raw)
    let pass = error === null
    let near = false
    for (const ruleCheck of assessment.checks) {
      if (!ruleCheck.pass) pass = false
      if (ruleCheck.pass && ruleCheck.margin < ruleCheck.tolerance) near = true
    }
    Sim.trace(error === null ? "→ " + assessment.summary : "→ policy threw: " + error)
    for (const ruleCheck of assessment.checks) {
      Sim.trace(
        ruleCheck.name +
          " " +
          fmtCheck(ruleCheck.actual) +
          " " +
          ruleCheck.op +
          " " +
          fmt2(ruleCheck.limit) +
          (ruleCheck.pass ? " · PASS" : " · FAIL")
      )
    }
    const result: WorldResult = {
      aborted: false,
      index: scenario.index,
      candidate,
      pass,
      near: pass && near,
      output: assessment.output,
      checks: assessment.checks,
      // A policy that threw or returned nothing usable scores nothing.
      objective: error === null && assessment.objective === assessment.objective ? assessment.objective : 0,
      error,
      ledgerSeen,
      trace: [],
      label: scenario.label,
      kind: scenario.kind,
      input: rows,
    }
    // Under auto-tune a broken invariant is a hard guard: the handler unwinds this world, running `finally`
    // while skipping `catch`.
    try {
      if (guarded) Sim.guard(pass, "invariant", result)
    } catch (thrown) {
      stats.value.catchRuns++
      throw thrown
    } finally {
      stats.value.finallyRuns++
    }
    return result
  }

  // ---- The handled block --------------------------------------------------------------------------------------
  function body(): WorldResult {
    // Prepare the suite before branching.
    const suite = buildSuite(request.domain)
    stats.value.setupRuns++
    const ledger = { writes: 0 }
    const policy = policyFactory()
    const indices = range(suite.length)
    if (request.mode === "stress") {
      const index = Sim.choose("scenario", indices)
      const scenario = scenarioAt(suite, index)
      const param = request.paramValue
      return evaluate(
        policy, scenario, param, ledger,
        { guarded: false }
      )
    }
    const param = Sim.choose(
      request.paramName,
      request.candidates
    )
    const index = Sim.choose("scenario", indices)
    const scenario = scenarioAt(suite, index)
    return evaluate(
      policy, scenario, param, ledger,
      { guarded: true }
    )
  }

  const handler = Fx.handler(Sim, simClauses)
  const worlds = Fx.use(handler).run(body)

  const telemetry: Telemetry = {
    setupRuns: stats.value.setupRuns,
    worldsForked: stats.value.worldsForked,
    aborts: stats.value.aborts,
    finallyRuns: stats.value.finallyRuns,
    catchRuns: stats.value.catchRuns,
    ops: stats.value.ops,
    cowLeaks: stats.value.cowLeaks,
  }
  return request.mode === "stress"
    ? buildStressReport(request, worlds, telemetry)
    : buildAutotuneReport(request, worlds, telemetry)
}

/** The entry function, by the name the program `SimProgram` builds calls it. */
export interface GuestEntries {
  readonly runSim: typeof runSim
}
