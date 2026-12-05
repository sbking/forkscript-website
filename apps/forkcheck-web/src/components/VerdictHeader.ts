import type { Html } from "@effect/ui/html"
/**
 * The verdict, in two rows. The first holds the badge (`BUG FOUND · 5 DECISIONS`, `VERIFIED · 0 BUGS`,
 * `ALL PRUNED`, `BUDGET REACHED`), a Find All search's tally of failing and passing paths, the run's size in one line
 * (`13 branches · 11 passed · 58 ms`, or `10 branches · 50 ms` beside a tally that already counts the passing paths)
 * and a button that copies the replay decisions of the failing path on screen
 * (the one the tree or the swimlane inspects, else the first counterexample). The second holds the headline, what
 * failed or that nothing did, and a button that flips to the other variant: `Compare Fix →` on the buggy model,
 * `← View Buggy` on the fixed one.
 *
 * While the editor holds an edit nothing has checked (live checking off), the result on screen is for other text: the
 * header never shows it as the edit's verdict. It reads `PREVIOUS RUN · UNCHECKED`, asks for a Run Check, and scopes
 * the old run's size to that run (`previous: 13 branches · 58 ms`). Once a check of the edit is on its way it reads
 * `PREVIOUS RUN · CHECKING…`, still the previous run's, until the edit's own result lands.
 *
 * On a phone's Code and Tree views the verdict folds into one bar: the badge and the flip button show their short
 * labels (`data-short`: `BUG FOUND`, `Fix →`) beside the headline, and the rest of the first row steps aside.
 */
import type { CheckResult } from "@forkscript-website/forkcheck-core"

import { failureLabelOf, failureOriginOf, type Variant } from "#domain/StudioState"

export type VerdictTone = "idle" | "fail" | "pass" | "warn" | "error"

export interface Verdict {
  readonly tone: VerdictTone
  readonly badge: string
  readonly subtitle: string
  readonly headline: string
}

/** What the studio says while a check is on its way: a bounded search, so never "every interleaving". */
export const CHECKING_MESSAGE = "Checking the model…"

/**
 * What the header says about a result, or about a check that failed to run. Given the source the result checked, a
 * counterexample's subtitle names how it failed as the swimlane and the timeline do (`ASSERTION FAILED`, `DEADLOCK`,
 * `BRANCH FAILED`).
 */
export const verdictOf = (result: CheckResult | null, failure: string | null, source?: string): Verdict => {
  if (failure !== null) {
    return { tone: "error", badge: "CHECK FAILED", subtitle: "THE MODEL DIDN'T RUN", headline: failure }
  }
  if (result === null) {
    return { tone: "idle", badge: "CHECKING", subtitle: "CHECKING THE MODEL", headline: CHECKING_MESSAGE }
  }
  switch (result.status) {
    case "COUNTEREXAMPLE": {
      const first = result.counterexamples[0]
      const depth = first?.depth ?? 0
      const trace = first?.trace ?? []
      const last = trace[trace.length - 1]
      const subtitle =
        source === undefined || last?.kind !== "assert"
          ? "ASSERTION FAILED"
          : failureLabelOf(failureOriginOf(last, trace[trace.length - 2], source)).title
      return {
        tone: "fail",
        badge: `BUG FOUND · ${depth} ${depth === 1 ? "DECISION" : "DECISIONS"}`,
        subtitle,
        headline: first?.message ?? "",
      }
    }
    case "PASS":
      // Every path m.assume() discarded: nothing completed, so nothing was verified.
      if (result.metrics.completed === 0 && (result.metrics.assumptionsPruned > 0 || result.metrics.branches > 0)) {
        return {
          tone: "warn",
          badge: "ALL PRUNED",
          subtitle: "NO COMPLETED PATHS",
          headline: "No paths satisfied the assumptions.",
        }
      }
      return {
        tone: "pass",
        badge: "VERIFIED · 0 BUGS",
        subtitle: "EVERY PATH CHECKED",
        headline: `All ${result.metrics.completed} ${
          result.metrics.completed === 1 ? "path" : "paths"
        } passed every assertion.`,
      }
    case "TRUNCATED":
      return {
        tone: "warn",
        badge: "BUDGET REACHED",
        subtitle: `STOPPED AT ${result.reasons.join(", ").toUpperCase()}`,
        headline: "No bug found before the search budget ran out. Some paths are still unexplored.",
      }
  }
}

/** What the header says over an edit nothing has checked yet: the run on screen is for other text. */
export const UNCHECKED_VERDICT: Verdict = {
  tone: "warn",
  badge: "PREVIOUS RUN · UNCHECKED",
  subtitle: "UNCHECKED EDITS",
  headline: "Your edits have not been checked yet. Click Run Check to test this code.",
}

/**
 * What the header says over an edit a check is on its way for: the run on screen is still the previous one's, never
 * the edit's verdict, until the edit's own result lands.
 */
export const CHECKING_EDIT_VERDICT: Verdict = {
  tone: "warn",
  badge: "PREVIOUS RUN · CHECKING…",
  subtitle: "CHECKING YOUR EDITS",
  headline: "Checking your edits. The result below is from the previous run.",
}

/**
 * The run's size in one line: `13 branches · 11 passed · 58 ms`. `completed` counts the paths that passed, so it
 * says so. Beside a Find All tally, which already counts them, it leaves them out: `10 branches · 50 ms`. A run whose
 * every path m.assume() pruned says how many it pruned instead: `1 branch · 1 pruned · 2.0 ms`.
 */
