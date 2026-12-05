/**
 * The console's shared vocabulary: the view builder's type, readout formats, and how a run's state reads on the gate
 * annunciator and the gauges.
 */
import type { Html } from "@effect/ui/html"

import type { AppMessage } from "../AppMessage.ts"
import {
  type Check,
  isReplyLost,
  isWorkerCrash,
  mayHaveExecuted,
  type ScenarioResult,
  type SimFailed,
  type SimRun,
  type StressReport,
  type VmKind,
} from "../domain/Sim.ts"

export type H = Html.H<AppMessage>

export const count = (n: number): string => n.toLocaleString("en-US")

export const ms = (n: number): string =>
  n < 10 ? n.toFixed(1) : n < 100 ? n.toFixed(0) : Math.round(n).toLocaleString("en-US")

export const bytes = (n: number): string =>
  n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MiB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${n} B`

/** The one minus sign every readout uses (U+2212), so a value and its margin never mix two dashes. */
export const MINUS = "−"

/** A dollar amount with thousands separators: `$4,440`, `$30,000`, `$9.99`, `−$1.00`, `−$0.00001`. */
export const money = (n: number): string => {
  const abs = Math.abs(n)
  const sign = n < 0 ? MINUS : ""
  if (abs > 0 && abs < 0.005) {
    const text = abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 })
    return text === "0.00" ? `${sign}<$0.000001` : `${sign}$${text}`
  }
  const digits = abs >= 100 ? 0 : 2
  return `${sign}$${abs.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
}

/** Thousands separators on every dollar amount in a guest's text: `$42000/mo` reads `$42,000/mo`. */
export const groupDollars = (text: string): string =>
  text.replace(/\$(\d{4,})(?=\D|$)/g, (_, digits: string) => `$${Number(digits).toLocaleString("en-US")}`)

/** A number's fixed-point text with the readouts' minus sign. */
const fixed = (value: number, digits: number): string => {
  const text = value.toFixed(digits)
  return text.startsWith("-") ? `${MINUS}${text.slice(1)}` : text
}

/** A check's value in its unit: `4.6%`, `−$0.01`, `2.40x`. */
export const checkValue = (check: Check, value: number = check.actual): string =>
  check.unit === "%" ? `${fixed(value, 1)}%` : check.unit === "$" ? money(value) : `${fixed(value, 2)}x`

/**
 * A check's value as a matrix cell shows it, in a cell 40 px wide: dollar amounts of five figures and up in
 * thousands (`$34.4k`). Everywhere else, the full amount reads with its separators (`$34,440`).
 */
export const cellValue = (check: Check): string => {
  const value = check.actual
  if (check.unit !== "$" || Math.abs(value) < 10_000) return checkValue(check)
  return `${value < 0 ? MINUS : ""}$${(Math.abs(value) / 1000).toFixed(1)}k`
}

/**
 * The size of a check's margin in its unit, unsigned: `6.8 pts`, `$4,440`, `0.40x`. Points carry the one decimal the
 * check's own percentages do (`33.3%`, `+18.3 pts`), so the two read alike.
 */
const marginSize = (check: Check): string => {
  const value = Math.abs(check.margin)
  return check.unit === "%" ? `${value.toFixed(1)} pts` : check.unit === "$" ? money(value) : `${value.toFixed(2)}x`
}

/** Headroom or deficit, signed: `+3.2 pts`, `−$1.00`. */
export const marginText = (check: Check): string => `${check.margin >= 0 ? "+" : MINUS}${marginSize(check)}`

/**
 * What a check's margin means, in words: headroom on a passing check (`+18.3 pts headroom`), and on a failing one
 * how far past its limit it went, unsigned: `6.8 pts over` an upper bound, `$1.00 below min` of a lower one.
 */
export const marginWords = (check: Check): string =>
  check.pass
    ? `+${marginSize(check)} headroom`
    : check.op === "<="
      ? `${marginSize(check)} over`
      : `${marginSize(check)} below min`

/** The guest's check names as a person reads them. */
const checkNames: Record<string, string> = { falsePositive: "false positives", botBlock: "bots blocked" }

export const checkName = (name: string): string => checkNames[name] ?? name

/** Every guest check name in a line of text, as a person reads it: `falsePositive 0.00 <= 1.00` → `false positives …`. */
const checkNamesIn = (text: string): string =>
  text.replace(/\b(falsePositive|botBlock)\b/g, (name: string) => checkName(name))

/** The check a matrix cell shows: the first broken one, else the first. */
export const readoutCheck = (scenario: ScenarioResult): Check | undefined =>
  scenario.checks.find((check) => !check.pass) ?? scenario.checks[0]

export type CellTone = "pass" | "near" | "fail"

export const toneOf = (scenario: ScenarioResult): CellTone =>
  !scenario.pass ? "fail" : scenario.near ? "near" : "pass"

/** How far past a limit a check is, comparable across units: the most negative is the worst. */
const severity = (check: Check): number => check.margin / Math.max(1, Math.abs(check.limit))

/** The scenario the probe opens on: the worst violation, else the closest call, else the first. */
export const worstIndexOf = (report: StressReport): number => {
  let worst: ScenarioResult | undefined
  let worstScore = Infinity
  for (const scenario of report.scenarios) {
    const score = scenario.pass ? 1000 + (scenario.near ? 0 : 1000) : Math.min(...scenario.checks.map(severity), 0)
    if (score < worstScore) {
      worst = scenario
      worstScore = score
    }
  }
  return worst?.index ?? 0
}

/** Where a run happened, as a person says it. */
export const vmKindLabel: Record<VmKind, string> = {
  "rust-native": "Rust Native",
  "server-ts": "Server TypeScript VM",
  "browser-ts-worker": "Browser sandbox",
  "browser-ts-inline": "Browser page",
}

