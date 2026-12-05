/**
 * Stress-test and auto-tune report builders for forksim's guest engine.
 */
import type { HelpersModule } from "./helpers.guest.ts"
import type { SimRequestBinding, Telemetry, WorldResult } from "./types.ts"

declare const round2: HelpersModule["round2"]
declare const pad2: HelpersModule["pad2"]

function buildStressReport(
  request: SimRequestBinding,
  worlds: ReadonlyArray<WorldResult>,
  telemetry: Telemetry
): unknown {
  const scenarios: Array<unknown> = []
  let violations = 0
  let objective = 0
  for (const world of worlds) {
    if (!world.pass) violations++
    objective += world.objective
    scenarios.push({
      index: world.index,
      id: "S" + pad2(world.index + 1),
      label: world.label,
      kind: world.kind,
      input: world.input,
      output: world.output,
      checks: world.checks,
      pass: world.pass,
      near: world.near,
      objective: world.objective,
      error: world.error,
      ledgerSeen: world.ledgerSeen,
      trace: world.trace,
    })
  }
  return {
    mode: "stress",
    domain: request.domain,
    paramName: request.paramName,
    paramValue: request.paramValue,
    scenarios,
    violations,
    objective: round2(objective),
    stats: telemetry,
  }
}

function buildAutotuneReport(
  request: SimRequestBinding,
  worlds: ReadonlyArray<WorldResult>,
  telemetry: Telemetry
): unknown {
  const candidates: Array<unknown> = []
  let optimal: number | null = null
  let bestScore = -Infinity
  for (const value of request.candidates) {
    let violations = 0
    let aborted = 0
    let objective = 0
    let worstIndex = -1
    let worstMargin = Infinity
    for (const world of worlds) {
      if (world.candidate !== value) continue
      if (!world.pass) violations++
      if (world.aborted) aborted++
      objective += world.objective
      for (const ruleCheck of world.checks) {
        if (ruleCheck.margin < worstMargin) {
          worstMargin = ruleCheck.margin
          worstIndex = world.index
        }
      }
    }
    const score = round2(objective)
    candidates.push({ value, violations, aborted, objective: score, pass: violations === 0, worstIndex })
    // Candidates ascend, so on a tie the less aggressive (later) value wins.
    if (violations === 0 && score >= bestScore) {
      bestScore = score
      optimal = value
    }
  }
  return {
    mode: "autotune",
    domain: request.domain,
    paramName: request.paramName,
    paramValue: request.paramValue,
    candidates,
    optimal,
    stats: telemetry,
  }
}

export type ReportsModule = {
  readonly buildStressReport: typeof buildStressReport
  readonly buildAutotuneReport: typeof buildAutotuneReport
}
