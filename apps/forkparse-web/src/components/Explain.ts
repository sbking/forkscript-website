import { Mount } from "@effect/ui"
import { Effect, Queue, Stream } from "effect"

/**
 * Contextual "Explain This" guidance for forkparse: inline `?` buttons with viewport-clamped anchored popovers,
 * plus a global `? Explain` visual guide that illuminates concise, non-overlapping callout cards across the active
 * plate's main regions.
 *
 * Every explanation adapts to the active specimen (Telescope, Time Flies, Precedence, or ReDoS) and connects what is
 * visible on screen directly to ForkScript's `Fx.define`, `Parse.choose()` / choice alternatives, multi-shot
 * `k.resume`, copy-on-write branch state, and backtracking unwinds.
 */
import type { SpecimenId } from "#domain/Parse"

import { AppMessage, ExplainTopic } from "../AppMessage.ts"
import type { H } from "./Plate.ts"

export { ExplainTopic }

export interface ExplainEntry {
  readonly eyebrow: string
  readonly title: string
  readonly lookingAt: string
  readonly forkscript: string
  readonly tryThis: string
}

export interface ExplainContext {
  readonly specimen: SpecimenId
  readonly plateTab: "readings" | "grammar"
}

export interface XrayCopy {
  readonly num: string
  readonly title: string
  readonly body: string
  readonly topic: ExplainTopic
}

/** Concise, non-overlapping region callouts illuminated when global `? Explain` guide mode is active. */
export const xrayCopyFor = (ctx: ExplainContext): Record<"specimen" | "visual" | "telemetry" | "code", XrayCopy> => ({
  specimen: {
    num: "01",
    title:
      ctx.specimen === "telescope"
        ? "Sentence & Phrase Chips"
        : ctx.specimen === "timeflies"
          ? "Ambiguous Tokens & Presets"
          : ctx.specimen === "precedence"
            ? "Grammar Variants & Expression"
            : "Regex Pattern, Length & Fix",
    body:
      ctx.specimen === "telescope"
        ? "Edit the sentence or toggle prepositional phrases to add attachment sites and watch valid parses jump along the Catalan sequence (2, 5, 14, 42)."
        : ctx.specimen === "timeflies"
          ? "Color-coded tags under a word mark parts of speech that shift between readings. Switch presets (including buffalo ×8) or type your own sentence below."
          : ctx.specimen === "precedence"
            ? "Compare an ambiguous grammar against a layered precedence grammar, or inspect the classic Dangling-Else fork and its matched/unmatched fix."
            : "Pick a near-miss length (aⁿ!) and compare nested quantifiers against the flattened linear regex a+$ using one click.",
    topic: "specimen",
  },
  visual: {
    num: "02",
    title: ctx.specimen === "redos" ? "Flame-Strip & Scaling Curve" : "Interactive Syntax Tree",
    body:
      ctx.specimen === "redos"
        ? "Each row traces one attempted match path from its cobalt fork tick to its crimson mismatch, while the scaling curve compares branch growth against linear O(n)."
        : "Cobalt nodes show where this reading diverges from the others, green leaves are the matched words or tokens, and Compare draws dashed attachment arcs.",
    topic: "visual",
  },
  telemetry: {
    num: "03",
    title: ctx.specimen === "redos" ? "Run Counters, Scrubber & Trace" : "Run Counters & Readings Ledger",
    body:
      ctx.specimen === "redos"
        ? "Track forks, unwound dead ends, and the 2,048-path cap, then scrub step by step through every greedy choice, group partition, and rewind."
        : "See how many valid parses survived versus dead-end branches, click any plain-English reading to inspect its tree, or switch to the Live tab to edit rules.",
    topic: "telemetry",
  },
  code: {
    num: "04",
    title: ctx.specimen === "redos" ? "ForkScript Matcher Code" : "ForkScript Parser Code",
    body:
      ctx.specimen === "redos"
        ? "The real quantifier function running your regex. Highlighted choose() lines mark where the matcher forks between taking one more character and giving back."
        : "Plain recursive-descent code running live. Highlighted choose() lines mark the exact forks responsible for the reading currently shown in the tree.",
    topic: "code",
  },
})

