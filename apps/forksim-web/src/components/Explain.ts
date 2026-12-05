import { Mount } from "@effect/ui"
import { Effect, Queue, Stream } from "effect"

import { AppMessage, ExplainTopic } from "../AppMessage.ts"
import { domainMeta } from "../domain/Domains.ts"
import type { DomainId } from "../domain/Sim.ts"
import type { H } from "./View.ts"

export { ExplainTopic }

export interface ExplainCopy {
  readonly code: string
  readonly label: string
  readonly title: string
  readonly whatYouSee: string
  readonly forkScriptRole: string
  readonly tryThis: string
  readonly xraySummary: string
}

export interface ExplainContext {
  readonly domain: DomainId
  readonly panel: "scenarios" | "autotune"
  readonly paramValue: number
}

const formatParam = (domain: DomainId, value: number): string => `${value}${domainMeta[domain].paramUnit}`

const policyTryThis: Record<DomainId, string> = {
  pricing:
    "Flip Buggy → Fixed to enforce the 15% margin floor, or click Test infinite loop to watch the sandbox stop while (true) {} at 450 ms without freezing the page.",
  "order-risk":
    "Flip Buggy → Fixed to size leverage for gap risk and enable trailing stops, then watch all 50 market shocks turn green.",
  "rate-limiter":
    "Flip Buggy → Fixed to combine login failure rate and JS challenge passes instead of raw request speed alone, or edit the rule and click Run 50 Cases.",
  "cloud-sla":
    "Flip Buggy → Fixed to scale customer credits proportionally whenever total payouts exceed the outage budget cap.",
}

const probeTryThis: Record<DomainId, string> = {
  pricing:
    "Click a red tile and a green tile in the 50-case matrix to compare their margin headroom, then click 15% in the Discount cap strip to watch the failing cart flip to PASS.",
  "order-risk":
    "Click a red market shock tile to see its drawdown overage in Rule checks, then switch to Fixed or try a wider stop loss to watch that same regime pass.",
  "rate-limiter":
    "Click a red traffic spike tile to inspect whether false positives or leaked bots broke the rule, then flip to Fixed to see human traffic stay allowed while bots stay blocked.",
  "cloud-sla":
    "Click a red outage tile to see how budget cap and fairness checks scored each cohort, then try a lower credit rate or switch to Fixed to see proportional scaling pass.",
}

