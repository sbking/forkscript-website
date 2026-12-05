import { Component, Mount } from "@effect/ui"
import { Dialog } from "@effect/ui-kit"
import type { Html } from "@effect/ui/html"
import type { CheckResult, TraceEvent } from "@forkscript-website/forkcheck-core"
import { Effect } from "effect"

/**
 * "How forkcheck runs this": a dialog that opens the ForkScript VM up beside the check (its opening line names the
 * runtime, so the two names meet). It shows the run's live VM
 * counters (continuations captured and resumed, copy-on-write worlds forked, branches, forks, passing paths,
 * time) and the handler code that drives forkcheck's search for the run's strategy, with the clauses the selected
 * trace event went through lit up and one sentence on what the VM did there. Its own ←, ▶/⏸ and → (and the arrow
 * keys) step and play the trace, so the lit clauses can be followed without closing it.
 *
 * It is an `@effect/ui-kit` `Dialog` in the top layer: modal, with a focus trap, closed by Escape, a press outside
 * or its Close button. The studio owns whether it is open. Nothing in it takes part in the page's rhythm audit.
 *
 * On a phone each handler line shows a short form of itself, trimmed of column alignment and prose, so every line
 * stays whole on one line and the whole handler fits its pane at once. On a screen shorter still, the pane scrolls
 * itself to the selected step's lit `m.*` line whenever the step changes, so what the step ran is in view the moment
 * the dialog opens, and it fades along its floor only while lines run on below it. On a phone too short or narrow for
 * even that, the dialog scrolls as a whole and the pane sideways, so no line or explanation is ever out of reach.
 */
import { highlightLines, type Token } from "#domain/Highlight"
import { type FailureOrigin, failureOriginOf, lineCallsOf, primaryReceiverOf, type Strategy } from "#domain/StudioState"

// The failure classifier lives with the studio state, which the swimlane and decision tree share with this dialog.
export { DEADLOCK_PREFIX, type FailureOrigin, failureOriginOf, isSchedulerDeadlock } from "#domain/StudioState"

/** A part of the handler code: what a trace event of each kind goes through. */
export type HandlerClause =
  | "handle"
  | "branch"
  | "prune"
  | "resume"
  | "choice"
  | "schedule"
  | "step"
  | "yield"
  | "spawn"
  | "async"
  | "assert"

export interface HandlerLine {
  readonly text: string
  readonly clause: HandlerClause | null
  /** Whether this line is part of the executable search handler or the separated model/scheduler reference map. */
  readonly section?: "handler" | "api"
  /**
   * The line as a phone shows it, when it differs: the same code, trimmed of its column alignment and its prose
   * comment, so each line stays whole on one line of the phone's code pane and the whole handler fits it at once.
   */
  readonly mobile?: string
}

/**
 * The handler code, condensed from forkcheck's guest search (`search.guest.ts`) for the run's strategy: a typed
 * `Search` effect (`Fx.define`) and one `Fx.use(Fx.handler(Search, ...))` around the model
 * catches every fork the model performs, and the search resumes each captured continuation within its branch and stop
 * limits — breadth first from an `Fx.shared` queue of captured forks, or depth first straight from `expand`.
 */
