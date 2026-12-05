import { Popover } from "@effect/ui-kit"
import type { Html } from "@effect/ui/html"
import { Schema } from "effect"

import { Workflows } from "#domain/Catalog"
import type { WorkflowId } from "#domain/Flow"

/** Every pane, symbol, and control in ForkFlow that carries contextual guidance. */
export const ExplainTopic = Schema.Literals([
  "intake",
  "freeze-url",
  "decision-prompt",
  "audit-ledger",
  "workflow-source",
  "frame-locals",
  "compare-branches",
  "dual-inspector",
  "policy-verification",
  "audit-metrics",
  "reachable-paths",
])
export type ExplainTopic = typeof ExplainTopic.Type

export interface ExplainEntry {
  readonly badge: string
  readonly title: string
  /** One or two crisp sentences shown in the illuminated callout card when global `? Explain` is ON. */
  readonly short: string
  readonly what: string
  readonly forkscript: string
  readonly tryThis: string
}

/**
 * Plain-English contextual guidance for each ForkFlow region, tailored to the active workflow.
 * Avoids internal wire-format or runtime jargon while connecting `Fx.define`, durable suspension,
 * copy-on-write branching, portable continuations, and swappable handlers directly to what is on screen.
 */
export const explainEntry = (topic: ExplainTopic, workflowId: WorkflowId): ExplainEntry => {
  const wf = Workflows[workflowId]
  const fn = `${wf.functionName}(flow)`
  switch (topic) {
    case "intake":
      return {
        badge: "No-replay proof",
        title: "Intake Step & Live Figures",
        short:
          "Intake ran once before the first pause. ForkScript reuses that suspended continuation on every rewind, branch, and audit instead of replaying from line 1.",
        what:
          workflowId === "tax-return"
            ? "The green pill counts how many times the household's opening tax intake (loading W-2, 1099, credits, and withholding) actually ran. Beside it are the live estimated tax and effective rate for the step you are viewing."
            : workflowId === "spend-approval"
              ? "The green pill counts how many times the opening $42,000 budget hold intake actually ran. Beside it are the pending or committed spend and escalation count for the active step."
              : "The green pill counts how many times the initial declined-invoice intake actually ran. Beside it are the projected or retained ARR and retry decline count for the active step.",
        forkscript:
          "Traditional durable workflows replay a function from the top on every resume. Here, ForkScript runs intake once, suspends the live stack at the first flow.ask(...) effect (declared with Fx.define), and clones that suspended continuation whenever you rewind or branch—so intake never replays.",
        tryThis:
          "Pick a choice, jump back with a breadcrumb in the trail, or switch to Fork & Compare—watch the green pill stay locked at Ran 1× · never replayed.",
      }
    case "freeze-url":
      return {
        badge: "Portable continuation",
        title: "Freeze to URL & Restore URL",
        short:
          "Freeze to URL packs this exact paused call stack and its local variables into a shareable link. Restore URL wakes any frozen link right at that line.",
        what: "Freeze to URL captures this paused decision into a link you can copy or share. Restore URL accepts any frozen link or raw snapshot token and wakes it in a fresh live session—even in another browser tab.",
        forkscript:
          "Because ForkScript captures first-class delimited continuations, it can serialize the suspended execution itself—call stack, local variables, and posted ledger rows—into a portable payload tucked inside the #save= URL hash. Waking it resumes at the exact paused line with no database and no intake replay.",
        tryThis:
          "Make one or two choices, click Freeze to URL, copy the shareable link, then click Restore URL and paste it back in to wake mid-workflow.",
      }
    case "decision-prompt":
      return {
        badge: "Durable suspension",
        title: "Paused Decision & Rewind Trail",
        short: `The workflow is suspended inside ${fn} waiting for one answer. Picking a card hands that string back from flow.ask(...); clicking any breadcrumb jumps back without replaying.`,
        what: 'Each card is an allowed answer for the current pause point—the monospace pill in the top-right (like "joint" or "full") is the exact string returned to the code when you click it. After your first choice, the breadcrumb trail above lets you jump back (↶) to any earlier step; choices you already explored display a kept badge.',
        forkscript: `Calling flow.ask(...) performs a typed algebraic effect created with Fx.define. Execution pauses right inside ${fn} and yields the frame to this UI handler. Picking a card resumes the suspended continuation with your chosen string, while earlier continuations stay alive for instant, zero-replay rewinds.`,
        tryThis:
          "Choose any option, click ↶ Start · Intake ✓ in the trail to jump back, notice the kept tag on your explored card, or click Or fork and compare below the cards.",
      }
    case "audit-ledger":
      return {
        badge: "Branch-isolated state",
        title: "Audit Ledger",
        short:
          "Every line posted by flow.post(...) along the active path. Copy-on-write state isolation keeps each branch's ledger separate while sharing pre-fork rows.",
        what: "A chronological journal of every entry posted as the workflow runs: gross income in plain ink, favorable deductions in blue, credits and payments in green, and taxes, holds, or losses in red.",
        forkscript:
          "The ledger lives inside the workflow's managed effect handler rather than a global store. Whenever you rewind or split into Scenario A and Scenario B, ForkScript isolates mutations per branch with copy-on-write snapshots so diverging paths never overwrite one another.",
        tryThis:
          "Pick a choice that posts a new ledger row, then click an earlier step in the breadcrumb trail and watch the ledger roll back cleanly.",
      }
    case "workflow-source":
      return {
        badge: "Plain TypeScript",
        title: `Live Source · ${fn}`,
        short: `The actual straight-line TypeScript running in the VM. The highlighted flow.ask(...) line is where execution is paused—no async/await or state-machine rewrite.`,
        what: `This is the real TypeScript code of ${fn}. The highlighted band marks the exact flow.ask(...) expression where the function is suspended right now, waiting for your answer.`,
        forkscript:
          "You write ordinary control flow—if/else branches, loops, and try/finally cleanup—without hand-coding state enums or replay logs. ForkScript's Fx handler pauses the live frame mid-function and resumes on the very next statement once a choice arrives.",
        tryThis:
          "Click Show full source at the bottom of the code frame to read the whole function—including its finally cleanup—and watch the highlighted cursor move as you step.",
      }
    case "frame-locals":
      return {
        badge: "Suspended stack frame",
        title: "Captured Local Variables",
        short:
          "Live local variables frozen inside the paused stack frame at this line (or final facts after finally runs). Each branch keeps its own independent copy.",
        what: "These key-value cells show the local TypeScript bindings currently in scope at the paused line—or, once the function returns, the final summary facts checked by policy rules.",
        forkscript:
          "Because ForkScript suspends and clones real continuations, every local variable on the call stack is preserved automatically across pauses, rewinds, side-by-side forks, and frozen URL links—with zero manual state packing.",
        tryThis:
          "Step forward one decision to watch the local variables recalculate, then rewind in the trail to see the earlier stack frame's exact values return.",
      }
    case "compare-branches":
      return {
        badge: "Multi-shot branching",
        title: "Scenario A vs. Scenario B & Live Delta",
        short:
          "Two live futures resumed from the exact same paused continuation. Both share pre-fork work with zero intake replay while the center spine tracks B vs A live.",
        what: "Scenario A (blue) and Scenario B (green) are independent runs forked from the exact step named in the fork banner. The center spine computes the live B-versus-A difference in real time, and each column's ledger collapses shared pre-fork rows into one summary line.",
        forkscript:
          "ForkScript continuations are multi-shot: the runtime resumes two copies of the same paused continuation with different answers. Copy-on-write isolation keeps each branch's local variables and ledger strictly separate while intake stays at 1×.",
        tryThis:
          "Click Compare two choices in the center spine (or pick different cards on A and B), step either side forward, or use Freeze A/B URL to snapshot one branch.",
      }
    case "dual-inspector":
      return {
        badge: "Two live cursors",
        title: "Dual-Cursor Source & Branch Locals",
        short: `One TypeScript function paused at two lines simultaneously—A in blue and B in green—each holding its own stack-frame variables.`,
        what: `The left pane highlights where Scenario A (blue A badge) and Scenario B (green B badge) are currently paused inside ${fn}. The right cards show each branch's own local variables side by side.`,
        forkscript:
          "Both scenarios share the same compiled TypeScript function and pre-fork continuation, yet each holds an independent program counter and stack frame. That is why Scenario A and Scenario B can sit on completely different lines—or one can finish while the other stays paused.",
        tryThis:
          "Advance Scenario B onto a different branch than Scenario A, then click A · L… or B · L… in either column header to jump straight to its highlighted line here.",
      }
    case "policy-verification":
      return {
        badge: "Swappable handlers",
        title: "Exhaustive Policy Verification",
        short: `The same ${fn} function—now driven by an exhaustive search handler instead of the UI—explores every reachable choice and proves every rule with zero separate model.`,
        what: "Each green stamp is a policy rule checked across every completed path reachable from the workflow's start (or from a restored pause). A stamp reads PROVED · 0 VIOLATIONS only when every single path—including cleanup in finally blocks—satisfies the rule.",
        forkscript:
          "Because flow.ask(...) is a decoupled Fx.define operation, ForkFlow swaps the interactive click handler for a backtracking search handler without changing one line of workflow code. It resumes every option at every pause point and verifies all invariants directly against the real TypeScript.",
        tryThis:
          "Click Compare Best vs. Worst to walk the two extreme verified outcomes straight into side-by-side Fork & Compare mode.",
      }
    case "audit-metrics":
      return {
        badge: "Search proof",
        title: "Outcome Bounds & Search Metrics",
        short:
          "Min/max bounds across all completed paths on the left, and live VM search counters on the right—notice Intake runs stays 1 across dozens of branches.",
        what: "Outcome bounds summarize the full numeric spread and how many paths end in each disposition. Search metrics show how many reachable paths, decision points, branch resumes, and released continuations the verifier explored, plus total runtime in milliseconds.",
        forkscript:
          "Instead of re-running the workflow from line 1 for each test case, the verification handler branches directly from each suspended flow.ask(...) continuation and releases finished branches cleanly—exploring the entire decision tree in milliseconds while running intake only once.",
        tryThis:
          "Switch to another workflow tab above (like Spend Approval or Dunning Recovery) to see its bounds, path count, and sub-20 ms verification time.",
      }
    case "reachable-paths":
      return {
        badge: "Verified decision tree",
        title: "Reachable Paths Ledger",
        short:
          "Every complete path the verifier found. Filter by outcome category or click Open in Run to walk the live VM straight to that exact path.",
        what: "Each row lists the exact sequence of decisions from start to finish, its final disposition, and settled totals. Use the segmented filter to isolate Optimal / Approved or Rejected / Risk outcomes.",
        forkscript:
          "Nothing here is mocked or pre-canned: clicking Open in Run walks the live ForkScript VM along those exact choices from the session's root continuation so you can inspect the full ledger, source code, and rewind any step.",
        tryThis:
          "Filter to Rejected / Risk, then click Open in Run on any row to inspect how that outcome happened and rewind to try a safer choice.",
      }
  }
}

