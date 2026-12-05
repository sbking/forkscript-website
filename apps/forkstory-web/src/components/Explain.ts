/**
 * Cohesive "Explain This" UX for Forkstory:
 * - Inline `?` buttons on every major region opening crisp, viewport-clamped 3-part popovers
 *   (`What you're looking at`, `What ForkScript is doing here`, `Try this`).
 * - Global `? Explain` mode toggle (starts OFF at rest) showing non-overlapping archival callouts
 *   directly inside each visible region; `Esc` or click-outside closes cleanly.
 */
import type { Html } from "@effect/ui/html"
import { Schema } from "effect"

import { storySpec } from "#domain/GlassLedger"
import type { StoryId } from "#domain/SealToken"

export const ExplainId = Schema.Literals(["code", "stage", "state", "branches", "verify", "editor"])
export type ExplainId = typeof ExplainId.Type

export interface ExplainEntry {
  readonly id: ExplainId
  readonly title: string
  readonly shortBanner: string
  readonly lookingAt: string
  readonly forkScript: string
  readonly tryThis: string
}

export const explainEntry = (story: StoryId, id: ExplainId): ExplainEntry => {
  const spec = storySpec(story)
  switch (id) {
    case "code":
      return {
        id,
        title: `Live Story Code (${spec.fileName})`,
        shortBanner: `Plain TypeScript with real loops, branches, and nested helpers—the highlighted line is the exact story.ask(...) where execution is paused right now.`,
        lookingAt: `The real TypeScript function (${spec.entryName}) driving this story. No state-machine table or JSON graph—just ordinary let variables, while loops, nested helper subroutines, and if branches.`,
        forkScript: `Every story.ask(...) suspends the entire call stack—even inside a while loop or nested helper subroutine—and hands the paused continuation to the host so it can be resumed, forked, or bookmarked.`,
        tryThis: `Play into the nested helper (${story === "glass-ledger" ? "Glass Vault" : "Cross-Examination"}) and watch the call stack highlight the helper line live, then click an earlier beat in Timeline & Forks to branch.`,
      }
    case "stage":
      return {
        id,
        title: "Story Stage & Choices",
        shortBanner: `Each choice resumes the paused ${spec.entryName}(story) continuation with your selection and advances to the next beat.`,
        lookingAt: `The live narrative passage rendered from the story's current pause point, paired with live state pills and choices that immediately advance the plot.`,
        forkScript: `When you click a choice, ForkScript resumes the paused continuation with that choice index (0, 1, or 2), runs ordinary TypeScript until the next story.ask(...) or return, and snapshots the new local variables.`,
        tryThis: `Play through to an ending (2–4 clicks), then click any earlier beat pill above the title—or in Timeline & Forks—to branch into a different ending without starting over.`,
      }
    case "state":
      return {
        id,
        title: "Live State, Stack & Bookmark",
        shortBanner: `Copy-on-write locals belong exclusively to this branch; Bookmark freezes this exact pause into a signed, portable URL.`,
        lookingAt: `The live call stack frame and local variables captured straight from the paused function, plus the top Bookmark ribbon that serializes this moment into a link.`,
        forkScript: `ForkScript isolates mutable state per branch automatically (copy-on-write). Mutating an array or counter on one fork never leaks into sibling forks. Bookmark calls k.toBytes() to freeze the whole frame into a portable link.`,
        tryThis: `Advance two beats, click Bookmark in the top right, and open the link in a fresh tab—the story wakes at this exact beat with every variable intact.`,
      }
    case "branches":
      return {
        id,
        title: "Timeline & Fork-From-Here",
        shortBanner: `Every beat you pass stays live as a resumable continuation—click any past beat to fork a parallel branch and compare outcomes.`,
        lookingAt: `A live tree of every passage you have visited in this session. Nodes with a blue border are fork points where you resumed the same paused beat along multiple paths.`,
        forkScript: `Unlike ordinary JavaScript functions that can only run once, ForkScript continuations are multi-shot: resuming an earlier beat clones its mutable locals on write so both timelines coexist side by side.`,
        tryThis: `Make a choice at Beat I, click back to Beat I in this tree, and pick a different option to see both parallel branches compared side by side.`,
      }
    case "verify":
      return {
        id,
        title: "Instant Exhaustive Narrative QA",
        shortBanner: `ForkScript's multi-shot prover explores every possible player path in milliseconds—flip Broken Draft to watch it catch an unreachable ending.`,
        lookingAt: `An automated reachability report covering every scene, path, ending, and dead-end check for ${spec.title}, with a live flow map and shortest-path witnesses.`,
        forkScript: `Instead of manual playtesting, a single ForkScript handler breadth-first resumes every choice at every pause, verifies zero softlocks or throws, and replays every ending's shortest path in a fresh VM.`,
        tryThis: `Flip Clean Draft to Broken Draft above to introduce a subtle state bug and watch 1 UNREACHABLE ENDING light up in crimson—or click Replay path on any ending to play it live.`,
      }
    case "editor":
      return {
        id,
        title: `Editable Story Script (${spec.fileName})`,
        shortBanner: `Edit any branch, loop, helper, or ending directly in TypeScript and click Verify Story to re-prove every path in milliseconds.`,
        lookingAt: `The live TypeScript source verified by the prover above. In Broken Draft mode, the faulty condition line is highlighted in crimson so you can see exactly why ${spec.secretEnding} became unreachable.`,
        forkScript: `Your edits are stripped of TypeScript types in the Web Worker, executed inside a hardened ForkScript VM with frozen intrinsics, and exhaustively explored across every reachable choice sequence.`,
        tryThis: `Change a threshold in Threshold (like ${story === "glass-ledger" ? "ShiftHours or CaughtSuspicion" : "FlipTrust or ConfessionPressure"}) or rename a returned ending, then click Verify Story to watch the topological graph update immediately.`,
      }
  }
}