export const handlerLinesOf = (strategy: Strategy): ReadonlyArray<HandlerLine> => [
  { text: "const Search = Fx.define<{", clause: null },
  { text: "  branch(request: BranchRequest): number", clause: null },
  { text: "  prune(): never", clause: null },
  { text: '}>("Search", { lexical: true })', clause: null },
  ...(strategy === "bfs"
    ? [
        {
          text: "const queue = Fx.shared<Array<QueuedBranch>>([])",
          clause: null,
          mobile: "const queue = Fx.shared<Queued[]>([])",
        },
        { text: "Fx.use(Fx.handler(Search, {", clause: "handle" as const },
        { text: "  return(): void {},", clause: null },
        { text: "  branch(request, k): void {", clause: "branch" as const, mobile: "  branch(req, k): void {" },
        {
          text: "    queue.value.push({ continuation: k, ...request })",
          clause: "branch" as const,
          mobile: "    queue.value.push({ k, ...req })",
        },
        { text: "  },", clause: null },
        { text: "  prune(k): void {", clause: "prune" as const },
        { text: "    k.abort()", clause: "prune" as const },
        { text: "  }", clause: null },
        {
          text: "})).run(() => runModel(Search, loadModel, hooks))",
          clause: null,
          mobile: "})).run(() => runModel(Search, load, hooks))",
        },
        {
          text: "while (!stopped.value && queue.value.length > 0)",
          clause: "resume" as const,
        },
        {
          text: "  for (const item of queue.value.splice(0))",
          clause: "resume" as const,
        },
        {
          text: "    for (let i = 0; i < item.optionCount; i++) {",
          clause: "resume" as const,
        },
        {
          text: "      if (stopped.value) break",
          clause: "resume" as const,
        },
        {
          text: "      if (i > 0 && branches.value >= maxBranches) break",
          clause: "resume" as const,
        },
        {
          text: "      if (i > 0) branches.value++",
          clause: "resume" as const,
        },
        {
          text: "      item.continuation.resume(i)",
          clause: "resume" as const,
          mobile: "      item.k.resume(i)",
        },
        { text: "    }", clause: null },
      ]
    : [
        { text: "const branches = Fx.shared(1)", clause: null },
        { text: "function expand(item: QueuedBranch) {", clause: "resume" as const, mobile: "function expand(item) {" },
        { text: "  for (let i = 0; i < item.optionCount; i++) {", clause: "resume" as const },
        { text: "    if (stopped.value) break", clause: "resume" as const },
        { text: "    if (i > 0 && branches.value >= maxBranches) break", clause: "resume" as const },
        { text: "    if (i > 0) branches.value++", clause: "resume" as const },
        {
          text: "    item.continuation.resume(i)",
          clause: "resume" as const,
          mobile: "    item.k.resume(i)",
        },
        { text: "  }", clause: null },
        { text: "}", clause: null },
        { text: "Fx.use(Fx.handler(Search, {", clause: "handle" as const },
        { text: "  return(): void {},", clause: null },
        { text: "  branch(request, k): void {", clause: "branch" as const, mobile: "  branch(req, k): void {" },
        {
          text: "    expand({ continuation: k, ...request })",
          clause: "branch" as const,
          mobile: "    expand({ k, ...req })",
        },
        { text: "  },", clause: null },
        { text: "  prune(k): void {", clause: "prune" as const },
        { text: "    k.abort()", clause: "prune" as const },
        { text: "  }", clause: null },
        {
          text: "})).run(() => runModel(Search, loadModel, hooks))",
          clause: null,
          mobile: "})).run(() => runModel(Search, load, hooks))",
        },
      ]),
  {
    text: "check.choose(label, opts)     // Search.branch",
    clause: "choice",
    section: "api",
    mobile: "check.choose(label, opts)   // Search.branch",
  },
  {
    text: "drainFibers()                 // Search.branch",
    clause: "schedule",
    section: "api",
    mobile: "drainFibers()               // Search.branch",
  },
  {
    text: "check.step(event)             // trace.push",
    clause: "step",
    section: "api",
    mobile: "check.step(event)           // trace.push",
  },
  {
    text: "check.yield(event, locals)    // Actor.yield",
    clause: "yield",
    section: "api",
    mobile: "check.yield(event, locals)  // Actor.yield",
  },
  {
    text: "check.spawn(name, fn)         // Actor.yield",
    clause: "spawn",
    section: "api",
    mobile: "check.spawn(name, fn)       // Actor.yield",
  },
  {
    text: "check.assert(ok, message)     // Search.prune",
    clause: "assert",
    section: "api",
    mobile: "check.assert(ok, msg)       // Search.prune",
  },
  {
    text: "check.exploreAsync(fn, check) // explores promise microtask orders within budget",
    clause: "async",
    section: "api",
    mobile: "check.exploreAsync(fn, ok)  // async orders",
  },
]

/** The longest a phone's handler line runs, so each stays whole on one line of the phone's code pane. */
export const MOBILE_LINE_MAX = 56