export interface ExplainButtonOptions<M> {
  readonly topic: ExplainTopic
  readonly workflowId: WorkflowId
  readonly open: boolean
  readonly onOpen: M
  readonly onClose: M
  readonly side?: "top" | "bottom" | "left" | "right"
  readonly align?: "start" | "center" | "end"
  readonly keySuffix?: string
}

/**
 * Subtle, high-contrast inline `?` button backed by `@effect/ui-kit`'s `Popover`.
 * Anchors cleanly to its trigger, flips/shifts to stay inside the viewport at desktop and 390px mobile,
 * and closes automatically on outside click, Escape, × button, or pressing the trigger again.
 */
export const ExplainButton = <M>(h: Html.H<M>, options: ExplainButtonOptions<M>) => {
  const entry = explainEntry(options.topic, options.workflowId)
  const key =
    options.keySuffix === undefined ? `explain-${options.topic}` : `explain-${options.topic}-${options.keySuffix}`
  return Popover(h, {
    key,
    props: {
      open: options.open,
      modal: false,
      positionMethod: "fixed",
      side: options.side ?? "bottom",
      align: options.align ?? "end",
      sideOffset: 8,
      collisionAvoidance: { side: "flip", align: "shift" },
      collisionPadding: 12,
    },
    onEmit: {
      RequestedOpen: () => options.onOpen,
      RequestedClose: () => options.onClose,
      Settled: () => undefined,
    },
    view: (popover) =>
      h.span.class("explain-anchor").children(
        popover
          .trigger({
            element: h.button.class("explain-btn").attrs({
              type: "button",
              "data-explain": options.topic,
              "aria-label": `Explain ${entry.title}`,
              title: `Explain: ${entry.title}`,
            }),
          })
          .children("?"),
        popover.portal(h.div)?.children(
          popover.positioner(h.div.class("explain-positioner")).children(
            popover
              .popup(h.div.class("explain-popup"))
              .attrs({ "data-explain-topic": options.topic })
              .children(
                h.header.class("explain-popup-head").children(
                  h.div
                    .class("explain-popup-titles")
                    .children(
                      h.span.class("explain-popup-badge", "mono").children(entry.badge),
                      popover.title(h.h3.class("explain-popup-title")).children(entry.title)
                    ),
                  popover
                    .close(h.button.class("explain-popup-close"))
                    .attrs({ type: "button", "aria-label": `Close explanation for ${entry.title}` })
                    .children(h.span.attr("aria-hidden", "true").children("×"))
                ),
                h.div
                  .class("explain-popup-body")
                  .children(
                    h.div
                      .class("explain-section")
                      .children(
                        h.span.class("explain-section-label").children("What you're looking at"),
                        popover.description(h.p.class("explain-section-text")).children(entry.what)
                      ),
                    h.div
                      .class("explain-section")
                      .children(
                        h.span.class("explain-section-label").children("What ForkScript is doing here"),
                        h.p.class("explain-section-text").children(entry.forkscript)
                      ),
                    h.div
                      .class("explain-section", "explain-try")
                      .children(
                        h.span.class("explain-section-label").children("Try this"),
                        h.p.class("explain-section-text").children(entry.tryThis)
                      )
                  )
              )
          )
        )
      ),
  })
}

