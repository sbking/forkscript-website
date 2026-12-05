import { Component, Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"

/**
 * Contextual "Explain This" guidance for forkrace:
 *
 * 1. Inline `?` trigger buttons on every major pane (verdict/tally, PR code desk, multiviewer wall,
 *    replay controls, and race timeline symbols) that open a crisp, viewport-clamped popover card
 *    written in plain, zero-jargon prose: What you're looking at, What ForkScript is doing here,
 *    and Try this.
 * 2. A global `? Explain` toggle in the top bar that illuminates a non-overlapping X-ray guide
 *    overlay across all four main regions so a first-time visitor understands the whole screen in
 *    seconds. Starts off by default so the resting control room stays uncluttered.
 */
import type { Lane, RaceReport } from "#domain/Race"
import { type ScenarioId, scenarioMeta, type Variant } from "#domain/Scenarios"

import { AppMessage, ExplainTopic } from "../AppMessage.ts"
import type { H } from "./View.ts"

export { ExplainTopic }

export interface ExplainCard {
  readonly topic: ExplainTopic
  readonly kicker: string
  readonly title: string
  readonly lookingAt: string
  readonly forkscript: string
  readonly tryThis: string
}

export interface ExplainContext {
  readonly tape: ScenarioId
  readonly pr: Variant
  readonly report: RaceReport | null
  readonly lanes: ReadonlyArray<Lane>
}

export const explainTriggerId = (topic: ExplainTopic): string => `explain-trigger-${topic}`

/**
 * Plain-English explanation for each major pane, tailored to the active tape and PR so every
 * example matches what is on screen right now.
 */
export const explainCardFor = (topic: ExplainTopic, ctx: ExplainContext): ExplainCard => {
  const meta = scenarioMeta[ctx.tape]
  const laneA = ctx.lanes[0]?.label ?? meta.lanes[0]
  const laneB = ctx.lanes[1]?.label ?? meta.lanes[1]
  const cameras = ctx.report?.cameras.length ?? 2
  const incidents = ctx.report?.incidents ?? 0
  const explored = ctx.report?.explored ?? 0

  switch (topic) {
    case "verdict":
      return {
        topic,
        kicker: "TOP BAR · VERDICT & TIMINGS",
        title: "Timings & Incident Count",
        lookingAt:
          `The amber count (${explored > 0 ? `${explored} ${explored === 1 ? "path" : "timings"}` : "timings tested"}) shows how many distinct promise arrival orders were checked for ${meta.file}. ` +
          `The pill beside it is the verdict: a crimson LED means at least one timing broke the app's safety rule (${incidents} right now), while an emerald LED (0 INCIDENTS) means every checked timing stayed safe.`,
        forkscript: `Normal tests run your async function once with whichever timing happens to win on your laptop. ForkScript launches ${laneA} and ${laneB} concurrently with Promise.all and deterministically forks whenever two awaits are ready at the same time — giving each branch its own isolated copy-on-write copy of state — so rare interleavings surface right away.`,
        tryThis:
          ctx.pr === "buggy"
            ? "Click Apply Fix on the left desk and watch the crimson incident pill turn emerald (0 INCIDENTS)."
            : "Click Back to Buggy PR on the left desk to see how many broken timings the original code allowed.",
      }

    case "code":
      return {
        topic,
        kicker: "LEFT PANE · PR REVIEW DESK",
        title: `The Pull Request (${meta.file})`,
        lookingAt:
          `This is ordinary async/await TypeScript from PR #${meta.pr}, the kind of code that routinely gets an “APPROVED · LGTM ✓” in review. ` +
          `The amber row marks the exact line that ran at the current step (A = ${laneA}, B = ${laneB}), and a crimson marker pins the line where a fault occurred. On a fix, green + and red − lines show the diff.`,
        forkscript: `ForkScript calls this exported async function twice at once (${laneA} and ${laneB}) via Promise.all. Every await is a pause point where the other call can cut in; ForkScript explores all of those competing orders automatically without you rewriting your app code.`,
        tryThis:
          ctx.pr === "buggy"
            ? "Click ▶ Replay Race below the code to watch the amber line jump between Lane A and Lane B, or flip Edit Live to write your own fix."
            : "Toggle Edit Live and comment out the guard or version check, then click ▶ Run Timings to see the race reappear.",
      }

    case "wall":
      return {
        topic,
        kicker: "RIGHT PANE · MULTIVIEWER WALL",
        title: "Every Distinct Outcome",
        lookingAt:
          `Each white monitor (CAM 01, CAM 02…) is what the user's screen looks like at the end of a run, grouped by final page. ` +
          `Green tally lights mean the rule held (“${meta.invariant}”); red lights flag a broken outcome. The amber-framed monitor is VIEWING now; click any monitor marked VIEW ▸ to inspect it instead.` +
          (cameras === 1
            ? " Because every timing agreed on one outcome, the Verification Slate beside it summarizes what held."
            : ""),
        forkscript:
          "ForkScript isolates each forked schedule with copy-on-write state, so one broken timing never leaks into another. Every distinct final screen gets its own monitor, letting you compare the lucky pass and the real bug side by side.",
        tryThis:
          cameras > 1
            ? "Click the green CAM 01 monitor (VIEW ▸) to see the lucky order where normal tests pass — then click back to the red monitor to see the race."
            : "Click ▶ Replay Clean Run to watch both concurrent calls stay safely aligned on this single outcome.",
      }

    case "controls":
      return {
        topic,
        kicker: "BOTTOM DECK · REPLAY CONTROLS",
        title: "Step Transport & Timing Variants",
        lookingAt:
          "Use |<, −1, ▶ / ⏸, +1, >| or drag the slider to move step by step through the active race (t00 is before either call hits its first await). " +
          "When multiple timings end on the same screen, TIMINGS (#1, #2…) pills let you switch between them. The postmortem bar underneath narrates the current step and offers a ✕ Fault jump button.",
        forkscript:
          "Every interleaving ForkScript discovers is deterministic and 100% replayable. Moving the playhead re-renders the exact mini-browser state and highlights the exact line of PR code that ran at that step.",
        tryThis:
          "Click |< to rewind to t00, then press +1 step by step — watch the highlighted code line on the left and the mini-browser on the right advance together.",
      }

    case "timeline":
      return {
        topic,
        kicker: "BOTTOM DECK · PACKET BUS",
        title: "Race Timeline & Symbols",
        lookingAt:
          `Each row is one concurrent call: Lane A (blue) is ${laneA} and Lane B (lilac) is ${laneB}. Columns 01, 02… are steps in time (click any column number to jump there). ` +
          "Shaded bars show async requests in flight. Symbols mark events: ▸ req (request sent), ◂ res (reply received), ◆ check (guard check), ■ state (UI or state write), and ✕ fault (rule broken). Dimmer nodes to the right of the amber line haven't happened yet.",
        forkscript:
          "Whenever both Lane A and Lane B have promises ready to resolve, ForkScript branches the schedule — trying Lane A first in one run and Lane B first in another — so you can literally see the two overlapping spans collide.",
        tryThis:
          "Click the red column number marked with ✕ (or the ✕ Fault button below the slider) to jump straight to the collision.",
      }
  }
}

/** Subtle, high-contrast inline `?` button placed on a major pane header. */
export const ExplainTrigger = (
  h: H,
  options: {
    readonly topic: ExplainTopic
    readonly active: boolean
    readonly label: string
    readonly className?: string
  }
) =>
  h.button
    .class("explain-btn", options.active && "is-open", options.className)
    .attrs({
      id: explainTriggerId(options.topic),
      type: "button",
      "aria-label": options.label,
      "aria-expanded": options.active ? "true" : "false",
      "aria-haspopup": "dialog",
      "data-explain-trigger": options.topic,
      title: options.label,
    })
    .on("click", AppMessage.ToggledExplainTopic({ topic: options.topic }))
    .children("?")

/** Top-bar `? Explain` toggle button that illuminates the screen-wide X-ray guide overlay. */
export const ExplainToggleButton = (h: H, active: boolean) =>
  h.button
    .class("btn", "btn-explain", active && "is-active")
    .attrs({
      id: "explain-toggle",
      type: "button",
      "aria-pressed": active ? "true" : "false",
      title: active ? "Hide screen guide (Esc)" : "Explain every pane on this screen",
    })
    .on("click", AppMessage.ToggledExplainGuide())
    .children(
      h.span.class("explain-toggle-icon").attr("aria-hidden", "true").children("?"),
      h.span.class("explain-toggle-text").children("Explain")
    )

// ---------------------------------------------------------------------------
// Anchored Popover (viewport-clamped so it never clips on desktop or mobile)
// ---------------------------------------------------------------------------

const MARGIN = 12
const GAP = 10

export const PositionPopover = Mount.make(
  "PositionPopover",
  { args: { topic: ExplainTopic } },
  (node: HTMLElement, args, changes) => {
    let currentTopic: ExplainTopic = args.topic
    const afterCommit = (run: () => void) => {
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(run)
      else queueMicrotask(run)
    }
    const position = () => {
      if (typeof window === "undefined") return
      const trigger = document.getElementById(explainTriggerId(currentTopic))
      const vw = window.innerWidth
      const vh = window.innerHeight
      const popRect = node.getBoundingClientRect()
      const popW = Math.min(popRect.width || 380, vw - MARGIN * 2)
      const popH = Math.min(popRect.height || 300, vh - MARGIN * 2)

      if (trigger === null || trigger.offsetParent === null) {
        // Fallback when trigger is hidden (e.g. responsive breakpoint): center cleanly below header.
        const left = Math.max(MARGIN, Math.round((vw - popW) / 2))
        const top = Math.max(MARGIN, Math.min(vh - popH - MARGIN, 72))
        node.style.left = `${left}px`
        node.style.top = `${top}px`
        node.setAttribute("data-placement", "center")
        return
      }

      const tRect = trigger.getBoundingClientRect()
      const tCenterX = tRect.left + tRect.width / 2
      const spaceBelow = vh - tRect.bottom - MARGIN
      const spaceAbove = tRect.top - MARGIN

      let placement: "bottom" | "top" | "center" = "bottom"
      let top = tRect.bottom + GAP
      if (spaceBelow < popH + GAP && spaceAbove > spaceBelow) {
        placement = "top"
        top = tRect.top - popH - GAP
      }
      top = Math.max(MARGIN, Math.min(vh - popH - MARGIN, Math.round(top)))
      if ((placement === "bottom" && top < tRect.bottom - 2) || (placement === "top" && top + popH > tRect.top + 2)) {
        placement = "center"
      }

      // Prefer aligning near the trigger without spilling past either viewport edge.
      let left = tCenterX - popW / 2
      if (tCenterX > vw * 0.65) left = tRect.right - popW
      else if (tCenterX < vw * 0.35) left = tRect.left - 16
      left = Math.max(MARGIN, Math.min(vw - popW - MARGIN, Math.round(left)))

      const arrowX = Math.max(20, Math.min(popW - 20, Math.round(tCenterX - left)))
      node.style.left = `${left}px`
      node.style.top = `${top}px`
      node.style.setProperty("--arrow-x", `${arrowX}px`)
      node.setAttribute("data-placement", placement)
    }

    const schedulePosition = (next: { readonly topic: ExplainTopic }) =>
      Effect.sync(() => {
        currentTopic = next.topic
        afterCommit(position)
      })

    const bindListeners = Effect.acquireRelease(
      Effect.sync(() => {
        if (typeof window === "undefined") return () => {}
        const onReflow = () => position()
        window.addEventListener("resize", onReflow, { passive: true })
        window.addEventListener("scroll", onReflow, { passive: true, capture: true })
        return () => {
          window.removeEventListener("resize", onReflow)
          window.removeEventListener("scroll", onReflow, true)
        }
      }),
      (unbind) => Effect.sync(unbind)
    )

    return bindListeners.pipe(
      Effect.andThen(schedulePosition(args)),
      Effect.andThen(Stream.runForEach(changes, schedulePosition)),
      Effect.as(Component.noop)
    )
  }
)

export const ExplainPopoverProps = Schema.Struct({
  topic: ExplainTopic,
  kicker: Schema.String,
  title: Schema.String,
  lookingAt: Schema.String,
  forkscript: Schema.String,
  tryThis: Schema.String,
})
export type ExplainPopoverProps = typeof ExplainPopoverProps.Type

export const ExplainPopoverMessage = UiSchema.TaggedEnum({
  ClickedClose: {},
})
export type ExplainPopoverMessage = typeof ExplainPopoverMessage.Type

export const ExplainPopoverEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
})
export type ExplainPopoverEvents = typeof ExplainPopoverEvents.Type