export interface ExplainUiOptions<M> {
  readonly story: StoryId
  readonly id: ExplainId
  readonly openId: ExplainId | null
  readonly live: boolean
  readonly align?: "left" | "right"
  readonly onToggle: (id: ExplainId) => M
  readonly onClose: () => M
}

/**
 * Inline `?` trigger button + viewport-clamped 3-part popover (`What you're looking at`,
 * `What ForkScript is doing here`, `Try this`).
 */
export const ExplainButton = <M>(h: Html.H<M>, options: ExplainUiOptions<M>) => {
  const { align = "right", id, live, onClose, onToggle, openId, story } = options
  const entry = explainEntry(story, id)
  const isOpen = openId === id
  return h.span.class("explain-anchor", `align-${align}`, isOpen && "is-open").children(
    h.button
      .class("explain-trigger", isOpen && "is-active")
      .attrs({
        type: "button",
        disabled: !live ? "" : undefined,
        "aria-label": `Explain ${entry.title}`,
        "aria-expanded": isOpen ? "true" : "false",
        "aria-haspopup": "dialog",
        "data-testid": `explain-trigger-${id}`,
      })
      .on("click", onToggle(id))
      .children("?"),
    isOpen &&
      h.div
        .class("explain-popover")
        .attrs({
          role: "dialog",
          "aria-label": entry.title,
          "data-testid": `explain-popover-${id}`,
        })
        .children(
          h.div.class("explain-popover-head").children(
            h.strong.class("explain-popover-title").children(entry.title),
            h.button
              .class("explain-popover-close")
              .attrs({
                type: "button",
                "aria-label": "Close explanation",
                "data-testid": `explain-close-${id}`,
              })
              .on("click", onClose())
              .children("×")
          ),
          h.dl
            .class("explain-popover-body")
            .children(
              h.div.class("explain-section").children(h.dt("What you're looking at"), h.dd(entry.lookingAt)),
              h.div.class("explain-section").children(h.dt("What ForkScript is doing here"), h.dd(entry.forkScript)),
              h.div.class("explain-section", "is-try").children(h.dt("Try this"), h.dd(entry.tryThis))
            )
        )
  )
}

/** Non-overlapping archival callout shown inside a region when the global `? Explain` toggle is ON. */
export const ExplainCallout = <M>(
  h: Html.H<M>,
  options: {
    readonly story: StoryId
    readonly id: ExplainId
    readonly visible: boolean
    readonly live: boolean
    readonly onInspect: (id: ExplainId) => M
  }
) => {
  if (!options.visible) return null
  const entry = explainEntry(options.story, options.id)
  return h.aside
    .class("explain-callout")
    .attrs({ "aria-label": `Explanation: ${entry.title}`, "data-testid": `explain-callout-${options.id}` })
    .children(
      h.span.class("explain-callout-badge").attr("aria-hidden", "true").children("?"),
      h.div
        .class("explain-callout-copy")
        .children(h.strong.class("explain-callout-title").children(`${entry.title}: `), entry.shortBanner),
      h.button
        .class("explain-callout-more")
        .attrs({ type: "button", disabled: !options.live ? "" : undefined })
        .on("click", options.onInspect(options.id))
        .children("Details")
    )
}