export interface ExplainCalloutOptions<M> {
  readonly number: number
  readonly topic: ExplainTopic
  readonly workflowId: WorkflowId
  readonly onOpenDetail: M
}

/**
 * Concise, non-overlapping callout card illuminated inside each major region when the top-bar
 * `? Explain` toggle is active. Clicking "Details ?" opens that region's full 3-part popover.
 */
export const ExplainCallout = <M>(h: Html.H<M>, options: ExplainCalloutOptions<M>) => {
  const entry = explainEntry(options.topic, options.workflowId)
  return h.aside
    .key(`callout-${options.topic}`)
    .class("explain-callout")
    .attrs({ "data-explain-callout": options.topic, "aria-label": `Guide: ${entry.title}` })
    .children(
      h.span
        .class("explain-callout-num", "mono", "tabular")
        .attr("aria-hidden", "true")
        .children(String(options.number)),
      h.div
        .class("explain-callout-copy")
        .children(h.strong.class("explain-callout-title").children(entry.title), " — ", entry.short),
      h.button
        .class("explain-callout-more")
        .attrs({
          type: "button",
          "data-explain-more": options.topic,
          "aria-label": `Read full explanation for ${entry.title}`,
        })
        .on("click", options.onOpenDetail)
        .children("Details ?")
    )
}

/** Slim top bar shown above the workspace sheet while global `? Explain` mode is active. */
export const ExplainBanner = <M>(h: Html.H<M>, onDismiss: M) =>
  h.div
    .class("explain-banner")
    .attrs({ role: "region", "aria-label": "Explain mode active" })
    .children(
      h.span
        .class("explain-banner-text")
        .children(
          h.strong.children("Explain mode"),
          " · Annotated each region below. Click any ",
          h.span.class("explain-inline-glyph", "mono").attr("aria-hidden", "true").children("?"),
          " button or ",
          h.strong.children("Details ?"),
          " for the full walkthrough."
        ),
      h.button
        .class("explain-banner-close")
        .attrs({ type: "button", "aria-label": "Hide explanations" })
        .on("click", onDismiss)
        .children("Hide (Esc)")
    )