/** Accessible button label for every inline `?` trigger. */
export const explainTriggerLabel = (topic: ExplainTopic, ctx: ExplainContext): string => {
  switch (topic) {
    case "specimen":
      return ctx.specimen === "telescope"
        ? "Explain structural ambiguity and phrase chips"
        : ctx.specimen === "timeflies"
          ? "Explain lexical ambiguity and token tags"
          : ctx.specimen === "precedence"
            ? "Explain grammar variants and operator precedence"
            : "Explain ReDoS patterns and controls"
    case "visual":
      return ctx.specimen === "redos" ? "Explain the backtracking flame-strip" : "Explain the parse tree and legend"
    case "scaling":
      return ctx.specimen === "redos"
        ? "Explain the exponential scaling chart"
        : "Explain the part-of-speech comparison matrix"
    case "telemetry":
      return "Explain the live run telemetry counters"
    case "readings":
      return ctx.specimen === "redos"
        ? "Explain the step scrubber and rewind trace"
        : "Explain the readings list and brackets"
    case "editor":
      return ctx.specimen === "redos"
        ? "Explain the live regex editor"
        : ctx.specimen === "precedence"
          ? "Explain the live BNF grammar editor"
          : "Explain the live lexicon editor"
    case "code":
      return ctx.specimen === "redos"
        ? "Explain the ForkScript matcher excerpt"
        : "Explain the ForkScript parser excerpt"
  }
}

/** Three-part contextual explainer for each pane and concept, tailored to the active specimen. */
export const explainEntryFor = (topic: ExplainTopic, ctx: ExplainContext): ExplainEntry => {
  switch (topic) {
    case "specimen":
      return specimenEntry(ctx.specimen)
    case "visual":
      return visualEntry(ctx.specimen)
    case "scaling":
      return scalingEntry(ctx.specimen)
    case "telemetry":
      return telemetryEntry(ctx.specimen)
    case "readings":
      return readingsEntry(ctx.specimen)
    case "editor":
      return editorEntry(ctx.specimen)
    case "code":
      return codeEntry(ctx.specimen)
  }
}