const ExplainPopoverDef = Html.component({
  name: "ExplainPopover",
  props: ExplainPopoverProps,
  model: Schema.Struct({}),
  message: ExplainPopoverMessage,
  events: ExplainPopoverEvents,
})

export const ExplainPopover = ExplainPopoverDef.make({
  init: () => ({}),
  update: {
    ClickedClose: ($) => $.emit(ExplainPopoverEvents.RequestedClose()),
  },
  view: (h) => {
    const props = h.props
    return h.aside
      .class("explain-popover")
      .attrs({
        id: "explain-popover",
        role: "dialog",
        "aria-label": props.title,
        "data-topic": props.topic,
        "data-placement": "bottom",
      })
      .onMount(PositionPopover({ topic: props.topic }))
      .children(
        h.span.class("explain-popover-arrow").attr("aria-hidden", "true"),
        h.div
          .class("explain-popover-head")
          .children(
            h.div
              .class("explain-popover-titles")
              .children(
                h.p.class("explain-popover-kicker").children(props.kicker),
                h.h3.class("explain-popover-title").children(props.title)
              ),
            h.button
              .class("explain-close-btn")
              .attrs({ id: "explain-close", type: "button", "aria-label": "Close explanation", title: "Close (Esc)" })
              .on("click", ExplainPopoverMessage.ClickedClose())
              .children("×")
          ),
        h.div
          .class("explain-popover-body")
          .children(
            h.section
              .class("explain-section")
              .children(h.h4.children("What you're looking at"), h.p.children(props.lookingAt)),
            h.section
              .class("explain-section", "is-forkscript")
              .children(h.h4.children("What ForkScript is doing here"), h.p.children(props.forkscript)),
            h.section
              .class("explain-section", "is-try")
              .children(h.h4.children("Try this"), h.p.children(props.tryThis))
          ),
        h.div
          .class("explain-popover-foot")
          .children(h.span.class("explain-popover-hint").children("Click outside or press Esc to close"))
      )
  },
})

