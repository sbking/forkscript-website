import type { Html } from "@effect/ui/html"
import type { Counterexample } from "@forkscript-website/forkcheck-core"

import { failingPathOf } from "#domain/studio-state"
import type { Run } from "#domain/studio-state"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { Studio } from "../app-state.ts"
import { glyph } from "./glyph.ts"
import { telemetry } from "./stat-badges.ts"

const violationKind = (first: Counterexample, source: string) => {
  const last = first.trace.at(-1)
  const line = source.split("\n")[(last?.line ?? 0) - 1] ?? ""

  if (last?.kind !== "assert") {
    return "BRANCH FAILED"
  }

  if (
    first.message.startsWith("Deadlock: join()") &&
    last.frames?.some((frame) => frame.status === "waiting") === true &&
    !line.includes(".assert(")
  ) {
    return "DEADLOCK"
  }

  return "INVARIANT VIOLATED"
}

const staleRun = (checking: boolean) =>
  checking
    ? {
        tone: "warn",
        badge: "STALE RUN · CHECKING",
        subtitle: "CHECKING EDITS",
        headline: "Checking updated source; showing the previous run until results arrive.",
      }
    : {
        tone: "warn",
        badge: "STALE RUN · UNCHECKED",
        subtitle: "UNCHECKED EDITS",
        headline: "Source modified. Run Check to verify the updated model.",
      }

const replayHeadline = ({ options, spine }: Run) => {
  const requested = options.replayPath

  if (requested === undefined || spine === null) {
    return null
  }

  const { branchPath, kind } = spine.terminal
  const mismatch = requested.findIndex((choice, index) => choice !== branchPath[index])

  if (mismatch !== -1) {
    return `Replayed prefix [${requested.slice(0, mismatch).join(",")}] — fix eliminated the failing branch.`
  }

  const path = `[${requested.join(",")}]`

  if (branchPath.length > requested.length) {
    return `Replayed prefix ${path} — fixed model required further choices.`
  }

  return `Replayed failing schedule ${path} — ${kind === "pass" ? "passed" : kind}.`
}

export const verdictOf = ({ run, failure, stale, busy, edited, model }: Studio) => {
  if (failure !== null) {
    return { tone: "fail", badge: "CHECK FAILED", subtitle: "MODEL ERROR", headline: failure.message }
  }

  if (stale || (run === null && edited && !busy)) {
    return staleRun(busy)
  }

  if (run === null || busy) {
    return { tone: "checking", badge: "CHECKING", subtitle: "RUNNING MODEL", headline: "Exploring actor schedules…" }
  }

  const { result } = run
  const [first] = result.counterexamples

  if (first !== undefined) {
    const { depth } = first

    return {
      tone: "fail",
      badge: `VIOLATION · ${depth} ${depth === 1 ? "DECISION" : "DECISIONS"}`,
      subtitle: violationKind(first, run.source),
      headline: first.message,
    }
  }

  if (result.status === "TRUNCATED") {
    return {
      tone: "warn",
      badge: "BUDGET REACHED",
      subtitle: `STOPPED AT ${result.reasons.join(", ")}`,
      headline: "No violation found within the search budget; unexplored paths remain.",
    }
  }

  const { completed } = result.metrics

  if (completed === 0) {
    return {
      tone: "warn",
      badge: "ALL PRUNED",
      subtitle: "NO COMPLETED PATHS",
      headline: "Every branch was discarded by an assumption before completion.",
    }
  }

  const replay = model.selection.spine === null ? replayHeadline(run) : null

  return {
    tone: "pass",
    badge: "VERIFIED · 0 VIOLATIONS",
    subtitle: "ALL EXPLORED PATHS PASSED",
    headline:
      replay ?? `All ${completed} ${completed === 1 ? "explored path" : "explored paths"} satisfied every assertion.`,
  }
}

export const VerdictStrip = (h: Html.H<AppMessage>, studio: Studio) => {
  const { search, run } = studio
  const { badge, tone, subtitle, headline } = verdictOf(studio)
  const buggy = search.variant === "buggy"
  const compare = failingPathOf(run, studio.model.selection) === undefined ? "Compare Fixed" : "Replay Against Fix"

  return h.section
    .class("verdict", tone)
    .attrs({ "aria-live": "polite", "data-status": tone })
    .children(
      h.div
        .class("verdict-badge")
        .children(
          glyph(h, tone === "pass" ? "verified" : "violation", 19),
          h.span.class("wide").children(badge),
          h.span.class("narrow").children(badge.split(" · ")[0] ?? badge)
        ),
      h.div
        .class("verdict-copy")
        .children(h.span.class("subtitle").children(subtitle), h.h1.attr("title", headline).children(headline)),
      run !== null && h.span.class("telemetry").children(telemetry(run.result)),
      h.button
        .class("compare")
        .attrs({ type: "button" })
        .on("click", Messages.SelectedVariant({ variant: buggy ? "fixed" : "buggy" }))
        .children(glyph(h, "replay", 16), buggy ? compare : "Compare Buggy")
    )
}