const specimenEntry = (specimen: SpecimenId): ExplainEntry => {
  switch (specimen) {
    case "telescope":
      return {
        eyebrow: "PLATE 01 · STRUCTURAL AMBIGUITY",
        title: "Why Prepositional Phrases Multiply Parses",
        lookingAt:
          "The headline sentence is editable in place, and each blue chip appends or removes a prepositional phrase. Every phrase can attach either to the verb (“saw … with the telescope”) or to a preceding noun (“the man with the telescope”), so adding phrases multiplies valid trees as Catalan numbers: 2, 5, 14, 42.",
        forkscript:
          "When the parser reaches a prepositional phrase, it calls Parse.choose(2, …) — a choice point like Parser.alt defined via Fx.define. Multi-shot k.resume clones the parser's live call stack and mutable token cursor once per attachment option, so one recursive-descent function collects every legal tree.",
        tryThis:
          "Click “+ in the park” and “+ with a hat” to jump from 2 parses to 5 and 14, then click any applied chip again to remove it.",
      }
    case "timeflies":
      return {
        eyebrow: "PLATE 02 · LEXICAL & STRUCTURAL AMBIGUITY",
        title: "Words That Shift Parts of Speech",
        lookingAt:
          "The token strip lists every word with the tag chosen by the current reading. Color-coded tag pills (ochre Adj, sage Noun, cobalt Verb, plum Prep/Gerund) mark words that shift parts of speech across readings depending on how the whole sentence fits together.",
        forkscript:
          "As the parser walks the sentence, tagWord() calls Parse.choose(options.length, …) for every word with multiple lexicon tags, and attachRelClause() forks on reduced relative clauses. ForkScript resumes k once per branch with its own cursor and tags, unwinding dead ends cleanly via Parse.fail().",
        tryThis:
          "Step through all 4 readings of “time flies like an arrow”, then click “buffalo ×8” to watch every single “buffalo” flip between Adj, Noun, and Verb across valid parses.",
      }
    case "precedence":
      return {
        eyebrow: "PLATE 03 · OPERATOR PRECEDENCE & DANGLING ELSE",
        title: "Flat Grammars vs. Layered Precedence",
        lookingAt:
          "The segmented control swaps between an ambiguous arithmetic grammar (E -> E + E | E * E | num), its layered precedence fix (E -> E + T, T -> T * F), and the classic Dangling-Else grammar plus its matched/unmatched fix. Chips beside the reading controls show the numeric value each parse tree evaluates to.",
        forkscript:
          "The generic BNF interpreter uses Parse.choose() in deriveRule() to pick a production alternative and in deriveSequence() to pick token split points, while memoized active-span checks prevent infinite left recursion by calling Parse.fail() whenever a rule repeats over the same span.",
        tryThis:
          "Click the value chips (13, 11, 21, 15) on “Ambiguous Expr” to see different bracketings of 1 + 2 * 3 + 4, then click “Fixed Precedence” to collapse all 5 trees into the single standard answer 11.",
      }
    case "redos":
      return {
        eyebrow: "PLATE 04 · CATASTROPHIC BACKTRACKING (ReDoS)",
        title: "How Nested Quantifiers Explode on a Mismatch",
        lookingAt:
          "The top strip shows the active regex and near-miss subject string (n copies of 'a' followed by '!'). Because '$' cannot match '!', nested quantifiers like (a+)+$ or (a|aa)+$ try exponentially many ways to partition the 'a's before giving up or hitting the 2,048-path safety cap.",
        forkscript:
          "Each regex quantifier calls Parse.choose(2, …) to fork between taking one more character greedily or giving back and continuing. Multi-shot k.resume explores every partition in depth-first order while Parse.fail() unwinds each failed suffix and rewinds to the previous fork.",
        tryThis:
          "Click “Fix Evil Regex → a+$” to flatten the nested quantifier and watch 2,048 capped paths drop to 12 linear paths, then switch back to Evil or Overlap and vary LENGTH from 4 to 16.",
      }
  }
}

const visualEntry = (specimen: SpecimenId): ExplainEntry => {
  if (specimen === "redos") {
    return {
      eyebrow: "FIG. 04.A · BACKTRACKING FLAME-STRIP",
      title: "Reading Every Explored Path & Rewind",
      lookingAt:
        "Character cells sit along the top (red marks the mismatch). Each horizontal row below is one explored path: faint grey lines are already-matched prefixes inherited from an earlier fork without re-running, cobalt ticks mark where a fork resumed, crimson bars trace work down to a dead end, and curved arcs (or ticks when sampled) show rewinds. The highlighted band tracks the step currently selected in the scrubber.",
      forkscript:
        "Every Parse.choose() fork captures the matcher's heap copy-on-write, so resumed branches start directly at their cobalt tick instead of re-scanning from character 0. When a branch calls Parse.fail() at the mismatch, ForkScript unwinds only that continuation and resumes the next untried option.",
      tryThis:
        "Switch LENGTH to 6 so every single path and curved rewind arc draws unsampled, then drag the step scrubber on the right to watch the vertical cursor sweep across the flame-strip.",
    }
  }
  return {
    eyebrow: "PARSE TREE · SYNTAX FIGURE",
    title: "What the Colors, Nodes & Compare Arcs Mean",
    lookingAt:
      specimen === "precedence"
        ? "Each box is a grammar rule (E, T, F, S, M, U) spanning the green matched tokens beneath it. Cobalt-outlined nodes differ from at least one other valid reading, and the root badge (⇒ value) evaluates that exact tree's grouping."
        : "Each box is a syntactic phrase (S, NP, VP, PP) spanning the green matched words beneath it. Nodes outlined in cobalt (tagged choose()) are the exact places where this reading's structure differs from the other valid parses.",
    forkscript:
      "Every valid tree in the forest is the return value of one surviving branch from ForkScript's multi-shot Parse.choose() handler. Branches that fail to consume the whole input call Parse.fail() and vanish before reaching this figure.",
    tryThis:
      specimen === "precedence"
        ? "Click ‹ and › (or the value chips) to compare how operators group, and notice which cobalt nodes rearrange."
        : "Turn on “Compare” to draw a dashed cobalt arc showing where the next reading re-attaches a moved phrase.",
  }
}