/**
 * The clauses a trace event went through. A fork or a failed assertion invokes an operation on `Search` that the
 * search's `Fx.handler(Search, ...)` catches, so its `handle` line lights with the clause that ran; an `m.yield`
 * step calls `Actor.yield`, caught by its actor's spawn handler instead, and a plain step needs no handler at all. On
 * a separately replayed path (`replayedPath`), `inspectPath` selected each fork index linearly without capturing a
 * `Search.branch` continuation, so `branch` and `resume` stay unlit. A failed `m.exploreAsync` check lights its
 * `m.exploreAsync` line, not `m.assert`. A deadlock lights only the handler and the prune: the scheduler forks
 * (`Search.branch`) only between two or more ready actors, and with none ready it fails the branch straight away. Any
 * other invariant check, or a failure either `m.join()` or `m.assert` on one line could have raised, lights only the
 * handler and the prune too.
 */
export const activeClauses = (
  event: TraceEvent | undefined,
  origin: FailureOrigin = "assert",
  replayedPath = false
): ReadonlySet<HandlerClause> => {
  if (event === undefined) return new Set()
  switch (event.kind) {
    case "schedule":
      return replayedPath ? new Set(["handle"]) : new Set(["handle", "schedule", "branch", "resume"])
    case "choice":
      return replayedPath ? new Set(["handle"]) : new Set(["handle", "choice", "branch", "resume"])
    case "async":
      return replayedPath ? new Set(["handle", "async"]) : new Set(["handle", "async", "branch", "resume"])
    case "assert":
      switch (origin) {
        case "check":
          return new Set(["handle", "async", "prune"])
        case "deadlock":
        case "invariant":
        case "ambiguous":
          return new Set(["handle", "prune"])
        case "assert":
          return new Set(["handle", "assert", "prune"])
      }
    case "step":
      return event.fromYield === true ? new Set(["yield", "spawn"]) : new Set(["step"])
  }
}

/**
 * What became of a fork's other options, as far as this run says: a passing run explored every one; an unbounded Find
 * All search schedules them within its budget; a truncated Find All search may leave options unexplored; a search that
 * stops at its first counterexample runs them only if it hasn't stopped already.
 */
const otherOptions = (count: number, noun: "option" | "ready actor", context: SearchContext): string => {
  const one = count === 1
  const others = one ? `The other ${noun}` : `The other ${count} ${noun}s`
  if (context.status === "PASS") {
    return `${others} ${one ? "ran on a separate copy-on-write branch" : "ran on separate copy-on-write branches"}.`
  }
  if (context.findAll) {
    if (context.truncated === true) {
      return `${others} may be explored on ${
        one ? "a separate copy-on-write branch" : "separate copy-on-write branches"
      } within budget.`
    }
    return `${others} ${one ? "is" : "are"} scheduled on ${
      one ? "a separate copy-on-write branch" : "separate copy-on-write branches"
    } within budget.`
  }
  return `${others} only ${one ? "runs" : "run"} on ${
    one ? "a separate copy-on-write branch" : "separate copy-on-write branches"
  } if the search has not already stopped on a counterexample.`
}

/**
 * What the search did once a world failed: kept searching (`findAll`), stopped on it (the run's first
 * counterexample, `firstFailure`), or neither, for a failing leaf the user replayed from the tree after the search.
 */
export interface SearchContext {
  readonly findAll: boolean
  readonly strategy: Strategy
  readonly origin: FailureOrigin
  /** Whether the failing path on screen is the one the search stopped on: its first counterexample. */
  readonly firstFailure?: boolean
  /** Whether the search hit a budget limit (`maxBranches`, `maxDepth`, or `maxCounterexamples`). */
  readonly truncated?: boolean
  /** Whether the shown trace came from a separate linear `inspectPath` replay rather than the initial search. */
  readonly replayedPath?: boolean
  /** How many branches the run explored, so a failure claims sibling branches only when there were any. */
  readonly branches?: number
  /** How the run ended, so a fork's other options are said to have run only when the whole search finished. */
  readonly status?: CheckResult["status"] | undefined
  /** The model source the run checked, whose line says whether a choice came from `m.choose` or `m.maybe`. */
  readonly source?: string
}

const defaultContext: SearchContext = { findAll: false, strategy: "bfs", origin: "assert", firstFailure: true }

/**
 * Under Find All, what the search did beside a failing branch: explored its siblings, or no other branch at all, true
 * whether the model never forked or the branch budget ran out before a second option.
 */