export const statsOf = (result: CheckResult | null, withTally = false): string | null => {
  if (result === null) return null
  const { assumptionsPruned, branches, completed, elapsedMs } = result.metrics
  const ms = elapsedMs >= 100 ? Math.round(elapsedMs).toString() : elapsedMs.toFixed(elapsedMs >= 10 ? 0 : 1)
  const size = `${branches} ${branches === 1 ? "branch" : "branches"}`
  if (result.status === "PASS" && completed === 0) return `${size} · ${assumptionsPruned} pruned · ${ms} ms`
  return withTally ? `${size} · ${ms} ms` : `${size} · ${completed} passed · ${ms} ms`
}

/**
 * A Find All search's tally of failing and passing paths, as one line: `2 failing paths · 8 passed`. A search the
 * budget stopped early (the counterexample cap, or `maxBranches`) found at least that many: `64+ failing paths · 210
 * passed (capped)`.
 */
export const tallyOf = (result: CheckResult | null, findAll: boolean): string | null => {
  if (!findAll || result === null || result.counterexamples.length === 0) return null
  // The root's rollup counts every failing leaf the search reached; the kept counterexamples stop at the cap.
  const failing = Math.max(result.prefixStats[""]?.fail ?? 0, result.counterexamples.length)
  const passed = result.metrics.completed
  const more = result.truncated ? "+" : ""
  const tally = `${failing}${more} failing ${failing === 1 && !result.truncated ? "path" : "paths"} · ${passed} passed`
  return result.truncated ? `${tally} (capped)` : tally
}

/** A failing path's message and replay decisions: a counterexample, or a failing leaf the tree replayed. */
export interface ShownFailure {
  readonly message: string
  readonly decisions: ReadonlyArray<number>
}

/**
 * The decisions that replay the failing path on screen, as the CLI's `--replay` takes them: `active`, the one the
 * user inspects, else the first counterexample.
 */
export const replayOf = (result: CheckResult | null, active: ShownFailure | null = null): string =>
  (active ?? result?.counterexamples[0])?.decisions.join(",") ?? ""

export interface VerdictHeaderOptions<M> {
  readonly result: CheckResult | null
  readonly failure: string | null
  /** The source the shown result checked, so the verdict names how its counterexample failed. */
  readonly source?: string
  /** Whether the shown result came from a Find All search, so its counts cover every failing path. */
  readonly findAll: boolean
  /** The failing path the views inspect, whose replay the copy button copies; `null` falls back to the first one. */
  readonly activeFailure: ShownFailure | null
  /**
   * Whether the editor holds an edit whose own result hasn't landed (unchecked, or a check still on its way): the
   * result belongs to the previous run, so it is never shown as the edit's verdict.
   */
  readonly unchecked?: boolean
  /**
   * With `unchecked`: a check of the edit is on its way, so the header says it is checking, still as the previous
   * run's result.
   */
  readonly checking?: boolean
  readonly copied: boolean
  readonly onCopyReplay: (decisions: string) => M
  /** The variant on screen, and what flipping to the other one asks for. */
  readonly variant: Variant
  readonly onCompare: M
}

export const VerdictHeader = <M>(h: Html.H<M>, options: VerdictHeaderOptions<M>) => {
  const unchecked = options.unchecked === true
  const verdict = unchecked
    ? options.checking === true
      ? CHECKING_EDIT_VERDICT
      : UNCHECKED_VERDICT
    : verdictOf(options.result, options.failure, options.source)
  // The previous run's replay and tally describe other text: an unchecked edit offers neither.
  const replay = unchecked ? "" : replayOf(options.result, options.activeFailure)
  const tally = unchecked ? null : tallyOf(options.result, options.findAll)
  const size = statsOf(options.result, unchecked)
  const stats = size === null ? null : unchecked ? `previous: ${size}` : statsOf(options.result, tally !== null)
  const buggy = options.variant === "buggy"
  return h.div
    .key("verdict")
    .class("status")
    .attrs({
      id: "status",
      "data-status": verdict.tone,
      "data-unchecked": unchecked ? "" : undefined,
      "data-rhythm-surface": "chrome",
      "data-rhythm-label": "status",
      "data-rhythm-snap": "",
      "aria-live": "polite",
    })
    .children(
      h.div.class("status-top").children(
        // A phone's compact verdict bar shows the badge's first part only: `BUG FOUND`.
        h.span
          .class("badge", `badge-${verdict.tone}`)
          .attr("data-short", verdict.badge.split(" · ")[0]!)
          .children(verdict.badge),
        tally !== null && h.span.class("status-tally").attr("id", "status-tally").children(tally),
        h.span.class("grow"),
        stats !== null && h.span.class("status-stats").attr("id", "status-stats").children(stats),
        replay !== "" &&
          h.button
            .class("copy-btn")
            .attrs({
              id: "copy-replay",
              type: "button",
              "data-replay": replay,
              title: `Copy the decisions that replay this path: ${replay}`,
            })
            .on("click", options.onCopyReplay(replay))
            .children(options.copied ? "Copied" : "Copy replay")
      ),
      h.div.class("status-head").children(
        h.p
          .class("status-msg")
          .attr("id", "status-msg")
          .children(verdict.headline === "" ? " " : verdict.headline),
        options.result !== null &&
          h.button
            .class("compare-btn", buggy ? "is-to-fixed" : "is-to-buggy")
            .attrs({
              id: "compare-variant",
              type: "button",
              // What the phone's compact verdict bar shows instead.
              "data-short": buggy ? "Fix →" : "← Buggy",
              title: buggy ? "Open the fixed model and its verdict" : "Open the buggy model and its counterexample",
            })
            .on("click", options.onCompare)
            .children(buggy ? "Compare Fix →" : "← View Buggy")
      )
    )
}