const scalingEntry = (specimen: SpecimenId): ExplainEntry => {
  if (specimen === "redos") {
    return {
      eyebrow: "FIG. 04.B · EXPONENTIAL SCALING",
      title: "Branch Count Growth on aⁿ!",
      lookingAt:
        "This chart plots total explored paths measured directly by the engine across near-miss inputs from n = 4 to n = 16. The crimson curve is your active pattern, the sage line is the linear /a+$/ baseline, the horizontal dashed line is the 2,048-path safety cap, and the vertical rule marks your current length n.",
      forkscript:
        "For (a+)+$, each extra 'a' adds another nested Parse.choose() split point, roughly doubling the multi-shot k.resume tree (O(2ⁿ)) until the handler's shared branch counter triggers the cap cleanly instead of freezing the page.",
      tryThis:
        "Compare the crimson curves across Evil (a+)+$, Overlap (a|aa)+$, and Fixed a+$ — notice how Overlap grows as Fibonacci numbers while Fixed hugs the flat O(n) baseline.",
    }
  }
  return {
    eyebrow: "PART-OF-SPEECH MATRIX",
    title: "Every Reading's Tags Side by Side",
    lookingAt:
      "Each row is one valid parse tree (01, 02, …) and each column is a word in your sentence. Color-coded tag pills highlight words whose part of speech shifts across readings, making lexical ambiguity visible at a glance.",
    forkscript:
      "Each row reflects the exact tag array accumulated along one surviving branch of tagWord()'s Parse.choose() calls — ForkScript clones the tag array copy-on-write per branch so sibling readings never overwrite each other.",
    tryThis:
      "Click any row number (01–04) in the left column to jump straight to that reading's syntax tree and English gloss above.",
  }
}

const telemetryEntry = (specimen: SpecimenId): ExplainEntry => ({
  eyebrow: "LIVE RUN TELEMETRY",
  title: "Parses, Forks, Dead Ends & Safety Caps",
  lookingAt:
    specimen === "redos"
      ? "The first readout gives the match verdict (Matched, No match, or stopped at the 2,048-path cap). “forks” counts every Parse.choose() decision reached, and “dead ends” counts every branch that hit a mismatch or was cut off."
      : "The first readout counts every complete valid parse tree found. “forks” (cobalt) counts how many Parse.choose() choice points the parser reached, and “dead ends” (crimson) counts branches that failed partway through and were pruned.",
  forkscript:
    "Because normal variables fork copy-on-write per branch, ForkScript tracks these totals in Fx.shared cells that survive across every k.resume and Parse.fail() unwind. If a search grows past 2,048 paths or nests past the depth limit, the handler stops cleanly and marks the count as capped.",
  tryThis:
    specimen === "redos"
      ? "Click “How it works” in the top bar to see the full proof table (resumes, unwound branches, cleanups run, and 0 errors caught) for this exact run."
      : "Add a phrase or switch grammars and watch forks and dead ends jump together — then open “How it works” for the full handler proof counters.",
})