/** What a run of the page's query shows: its latest run (or the last good one), the latest failure, and whether a run is coming. */
export interface Shown {
  readonly run: SimRun | null
  readonly failure: SimFailed | null
  readonly waiting: boolean
}

/** The gate annunciator's state for a stress pass. */
export type Gate =
  | { readonly _tag: "Running" }
  | { readonly _tag: "Confined"; readonly failure: SimFailed }
  | { readonly _tag: "Fault"; readonly failure: SimFailed }
  | { readonly _tag: "Blocked"; readonly violations: number; readonly total: number }
  | { readonly _tag: "Allowed"; readonly total: number }

/**
 * Whether a run happened off the page's own thread: in the Rust runner's process or in a browser worker. Only such a
 * run can claim the page stayed responsive while it hit a limit; the in-page and server TypeScript VMs make no claim.
 */
export const ranOffPage = (kind: VmKind): boolean => kind === "rust-native" || kind === "browser-ts-worker"

/** A run the sandbox stopped at one of its limits: time, memory or output size. */
export const isConfinement = (failure: SimFailed): boolean =>
  failure.reason === "timeout" || failure.reason === "heap" || failure.reason === "output"

export const gateOf = (shown: Shown): Gate => {
  if (shown.waiting) return { _tag: "Running" }
  if (shown.failure !== null) {
    return isConfinement(shown.failure)
      ? { _tag: "Confined", failure: shown.failure }
      : { _tag: "Fault", failure: shown.failure }
  }
  const report = shown.run?.report
  if (report === undefined || report.mode !== "stress") return { _tag: "Running" }
  return report.violations > 0
    ? { _tag: "Blocked", violations: report.violations, total: report.scenarios.length }
    : { _tag: "Allowed", total: report.scenarios.length }
}

export const gateText = (gate: Gate): string => {
  switch (gate._tag) {
    case "Running":
      return "RUNNING · 50 ISOLATED FORKS"
    case "Confined":
      return gate.failure.reason === "heap"
        ? "SANDBOX STOPPED · MEMORY LIMIT"
        : gate.failure.reason === "output"
          ? "SANDBOX STOPPED · OUTPUT LIMIT"
          : "SANDBOX STOPPED · TIME LIMIT"
    case "Fault":
      // A crashed sandbox is a stop, like the limits, named for what happened: no rule ran to a verdict.
      if (isWorkerCrash(gate.failure)) return "SANDBOX STOPPED · CRASHED"
      return gate.failure.reason === "compile"
        ? `COMMIT BLOCKED · COMPILE FAULT${gate.failure.line === null ? "" : ` L${gate.failure.line}`}`
        : `COMMIT BLOCKED · VM FAULT${gate.failure.line === null ? "" : ` L${gate.failure.line}`}`
    case "Blocked":
      return `COMMIT BLOCKED · ${gate.violations}/${gate.total} VIOLATIONS`
    case "Allowed":
      return `COMMIT ALLOWED · ${gate.total}/${gate.total} PASS`
  }
}

export const gateTone = (gate: Gate): "run" | "fault" | "ok" =>
  gate._tag === "Running" ? "run" : gate._tag === "Allowed" ? "ok" : "fault"

/** The plain-English line under the annunciator. */
export const gateCaption = (gate: Gate): string => {
  switch (gate._tag) {
    case "Running":
      return "Running setup once, then evaluating the rule across 50 isolated forks."
    case "Confined": {
      // Only a run off the page's thread (the Rust runner's process, or a browser worker) can claim the page kept
      // running: an in-page or server TypeScript VM run says just that no report came back.
      const after = ranOffPage(gate.failure.vmKind) ? "The page stayed responsive." : "No report was returned."
      return gate.failure.reason === "heap"
        ? `Stopped at the memory limit. ${after}`
        : gate.failure.reason === "output"
          ? `Stopped at the output size limit. ${after}`
          : `Stopped at ${count(gate.failure.timeoutMs)} ms. ${after}`
    }
    case "Fault":
      return gate.failure.reason === "compile"
        ? "The rule doesn't compile. Fix it or restore the template."
        : isWorkerCrash(gate.failure)
          ? "The browser sandbox crashed, so no report was returned."
          : isReplyLost(gate.failure)
            ? "The server's reply never arrived readable, so no report was returned."
            : mayHaveExecuted(gate.failure)
              ? "The Rust runner failed after it started, so no report was returned."
              : gate.failure.reason === "engine"
                ? "The engine couldn't run the rule, so no report was returned."
                : "The rule failed and returned no report. Fix it or restore the template."
    case "Blocked":
      return `${gate.violations} ${gate.violations === 1 ? "case breaks" : "cases break"} a rule. Merge gate closed.`
    case "Allowed":
      return `All ${gate.total} isolated forks pass. Merge gate open.`
  }
}

/**
 * A trace step as a reader wants it: check names in words, comparison signs as math signs, and a minus sign on
 * negative numbers. Display only: the guest's own trace (which both VMs must match) is untouched.
 */
export const traceText = (line: string): string =>
  groupDollars(
    checkNamesIn(line)
      // The fork step in the words the rest of the page uses: `S18 · forked after setup #1`.
      .replace(/ · world forked after setup /, " · forked after setup ")
      // One arrow per line: a result's later parts join with a middle dot, as every domain's do
      // (`→ discount 30% · invoice −1.00 USD`).
      .replace(/^(→ [^→]*?) → /, "$1 · ")
      .replace(/ >= /g, " ≥ ")
      .replace(/ <= /g, " ≤ ")
      .replace(/(^|[\s(])-(?=\d)/g, `$1${MINUS}`)
  )