const siblingsOf = (context: SearchContext): string =>
  (context.branches ?? 0) > 1
    ? "while sibling branches were explored for other failures."
    : "and no other branch was explored."

/** What a failing leaf the search didn't stop on is: one the tree replayed on its own. */
export const REPLAYED_SEPARATELY = "This failing branch was replayed separately after the initial search finished."

/** What the deadlock's scheduler did: no actor could run, so the branch ended. */
export const DEADLOCK_EXPLAINED =
  "All remaining actors were blocked in check.waitUntil or check.join with none ready to run, so the scheduler " +
  "reported a deadlock and aborted this branch."

const sentence = (text: string): string => (/[.!?]$/.test(text) ? text : `${text}.`)

/** One sentence on what the ForkScript VM did at a trace event. */
export const explainEvent = (event: TraceEvent | undefined, context: SearchContext = defaultContext): string => {
  if (event === undefined) return "Run a check, then pick a step to see what the ForkScript VM did there."
  switch (event.kind) {
    case "schedule":
      if (context.replayedPath === true) {
        return (
          `This path was replayed linearly via inspectPath, picking ${event.actor} (option ${event.index}) of ` +
          `${event.readyActors.length} ready actors without capturing a Search.branch continuation.`
        )
      }
      return (
        `The scheduler's fork called Search.branch with ${event.readyActors.length} ready actors; the handler ` +
        `captured continuation k and resumed it with ${event.actor} (option ${event.index}) on this branch. ` +
        otherOptions(event.readyActors.length - 1, "ready actor", context)
      )
    case "choice": {
      const receiver = primaryReceiverOf(context.source ?? "")
      const calls = lineCallsOf(context.source ?? "", event.line, ["choose", "maybe"])
      const call =
        calls.has("maybe") && !calls.has("choose")
          ? `${receiver}.maybe("${event.label}")`
          : calls.has("choose") && !calls.has("maybe")
            ? `${receiver}.choose("${event.label}")`
            : `Choice "${event.label}"`
      if (context.replayedPath === true) {
        return (
          `This path was replayed linearly via inspectPath: ${call} selected option ${event.index} (${event.value}) ` +
          `directly without capturing a Search.branch continuation.`
        )
      }
      return (
        `${call} called Search.branch; this branch resumed k(${event.index}) with ${event.value}. ` +
        otherOptions(event.optionsCount - 1, "option", context)
      )
    }
    case "async": {
      const receiver = primaryReceiverOf(context.source ?? "")
      if (context.replayedPath === true) {
        return (
          `${receiver}.exploreAsync explored promise microtask orders within budget during linear path replay and selected ` +
          `schedule [${event.schedule.join(", ")}], resolving to ${event.value}.`
        )
      }
      return (
        `${receiver}.exploreAsync explored promise microtask orders within the branch budget and forked on them: this ` +
        `branch took schedule [${event.schedule.join(", ")}], resolving to ${event.value}.`
      )
    }
    case "assert": {
      const receiver = primaryReceiverOf(context.source ?? "")
      const counterexample =
        context.strategy === "bfs"
          ? context.truncated === true
            ? "first counterexample found within budget"
            : "shortest counterexample"
          : "first counterexample"
      const first = context.firstFailure ?? true
      if (context.origin === "deadlock") {
        const after =
          context.replayedPath === true
            ? REPLAYED_SEPARATELY
            : context.findAll
              ? (context.branches ?? 0) > 1
                ? "Sibling branches were explored for other failures."
                : "No other branch was explored."
              : first
                ? `The search stopped here with the ${counterexample}.`
                : REPLAYED_SEPARATELY
        return `${DEADLOCK_EXPLAINED} ${after}`
      }
      const what =
        context.origin === "check"
          ? `An invariant check failed: the ${receiver}.exploreAsync check returned "${event.message}"`
          : context.origin === "ambiguous"
            ? `This branch failed on line ${event.line ?? 0}: ${event.message}`
            : context.origin === "invariant"
              ? `An invariant check failed: ${event.message}`
              : `${receiver}.assert failed: ${event.message}`
      if (context.replayedPath === true) {
        return `${sentence(what)} Then Search.prune aborted this branch. ${REPLAYED_SEPARATELY}`
      }
      return context.findAll
        ? `${sentence(what)} Then Search.prune aborted this branch, ${siblingsOf(context)}`
        : first
          ? `${sentence(what)} Then Search.prune aborted this branch, and the search stopped here with the ${counterexample}.`
          : `${sentence(what)} Then Search.prune aborted this branch. ${REPLAYED_SEPARATELY}`
    }
    case "step":
      return event.fromYield === true
        ? `${event.actor} logged "${event.event}" and called Actor.yield: its spawn handler parked continuation k, ` +
            `holding its locals, until the scheduler resumes it.`
        : `${event.actor} logged "${event.event}" in this world; a step needs no handler, so the VM ran straight on.`
  }
}