const readingsEntry = (specimen: SpecimenId): ExplainEntry => {
  if (specimen === "redos") {
    return {
      eyebrow: "STEP SCRUBBER · PATH INSPECTOR & TRACE",
      title: "Stepping Through Greedy Choices & Rewinds",
      lookingAt:
        "The scrubber replays the handler's frame log one event at a time (opening on the first dead end). PATH is the attempt number, CURSOR shows the current character index, PARTITION shows how group 1 split the 'a's on this branch, and ACTION explains whether the engine forked greedily, gave back a character, or rewound. The Rewind Trace below lists every logged step.",
      forkscript:
        "Every “greedy” and “give back” row is one k.resume inside Parse.choose(2, …); every crimson “rewind” row is a Parse.fail() unwinding back to the nearest open fork. Clicking any row syncs the inspector and moves the cursor line on the flame-strip.",
      tryThis:
        "Click “›” a few times past the first dead end to watch “give back” shorten group 1 by one character, immediately retry the remaining suffix, and hit the same '!' mismatch again.",
    }
  }
  return {
    eyebrow: "READINGS LEDGER",
    title: "Plain-English Glosses & Bracketed Trees",
    lookingAt:
      "Every row is one distinct valid parse tree produced for your input, summarized as a human-readable gloss. Clicking any row selects that tree on the left and updates the highlighted parser code below. Turning on “Show brackets” reveals the exact S-expression parse tree under each gloss.",
    forkscript:
      "ForkScript's Parse handler collects the return value of every surviving k.resume branch into a single results array — dead ends that call Parse.fail() contribute nothing and leave zero partial trees behind.",
    tryThis:
      "Click “Show brackets” to inspect the formal nested phrase structure under each gloss, then click different rows to watch the tree and active choose() line update in lockstep.",
  }
}

const editorEntry = (specimen: SpecimenId): ExplainEntry => {
  switch (specimen) {
    case "telescope":
    case "timeflies":
      return {
        eyebrow: "LIVE LEXICON EDITOR",
        title: "Add Words or Multi-Tag Ambiguities Live",
        lookingAt:
          "Each line maps a lowercase word to one or more part-of-speech tags separated by `|` (for example `watch: Noun | Verb`). Status at the top right tells you whether you are on the Default preset, have an unrun edit, or are running your own lexicon.",
        forkscript:
          "When you click “Run grammar”, the parser re-runs your sentence with the edited lexicon. Any word given two or more tags causes tagWord() to call Parse.choose(), automatically forking the parser on every tag combination.",
        tryThis:
          specimen === "telescope"
            ? "Add `watch: Noun | Verb` and `flies: Noun | Verb`, click “Run grammar”, then parse “watch flies” to see tagWord() light up in the code below."
            : "Remove one tag from `flies: Verb | Noun` (change it to `flies: Verb`) and click “Run grammar” to watch the competing noun readings disappear.",
      }
    case "precedence":
      return {
        eyebrow: "LIVE BNF GRAMMAR EDITOR",
        title: "Edit Productions & Test Left Recursion Live",
        lookingAt:
          "Write one nonterminal rule per line using `Rule -> Alt 1 | Alt 2`. The first rule is the start symbol; unknown uppercase names are nonterminals and lowercase tokens or symbols (`+`, `*`, `num`) match terminals.",
        forkscript:
          "Your BNF text is parsed into productions and executed directly by deriveRule() and deriveSequence() using Parse.choose() for alternatives and token splits. Left-recursive rules like `E -> E + T` work safely because repeated (rule, span) visits fail cleanly via memoized active-span checks.",
        tryThis:
          "Edit the ambiguous grammar to add subtraction (`| E - E`), click “Run grammar”, and parse `10 - 3 - 2` to see left vs. right associativity produce two different answers.",
      }
    case "redos":
      return {
        eyebrow: "LIVE REGEX EDITOR",
        title: "Test Any Backtracking Pattern Live",
        lookingAt:
          "Enter a regular expression supporting literals, `.`, `( )`, `|`, `*`, `+`, `?`, and `$` (anchored from the start of the subject string). Clicking “Run grammar” immediately re-runs the flame-strip, step trace, and scaling chart against your pattern.",
        forkscript:
          "Your regex compiles into a small AST walked by the ForkScript matcher below: every `*`, `+`, `?`, and `|` turns into a Parse.choose() fork, and every character mismatch calls Parse.fail() to backtrack.",
        tryThis:
          "Try `(a*)*$` or `(a+){1}` alternatives like `(a|a)+$` and click “Run grammar” to compare its flame-strip and scaling curve against `/a+$/`.",
      }
  }
}