export const explainCopyFor = (topic: ExplainTopic, context: ExplainContext): ExplainCopy => {
  const meta = domainMeta[context.domain]
  const activeParam = formatParam(context.domain, context.paramValue)
  const lowerCandidate = formatParam(context.domain, meta.candidates[1] ?? meta.candidates[0] ?? context.paramValue)
  const invariantsList = meta.invariants.join(" and ")

  switch (topic) {
    case "gate":
      return {
        code: "01",
        label: "Merge Gate",
        title: "Merge Gate Annunciator",
        whatYouSee: `This top readout summarizes all 50 forks at a glance. Red COMMIT BLOCKED means at least one case broke ${invariantsList}. Green COMMIT ALLOWED means all 50/50 passed. Hatched SANDBOX STOPPED means the rule hit its time, memory, or output cap and was stopped safely.`,
        forkScriptRole:
          "ForkScript runs setup once and branches 50 isolated VM worlds from that exact point. Whenever a fork breaks a rule, the handler unwinds that branch cleanly and records the count in shared telemetry without polluting any sibling run.",
        tryThis:
          "Click Run Auto-Tune or flip Buggy → Fixed in the Policy Rule bay and watch this bezel switch from red COMMIT BLOCKED to green COMMIT ALLOWED.",
        xraySummary:
          "Live ship/no-ship readout across all 50 forks. Red = rule violation, green = 50/50 pass, hatched = sandbox killed a runaway loop.",
      }
    case "policy":
      return {
        code: "02",
        label: "Policy Rule",
        title: `Policy Rule (${meta.file})`,
        whatYouSee: `Live, editable TypeScript for ${meta.title.toLowerCase()}. The pills under the summary list the hard guardrails every case must keep (${invariantsList}). Use Buggy | Fixed to compare a flawed rule against a safe one, or edit any line directly.`,
        forkScriptRole:
          "Your code executes inside an isolated ForkScript VM with strict time and memory caps. Even if the rule mutates its input object in place, copy-on-write forking gives each of the 50 cases its own private state—no manual deep-cloning required.",
        tryThis: policyTryThis[context.domain],
        xraySummary: `Editable TypeScript policy tested in an isolated VM. Even direct input mutations stay private to each fork; flip Buggy / Fixed or edit code live.`,
      }
    case "matrix":
      return context.panel === "autotune"
        ? {
            code: "03",
            label: "Auto-Tune Sweep",
            title: `Auto-Tune Branching Sweep (${meta.paramLabel})`,
            whatYouSee: `A branching tree of all ${meta.candidates.length} ${meta.paramLabel.toLowerCase()} candidates. Green rows pass all 50/50 cases; red rows list how many cases broke a rule. The green Optimal badge marks the highest-scoring safe setting, and Tradeoff compares it against ${activeParam}.`,
            forkScriptRole:
              "Nested mid-stack forking: setup builds the suite once, then ForkScript forks 7 candidate worlds, and each candidate forks 50 scenario worlds—350 isolated runs from a single setup pass with zero state leakage.",
            tryThis:
              "Click Apply optimal to adopt the winning setting and jump back to the 50-case matrix to watch the red tiles turn green.",
            xraySummary: `Nested forking: 1 setup fans out into ${meta.candidates.length} ${meta.paramLabel.toLowerCase()} branches × 50 cases each to find the highest-scoring safe setting.`,
          }
        : {
            code: "03",
            label: "50 Isolated Forks",
            title: `50 Isolated Forks (${meta.caseNoun})`,
            whatYouSee: `Every tile (S01–S50) is one test case from ${meta.caseNoun}. Green passed comfortably, amber passed near a limit, and red broke a rule. Each tile prints its ${meta.cellNoun} readout (or the broken rule), and the amber outline marks the tile open on the right.`,
            forkScriptRole:
              "Instead of re-running fixture setup 50 times or cloning state by hand, ForkScript executes setup once and calls Sim.choose to fork the live VM state 50 ways via copy-on-write. All 50 worlds evaluate your policy in complete isolation.",
            tryThis:
              "Click any red tile to inspect its exact numbers and execution trace on the right, or switch to the Auto-Tune tab to test all 7 parameter values at once.",
            xraySummary: `Each tile is one isolated ForkScript world from ${meta.caseNoun}. Green = pass, amber = near limit, red = violation. Click any tile to probe it.`,
          }
    case "params":
      return {
        code: "04",
        label: meta.paramLabel,
        title: `Tunable Parameter: ${meta.paramLabel}`,
        whatYouSee: `These 7 pills set params.${meta.paramName} passed into your rule (currently ${activeParam}, lit amber). Once you run Auto-Tune, pills also pick up green borders for settings that pass all 50 cases and red borders for settings that fail.`,
        forkScriptRole:
          "Picking a new value re-forks all 50 isolated worlds from a single setup pass while pinning your currently selected case on screen, so you see both the full grid and that exact scenario update together.",
        tryThis: `Click ${lowerCandidate} in this strip to watch failing red tiles in the matrix respond immediately while your selected case updates on the right.`,
        xraySummary: `Sets params.${meta.paramName} across all 50 forks (${activeParam} active). Click any pill to watch failing tiles flip in real time.`,
      }
    case "probe":
      return {
        code: "05",
        label: "Selected Case",
        title: "Selected Case Inspector & Trace",
        whatYouSee:
          "Detailed breakdown for the amber-outlined tile in the matrix: Input shows the scenario data, Output shows what your policy returned, Rule checks shows each guardrail with exact headroom or violation margin, and Execution trace logs each VM step. If a run times out, this pane shows sandbox confinement details instead.",
        forkScriptRole:
          'Step 01 of the Execution trace ("forked after setup #1") shows this world branched directly from the single shared setup pass. Copy-on-write isolation guarantees its edits and checks never affect any other tile.',
        tryThis: probeTryThis[context.domain],
        xraySummary:
          "Zooms into the outlined tile: inputs, outputs, exact rule headroom/deficit, and the Execution trace proving it forked cleanly from setup #1.",
      }
  }
}

export const ExplainTrigger = (
  h: H,
  options: {
    readonly topic: ExplainTopic
    readonly active: boolean
    readonly label: string
    readonly compact?: boolean
  }
) =>
  h.button
    .class("explain-btn", options.compact === true && "explain-btn-compact", options.active && "is-active")
    .attrs(
      options.active
        ? {
            id: `explain-btn-${options.topic}`,
            type: "button",
            "data-explain-trigger": options.topic,
            "aria-label": `Explain ${options.label}`,
            "aria-expanded": "true",
            "aria-controls": "explain-popover",
            title: `Explain ${options.label}`,
          }
        : {
            id: `explain-btn-${options.topic}`,
            type: "button",
            "data-explain-trigger": options.topic,
            "aria-label": `Explain ${options.label}`,
            "aria-expanded": "false",
            title: `Explain ${options.label}`,
          }
    )
    .on("click", AppMessage.OpenedExplainPopover({ topic: options.topic }))
    .children("?")