/**
 * Anchored popover card + click-outside scrim, rendered only when an inline `?` topic is open.
 */
export const ExplainPopoverLayer = (h: H, topic: ExplainTopic, ctx: ExplainContext) => {
  const card = explainCardFor(topic, ctx)
  return h.div
    .class("explain-popover-layer")
    .attr("id", "explain-popover-layer")
    .children(
      h.div
        .class("explain-backdrop")
        .attrs({ id: "explain-backdrop", "aria-hidden": "true" })
        .on("click", AppMessage.ClosedExplain()),
      ExplainPopover(h, {
        key: "explain-popover",
        props: {
          topic: card.topic,
          kicker: card.kicker,
          title: card.title,
          lookingAt: card.lookingAt,
          forkscript: card.forkscript,
          tryThis: card.tryThis,
        },
        onEmit: {
          RequestedClose: () => AppMessage.ClosedExplain(),
        },
      })
    )
}

// ---------------------------------------------------------------------------
// Global `? Explain` X-Ray Guide Overlay
// ---------------------------------------------------------------------------

interface XrayCallout {
  readonly num: string
  readonly area: string
  readonly title: string
  readonly summary: string
  readonly detailTopic: ExplainTopic
}

const xrayCalloutsFor = (ctx: ExplainContext): ReadonlyArray<XrayCallout> => {
  const meta = scenarioMeta[ctx.tape]
  const laneA = ctx.lanes[0]?.label ?? meta.lanes[0]
  const laneB = ctx.lanes[1]?.label ?? meta.lanes[1]
  return [
    {
      num: "01",
      area: "xray-verdict",
      title: "Verdict & Timings (Top Bar)",
      summary:
        "Shows how many distinct promise timings ForkScript explored and whether any broke the safety rule. Red LED = race found; green LED = 0 incidents across all checked timings.",
      detailTopic: "verdict",
    },
    {
      num: "02",
      area: "xray-code",
      title: `Pull Request Code (${meta.file})`,
      summary:
        "Ordinary async/await code that looked safe in review. The amber bar highlights the active step's line; click Apply Fix to compare the safe version, or toggle Edit Live to test your own code.",
      detailTopic: "code",
    },
    {
      num: "03",
      area: "xray-wall",
      title: "Multiviewer Wall (Every Outcome)",
      summary:
        "Each mini-browser is a distinct final screen ForkScript discovered using isolated copy-on-write state. Green = safe, red = broken. Click any monitor marked VIEW ▸ to inspect its race.",
      detailTopic: "wall",
    },
    {
      num: "04",
      area: "xray-bus",
      title: "Packet Bus & Replay Controls",
      summary: `Watch ${laneA} (Lane A, blue) and ${laneB} (Lane B, lilac) race step by step. Use |<, +1, ▶, the slider, or click any step column to scrub right to the red ✕ fault.`,
      detailTopic: "timeline",
    },
  ]
}

