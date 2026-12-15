import { absurd } from "effect/Function"

import { isReplyLost, isWorkerCrash, mayHaveExecuted } from "#domain/sim"
import type { Check, RuleVariant, ScenarioResult, SimFailed, SimRun, VmKind } from "#domain/sim"

import { AppMessage } from "../app-message.ts"
import {
  NO_REPORT_RETURNED,
  notExecuted,
  startedWithoutReport,
  UNKNOWN_REPLY_LOST,
  UNKNOWN_RUNNER_FAILED,
  UNKNOWN_SANDBOX_CRASHED,
} from "./engine-dialog.ts"
import { RestoreTemplateKey, verdictText } from "./stress-matrix.ts"
import {
  checkName,
  checkValue,
  count,
  groupDollars,
  isConfinement,
  marginWords,
  MINUS,
  ms,
  ranOffPage,
  toneOf,
  traceText,
} from "./view-format.ts"
import type { H } from "./view-format.ts"

export const VerdictPill = (h: H, scenario: ScenarioResult) =>
  h.span
    .class("verdict", `verdict-${toneOf(scenario)}`)
    .attr("id", "probe-verdict")
    .children(verdictText(scenario))

const valueText = (value: string | number | boolean) => {
  if (value === true) {
    return "yes"
  }

  if (value === false) {
    return "no"
  }

  return groupDollars(String(value).replaceAll(/(?<=^|[\s(])-(?=[\d$.])/gu, MINUS))
}

const KeyValues = (
  h: H,
  id: string,
  title: string,
  rows: readonly { readonly key: string; readonly value: string | number | boolean }[]
) =>
  h.div
    .class("kv")
    .attr("id", id)
    .children(
      h.h4.class("probe-label").children(title),
      h.dl.class("kv-list").children(
        rows.map((row) => {
          const text = valueText(row.value)
          const splitAt = text.indexOf(" · fail ")

          return h.div
            .class("kv-row")
            .key(row.key)
            .children(
              h.dt.children(row.key),
              h.dd.children(
                splitAt === -1
                  ? text
                  : [
                      h.span.style({ display: "block" }).children(text.slice(0, splitAt)),
                      h.span.style({ display: "block" }).children(text.slice(splitAt + 3)),
                    ]
              )
            )
        })
      )
    )

export const confinementReason = (failure: SimFailed): string => {
  const line = failure.line === null ? "" : ` · line ${failure.line}`

  if (isWorkerCrash(failure)) {
    return "Sandbox crashed"
  }

  if (isReplyLost(failure)) {
    return "Server reply unreadable"
  }

  if (mayHaveExecuted(failure)) {
    return "Runner failed after start"
  }

  return {
    timeout: "Time limit",
    heap: "Memory limit",
    output: "Output size limit",
    compile: `Compile error${line}`,
    engine: "Engine unavailable",
    runtime: `Runtime error${line}`,
  }[failure.reason]
}

export const sandboxReadout = (failure: SimFailed): string => {
  if (notExecuted(failure)) {
    return "Not executed"
  }

  if (isReplyLost(failure)) {
    return "Server (unconfirmed)"
  }

  return {
    "rust-native": "Isolated process",
    "browser-ts-worker": "Browser sandbox",
    "browser-ts-inline": "Browser page",
    "server-ts": "Server sandbox",
  }[failure.vmKind]
}

export const stateImpactReadout = (failure: SimFailed): string => {
  if (notExecuted(failure)) {
    return "Execution did not start"
  }

  if (isWorkerCrash(failure)) {
    return UNKNOWN_SANDBOX_CRASHED
  }

  if (isReplyLost(failure)) {
    return UNKNOWN_REPLY_LOST
  }

  if (mayHaveExecuted(failure)) {
    return UNKNOWN_RUNNER_FAILED
  }

  return failure.reason === "engine" ? "Unavailable" : "None (run aborted)"
}

export const marginScale = (check: Check) => {
  const span = Math.max(Math.abs(check.limit), check.tolerance, 1)

  return Math.min(1, Math.abs(check.margin) / span)
}

const MarginTrack = (h: H, check: Check) =>
  h.div
    .class("margin-track")
    .attrs({
      "aria-hidden": "true",
      title: `Scale extends one limit either side of the check, at least ${Math.max(1, check.tolerance)} ${check.unit}`,
    })
    .children(h.i.style({ width: `${marginScale(check) * 50}%` }))

export const elapsedReadout = (failure: SimFailed): string =>
  startedWithoutReport(failure) ? NO_REPORT_RETURNED : `${ms(failure.elapsedMs)} ms / ${count(failure.timeoutMs)} ms`

export const stopBadge = (failure: SimFailed): string => {
  if (failure.reason === "timeout") {
    return "TIMED OUT"
  }

  return isConfinement(failure) ? "STOPPED" : "FAULT"
}

export const confinementNote = (failure: SimFailed): string => {
  switch (failure.reason) {
    case "timeout": {
      return `The run exceeded its ${count(failure.timeoutMs)} ms budget. No report was returned.`
    }

    case "heap": {
      return "The rule used more memory than the sandbox allows. No report was returned."
    }

    case "output": {
      return "The rule's output grew past the sandbox's size limit. No report was returned."
    }

    case "compile": {
      return "The rule doesn't compile, so it never ran. No report was returned."
    }

    case "engine": {
      if (isWorkerCrash(failure)) {
        return "The browser sandbox took the run, then crashed before it finished. No report was returned."
      }

      if (isReplyLost(failure)) {
        return "The server's reply never arrived readable, so the rule may have run there. No report was returned."
      }

      if (mayHaveExecuted(failure)) {
        return "The Rust runner took the run, then failed before it finished. No report was returned."
      }

      return "The engine couldn't run the rule. No report was returned."
    }

    case "runtime": {
      return "The rule threw before the run could finish. No report was returned."
    }

    default: {
      return absurd(failure.reason)
    }
  }
}

export const ConfinementReadout = (h: H, failure: SimFailed, variant: RuleVariant, restoreInMatrix: boolean) => {
  const confined = isConfinement(failure)
  const ran = !notExecuted(failure)
  const timed = ran && !startedWithoutReport(failure)
  const fraction = Math.max(0, Math.min(1, failure.elapsedMs / Math.max(1, failure.timeoutMs)))
  const restore = !restoreInMatrix
  const loadFixed = variant !== "fixed"

  return h.div
    .class("probe", "probe-confined")
    .attrs({ id: "probe", "data-confined": String(confined), "data-reason": failure.reason })
    .children(
      h.div
        .class("confine-head")
        .children(
          h.span.class("confine-led").attr("aria-hidden", "true"),
          h.strong.class("confine-title").children(confined ? "Sandbox stop details" : "Why no report came back"),
          h.span.class("verdict", "verdict-fail").attr("id", "probe-verdict").children(stopBadge(failure))
        ),
      h.p.class("confine-note").attr("id", "confine-note").children(confinementNote(failure)),
      h.dl
        .class("confine-grid")
        .attr("id", "confinement")
        .children(
          h.div
            .class("confine-row")
            .children(
              h.dt.children("Reason"),
              h.dd.class("is-fault").attr("data-readout", "reason").children(confinementReason(failure))
            ),
          ran &&
            h.div.class("confine-row").children(
              h.dt.children("Elapsed"),
              h.dd
                .class(failure.reason === "timeout" && "is-fault")
                .attr("data-readout", "elapsed")
                .children(elapsedReadout(failure))
            ),
          h.div
            .class("confine-row")
            .children(h.dt.children("Sandbox"), h.dd.attr("data-readout", "sandbox").children(sandboxReadout(failure))),
          h.div
            .class("confine-row")
            .children(
              h.dt.children("State impact"),
              h.dd.attr("data-readout", "state").children(stateImpactReadout(failure))
            )
        ),
      timed &&
        h.div
          .class("confine-budget")
          .attrs({ role: "img", "aria-label": `${ms(failure.elapsedMs)} of ${failure.timeoutMs} ms budget used` })
          .children(h.span.class("confine-budget-fill").style({ width: `${Math.round(fraction * 100)}%` })),
      failure.line !== null && h.p.class("confine-line").children(`Line ${failure.line}: ${failure.message}`),
      (restore || loadFixed) &&
        h.div.class("confine-actions", !(restore && loadFixed) && "is-single").children(
          restore && RestoreTemplateKey(h, "probe-restore", variant),
          loadFixed &&
            h.button
              .class("key", "key-ghost")
              .attrs({ id: "probe-load-fixed", type: "button", title: "Load the fixed rule and run it" })
              .on("click", AppMessage.PickedPolicyRule({ variant: "fixed" }))
              .children("Load fixed rule")
        )
    )
}

const budgetName = (reason: SimFailed["reason"]) => {
  if (reason === "heap") {
    return "memory"
  }

  return reason === "output" ? "output size" : "time"
}

export const protectedFacts = (
  edited: boolean,
  vmKind: VmKind,
  reason: SimFailed["reason"] = "timeout"
): readonly { readonly fact: string; readonly detail: string }[] => [
  ranOffPage(vmKind)
    ? {
        fact: "UI stayed responsive while the sandbox hit its limit",
        detail: "Only the sandboxed run stopped; the page kept running.",
      }
    : {
        fact: `The sandbox stopped at its ${budgetName(reason)} limit`,
        detail: "The run hit its budget and stopped automatically.",
      },
  {
    fact: "The original cases stayed unchanged",
    detail: "The run's forks were discarded whole, and nothing was merged.",
  },
  {
    fact: `${edited ? "Your edit" : "Your rule"} stayed intact so you can fix or restore`,
    detail: "It is still in the editor, exactly as you left it.",
  },
]

export const ProtectedSummary = (h: H, edited: boolean, failure: SimFailed) =>
  h.section
    .class("protected")
    .attrs({ id: "protected", "aria-labelledby": "protected-title" })
    .children(
      h.h4.class("probe-label").attr("id", "protected-title").children("What stayed protected"),
      h.ul.class("protected-list").children(
        protectedFacts(edited, failure.vmKind, failure.reason).map(({ detail, fact }) =>
          h.li
            .class("protected-item")
            .key(fact)
            .children(
              h.span.class("protected-check").attr("aria-hidden", "true").children("✓"),
              h.span
                .class("protected-body")
                .children(
                  h.span.class("protected-text").children(fact),
                  h.span.class("protected-detail").children(detail)
                )
            )
        )
      )
    )

export const ScenarioProbe = (
  h: H,
  options: {
    readonly scenario: ScenarioResult | null
    readonly run: SimRun | null
    readonly failure: SimFailed | null
    readonly variant: RuleVariant
    readonly restoreInMatrix: boolean
    readonly edited: boolean
  }
) => {
  const { scenario, run } = options

  if (options.failure !== null) {
    return [
      ConfinementReadout(h, options.failure, options.variant, options.restoreInMatrix),
      isConfinement(options.failure) && ProtectedSummary(h, options.edited, options.failure),
    ]
  }

  if (scenario === null || run === null || run.report.mode !== "stress") {
    return h.div
      .class("probe", "probe-empty")
      .attr("id", "probe")
      .children(
        h.p
          .class("probe-note")
          .children("No result to inspect yet. Run 50 Cases, or pick the Fixed rule, to bring the matrix back.")
      )
  }

  const tone = toneOf(scenario)

  return h.div
    .class("probe")
    .attrs({ id: "probe", "data-cell": scenario.id, "data-tone": tone })
    .children(
      h.div
        .class("probe-head")
        .children(
          h.p
            .class("probe-heading")
            .children(
              h.span.class("probe-id").children(scenario.id),
              h.span.class("probe-sep").attr("aria-hidden", "true").children(" · "),
              h.span.class("probe-title").children(scenario.label)
            ),
          VerdictPill(h, scenario)
        ),
      h.div
        .class("probe-grid")
        .children(
          KeyValues(h, "probe-input", "Input", scenario.input),
          KeyValues(h, "probe-output", "Output", scenario.output)
        ),
      h.div
        .class("margins")
        .attr("id", "probe-margins")
        .children(
          h.h4.class("probe-label").children("Rule Checks"),
          scenario.error !== null && h.p.class("margin-error").children(`The rule threw: ${scenario.error}`),
          scenario.checks.map((check) =>
            h.div
              .class(
                "margin-row",
                check.pass ? "is-pass" : "is-fail",
                check.pass && check.margin < check.tolerance && "is-near"
              )
              .key(check.name)
              .children(
                h.span.class("margin-led").attr("aria-hidden", "true"),
                h.span
                  .class("margin-name")
                  .children(
                    `${checkName(check.name)} ${check.op === ">=" ? "≥" : "≤"} ${checkValue(check, check.limit)}`
                  ),
                h.span.class("margin-actual").children(checkValue(check)),
                h.span.class("margin-delta").children(marginWords(check)),
                MarginTrack(h, check)
              )
          )
        ),
      h.div.class("trace").children(
        h.h4.class("probe-label").children("Execution Trace"),
        h.ol
          .class("trace-list")
          .attr("id", "probe-trace")
          .children(
            scenario.trace.map((line, i) =>
              h.li.key(line).children(
                h.span
                  .class("trace-step")
                  .attr("aria-hidden", "true")
                  .children(String(i + 1).padStart(2, "0")),
                h.span.class("trace-text").attr("title", traceText(line)).children(traceText(line))
              )
            )
          )
      )
    )
}
