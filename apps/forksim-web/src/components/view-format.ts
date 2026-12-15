import type { Html } from "@effect/ui/html"
import { Data, Match, Predicate } from "effect"

import type { ConsoleMessage } from "../app-message.ts"
import { isReplyLost, isWorkerCrash, mayHaveExecuted } from "../domain/sim.ts"
import type { Check, ScenarioResult, SimFailed, SimRun, StressReport, VmKind } from "../domain/sim.ts"

export type H = Html.H<ConsoleMessage>

export const count = (n: number): string => n.toLocaleString("en-US")

export const ms = (n: number): string => {
  if (n < 10) {
    return n.toFixed(1)
  }

  return n < 100 ? n.toFixed(0) : Math.round(n).toLocaleString("en-US")
}

export const bytes = (n: number): string => {
  if (n >= 1024 * 1024) {
    return `${(n / (1024 * 1024)).toFixed(1)} MiB`
  }

  return n >= 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${n} B`
}

export const MINUS = "−"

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

export const groupDollars = (text: string): string =>
  text.replaceAll(/\$(?<digits>\d{4,})(?=\D|$)/gu, (_, digits: string) => `$${Number(digits).toLocaleString("en-US")}`)

const fixed = (value: number, digits: number): string => {
  const text = value.toFixed(digits)

  return text.startsWith("-") ? `${MINUS}${text.slice(1)}` : text
}

const formatCheck: Record<Check["unit"], (value: number) => string> = {
  "%": (value) => `${fixed(value, 1)}%`,
  $: money,
  x: (value) => `${fixed(value, 2)}x`,
}

export const checkValue = (check: Check, value: number = check.actual): string => formatCheck[check.unit](value)

export const cellValue = (check: Check): string => {
  const value = check.actual

  if (check.name === "botBlock" && !check.pass) {
    return `${fixed(value, 0)}% bot`
  }

  if (check.unit !== "$" || Math.abs(value) < 10_000) {
    return checkValue(check)
  }

  return `${value < 0 ? MINUS : ""}$${(Math.abs(value) / 1000).toFixed(1)}k`
}

const marginSize = (check: Check): string => {
  const value = Math.abs(check.margin)

  return check.unit === "%" ? `${value.toFixed(1)} pts` : checkValue(check, value)
}

export const marginText = (check: Check): string => `${check.margin >= 0 ? "+" : MINUS}${marginSize(check)}`

export const marginWords = (check: Check): string => {
  if (check.pass) {
    return `+${marginSize(check)} headroom`
  }

  return `${marginSize(check)} ${check.op === "<=" ? "over" : "below min"}`
}

export const checkName = (name: string): string => {
  if (name === "falsePositive") {
    return "false positives"
  }

  return name === "botBlock" ? "bots blocked" : name
}

const checkNamesIn = (text: string): string =>
  text.replaceAll(/\b(?:falsePositive|botBlock)\b/gu, (name: string) => checkName(name))

export const readoutCheck = (scenario: ScenarioResult): Check | undefined =>
  scenario.checks.find((check) => !check.pass) ?? scenario.checks[0]

export type CellTone = "pass" | "near" | "fail"

export const toneOf = (scenario: ScenarioResult): CellTone => {
  if (!scenario.pass) {
    return "fail"
  }

  return scenario.near ? "near" : "pass"
}

const severity = (check: Check): number => check.margin / Math.max(1, Math.abs(check.limit))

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

export const vmKindLabel: Record<VmKind, string> = {
  "rust-native": "Rust Native",
  "server-ts": "Server TypeScript VM",
  "browser-ts-worker": "Browser sandbox",
  "browser-ts-inline": "Browser page",
}

export interface Shown {
  readonly run: SimRun | null
  readonly failure: SimFailed | null
  readonly waiting: boolean
}

export type Gate = Data.TaggedEnum<{
  Running: object
  Confined: { readonly failure: SimFailed }
  Fault: { readonly failure: SimFailed }
  Blocked: { readonly violations: number; readonly total: number }
  Allowed: { readonly total: number }
}>

export const Gates = Data.taggedEnum<Gate>()

export const ranOffPage = (kind: VmKind): boolean => kind === "rust-native" || kind === "browser-ts-worker"

export const isConfinement = (failure: SimFailed): boolean =>
  failure.reason === "timeout" || failure.reason === "heap" || failure.reason === "output"

export const gateOf = (shown: Shown): Gate => {
  if (shown.waiting) {
    return Gates.Running()
  }

  if (shown.failure !== null) {
    return isConfinement(shown.failure)
      ? Gates.Confined({ failure: shown.failure })
      : Gates.Fault({ failure: shown.failure })
  }

  const report = shown.run?.report

  if (report === undefined || report.mode !== "stress") {
    return Gates.Running()
  }

  return report.violations > 0
    ? Gates.Blocked({ violations: report.violations, total: report.scenarios.length })
    : Gates.Allowed({ total: report.scenarios.length })
}

export const gateText = (gate: Gate): string =>
  Match.value(gate).pipe(
    Match.tagsExhaustive({
      Running: () => "RUNNING · 50 ISOLATED FORKS",
      Confined: ({ failure }) => {
        if (failure.reason === "heap") {
          return "SANDBOX STOPPED · MEMORY LIMIT"
        }

        if (failure.reason === "output") {
          return "SANDBOX STOPPED · OUTPUT LIMIT"
        }

        return "SANDBOX STOPPED · TIME LIMIT"
      },
      Fault: ({ failure }) => {
        if (isWorkerCrash(failure)) {
          return "SANDBOX STOPPED · CRASHED"
        }

        const kind = failure.reason === "compile" ? "COMPILE" : "VM"
        const line = failure.line === null ? "" : ` L${failure.line}`

        return `COMMIT BLOCKED · ${kind} FAULT${line}`
      },
      Blocked: ({ violations, total }) => `COMMIT BLOCKED · ${violations}/${total} VIOLATIONS`,
      Allowed: ({ total }) => `COMMIT ALLOWED · ${total}/${total} PASS`,
    })
  )

export const gateTone = (gate: Gate): "run" | "fault" | "ok" => {
  if (Predicate.isTagged(gate, "Running")) {
    return "run"
  }

  return Predicate.isTagged(gate, "Allowed") ? "ok" : "fault"
}

export const gateCaption = (gate: Gate): string =>
  Match.value(gate).pipe(
    Match.tagsExhaustive({
      Running: () => "Testing the policy across 50 isolated forks.",
      Confined: ({ failure }) => {
        const after = ranOffPage(failure.vmKind) ? "The page stayed responsive." : "No report was returned."

        if (failure.reason === "heap") {
          return `Stopped at the memory limit. ${after}`
        }

        if (failure.reason === "output") {
          return `Stopped at the output size limit. ${after}`
        }

        return `Stopped at ${count(failure.timeoutMs)} ms. ${after}`
      },
      Fault: ({ failure }) => {
        if (failure.reason === "compile") {
          return "The rule doesn't compile. Fix it or restore the template."
        }

        if (isWorkerCrash(failure)) {
          return "The browser sandbox crashed, so no report was returned."
        }

        if (isReplyLost(failure)) {
          return "The server's reply never arrived readable, so no report was returned."
        }

        if (mayHaveExecuted(failure)) {
          return "The Rust runner failed after it started, so no report was returned."
        }

        if (failure.reason === "engine") {
          return "The engine couldn't run the rule, so no report was returned."
        }

        return "The rule failed and returned no report. Fix it or restore the template."
      },
      Blocked: ({ violations }) =>
        `${violations} ${violations === 1 ? "case breaks" : "cases break"} a rule. Merge gate closed.`,
      Allowed: ({ total }) => `All ${total} isolated forks pass. Merge gate open.`,
    })
  )

export const traceText = (line: string): string =>
  groupDollars(
    checkNamesIn(line)
      .replace(/ · world forked after setup /u, " · forked after setup ")
      .replace(/^(?<result>→ [^→]*?) → /u, "$<result> · ")
      .replaceAll(" >= ", " ≥ ")
      .replaceAll(" <= ", " ≤ ")
      .replaceAll(/(?<=^|[\s(])-(?=\d)/gu, MINUS)
  )