const VIEWPORT_MARGIN = 12
const TRIGGER_GAP = 8

const positionPopover = (node: HTMLElement, topic: ExplainTopic): void => {
  const doc = node.ownerDocument
  const win = doc.defaultView
  if (win === null) return

  const viewportW = win.innerWidth
  const viewportH = win.innerHeight
  const trigger = doc.querySelector(`[data-explain-trigger="${topic}"]`)

  if (viewportW <= 560) {
    node.style.left = `${VIEWPORT_MARGIN}px`
    node.style.right = `${VIEWPORT_MARGIN}px`
    node.style.width = "auto"
    const rect = node.getBoundingClientRect()
    const triggerRect = trigger?.getBoundingClientRect()
    let top = VIEWPORT_MARGIN
    if (triggerRect !== undefined) {
      const below = triggerRect.bottom + TRIGGER_GAP
      const above = triggerRect.top - rect.height - TRIGGER_GAP
      top = below + rect.height <= viewportH - VIEWPORT_MARGIN ? below : Math.max(VIEWPORT_MARGIN, above)
    }
    const clampedTop = Math.max(
      VIEWPORT_MARGIN,
      Math.min(top, Math.max(VIEWPORT_MARGIN, viewportH - rect.height - VIEWPORT_MARGIN))
    )
    node.style.top = `${Math.round(clampedTop)}px`
    return
  }

  node.style.right = "auto"
  node.style.width = ""
  const popRect = node.getBoundingClientRect()
  const popW = popRect.width || 370
  const popH = popRect.height || 300

  if (trigger === null) {
    const left = Math.max(VIEWPORT_MARGIN, Math.round((viewportW - popW) / 2))
    const top = Math.max(VIEWPORT_MARGIN, Math.round(Math.min(96, viewportH - popH - VIEWPORT_MARGIN)))
    node.style.left = `${left}px`
    node.style.top = `${top}px`
    return
  }

  const triggerRect = trigger.getBoundingClientRect()
  const preferredLeft =
    triggerRect.left + popW + VIEWPORT_MARGIN <= viewportW ? triggerRect.left : triggerRect.right - popW
  const left = Math.max(VIEWPORT_MARGIN, Math.min(preferredLeft, viewportW - popW - VIEWPORT_MARGIN))

  const spaceBelow = viewportH - triggerRect.bottom - VIEWPORT_MARGIN
  const spaceAbove = triggerRect.top - VIEWPORT_MARGIN
  const preferredTop =
    spaceBelow >= popH + TRIGGER_GAP || spaceBelow >= spaceAbove
      ? triggerRect.bottom + TRIGGER_GAP
      : triggerRect.top - popH - TRIGGER_GAP
  const top = Math.max(
    VIEWPORT_MARGIN,
    Math.min(preferredTop, Math.max(VIEWPORT_MARGIN, viewportH - popH - VIEWPORT_MARGIN))
  )

  node.style.left = `${Math.round(left)}px`
  node.style.top = `${Math.round(top)}px`
}

export const ExplainPopoverMount = Mount.makeStream(
  "ExplainPopoverMount",
  { args: { topic: ExplainTopic } },
  (node: HTMLElement, { topic }) =>
    Stream.callback<string>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const doc = node.ownerDocument
          const win = doc.defaultView
          const updatePosition = () => positionPopover(node, topic)
          updatePosition()
          if (win !== null && typeof win.requestAnimationFrame === "function") {
            win.requestAnimationFrame(updatePosition)
          }
          const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
              event.preventDefault()
              Queue.offerUnsafe(queue, "escape")
            }
          }
          const onPointerDown = (event: Event) => {
            if (win === null) return
            const target = event.target
            if (!(target instanceof win.Node)) return
            if (node.contains(target)) return
            if (target instanceof win.Element && target.closest("[data-explain-trigger]") !== null) return
            Queue.offerUnsafe(queue, "outside")
          }
          doc.addEventListener("keydown", onKeyDown)
          doc.addEventListener("pointerdown", onPointerDown, true)
          win?.addEventListener("resize", updatePosition)
          doc.addEventListener("scroll", updatePosition, true)
          return () => {
            doc.removeEventListener("keydown", onKeyDown)
            doc.removeEventListener("pointerdown", onPointerDown, true)
            win?.removeEventListener("resize", updatePosition)
            doc.removeEventListener("scroll", updatePosition, true)
          }
        }),
        (cleanup) => Effect.sync(cleanup)
      )
    )
)