const codeEntry = (specimen: SpecimenId): ExplainEntry =>
  specimen === "redos"
    ? {
        eyebrow: "FORKSCRIPT MATCHER CODE",
        title: "Imperative Quantifiers with Multi-Shot Forks",
        lookingAt:
          "This excerpt is cut directly from the live regex matcher running your pattern. The cobalt-highlighted line marks `Parse.choose(2, …)` inside `quantify()` whenever your pattern actually executed a quantifier fork.",
        forkscript:
          "Because `Parse` is registered via `Fx.define`, `quantify()` is written as ordinary straight-line code with a mutable cursor `pos` — no explicit backtracking stack or manual state snapshots. ForkScript's handler resumes `k(0)` (greedy) and `k(1)` (give back) in isolated copy-on-write worlds.",
        tryThis:
          "Click “Handler & parsers →” to inspect the full `Fx.define` declaration, the multi-shot `k.resume` handler, and the live proof counters for this run.",
      }
    : {
        eyebrow: "FORKSCRIPT PARSER CODE",
        title: "One Recursive-Descent Parser, Every Valid Tree",
        lookingAt:
          "This excerpt is cut directly from the live parser producing the tree on the left. Every `choose(...)` line is tinted, and the bright cobalt active bar highlights the exact fork responsible for making the currently selected reading diverge from its siblings.",
        forkscript:
          "With `Parse` registered via `Fx.define`, `parseNounPhrase`, `parseVerbPhrase`, `tagWord`, and `deriveRule` mutate a single local cursor `pos` and call `Parse.choose()` at ambiguous points. Multi-shot `k.resume` explores every branch in its own copy-on-write heap, while `Parse.fail()` unwinds dead ends without throwing.",
        tryThis:
          "Click ‹ and › to switch readings on the left and watch the active cobalt line jump between `choose()` sites — or click “Handler & parsers →” to read the full handler.",
      }

/**
 * Positions the open inline explainer popover cleanly next to its `[data-explain-trigger]` button, clamping inside
 * the viewport on both desktop and narrow mobile screens with zero clipping, and dismisses on `Escape`.
 */