/**
 * What the dialog's step heading calls an event: its kind, except that a failure is named for what raised it, an
 * `ASSERT` only when the model's `m.assert` did, a `DEADLOCK` when the scheduler did, and otherwise a `FAILURE`.
 */
export const stepKindOf = (event: TraceEvent, origin: FailureOrigin): string => {
  if (event.kind !== "assert") return event.kind.toUpperCase()
  switch (origin) {
    case "assert":
      return "ASSERT"
    case "deadlock":
      return "DEADLOCK"
    case "check":
    case "ambiguous":
    case "invariant":
      return "FAILURE"
  }
}

/**
 * The dialog's opening lines, true to how this studio checks: whether an edit re-checks as it is typed (`live`) or on
 * Run Check, and whether the search covers every path within its budget (`findAll`) or stops at its first
 * counterexample.
 */
export const peekIntroOf = (live: boolean, findAll: boolean): string =>
  (live
    ? "Your model runs on ForkScript, a forkable JS/TS runtime, and edits re-check live inside your browser tab. "
    : "Your model runs on ForkScript, a forkable JS/TS runtime, and pressing Run Check re-runs edits inside your browser tab. ") +
  "One handler wraps the model, pauses execution at each fork, and explores branches on copy-on-write snapshots" +
  (findAll ? " across every reachable path within budget." : " until it finds a counterexample or finishes the search.")

export interface VmPeekOptions<M> {
  readonly open: boolean
  /** Whether edits re-check as they are typed, or wait for Run Check. */
  readonly live: boolean
  readonly result: CheckResult | null
  /** The search strategy of the run, which decides how the handler code resumes forks. */
  readonly strategy: Strategy
  /** Whether the run searched past its first failure, which decides what a failure is said to do. */
  readonly findAll: boolean
  /** Whether the failing path on screen is the run's first counterexample, where the search stopped. */
  readonly isFirstSearchFailure: boolean
  /** Whether the shown trace came from a separate linear `inspectPath` replay rather than the initial search. */
  readonly replayedPath?: boolean
  /** The model source the run checked, which says whether a failure came from `m.assert` or a check callback. */
  readonly source: string
  /** The selected trace event, the one before it, its index and the trace's length. */
  readonly event: TraceEvent | undefined
  readonly previous: TraceEvent | undefined
  readonly step: number
  readonly steps: number
  readonly playing: boolean
  readonly onRequestClose: M
  /** Steps the selected event back or forward, and plays or pauses playback, as the playback bar does. */
  readonly onPrevious: M
  readonly onNext: M
  readonly onTogglePlay: M
}

/** The handler's highlighted lines for a strategy, as a wide screen shows them (`text`) or a phone does (`mobile`). */
const highlightedOf = (() => {
  const cache = new Map<string, ReadonlyArray<ReadonlyArray<Token>>>()
  return (lines: ReadonlyArray<HandlerLine>, strategy: Strategy, form: "text" | "mobile" = "text") => {
    const key = `${strategy}:${form}`
    let highlighted = cache.get(key)
    if (highlighted === undefined) {
      highlighted = highlightLines(
        lines.map((line) => (form === "mobile" ? (line.mobile ?? line.text) : line.text)).join("\n")
      )
      cache.set(key, highlighted)
    }
    return highlighted
  }
})()

const TokenSpan = <M>(h: Html.H<M>, token: Token) =>
  token.kind === "" ? token.text : h.span.class(`t-${token.kind}`).children(token.text)

/**
 * A handler line's tokens, its comment after code apart: the code, the spaces that align the comment into its column,
 * and the comment. A line with no comment after code is all code.
 */