export const ExplainEscapeMount = Mount.makeStream("ExplainEscapeMount", {}, (node: HTMLElement) =>
  Stream.callback<string>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const doc = node.ownerDocument
        const onKeyDown = (event: KeyboardEvent) => {
          if (event.key === "Escape") {
            event.preventDefault()
            Queue.offerUnsafe(queue, "escape")
          }
        }
        doc.addEventListener("keydown", onKeyDown)
        return () => doc.removeEventListener("keydown", onKeyDown)
      }),
      (cleanup) => Effect.sync(cleanup)
    )
  )
)

export const ExplainPopover = (h: H, topic: ExplainTopic, context: ExplainContext) => {
  const copy = explainCopyFor(topic, context)
  return h.aside
    .class("explain-popover")
    .key(`explain-popover-${topic}`)
    .attrs({
      id: "explain-popover",
      role: "dialog",
      "aria-modal": "false",
      "aria-labelledby": "explain-popover-title",
      "data-topic": topic,
    })
    .onMount(ExplainPopoverMount({ topic }).pipe(Mount.map(() => AppMessage.DismissedExplain())))
    .children(
      h.header.class("explain-popover-head").children(
        h.div
          .class("explain-popover-heading")
          .children(
            h.span.class("explain-popover-code").children(copy.code),
            h.h3.class("explain-popover-title").attr("id", "explain-popover-title").children(copy.title)
          ),
        h.button
          .class("explain-popover-close")
          .attrs({
            id: "explain-popover-close",
            type: "button",
            "aria-label": "Close explanation",
            title: "Close (Esc)",
          })
          .on("click", AppMessage.DismissedExplain())
          .children("×")
      ),
      h.div
        .class("explain-popover-body")
        .children(
          h.section
            .class("explain-section")
            .children(
              h.h4.class("explain-kicker").children("What you're looking at"),
              h.p.class("explain-copy").children(copy.whatYouSee)
            ),
          h.section
            .class("explain-section")
            .children(
              h.h4.class("explain-kicker").children("What ForkScript is doing here"),
              h.p.class("explain-copy").children(copy.forkScriptRole)
            ),
          h.section
            .class("explain-section", "explain-section-try")
            .children(
              h.h4.class("explain-kicker").children("Try this"),
              h.p.class("explain-copy").children(copy.tryThis)
            )
        ),
      h.footer
        .class("explain-popover-foot")
        .children(
          h.span.class("explain-popover-hint").children("Esc or click outside to close"),
          h.button
            .class("inline-link", "explain-popover-xray")
            .attrs({ id: "explain-popover-show-all", type: "button" })
            .on("click", AppMessage.ToggledExplainMode())
            .children("Highlight all regions")
        )
    )
}

export const ExplainXrayBar = (h: H, context: ExplainContext) => {
  const gate = explainCopyFor("gate", context)
  return h.aside
    .class("xray-bar")
    .attrs({ id: "explain-xray-bar", role: "region", "aria-label": "Explain mode guide" })
    .onMount(ExplainEscapeMount().pipe(Mount.map(() => AppMessage.DismissedExplain())))
    .children(
      h.div
        .class("xray-bar-lead")
        .children(
          h.span.class("xray-pill").children("EXPLAIN GUIDE"),
          h.span.class("xray-code").children(gate.code),
          h.strong.class("xray-bar-label").children(gate.label),
          h.span.class("xray-bar-text").children(gate.xraySummary)
        ),
      h.div.class("xray-bar-actions").children(
        h.button
          .class("inline-link", "xray-more")
          .attrs({ id: "xray-more-gate", type: "button" })
          .on("click", AppMessage.OpenedExplainPopover({ topic: "gate" }))
          .children("Details"),
        h.button
          .class("key", "key-ghost", "key-compact")
          .attrs({ id: "explain-xray-close", type: "button" })
          .on("click", AppMessage.DismissedExplain())
          .children("Close (Esc)")
      )
    )
}

export const ExplainXrayCard = (h: H, topic: ExplainTopic, context: ExplainContext) => {
  const copy = explainCopyFor(topic, context)
  return h.div
    .class("xray-card")
    .attrs({ id: `xray-${topic}`, "data-xray-topic": topic })
    .children(
      h.div.class("xray-card-head").children(
        h.span.class("xray-code").children(copy.code),
        h.strong.class("xray-card-title").children(copy.label),
        h.button
          .class("inline-link", "xray-more")
          .attrs({ id: `xray-more-${topic}`, type: "button" })
          .on("click", AppMessage.OpenedExplainPopover({ topic }))
          .children("More ?")
      ),
      h.p.class("xray-card-copy").children(copy.xraySummary)
    )
}