/**
 * Screen-wide X-ray guide overlay illuminated by the top bar's `? Explain` toggle.
 * Arranged in a CSS grid mirroring the control room so its four callout cards never overlap
 * each other or clip outside the viewport on desktop or mobile.
 */
export const ExplainXrayOverlay = (h: H, ctx: ExplainContext) => {
  const callouts = xrayCalloutsFor(ctx)
  return h.div
    .class("explain-xray")
    .attrs({
      id: "explain-xray",
      role: "region",
      "aria-label": "Screen guide overlay",
    })
    .children(
      h.div
        .class("explain-xray-scrim")
        .attrs({ id: "explain-xray-scrim", "aria-hidden": "true" })
        .on("click", AppMessage.ClosedExplain()),
      h.div.class("explain-xray-grid").children(
        h.div
          .class("explain-xray-banner")
          .children(
            h.div
              .class("explain-xray-banner-copy")
              .children(
                h.span.class("explain-xray-pill").children("X-RAY GUIDE"),
                h.strong.class("explain-xray-heading").children("How to read this screen in 5 seconds"),
                h.span
                  .class("explain-xray-sub")
                  .children(
                    "ForkScript explores every competing await order automatically. Click any ? for a deeper breakdown."
                  )
              ),
            h.button
              .class("btn", "btn-explain-close")
              .attrs({ id: "explain-guide-close", type: "button" })
              .on("click", AppMessage.ClosedExplain())
              .children("Got it · Esc")
          ),
        callouts.map((card) =>
          h.article
            .class("explain-xray-card", card.area)
            .key(card.area)
            .attr("data-xray", card.detailTopic)
            .children(
              h.div
                .class("explain-xray-card-head")
                .children(
                  h.span.class("explain-xray-num").children(card.num),
                  h.h3.class("explain-xray-title").children(card.title)
                ),
              h.p.class("explain-xray-text").children(card.summary),
              h.button
                .class("explain-xray-more")
                .attrs({
                  type: "button",
                  "data-xray-open": card.detailTopic,
                })
                .on("click", AppMessage.ToggledExplainTopic({ topic: card.detailTopic }))
                .children("Deep dive →")
            )
        )
      )
    )
}