export const splitTrailingComment = (
  tokens: ReadonlyArray<Token>
): { readonly code: ReadonlyArray<Token>; readonly gap: string; readonly comment: ReadonlyArray<Token> } => {
  const at = tokens.findIndex((token) => token.kind === "c")
  const before = at < 0 ? tokens : tokens.slice(0, at)
  let end = before.length
  while (end > 0) {
    const prev = before[end - 1]
    if (prev === undefined || prev.kind !== "" || prev.text.trim() !== "") break
    end--
  }
  if (at < 0 || end === 0) return { code: tokens, gap: "", comment: [] }
  return {
    code: before.slice(0, end),
    gap: before
      .slice(end)
      .map((token) => token.text)
      .join(""),
    comment: tokens.slice(at),
  }
}

const LineTokens = <M>(h: Html.H<M>, tokens: ReadonlyArray<Token>) => {
  if (tokens.length === 0) return "\u200b"
  const { code, comment, gap } = splitTrailingComment(tokens)
  if (comment.length === 0) return code.map((token) => TokenSpan(h, token))
  return [
    ...code.map((token) => TokenSpan(h, token)),
    h.span.class("peek-gap").children(gap),
    h.span.class("peek-tail").children(comment.map((token) => TokenSpan(h, token))),
  ]
}

/**
 * A handler line: as written, or, when a phone shows it shorter, both forms, of which the stylesheet shows one. The
 * phone's form keeps its comment inline: it is short enough to stay on the line.
 */
const HandlerLineView = <M>(
  h: Html.H<M>,
  line: HandlerLine,
  tokens: ReadonlyArray<Token>,
  mobileTokens: ReadonlyArray<Token>
) =>
  line.mobile === undefined || line.mobile === line.text
    ? LineTokens(h, tokens)
    : [
        h.span.class("vm-code-desktop").children(LineTokens(h, tokens)),
        h.span.class("vm-code-mobile").children(mobileTokens.map((token) => TokenSpan(h, token))),
      ]

/** How far over the code pane's floor a revealed line stands: clear of the fade along it. */
const REVEAL_FLOOR = 20

/**
 * Keeps the selected step's lit `m.*` line in view inside the code pane: the last lit line, which for every step
 * that calls the model's API is that call. It scrolls only when that line is out of view, to stand it just over the
 * pane's floor with the lines above it in view; when the whole handler fits, it does nothing. It follows each step
 * the lit lines change for, and a pane the fonts or the window resize.
 */
export const RevealLitLine = Mount.make("RevealLitLine", {}, (code: HTMLElement) =>
  Effect.callback<typeof Component.noop>(() => {
    const reveal = () => {
      const lit = code.querySelectorAll<HTMLElement>(".peek-line.is-active")
      const line = lit[lit.length - 1]
      const max = code.scrollHeight - code.clientHeight
      // The stylesheet fades the pane's edges only while lines run past them.
      const syncFades = () => {
        const scrollsBottom = code.scrollHeight - code.clientHeight - code.scrollTop > 1 ? "true" : "false"
        const scrollsTop = code.scrollTop > 1 ? "true" : "false"
        if (code.dataset["scrolls"] !== scrollsBottom) code.dataset["scrolls"] = scrollsBottom
        if (code.dataset["scrollsTop"] !== scrollsTop) code.dataset["scrollsTop"] = scrollsTop
      }
      if (line === undefined || max <= 1) {
        syncFades()
        return
      }
      const top = line.getBoundingClientRect().top - code.getBoundingClientRect().top + code.scrollTop
      const bottom = top + line.offsetHeight
      const shown = top >= code.scrollTop && bottom <= code.scrollTop + code.clientHeight - REVEAL_FLOOR
      if (!shown) {
        code.scrollTop = Math.max(0, Math.min(max, bottom + REVEAL_FLOOR - code.clientHeight))
      }
      syncFades()
    }
    const onScroll = () => {
      const scrollsBottom = code.scrollHeight - code.clientHeight - code.scrollTop > 1 ? "true" : "false"
      const scrollsTop = code.scrollTop > 1 ? "true" : "false"
      if (code.dataset["scrolls"] !== scrollsBottom) code.dataset["scrolls"] = scrollsBottom
      if (code.dataset["scrollsTop"] !== scrollsTop) code.dataset["scrollsTop"] = scrollsTop
    }
    const frame = typeof requestAnimationFrame === "function" ? requestAnimationFrame(reveal) : (reveal(), 0)
    const observer = new MutationObserver(reveal)
    observer.observe(code, { subtree: true, attributes: true, attributeFilter: ["class"] })
    const resized = typeof ResizeObserver === "function" ? new ResizeObserver(reveal) : null
    resized?.observe(code)
    code.addEventListener("scroll", onScroll, { passive: true })
    return Effect.sync(() => {
      observer.disconnect()
      resized?.disconnect()
      code.removeEventListener("scroll", onScroll)
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(frame)
    })
  })
)