export const PositionExplainPopover = Mount.makeStream(
  "PositionExplainPopover",
  { args: { topic: ExplainTopic } },
  (popover: HTMLElement, { topic }) =>
    Stream.callback<"escape">(
      Effect.fnUntraced(function* (queue) {
        const doc = popover.ownerDocument
        const win = doc.defaultView
        const place = () => {
          const vw = win?.innerWidth ?? 1280
          const vh = win?.innerHeight ?? 800
          const margin = vw <= 640 ? 10 : 12
          const gap = 10
          const trigger = doc.querySelector<HTMLElement>(`[data-explain-trigger="${topic}"]`)

          popover.style.maxHeight = `${Math.max(220, vh - margin * 2)}px`
          const rect = popover.getBoundingClientRect()
          const width = Math.min(rect.width || 396, vw - margin * 2)
          const height = Math.min(rect.height || 300, vh - margin * 2)

          if (trigger === null) {
            popover.style.left = `${Math.round(Math.max(margin, (vw - width) / 2))}px`
            popover.style.top = `${Math.round(Math.max(margin, (vh - height) / 2))}px`
            popover.setAttribute("data-placement", "center")
            return
          }

          const t = trigger.getBoundingClientRect()
          const spaceBelow = vh - t.bottom - margin
          const spaceAbove = t.top - margin
          let placement: "bottom" | "top" = "bottom"
          let top: number
          if (spaceBelow >= height + gap || spaceBelow >= spaceAbove) {
            placement = "bottom"
            top = Math.min(vh - margin - height, t.bottom + gap)
          } else {
            placement = "top"
            top = Math.max(margin, t.top - gap - height)
          }
          top = Math.max(margin, Math.min(vh - margin - height, top))

          const preferRight = t.left + t.width / 2 > vw * 0.55
          const rawLeft = preferRight ? t.right - width + 10 : t.left - 10
          const left = Math.max(margin, Math.min(vw - margin - width, rawLeft))
          const arrowX = Math.max(16, Math.min(width - 16, t.left + t.width / 2 - left))

          popover.style.left = `${Math.round(left)}px`
          popover.style.top = `${Math.round(top)}px`
          popover.style.setProperty("--arrow-x", `${Math.round(arrowX)}px`)
          popover.setAttribute("data-placement", placement)
        }

        const onKeyDown = (event: KeyboardEvent) => {
          if (event.key === "Escape") {
            event.preventDefault()
            Queue.offerUnsafe(queue, "escape")
          }
        }

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            place()
            if (win !== null) {
              win.requestAnimationFrame(place)
              win.addEventListener("resize", place, { passive: true })
              win.addEventListener("scroll", place, { passive: true, capture: true })
              win.addEventListener("keydown", onKeyDown)
            }
          }),
          () =>
            Effect.sync(() => {
              if (win !== null) {
                win.removeEventListener("resize", place)
                win.removeEventListener("scroll", place, true)
                win.removeEventListener("keydown", onKeyDown)
              }
            })
        )
      })
    )
)

/** Dismisses global `? Explain` guide mode on `Escape` when no inline popover is open on top of it. */
export const ExplainEscape = Mount.makeStream("ExplainEscape", {}, (node: HTMLElement) =>
  Stream.callback<"escape">(
    Effect.fnUntraced(function* (queue) {
      const win = node.ownerDocument.defaultView
      if (win === null) return
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          event.preventDefault()
          Queue.offerUnsafe(queue, "escape")
        }
      }
      yield* Effect.acquireRelease(
        Effect.sync(() => win.addEventListener("keydown", onKeyDown)),
        () => Effect.sync(() => win.removeEventListener("keydown", onKeyDown))
      )
    })
  )
)

/** Subtle, high-contrast `?` button anchored on each major pane and concept. */
export const ExplainButton = (
  h: H,
  options: {
    readonly topic: ExplainTopic
    readonly label: string
    readonly active: boolean
    readonly compact?: boolean
  }
) =>
  h.button
    .class("explain-btn", options.active && "is-open", options.compact && "is-compact")
    .attrs({
      type: "button",
      "data-explain-trigger": options.topic,
      "aria-label": options.label,
      "aria-expanded": options.active ? "true" : "false",
      "aria-haspopup": "dialog",
      title: options.label,
    })
    .on("click", AppMessage.ToggledExplainTopic({ topic: options.topic }))
    .children("?")

/** Docked, non-overlapping callout card illuminated inside a region when global `? Explain` is ON. */
export const XrayCallout = (h: H, copy: XrayCopy) =>
  h.aside
    .class("xray-card")
    .attrs({
      "data-xray": copy.topic,
      role: "note",
    })
    .children(
      h.div.class("xray-head").children(
        h.span.class("xray-num").attr("aria-hidden", "true").children(copy.num),
        h.strong.class("xray-title").children(copy.title),
        h.button
          .class("xray-more")
          .attrs({
            type: "button",
            "data-xray-detail": copy.topic,
            "aria-label": `Deep dive: ${copy.title}`,
          })
          .on("click", AppMessage.ToggledExplainTopic({ topic: copy.topic }))
          .children("Details →")
      ),
      h.p.class("xray-body").children(copy.body)
    )