const Counter = <M>(h: Html.H<M>, id: string, label: string, value: string) =>
  h.div
    .class("peek-counter")
    .attr("data-counter", id)
    .children(h.span.class("peek-counter-label").children(label), h.strong.class("peek-counter-value").children(value))

export const VmPeekModal = <M>(h: Html.H<M>, options: VmPeekOptions<M>) => {
  const metrics = options.result?.metrics
  const hasResult = metrics !== undefined
  const replayedPath = options.replayedPath ?? false
  const origin = failureOriginOf(options.event, options.previous, options.source)
  const active = activeClauses(options.event, origin, replayedPath)
  const lines = handlerLinesOf(options.strategy)
  const highlighted = highlightedOf(lines, options.strategy)
  const highlightedMobile = highlightedOf(lines, options.strategy, "mobile")
  const handlerEntries = lines.map((line, index) => ({ line, index })).filter(({ line }) => line.section !== "api")
  const apiEntries = lines.map((line, index) => ({ line, index })).filter(({ line }) => line.section === "api")
  const count = (value: number | undefined) => (value === undefined ? "—" : String(value))
  const last = options.steps - 1
  return Dialog(h, {
    key: "vm-peek",
    props: { open: options.open, modal: true },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => options.onRequestClose,
      Settled: () => undefined,
    },
    view: (dialog) =>
      h.div
        .class("peek-host")
        .attr("data-rhythm-ignore", "true")
        .children(
          dialog.portal(h.div.class("peek-portal").attr("data-rhythm-ignore", "true"))?.children(
            dialog.backdrop(h.div.class("peek-backdrop")),
            dialog.viewport(h.div.class("peek-viewport")).children(
              // ←/→ step inside the dialog too: the studio's arrow shortcuts stay on while this dialog is open.
              dialog.popup(h.div.class("peek-popup")).children(
                h.div
                  .class("peek-head")
                  .children(
                    dialog.title(h.h2.class("peek-title")).children("How forkcheck runs this"),
                    dialog.close(h.button.class("peek-close").attr("id", "vm-peek-close")).children("Close")
                  ),
                dialog
                  .description(h.p.class("peek-desc").attr("id", "vm-peek-intro"))
                  .children(peekIntroOf(options.live, options.findAll)),
                h.p
                  .class("peek-desc", "peek-desc-sub")
                  .children(
                    hasResult
                      ? replayedPath
                        ? "Counters are from the initial check; this path was replayed linearly via inspectPath without Search.branch."
                        : "Counters are from this check; lit lines are what the selected event ran."
                      : "No completed check yet; run a valid model to populate live VM counters."
                  ),
                h.div.class("peek-section").children(hasResult ? "THIS CHECK, COUNTED" : "NO COMPLETED CHECK"),
                h.div
                  .class("peek-counters")
                  .children(
                    Counter(h, "captured", "Runs Paused", count(metrics?.continuationsCaptured)),
                    Counter(h, "resumed", "Runs Resumed", count(metrics?.continuationsResumed)),
                    Counter(h, "worlds", "Worlds Forked", count(metrics?.worldsForked)),
                    Counter(h, "branches", "Branches", count(metrics?.branches)),
                    Counter(h, "schedule", "Extra Schedule Branches", count(metrics?.scheduleForks)),
                    Counter(h, "fault", "Extra Model Branches", count(metrics?.choiceForks)),
                    Counter(h, "completed", "Passing Paths", count(metrics?.completed)),
                    Counter(h, "elapsed", "Elapsed", hasResult ? `${metrics.elapsedMs.toFixed(1)} ms` : "—")
                  ),
                h.div.class("peek-section", "peek-step-bar").children(
                  h.span.class("peek-step-label").children(
                    // A phone condenses the prefix to `BFS · ` / `DFS · `, so the strategy, step and kind read whole.
                    h.span.class("peek-step-prefix").children(`${options.strategy.toUpperCase()} HANDLER AT `),
                    h.span.class("peek-step-strategy-mobile").children(`${options.strategy.toUpperCase()} · `),
                    h.span
                      .class("peek-step")
                      .attr("id", "vm-peek-step")
                      .children(
                        options.event === undefined
                          ? "NO EVENT"
                          : `EVENT ${options.step + 1} / ${options.steps} · ${stepKindOf(options.event, origin)}`
                      )
                  ),
                  h.span
                    .class("peek-stepper")
                    .attrs({ role: "group", "aria-label": "Step the trace" })
                    .children(
                      h.button
                        .class("peek-step-btn")
                        .attrs({ id: "vm-peek-prev", type: "button", "aria-label": "Previous event (←)" })
                        .disabled(options.step <= 0 || options.steps === 0)
                        .on("click", options.onPrevious)
                        .children("←"),
                      h.button
                        .class("peek-step-btn")
                        .attrs({
                          id: "vm-peek-play",
                          type: "button",
                          "aria-pressed": options.playing ? "true" : "false",
                          "aria-label": options.playing ? "Pause playback" : "Play the trace step by step",
                        })
                        .disabled(last <= 0)
                        .on("click", options.onTogglePlay)
                        .children(options.playing ? "⏸" : "▶"),
                      h.button
                        .class("peek-step-btn")
                        .attrs({ id: "vm-peek-next", type: "button", "aria-label": "Next event (→)" })
                        .disabled(options.step >= last)
                        .on("click", options.onNext)
                        .children("→")
                    )
                ),
                // On a phone each line shows its short form, so the whole handler fits its pane; it scrolls, its lit
                // m.* line kept in view, only when the pane is shorter still.
                h.div.class("peek-code-wrap").children(
                  h.pre
                    .class("peek-code")
                    .attrs({ id: "vm-peek-code", "aria-label": "forkcheck's ForkScript handler" })
                    .onMount(RevealLitLine())
                    .children(
                      h.div.class("peek-handler").children(
                        handlerEntries.map(({ index, line }, number) =>
                          h.div
                            .key(String(index))
                            .class("peek-line", line.clause !== null && active.has(line.clause) && "is-active")
                            .attrs({ "data-clause": line.clause ?? undefined })
                            .children(
                              h.span
                                .class("peek-num")
                                .attr("aria-hidden", "true")
                                .children(String(number + 1)),
                              h.span
                                .class("peek-line-text")
                                .children(
                                  HandlerLineView(h, line, highlighted[index] ?? [], highlightedMobile[index] ?? [])
                                )
                            )
                        )
                      ),
                      h.div.class("peek-map-head").children("MODEL & SCHEDULER CALLS"),
                      h.div.class("peek-api-map").children(
                        apiEntries.map(({ index, line }) =>
                          h.div
                            .key(String(index))
                            .class("peek-line", line.clause !== null && active.has(line.clause) && "is-active")
                            .attrs({ "data-clause": line.clause ?? undefined })
                            .children(
                              h.span
                                .class("peek-line-text")
                                .children(
                                  HandlerLineView(h, line, highlighted[index] ?? [], highlightedMobile[index] ?? [])
                                )
                            )
                        )
                      )
                    )
                ),
                h.p
                  .class("peek-explain")
                  .attrs({ id: "vm-peek-explain", "aria-live": "polite" })
                  .children(
                    explainEvent(options.event, {
                      findAll: options.findAll,
                      strategy: options.strategy,
                      origin,
                      firstFailure: options.isFirstSearchFailure,
                      truncated: options.result?.truncated ?? false,
                      replayedPath,
                      branches: metrics?.branches ?? 0,
                      status: options.result?.status,
                      source: options.source,
                    })
                  )
              )
            )
          )
        ),
  })
}