/** Compact orientation banner shown directly beneath the masthead while global `? Explain` guide mode is active. */
export const ExplainGuideBar = (h: H, hasPopover: boolean) => {
  const bar = h.section
    .class("explain-guide")
    .attrs({ id: "explain-guide", "aria-label": "Screen guide" })
    .children(
      h.div
        .class("explain-guide-lead")
        .children(
          h.span.class("explain-guide-badge").children("GUIDE"),
          h.span
            .class("explain-guide-text")
            .children(
              "Four key regions are highlighted below. Click any Details → link or ? button for a full breakdown, or press Esc to close."
            )
        ),
      h.button
        .class("btn", "explain-guide-close")
        .attrs({ id: "close-explain-guide", type: "button" })
        .on("click", AppMessage.ToggledExplainGuide())
        .children("Done (Esc)")
    )
  return hasPopover ? bar : bar.onMount(ExplainEscape().pipe(Mount.map(() => AppMessage.ClosedExplain())))
}

/** Renders inline backtick-delimited code spans as crisp monospace tokens so no literal backticks ever appear. */
const renderRichText = (h: H, text: string) =>
  text
    .split(/(`[^`]+`)/g)
    .map((part, index) =>
      part.startsWith("`") && part.endsWith("`")
        ? h.code.class("explain-inline-code").key(`c${index}`).children(part.slice(1, -1))
        : part
    )

/** Anchored, viewport-clamped explainer popover opened by any inline `?` button or X-ray `Details →` button. */
export const ExplainPopover = (h: H, topic: ExplainTopic, ctx: ExplainContext) => {
  const entry = explainEntryFor(topic, ctx)
  return h.div.class("explain-layer").children(
    h.div
      .class("explain-backdrop")
      .attrs({ id: "explain-backdrop", "aria-hidden": "true" })
      .on("click", AppMessage.ClosedExplain()),
    h.div
      .class("explain-popover")
      .key(topic)
      .attrs({
        id: "explain-popover",
        role: "dialog",
        "aria-modal": "false",
        "aria-labelledby": "explain-popover-title",
        "data-explain-topic": topic,
      })
      .onMount(PositionExplainPopover({ topic }).pipe(Mount.map(() => AppMessage.ClosedExplain())))
      .children(
        h.div
          .class("explain-pop-head")
          .children(
            h.div
              .class("explain-pop-titles")
              .children(
                h.p.class("explain-pop-eyebrow").children(entry.eyebrow),
                h.h3.class("explain-pop-title").attr("id", "explain-popover-title").children(entry.title)
              ),
            h.button
              .class("explain-pop-close")
              .attrs({ id: "close-explain-popover", type: "button", "aria-label": "Close explanation" })
              .on("click", AppMessage.ClosedExplain())
              .children("×")
          ),
        h.div
          .class("explain-pop-body")
          .children(
            h.div
              .class("explain-pop-section")
              .children(
                h.h4.class("explain-pop-label").children("WHAT YOU'RE LOOKING AT"),
                h.p.class("explain-pop-text").children(renderRichText(h, entry.lookingAt))
              ),
            h.div
              .class("explain-pop-section")
              .children(
                h.h4.class("explain-pop-label").children("WHAT FORKSCRIPT IS DOING HERE"),
                h.p.class("explain-pop-text").children(renderRichText(h, entry.forkscript))
              ),
            h.div
              .class("explain-pop-section", "is-try")
              .children(
                h.h4.class("explain-pop-label").children("TRY THIS"),
                h.p.class("explain-pop-text").children(renderRichText(h, entry.tryThis))
              )
          )
      )
  )
}
