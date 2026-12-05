import { Command, Component, Head, Mount, Router, UiStruct } from "@effect/ui"
import { Dialog, Tabs, ToggleGroup } from "@effect/ui-kit"
import { Html, HtmlHead } from "@effect/ui/html"
import { Cause, Effect, Option, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"

/**
 * forkparse: an atlas of ambiguous grammars and catastrophic backtracking, laid out as a Swiss specimen poster.
 *
 * Four specimens (PP attachment, lexical ambiguity, operator precedence and the dangling else, ReDoS), each parsed by
 * one plain recursive-descent parser on the ForkScript VM, where every `choose()` forks the parser's continuation and
 * every `fail()` aborts it. The route's search holds the specimen and the companion plate (the readings or the live
 * grammar), so a link or a reload shows the same page. The engine itself, with the run's proof counters, is one
 * click away in the masthead's How it works dialog.
 *
 * Every run is the `Parses` query, keyed by the specimen's text: the server renders the first one, the client adopts
 * it, and each change the user makes is a new key, run in a Web Worker, with the last result kept on screen (marked
 * waiting) until it lands.
 *
 * The Live Grammar plate holds one editor per specimen, kept alive, so an edit survives tab switches.
 */
import { FlameStrip, markOverflow, RewindTrace, ScalingChart, StepInspector } from "#components/Backtracking"
import { CodeBlock, fullEngine, MatcherCode, ReadingCode, readingForks, RunProof } from "#components/EngineCode"
import {
  ExplainButton,
  type ExplainContext,
  ExplainGuideBar,
  ExplainPopover,
  explainTriggerLabel,
  XrayCallout,
  xrayCopyFor,
} from "#components/Explain"
import { LiveGrammarEditor } from "#components/LiveGrammarEditor"
import { count, formatValue, type H, ordinal, plural } from "#components/Plate"
import { compareArcs, compareNote, layoutTree, minWidthOf, sharedKeys, SyntaxTree } from "#components/SyntaxTree"
import {
  DefaultMaxBranches,
  type ParseFailed,
  type ParseReport,
  type ParseRequest,
  type ParseRun,
  posTone,
  type Reading,
  SpecimenId as SpecimenIdSchema,
  type SpecimenId,
  specimenIds,
  type Telemetry,
} from "#domain/Parse"
import {
  bundledEditable,
  editableOf,
  evilPattern,
  GrammarVariant,
  grammarVariants,
  initialStates,
  lengthOf,
  linearPattern,
  RegexPreset,
  regexPresets,
  requestOf as specimenRequest,
  specimenMeta,
  SpecimenStates,
  subjectLengths,
  subjectOf,
  telescopePhrases,
  telescopeSentence,
  timefliesPresets,
  variantOf,
} from "#domain/Specimens"
import { Parses } from "#queries/ParseRun"

import { AppMessage, ExplainTopic } from "./AppMessage.ts"
import { AppRoute, Plate } from "./routes.ts"
import { forkparseSnapshotOf } from "./webmcp/forkparse-snapshot.ts"
import { ForkparseWebMcp } from "./webmcp/forkparse-webmcp.ts"

export const AppProps = Schema.Struct({ route: AppRoute })
export type AppProps = typeof AppProps.Type

/** What each specimen's input bar holds while the user types: a sentence, an expression or a subject string. */
export const Drafts = Schema.Struct({
  telescope: Schema.String,
  timeflies: Schema.String,
  precedence: Schema.String,
  redos: Schema.String,
})
export type Drafts = typeof Drafts.Type

const BuiltinGrammarVariant = Schema.Literals(["ambiguous", "fixed", "dangling", "danglingFixed"])

export const AppModel = Schema.Struct({
  route: AppRoute,
  /** What each specimen parses. */
  states: SpecimenStates,
  /** The built-in precedence grammar Reset returns to after custom edits. */
  precedenceBase: BuiltinGrammarVariant,
  /** Incremented whenever a precedence preset is chosen so a custom editor draft resets to the chosen preset. */
  precedenceEpoch: Schema.Int,
  /** The built-in regex preset Reset returns to after custom edits. */
  redosBase: RegexPreset,
  /** Incremented whenever a regex preset is chosen so a custom editor draft resets to the chosen preset. */
  redosEpoch: Schema.Int,
  lexiconEpoch: Schema.Int,
  drafts: Drafts,
  /** The reading the tree shows. */
  reading: Schema.Int,
  /** Whether the tree shows where the next reading attaches each moved phrase. */
  compare: Schema.Boolean,
  /** Whether the readings list shows each reading's bracketed tree under its gloss. */
  brackets: Schema.Boolean,
  /** The handler log frame the ReDoS scrubber shows; negative until the user picks one (the first `k.abort()`). */
  step: Schema.Int,
  engineOpen: Schema.Boolean,
  /** Whether the global `? Explain` visual guide is illuminated across the active plate. */
  explainOpen: Schema.Boolean,
  /** Which inline `?` explainer popover is currently open, or `null` when none is open. */
  explainTopic: Schema.NullOr(ExplainTopic),
})
export type AppModel = typeof AppModel.Type

/** The query results, as `h.queries` and `$.queries` show them. */
export interface AppQueries {
  readonly parses: AsyncResult.AsyncResult<ParseRun, ParseFailed>
}

const defaultSearch = { specimen: "telescope", plate: "readings" } as const satisfies {
  specimen: SpecimenId
  plate: Plate
}

export const searchOf = (route: AppRoute) => (route._tag === "Atlas" ? route.search : defaultSearch)

const specimenOf = (model: AppModel): SpecimenId => searchOf(model.route).specimen

/** The input bar's committed text for `specimen`. */
export const committedDraft = (specimen: SpecimenId, states: SpecimenStates): string => {
  switch (specimen) {
    case "telescope":
      return states.telescope.sentence
    case "timeflies":
      return states.timeflies.sentence
    case "precedence":
      return states.precedence.input
    case "redos":
      return states.redos.input
  }
}

export const draftsOf = (states: SpecimenStates): Drafts => ({
  telescope: states.telescope.sentence,
  timeflies: states.timeflies.sentence,
  precedence: states.precedence.input,
  redos: states.redos.input,
})

/** The run a page shows: its request, or `undefined` on a page that isn't the atlas. */
export const requestOf = (model: AppModel): ParseRequest | undefined =>
  model.route._tag === "NotFound" ? undefined : specimenRequest(model.route.search.specimen, model.states)

/** What the page shows: the latest run (or the last good one), the failure of the latest, and whether one is coming. */
export interface Shown {
  readonly run: ParseRun | null
  readonly failure: { readonly message: string; readonly line: number | null } | null
  readonly waiting: boolean
}

/** What the page shows for `specimen`: a run kept from another specimen is never drawn under this one. */
export const shownOf = (queries: AppQueries, specimen: SpecimenId): Shown => {
  const result = queries.parses
  const own = (run: ParseRun | null) => (run !== null && run.specimen === specimen ? run : null)
  if (AsyncResult.isSuccess(result)) {
    const run = own(result.value)
    return { run, failure: null, waiting: result.waiting || run === null }
  }
  if (AsyncResult.isFailure(result)) {
    const failure = Option.match(Cause.findErrorOption(result.cause), {
      onNone: () => ({ message: "The engine stopped unexpectedly. Try again, or reset the grammar.", line: null }),
      onSome: (error) => ({ message: error.message, line: error.line }),
    })
    return {
      run: own(Option.match(result.previousSuccess, { onNone: () => null, onSome: (success) => success.value })),
      failure,
      waiting: result.waiting,
    }
  }
  return { run: null, failure: null, waiting: true }
}

/**
 * The run status the telemetry shows: a pending run outranks a failure, which outranks a settled run. A run the
 * branch cap or the depth limit cut short never claims to have settled.
 */
export const statusOf = (shown: Shown): "RUNNING" | "FAILED" | "CAPPED" | "DEPTH LIMIT" | "SETTLED" =>
  shown.waiting
    ? "RUNNING"
    : shown.failure !== null
      ? "FAILED"
      : shown.run?.report.telemetry.capped === true
        ? "CAPPED"
        : shown.run?.report.telemetry.depthCapped === true
          ? "DEPTH LIMIT"
          : "SETTLED"

/** The preset a pattern is, or `null` for an edited one. */
export const presetOf = (pattern: string): RegexPreset | null =>
  regexPresets.find((preset) => preset.pattern === pattern)?.value ?? null

const isSpecimen = Schema.is(SpecimenIdSchema)
const isVariant = Schema.is(GrammarVariant)
const isPreset = Schema.is(RegexPreset)

const firstOf = (values: ReadonlyArray<string>): string | undefined => values[0]

const MAX_DRAFT = 120

/** The scrubber's step before the user moves it: the inspector lands on the run's first `k.abort()`. */
export const AutoStep = -1

const AppDef = Html.component({
  name: "App",
  props: AppProps,
  model: AppModel,
  message: AppMessage,
  queries: {
    parses: { query: Parses, args: ({ model }) => requestOf(model) },
  },
  // After Back no dialog or explainer is open, no half-typed input comes back, and the scrubber and comparison start over.
  restore: (model) =>
    UiStruct.evolve(model, {
      engineOpen: false,
      explainOpen: false,
      explainTopic: null,
      drafts: draftsOf(model.states),
      compare: false,
      step: AutoStep,
    }),
})

const anyUpdate = AppDef.update(($) => $.model)
type Up = Parameters<typeof anyUpdate>[0]

const patchSearch = (route: AppRoute, patch: { readonly specimen?: SpecimenId; readonly plate?: Plate }) =>
  route._tag === "Atlas" ? [Router.patchSearch(AppRoute, route, patch, { history: "push" }).pipe(Command.asNoop)] : []

/** Changes what a specimen parses: a new run, so the tree starts at its first reading and the scrubber at its first abort. */
const changeStates = ($: Up, states: (states: SpecimenStates) => SpecimenStates) => {
  const next = states($.model.states)
  return $.evolve({
    states: () => next,
    drafts: () => draftsOf(next),
    reading: 0,
    step: AutoStep,
    compare: false,
    explainTopic: null,
  })
}

/** The readings the shown run has, for the reading controls. */
const readingCount = ($: Up): number => shownOf($.queries, specimenOf($.model)).run?.report.readings.length ?? 0

const englishSentence = ($: Up, specimen: "telescope" | "timeflies", sentence: string) =>
  changeStates(
    $,
    UiStruct.evolve(
      specimen === "telescope"
        ? { telescope: UiStruct.evolve({ sentence: () => sentence }) }
        : { timeflies: UiStruct.evolve({ sentence: () => sentence }) }
    )
  )

const runEditorSource = ($: Up, source: string) => {
  const specimen = specimenOf($.model)
  switch (specimen) {
    case "telescope":
      return changeStates($, UiStruct.evolve({ telescope: UiStruct.evolve({ lexicon: () => source }) }))
    case "timeflies":
      return changeStates($, UiStruct.evolve({ timeflies: UiStruct.evolve({ lexicon: () => source }) }))
    case "precedence": {
      const bundled = grammarVariants.find((variant) => variant.grammar === source)?.value
      const next = changeStates(
        $,
        UiStruct.evolve({
          precedence: UiStruct.evolve({ grammar: () => source, variant: () => bundled ?? "custom" }),
        })
      )
      return bundled === undefined ? next : next.evolve({ precedenceBase: bundled })
    }
    case "redos": {
      // Verbatim, spaces included: only the editor's trailing line breaks go.
      const pattern = source.replace(/[\r\n]+$/, "")
      const matched = presetOf(pattern)
      const next = changeStates($, UiStruct.evolve({ redos: UiStruct.evolve({ pattern: () => pattern }) }))
      return matched === null ? next : next.evolve({ redosBase: matched })
    }
  }
}

const wordCount = (text: string) => text.split(/\s+/).filter((word) => word !== "").length

// ---------------------------------------------------------------------------
// View: the masthead
// ---------------------------------------------------------------------------

const specimenTabs = specimenIds.map((value) => ({ value }))

/** How many trees the readings pane lists; the count above it is every parse the search found. */
const READING_LIMIT = 64

const EngineDialog = (h: H, open: boolean, run: ParseRun | null) =>
  Dialog(h, {
    key: "engine",
    props: { open, modal: true },
    onEmit: {
      RequestedOpen: () => AppMessage.RequestedOpenEngineDialog(),
      RequestedClose: () => AppMessage.RequestedCloseEngineDialog(),
      Settled: () => undefined,
    },
    view: (dialog) =>
      h.div.class("dialog-host").children(
        dialog
          .trigger(h.button.class("btn", "btn-quiet").attrs({ id: "inspect-engine", type: "button" }))
          .children("How it works"),
        dialog.portal(h.div.class("dialog-portal"))?.children(
          dialog.backdrop(h.div.class("dialog-backdrop")),
          dialog.viewport(h.div.class("dialog-viewport")).children(
            dialog.popup(h.div.class("dialog-popup")).children(
              h.div
                .class("dialog-head")
                .children(
                  dialog.title(h.h2.class("dialog-title")).children("How ForkParse works"),
                  dialog.close(h.button.class("btn").attr("id", "close-engine")).children("Close")
                ),
              h.div.class("dialog-body").children(
                dialog
                  .description(h.p.class("dialog-desc"))
                  .children(
                    "Plates 01–03 run recursive-descent parsers and Plate 04 runs a backtracking regex matcher, all ",
                    "written in ForkScript. When a rule or quantifier branches, it calls ",
                    h.code.class("tok-fork").children("Parse.choose()"),
                    ", and the handler below resumes the rest of the run once per option with its own cursor and ",
                    "branch state. When a path fails to match, ",
                    h.code.class("tok-abort").children("Parse.fail()"),
                    ` unwinds only that branch. Searches stop at the ${count(DefaultMaxBranches)}-path cap, the `,
                    `readings pane lists up to ${READING_LIMIT} trees, and regex matching stops at the first match.`
                  ),
                h.h3.class("micro", "dialog-sub").children("This run"),
                RunProof(h, run),
                h.p
                  .class("dialog-note")
                  .children(
                    "“Cleanups run” counts every branch's finally block (dead ends included). “Errors caught” stays at 0: ",
                    "a pruned branch is unwound, never thrown."
                  ),
                h.nav
                  .class("dialog-jumps")
                  .attr("aria-label", "Jump to")
                  .children(
                    h.span.class("dialog-jumps-label").attr("aria-hidden", "true").children("Jump to:"),
                    fullEngine().map((code, index) =>
                      h.a
                        .class("dialog-jump")
                        .key(code.title)
                        .attr("href", `#engine-${index}`)
                        .children(`${String(index + 1).padStart(2, "0")} · ${code.title}`)
                    )
                  ),
                h.div
                  .class("dialog-code")
                  .children(fullEngine().map((code, index) => CodeBlock(h, code, index, `engine-${index}`)))
              )
            )
          )
        )
      ),
  })

// ---------------------------------------------------------------------------
// View: the specimen plates
// ---------------------------------------------------------------------------

interface PlateView {
  readonly model: AppModel
  readonly specimen: SpecimenId
  readonly shown: Shown
  readonly report: ParseReport | null
}

const explainContextOf = (model: AppModel): ExplainContext => {
  const { plate, specimen } = searchOf(model.route)
  return { specimen, plateTab: tabOf(plate) }
}

const inlineExplain = (model: AppModel, topic: ExplainTopic) => {
  const ctx = explainContextOf(model)
  return {
    topic,
    label: explainTriggerLabel(topic, ctx),
    active: model.explainTopic === topic,
  } as const
}

const PlateHead = (h: H, model: AppModel, specimen: SpecimenId) =>
  h.header
    .class("plate-head")
    .children(
      h.div
        .class("plate-head-row")
        .children(
          h.p
            .class("micro")
            .children(`${specimenMeta[specimen].plate} · ${specimenMeta[specimen].title.toUpperCase()}`),
          ExplainButton(h, { ...inlineExplain(model, "specimen"), compact: true })
        ),
      h.p.class("plate-kicker").children(specimenMeta[specimen].kicker)
    )

/** Sentences and expressions are words and tokens: their spacing is normalized before they run. */
const normalized = (text: string) => text.trim().replace(/\s+/g, " ")

/**
 * Whether a draft would run something new: a ReDoS subject runs as typed (its spaces are characters), a sentence or
 * an expression once normalized and non-empty. Either way it must differ from what already ran.
 */
export const canSubmit = (specimen: SpecimenId, draft: string, committed: string): boolean =>
  specimen === "redos" ? draft !== committed : normalized(draft) !== "" && normalized(draft) !== committed

/**
 * The input bar: a sentence, an expression or a subject, committed on Enter or the button. The button is a muted
 * outline, disabled, until the draft would run something new (`canSubmit`); then it is solid ink.
 */
const InputBar = (
  h: H,
  options: {
    readonly id: string
    readonly label: string
    readonly specimen: SpecimenId
    readonly draft: string
    readonly committed: string
    readonly button: string
  }
) => {
  const ready = canSubmit(options.specimen, options.draft, options.committed)
  return h.form
    .class("input-bar")
    .attrs({ id: `${options.id}-form` })
    .on("submit", AppMessage.SubmittedDraft())
    .children(
      h.label.class("micro").attr("for", options.id).children(options.label),
      h.div.class("input-row").children(
        h.input
          .class("text-input")
          .attrs({
            id: options.id,
            type: "text",
            autocomplete: "off",
            spellcheck: "false",
            maxlength: String(MAX_DRAFT),
          })
          .value(options.draft)
          .on("input", ({ value }) => AppMessage.UpdatedDraft({ text: value })),
        h.button
          .class("btn", ready && "btn-ink")
          .attrs({ type: "submit", id: `${options.id}-submit` })
          .disabled(!ready)
          .children(options.button)
      )
    )
}

/**
 * The telescope's one sentence: large, editable in place, with a Parse button that stays a disabled outline until
 * the sentence is edited, then turns solid ink.
 */
const SentenceBar = (h: H, options: { readonly draft: string; readonly committed: string }) => {
  const edited = canSubmit("telescope", options.draft, options.committed)
  return h.form
    .class("sentence-bar", edited && "is-edited")
    .attrs({ id: "sentence-input-form" })
    .on("submit", AppMessage.SubmittedDraft())
    .children(
      h.label.class("visually-hidden").attr("for", "sentence-input").children("Sentence to parse"),
      h.input
        .class("sentence-input")
        .attrs({
          id: "sentence-input",
          type: "text",
          autocomplete: "off",
          spellcheck: "false",
          maxlength: String(MAX_DRAFT),
        })
        .value(options.draft)
        .on("input", ({ value }) => AppMessage.UpdatedDraft({ text: value })),
      h.button
        .class("btn", "sentence-submit", edited && "btn-ink", edited && "is-edited")
        .attrs({ type: "submit", id: "sentence-input-submit" })
        .disabled(!edited)
        .children("Parse")
    )
}

/** Every token, with the tag the shown reading gives it: color-coded by POS where readings disagree. */
const TokenStrip = (h: H, report: ParseReport, reading: Reading | null) => {
  const shifting = shiftingTokens(report)
  return h.ol
    .class("token-strip")
    .attrs({ id: "token-strip", "aria-label": "Tokens" })
    .children(
      report.tokens.map((token, index) => {
        const activeTag =
          reading !== null && reading.tags[index] !== undefined
            ? reading.tags[index]
            : token.tags.length > 0
              ? token.tags.join("|")
              : String(index)
        const shifted = shifting.has(index)
        const tone = shifted ? posTone(activeTag) : null
        const tokenAttrs =
          tone === null ? { "data-token": String(index) } : { "data-token": String(index), "data-pos": tone }

        return h.li
          .class("token", shifted && "is-shift", !token.known && "is-unknown")
          .key(`t${index}`)
          .attrs(tokenAttrs)
          .children(h.span.class("token-word").children(token.text), h.span.class("token-tag").children(activeTag))
      })
    )
}

/** Tokens whose tag differs between readings. */
export const shiftingTokens = (report: ParseReport): ReadonlySet<number> => {
  const out = new Set<number>()
  report.tokens.forEach((_, index) => {
    const tags = new Set(report.readings.map((reading) => reading.tags[index]))
    if (tags.size > 1) out.add(index)
  })
  return out
}

/** A run that found nothing, but only because the branch cap cut it short: never a definitive "no parse". */
const noneBeforeCap = (report: ParseReport) => report.telemetry.parses === 0 && report.telemetry.capped

/** Parses the depth limit may have cut: the count is a lower bound, never a verdict. */
const cutByDepth = (report: ParseReport) => !report.telemetry.capped && report.telemetry.depthCapped

/**
 * The parse count's numeral and words: `2` `valid parses`. A cut-short search says what cut it: a capped search that
 * found some parses is a lower bound (`363+` `parses (cap hit)`), never presented as all of them.
 */
export const parseCountOf = (report: ParseReport): { readonly value: string; readonly label: string } => {
  const parses = report.telemetry.parses
  if (noneBeforeCap(report)) return { value: "0", label: "parses before the cap" }
  if (report.telemetry.capped)
    return { value: `${count(parses)}+`, label: `${parses === 1 ? "parse" : "parses"} (cap hit)` }
  if (cutByDepth(report))
    return { value: count(parses), label: `${parses === 1 ? "parse" : "parses"} within the depth limit` }
  return { value: count(parses), label: parses === 1 ? "valid parse" : "valid parses" }
}

const ParseCount = (h: H, report: ParseReport) => {
  const { label, value } = parseCountOf(report)
  return h.p
    .class(
      "parse-count",
      report.readings.length === 0 && "is-none",
      (report.telemetry.capped || cutByDepth(report)) && "is-capped"
    )
    .attrs({ id: "parse-count", "aria-live": "polite" })
    .children(h.span.class("parse-num").children(value), " ", h.span.class("parse-label").children(label))
}

/** A BNF derivation nested past the interpreter's depth limit: parses through it are missing, and the page says so. */
const DepthBand = (h: H, report: ParseReport | null) =>
  report !== null &&
  report.telemetry.depthCapped &&
  h.p
    .class("failure-band", "is-note")
    .attr("id", "depth-band")
    .children(
      h.span.class("micro").children("DEPTH LIMIT"),
      " A derivation nested past the depth limit was cut, so parses through it are missing."
    )

const readingOf = (report: ParseReport | null, index: number): Reading | null => {
  if (report === null || report.readings.length === 0) return null
  return report.readings[Math.min(Math.max(0, index), report.readings.length - 1)] ?? null
}

/** The tree legend's words for what a matched leaf is: words of a sentence, tokens of an expression. */
const matchedKey = (specimen: SpecimenId) => (specimen === "precedence" ? "Matched tokens" : "Matched words")

/**
 * The tree and its reading bar: the parse count, the reading toolbar and (on Precedence) the readings' values, on one
 * rail like the English plates' count and toolbar.
 */
const TreeFigure = (h: H, view: PlateView, aside: ReturnType<typeof ValueStrip> = false) => {
  const report = view.report
  if (report === null) return PendingNote(h, view.shown)
  const index = Math.min(view.model.reading, Math.max(0, report.readings.length - 1))
  const reading = readingOf(report, index)
  if (reading === null) {
    return h.p
      .class("plate-empty", noneBeforeCap(report) && "is-capped")
      .attr("id", "no-parse")
      .children(
        noneBeforeCap(report)
          ? `None before the cap: ${count(report.telemetry.branches)} branches explored without a parse, then the cap stopped the search. It was stopped, not exhausted.`
          : report.telemetry.depthCapped
            ? "No reading within the depth limit: every branch hit a dead end or nested too deep."
            : "No valid parse: every branch hit a dead end. Try another sentence or grammar."
      )
  }
  const total = report.readings.length
  const next = total > 1 ? (report.readings[(index + 1) % total] ?? null) : null
  const tokens = report.tokens.map((token) => token.text)
  const english = view.specimen === "telescope" || view.specimen === "timeflies"
  const wide = minWidthOf(tokens) > 358
  // Compare draws a dashed arc only where the next reading moves a phrase onto a node this tree has; otherwise the key
  // says what does change: parts of speech, an attachment onto a clause this tree lacks, or both.
  const compare = english && view.model.compare ? next : null
  const compact = view.specimen === "timeflies"
  const moved = compare !== null && compareArcs(layoutTree(reading.tree, tokens, compact), reading, compare).length > 0
  // The parse count sits beside the reading toolbar it counts.
  const nav = h.div
    .class("reading-nav")
    .attrs({ role: "toolbar", "aria-label": "Readings" })
    .children(
      h.button
        .class("btn", "btn-square")
        .attrs({ id: "prev-reading", type: "button", "aria-label": "Previous reading" })
        .disabled(total < 2)
        .on("click", AppMessage.ClickedPreviousReading())
        .children("‹"),
      h.p
        .class("reading-index")
        .attrs({ id: "reading-index", "aria-label": `Reading ${index + 1} of ${total}` })
        .children(`${index + 1} / ${total}`),
      h.button
        .class("btn", "btn-square")
        .attrs({ id: "next-reading", type: "button", "aria-label": "Next reading" })
        .disabled(total < 2)
        .on("click", AppMessage.ClickedNextReading())
        .children("›"),
      english &&
        h.button
          .class("btn", "btn-compare", view.model.compare && "is-on")
          .attrs({
            id: "compare-readings",
            type: "button",
            "aria-pressed": view.model.compare ? "true" : "false",
            title: "Show where the next reading attaches each phrase",
          })
          .disabled(total < 2)
          .on("click", AppMessage.ClickedCompareReadings())
          .children("Compare")
    )
  return h.figure.class("tree-figure").children(
    h.div.class("reading-bar").children(ParseCount(h, report), nav, aside),
    h.p
      .class("gloss")
      .attrs({ id: "gloss", "aria-live": "polite" })
      .children(
        h.span.class("gloss-index").children(ordinal(index)),
        // Whitespace between grid items isn't drawn; it keeps "01 The man…" one phrase for a screen reader.
        " ",
        h.span.class("gloss-text").children(reading.gloss)
      ),
    h.div.class("tree-scroll", wide && "is-wide").children(
      SyntaxTree(h, {
        reading,
        tokens,
        shared: sharedKeys(report.readings),
        compare,
        rootNote: reading.value === null ? null : `⇒ ${formatValue(reading.value)}`,
        title: `Parse tree ${index + 1} of ${total}: ${reading.bracket}`,
        compact,
      })
    ),
    h.figcaption.class("tree-key").children(
      wide && h.span.class("scroll-hint").attr("aria-hidden", "true").children("scroll →"),
      h.span.class("key key-divergent").children("Differs from other readings"),
      h.span.class("key key-leaf").children(matchedKey(view.specimen)),
      compare !== null &&
        (moved
          ? h.span.class("key key-arc").children("dashed: where the next reading attaches it")
          : h.span
              .class("compare-note")
              .attr("id", "compare-note")
              .children(compareNote(reading, compare, ((index + 1) % total) + 1))),
      h.span
        .class("tree-key-explain")
        .children(ExplainButton(h, { ...inlineExplain(view.model, "visual"), compact: true }))
    )
  )
}

const PendingNote = (h: H, shown: Shown) =>
  // When a failure has settled, `FailureBand` already reports the diagnostic once above; omit a duplicate banner.
  shown.failure !== null && !shown.waiting
    ? false
    : h.p.class("plate-empty").attr("id", "plate-pending").children("Parsing…")

const FailureBand = (h: H, shown: Shown) =>
  shown.failure !== null &&
  !shown.waiting &&
  h.p
    .class("failure-band")
    .attrs({ id: "failure-band", role: "alert" })
    .children(
      h.span.class("micro").children(shown.failure.line === null ? "DIAGNOSTIC" : `LINE ${shown.failure.line}`),
      " ",
      shown.failure.message
    )

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** A phrase as a whole run of words in a sentence: "in the park" is not in "in the parking lot". */
const phrasePattern = (phrase: string) => new RegExp(`(?:^| )${escapeRegExp(phrase)}(?=$| )`)

/** Whether `sentence` holds `phrase` as whole words. */
export const hasPhrase = (sentence: string, phrase: string): boolean => phrasePattern(phrase).test(sentence)

/** `sentence` without the whole-word `phrase` (and the space before it); unchanged when it isn't there. */
export const withoutPhrase = (sentence: string, phrase: string): string =>
  sentence.replace(phrasePattern(phrase), "").trim()

const TelescopePlate = (h: H, view: PlateView) => {
  const sentence = view.model.states.telescope.sentence
  const full = wordCount(sentence) > 15
  const xray = view.model.explainOpen ? xrayCopyFor(explainContextOf(view.model)) : null
  return h.div.class("plate-stack").children(
    xray !== null && XrayCallout(h, xray.specimen),
    SentenceBar(h, { draft: view.model.drafts.telescope, committed: sentence }),
    h.div.class("control-row").children(
      h.div
        .class("chip-row")
        .attrs({ role: "group", "aria-label": "Prepositional phrases: add or remove" })
        .children(
          telescopePhrases.map((phrase) => {
            const applied = hasPhrase(sentence, phrase)
            return h.button
              .class("chip", "chip-phrase", applied && "is-applied")
              .key(phrase)
              .attrs({
                type: "button",
                "data-phrase": phrase,
                "aria-pressed": applied ? "true" : "false",
                "aria-label": applied ? `Remove “${phrase}”` : `Add “${phrase}”`,
              })
              .disabled(applied ? withoutPhrase(sentence, phrase) === "" : full)
              .on("click", AppMessage.ClickedAppendPhrase({ phrase }))
              .children(applied ? `✓ ${phrase}` : `+ ${phrase}`)
          }),
          sentence !== telescopeSentence &&
            h.button
              .class("chip", "chip-quiet")
              .attrs({ type: "button", id: "reset-sentence" })
              .on("click", AppMessage.ClickedResetSentence())
              .children("Reset")
        )
    ),
    FailureBand(h, view.shown),
    xray !== null && XrayCallout(h, xray.visual),
    TreeFigure(h, view)
  )
}

/**
 * The POS matrix's caption: every reading, or, when the search found more parses than the matrix lists (or the cap cut
 * it short), how many of them it shows. When the depth limit pruned the search, the readings are never "every" one:
 * deeper trees were cut, so the caption says the limit shaped what it shows.
 */
export const matrixCaption = (report: ParseReport): string => {
  const { capped, depthCapped, parses } = report.telemetry
  const shown = report.readings.length
  const truncated = parses > shown || capped
  const of = truncated ? ` OF ${count(parses)}${capped ? "+" : ""}` : ""
  return depthCapped
    ? `SHOWING ${count(shown)}${of} ${shown === 1 && !truncated ? "READING" : "READINGS"} (DEPTH LIMIT) · SIDE BY SIDE`
    : truncated
      ? `SHOWING ${count(shown)}${of} READINGS · SIDE BY SIDE`
      : "EVERY READING · SIDE BY SIDE"
}

const PosMatrix = (h: H, model: AppModel, report: ParseReport, selected: number) => {
  const shifting = shiftingTokens(report)
  return h.div.class("matrix-scroll").children(
    h.table
      .class("pos-matrix")
      .attrs({ id: "pos-matrix" })
      .children(
        h.caption
          .class("matrix-caption")
          .children(
            h.div
              .class("matrix-caption-row")
              .children(
                h.span.class("micro").attr("id", "pos-matrix-caption").children(matrixCaption(report)),
                ExplainButton(h, { ...inlineExplain(model, "scaling"), compact: true })
              )
          ),
        h.thead.children(
          h.tr.children(
            h.th.attr("scope", "col").children("#"),
            report.tokens.map((token, index) => h.th.key(`h${index}`).attr("scope", "col").children(token.text))
          )
        ),
        h.tbody.children(
          report.readings.map((reading, row) =>
            h.tr
              .class(row === selected && "is-selected")
              .key(`r${row}`)
              .attrs({ "data-reading": String(row) })
              .children(
                h.th.attr("scope", "row").children(
                  h.button
                    .class("matrix-pick")
                    .attrs({
                      type: "button",
                      "aria-label": `Show reading ${row + 1}`,
                      "data-reading-pick": String(row),
                    })
                    .on("click", AppMessage.ClickedReading({ index: row }))
                    .children(ordinal(row))
                ),
                reading.tags.map((tag, index) => {
                  const shifted = shifting.has(index)
                  const tone = shifted ? posTone(tag) : null

                  return h.td
                    .class(shifted && "is-shift")
                    .key(`c${index}`)
                    .attrs(tone === null ? {} : { "data-pos": tone })
                    .children(
                      shifted && tone !== null ? h.span.class("pos-pill").attr("data-pos", tone).children(tag) : tag
                    )
                })
              )
          )
        )
      )
  )
}

const buffaloPreset = "buffalo buffalo buffalo buffalo buffalo buffalo buffalo buffalo"

const TimeFliesPlate = (h: H, view: PlateView) => {
  const report = view.report
  const sentence = view.model.states.timeflies.sentence
  const xray = view.model.explainOpen ? xrayCopyFor(explainContextOf(view.model)) : null
  return h.div.class("plate-stack", "is-compact").children(
    xray !== null && XrayCallout(h, xray.specimen),
    report !== null && TokenStrip(h, report, readingOf(report, view.model.reading)),
    h.div.class("control-row").children(
      h.div
        .class("chip-row", "preset-sentences")
        .attrs({ role: "group", "aria-label": "Preset sentences" })
        .children(
          timefliesPresets.map((preset) => {
            const isBuffalo = preset === buffaloPreset
            const pressed = preset === sentence ? ("true" as const) : ("false" as const)
            const chipAttrs = isBuffalo
              ? {
                  type: "button" as const,
                  "data-preset": preset,
                  "aria-pressed": pressed,
                  "aria-label": preset,
                  title: preset,
                }
              : {
                  type: "button" as const,
                  "data-preset": preset,
                  "aria-pressed": pressed,
                }

            return h.button
              .class("chip", preset === sentence && "is-on")
              .key(preset)
              .attrs(chipAttrs)
              .on("click", AppMessage.ClickedPresetSentence({ sentence: preset }))
              .children(isBuffalo ? ["buffalo ", h.span.class("chip-mult").children("×8")] : preset)
          })
        )
    ),
    FailureBand(h, view.shown),
    xray !== null && XrayCallout(h, xray.visual),
    TreeFigure(h, view),
    InputBar(h, {
      id: "sentence-input",
      label: "YOUR OWN SENTENCE",
      specimen: "timeflies",
      draft: view.model.drafts.timeflies,
      committed: view.model.states.timeflies.sentence,
      button: "Parse",
    }),
    report !== null &&
      report.readings.length > 0 &&
      PosMatrix(h, view.model, report, Math.min(view.model.reading, report.readings.length - 1))
  )
}

const variantItems = grammarVariants.map(({ value }) => ({ value }))

/** Each reading's value as a chip that shows it; a chip keeps its reading's own index, even when some have no value. */
const ValueStrip = (h: H, report: ParseReport | null, selected: number) => {
  const values =
    report?.readings.flatMap((reading, index) => (reading.value === null ? [] : [{ value: reading.value, index }])) ??
    []
  return (
    values.length > 0 &&
    h.p
      .class("value-strip")
      .attr("id", "value-strip")
      .children(
        h.span.class("micro").children("VALUES "),
        values.map(({ index, value }) =>
          h.button
            .class("value-chip", index === selected && "is-on")
            .key(`v${index}`)
            .attrs({
              type: "button",
              "data-value-reading": String(index),
              "aria-pressed": index === selected ? "true" : "false",
              "aria-label": `Show reading ${index + 1}, which evaluates to ${formatValue(value)}`,
            })
            .on("click", AppMessage.ClickedReading({ index }))
            .children(formatValue(value))
        )
      )
  )
}

const PrecedencePlate = (h: H, view: PlateView) => {
  const report = view.report
  const variant = view.model.states.precedence.variant
  const selected = report === null ? -1 : Math.min(view.model.reading, Math.max(0, report.readings.length - 1))
  const xray = view.model.explainOpen ? xrayCopyFor(explainContextOf(view.model)) : null
  return h.div.class("plate-stack").children(
    xray !== null && XrayCallout(h, xray.specimen),
    h.div.class("control-row").children(
      ToggleGroup(h, {
        key: "variant",
        props: { value: variant === "custom" ? [] : [variant], items: variantItems },
        onEmit: ({ value }) => AppMessage.ToggledGrammarVariant({ value }),
        view: (toggleGroup) =>
          toggleGroup
            .root(h.div.class("segmented").attrs({ id: "variant", "aria-label": "Grammar" }))
            .children(
              grammarVariants.map((item) =>
                toggleGroup
                  .item({ element: h.button.key(item.value).attr("data-variant", item.value), value: item.value })
                  .children(item.label)
              )
            ),
      }),
      variant === "custom" && h.span.class("badge", "badge-dirty").children("Your grammar")
    ),
    FailureBand(h, view.shown),
    DepthBand(h, report),
    xray !== null && XrayCallout(h, xray.visual),
    // With no reading there is no toolbar: the count still says what the search found.
    report !== null && report.readings.length === 0 && h.div.class("reading-bar").children(ParseCount(h, report)),
    TreeFigure(h, view, ValueStrip(h, report, selected)),
    InputBar(h, {
      id: "expression-input",
      label: "EXPRESSION",
      specimen: "precedence",
      draft: view.model.drafts.precedence,
      committed: view.model.states.precedence.input,
      button: "Parse",
    })
  )
}

/** ReDoS's subject string, run as typed. */
const SubjectBar = (h: H, view: PlateView) =>
  InputBar(h, {
    id: "subject-input",
    label: "SUBJECT STRING",
    specimen: "redos",
    draft: view.model.drafts.redos,
    committed: view.model.states.redos.input,
    button: "Match",
  })

const lengthItems = subjectLengths.map((n) => ({ value: String(n) }))
const presetItems = regexPresets.map(({ value }) => ({ value }))

/**
 * What the ReDoS plate's one action says: a known exponential preset is fixed by `a+$`; `a+$` itself is already
 * linear; a pattern the reader typed is only swapped for the linear preset, never claimed to be "fixed".
 */
export const fixRegexAction = (
  pattern: string
): { readonly label: string; readonly tone: "btn-sage" | "btn-load"; readonly disabled: boolean } =>
  pattern === linearPattern
    ? { label: "Linear: a+$", tone: "btn-sage", disabled: true }
    : presetOf(pattern) === null
      ? { label: "Load linear preset (a+$)", tone: "btn-load", disabled: false }
      : { label: "Fix Evil Regex → a+$", tone: "btn-sage", disabled: false }

const RedosPlate = (h: H, view: PlateView) => {
  const report = view.report
  const { input, pattern } = view.model.states.redos
  const n = lengthOf(input)
  const preset = presetOf(pattern)
  const fix = fixRegexAction(pattern)
  const regex = report?.regex ?? null
  const xray = view.model.explainOpen ? xrayCopyFor(explainContextOf(view.model)) : null
  return h.div.class("plate-stack").children(
    xray !== null && XrayCallout(h, xray.specimen),
    h.div.class("specimen-strip").children(
      h.div
        .class("strip-cell")
        .children(
          h.p.class("micro").children("PATTERN"),
          h.p.class("pattern").attr("id", "pattern-display").children(`/${pattern}/`)
        ),
      h.div.class("strip-cell").children(
        h.p.class("micro").children("SUBJECT"),
        h.p
          .class("subject")
          .attr("id", "subject-display")
          .children(input, h.span.class("subject-n").children(` n = ${n ?? input.length}`))
      ),
      h.button
        .class("btn", fix.tone)
        .attrs({ id: "fix-regex", type: "button" })
        .disabled(fix.disabled)
        .on("click", AppMessage.ClickedFixRegex())
        .children(fix.label)
    ),
    h.div.class("control-row").children(
      h.div.class("control-group").children(
        h.span.class("micro").attr("id", "length-label").children("LENGTH"),
        ToggleGroup(h, {
          key: "length",
          props: { value: n === null ? [] : [String(n)], items: lengthItems },
          onEmit: ({ value }) => AppMessage.ToggledSubjectLength({ value }),
          view: (toggleGroup) =>
            toggleGroup
              .root(h.div.class("segmented").attrs({ id: "subject-length", "aria-labelledby": "length-label" }))
              .children(
                subjectLengths.map((length) =>
                  toggleGroup
                    .item({
                      element: h.button.key(String(length)).attr("data-length", String(length)),
                      value: String(length),
                    })
                    .children(String(length))
                )
              ),
        })
      ),
      h.div.class("control-group").children(
        h.span.class("micro").attr("id", "preset-label").children("PRESET"),
        ToggleGroup(h, {
          key: "preset",
          props: { value: preset === null ? [] : [preset], items: presetItems },
          onEmit: ({ value }) => AppMessage.ToggledRegexPreset({ value }),
          view: (toggleGroup) =>
            toggleGroup
              .root(h.div.class("segmented").attrs({ id: "regex-preset", "aria-labelledby": "preset-label" }))
              .children(
                regexPresets.map((item) =>
                  toggleGroup
                    .item({ element: h.button.key(item.value).attr("data-preset", item.value), value: item.value })
                    .children(h.span.class("mono").children(item.pattern), ` ${item.label}`)
                )
              ),
        })
      )
    ),
    FailureBand(h, view.shown),
    regex === null || report === null
      ? [PendingNote(h, view.shown), SubjectBar(h, view)]
      : h.div.class("redos-figures").children(
          h.p
            .class(
              "verdict",
              regex.matched ? "is-match" : "is-miss",
              !regex.matched && report.telemetry.capped && "is-capped"
            )
            .attrs({ id: "verdict", role: "status" })
            .children(
              regex.matched
                ? `MATCH · first match ends at ${regex.matchEnd} after ${plural(report.telemetry.branches, "branch", "branches")}`
                : report.telemetry.capped
                  ? `No match found before the ${count(report.telemetry.maxBranches)}-path cap`
                  : `NO MATCH · ${plural(report.telemetry.branches, "branch", "branches")} explored, every one rewound`
            ),
          xray !== null && XrayCallout(h, xray.visual),
          FlameStrip(h, {
            regex,
            telemetry: report.telemetry,
            step: view.model.step,
            explain: inlineExplain(view.model, "visual"),
          }),
          SubjectBar(h, view),
          ScalingChart(h, {
            active: regex.active,
            linear: regex.linear,
            pattern: regex.pattern,
            cap: report.telemetry.maxBranches,
            n: lengthOf(regex.input),
            explain: inlineExplain(view.model, "scaling"),
          })
        )
  )
}

const PrimaryPlate = (h: H, view: PlateView) => {
  switch (view.specimen) {
    case "telescope":
      return TelescopePlate(h, view)
    case "timeflies":
      return TimeFliesPlate(h, view)
    case "precedence":
      return PrecedencePlate(h, view)
    case "redos":
      return RedosPlate(h, view)
  }
}

// ---------------------------------------------------------------------------
// View: the ledger column
// ---------------------------------------------------------------------------

/** One quiet line of what the run did: parses (or the match), forks, dead ends, and any cap that cut it short. */
const StatStrip = (h: H, specimen: SpecimenId, shown: Shown) => {
  const t: Telemetry | null = shown.run?.report.telemetry ?? null
  const status = statusOf(shown)
  const statusKey = status.toLowerCase().replace(" ", "-")
  const regex = shown.run?.report.regex ?? null
  const sep = (key: string) => h.span.class("stat-sep").key(key).attr("aria-hidden", "true").children("·")
  const stat = (key: string, value: number, one: string, many: string, tone: string | false) =>
    h.span
      .class("stat", tone)
      .key(key)
      .attr("data-stat", key)
      .children(h.strong.class("stat-value").children(count(value)), ` ${value === 1 ? one : many}`)
  const stats =
    t === null
      ? []
      : [
          specimen === "redos"
            ? h.span
                .class("stat", "stat-verdict", regex?.matched === true ? "tone-sage" : "tone-crimson")
                .key("verdict")
                .attr("data-stat", "verdict")
                .children(
                  regex === null
                    ? "Matching…"
                    : regex.matched
                      ? "Matched"
                      : t.capped
                        ? `No match before ${count(t.maxBranches)}-path cap`
                        : "No match"
                )
            : t.capped
              ? h.span
                  .class("stat")
                  .key("parses")
                  .attr("data-stat", "parses")
                  .children(
                    h.strong.class("stat-value").children(`${count(t.parses)}+`),
                    ` ${t.parses === 1 ? "parse" : "parses"} (cap hit)`
                  )
              : stat("parses", t.parses, "valid parse", "valid parses", false),
          sep("s1"),
          // One fork per choose() the parser reached; each fork resumes once per option it tries.
          stat("forks", t.forks, "fork", "forks", "tone-cobalt"),
          sep("s2"),
          stat("dead-ends", t.branches - t.parses, "dead end", "dead ends", "tone-crimson"),
          specimen !== "redos" && t.capped && sep("s3"),
          specimen !== "redos" &&
            t.capped &&
            h.span
              .class("stat", "stat-cap")
              .key("cap")
              .attr("data-stat", "cap")
              .children(`capped at ${count(t.maxBranches)}`),
          t.depthCapped && sep("s4"),
          t.depthCapped &&
            h.span.class("stat", "stat-cap").key("depth").attr("data-stat", "depth").children("depth limit"),
        ]
  return h.div
    .class("stat-strip")
    .attrs({
      id: "telemetry",
      "aria-label": "This run",
      "data-status": statusKey,
      "data-waiting": String(shown.waiting),
    })
    .children(
      h.p.class("stat-line").children(stats),
      h.span
        .class("run-status", `status-${statusKey}`)
        .attrs({ id: "run-status", role: "status", "data-status": statusKey })
        .children(status === "RUNNING" ? "Running…" : status === "FAILED" ? "Failed" : "")
    )
}

const ReadingsLedger = (h: H, report: ParseReport | null, selected: number, brackets: boolean) => {
  if (report === null) return h.p.class("plate-empty").children("The readings arrive with the run.")
  if (report.readings.length === 0) {
    // Say why the ledger is empty: a cut-short search may have missed parses that exist.
    const why = report.telemetry.capped
      ? " before the branch cap"
      : report.telemetry.depthCapped
        ? " before the depth limit"
        : ""
    return h.p.class("plate-empty").children(`No complete parse${why}.`)
  }
  const index = Math.min(selected, report.readings.length - 1)
  // Five rows show whole; past five the list scrolls, and a fade and a footer say so.
  const scrolls = report.readings.length > LEDGER_ROWS
  const ol = h.ol.class("ledger").attrs({ id: "readings-ledger", "aria-label": "Readings" })
  const list = (scrolls ? ol.onMount(FollowLedgerOverflow({ rows: report.readings.length })) : ol).children(
    report.readings.map((reading, row) =>
      h.li
        .class("ledger-row", row === index && "is-selected")
        .key(`r${row}`)
        .children(
          h.button
            .class("ledger-pick")
            .attrs({
              type: "button",
              "data-reading": String(row),
              "aria-pressed": row === index ? "true" : "false",
            })
            .on("click", AppMessage.ClickedReading({ index: row }))
            .children(
              h.span.class("ledger-num").children(ordinal(row)),
              h.span
                .class("ledger-body")
                .children(
                  h.span.class("ledger-gloss").children(reading.gloss),
                  brackets && h.code.class("ledger-bracket").children(reading.bracket)
                )
            )
        )
    ),
    report.telemetry.parses > report.readings.length &&
      h.li
        .class("ledger-more")
        .children(`+ ${count(report.telemetry.parses - report.readings.length)} more parses not listed`)
  )
  return scrolls
    ? h.div
        .class("ledger-frame", "is-scrolling")
        .attrs({ "data-overflow": "true", "data-scrolls": "true" })
        .children(
          list,
          h.p
            .class("ledger-cue")
            .attr("id", "ledger-cue")
            .children(`${count(report.readings.length)} readings · scroll for more`)
        )
    : list
}

/** The readings the ledger shows before it scrolls. */
const LEDGER_ROWS = 5

/**
 * Measures whether readings remain below the scrolling ledger's box, as the rewind trace does: on mount, when the
 * count of readings changes, and on a resize or a scroll. Scrolled to the last reading, the fade and the cue step aside.
 */
export const FollowLedgerOverflow = Mount.make(
  "FollowLedgerOverflow",
  { args: { rows: Schema.Int } },
  (list: HTMLElement, _args, changes) => {
    const measure = () => markOverflow(list)
    return Effect.sync(() => {
      list.addEventListener("scroll", measure, { passive: true })
      window.addEventListener("resize", measure, { passive: true })
      measure()
    }).pipe(
      // New readings are drawn after their count arrives: measure once the render has landed.
      Effect.andThen(Stream.runForEach(changes, () => Effect.andThen(Effect.sleep("20 millis"), Effect.sync(measure)))),
      Effect.ensuring(
        Effect.sync(() => {
          list.removeEventListener("scroll", measure)
          window.removeEventListener("resize", measure)
        })
      ),
      Effect.as(Component.noop)
    )
  }
)

/**
 * The readings beside the tree, in plain English. The parser that produced them hangs below the companion tabs, so it
 * stays in view on the live grammar too.
 */
const ReadingsPanel = (h: H, model: AppModel, report: ParseReport | null, selected: number, brackets: boolean) =>
  h.div.class("readings").children(
    h.div.class("readings-head").children(
      h.button
        .class("btn-text")
        .attrs({
          id: "toggle-brackets",
          type: "button",
          "aria-pressed": brackets ? "true" : "false",
        })
        .disabled(report === null || report.readings.length === 0)
        .on("click", AppMessage.ClickedShowBrackets())
        .children(brackets ? "Hide brackets" : "Show brackets"),
      ExplainButton(h, { ...inlineExplain(model, "readings"), compact: true })
    ),
    ReadingsLedger(h, report, selected, brackets)
  )

/**
 * A companion plate's tab: every plate pairs its readings (ReDoS's Rewind Trace) with its live editor, and pins its
 * code below both.
 */
type PlateTab = "readings" | "grammar"

const plateTabs: ReadonlyArray<{ readonly value: PlateTab }> = [{ value: "readings" }, { value: "grammar" }]

/**
 * The tab a route's plate shows: an old `?plate=engine` or `?plate=code` link lands on the readings (ReDoS's Rewind
 * Trace), with the code pinned below it.
 */
export const tabOf = (plate: Plate): PlateTab => (plate === "grammar" ? "grammar" : "readings")

const editorMeta: Record<
  SpecimenId,
  {
    readonly file: string
    readonly kind: string
    readonly language: "lexicon" | "bnf" | "regex"
    readonly note: string
  }
> = {
  telescope: {
    file: "telescope.lexicon",
    kind: "Lexicon",
    language: "lexicon",
    note: "Give a word two tags (saw: Verb | Noun) and it forks on both.",
  },
  timeflies: {
    file: "timeflies.lexicon",
    kind: "Lexicon",
    language: "lexicon",
    note: "Each extra tag adds an option in choose().",
  },
  precedence: {
    file: "grammar.bnf",
    kind: "BNF grammar",
    language: "bnf",
    note: "Left recursion is fine: spans shrink, and a repeated (rule, span) fails.",
  },
  redos: {
    file: "pattern.regex",
    kind: "Regular expression",
    language: "regex",
    note: "Literals, ., ( ), |, *, +, ? and $, matched from the first character.",
  },
}

/** The ledger's one-line thesis: what kind of parser this plate runs, and what its forks do. */
export const thesisOf = (specimen: SpecimenId): string =>
  specimen === "redos"
    ? "A backtracking regex matcher in ForkScript. Each quantifier calls choose() until it matches, fails, or hits the cap."
    : "A recursive-descent parser in ForkScript. Each choose() forks the live call stack and collects every valid parse tree."

/** The thesis band: what kind of parser this plate runs, once per page. */
const ThesisBand = (h: H, specimen: SpecimenId) =>
  h.div.class("thesis-band").children(h.p.class("thesis").attr("id", "thesis").children(thesisOf(specimen)))

const Ledger = AppDef.fragment((h, model: AppModel, shown: Shown) => {
  const { plate, specimen } = searchOf(model.route)
  const report = shown.run?.report ?? null
  const editorProps = {
    ...editorMeta[specimen],
    // A built-in variant or preset is the default Reset returns to, even after custom edits have run.
    bundled:
      specimen === "precedence"
        ? (variantOf(model.precedenceBase)?.grammar ?? bundledEditable.precedence)
        : specimen === "redos"
          ? (regexPresets.find((item) => item.value === model.redosBase)?.pattern ?? bundledEditable.redos)
          : bundledEditable[specimen],
    initialSource: editableOf(specimen, model.states),
    ran: editableOf(specimen, model.states),
    // A regex runs without the editor's trailing line breaks, so a typed Enter alone is no edit.
    stripTrailingNewlines: specimen === "redos",
    failure: shown.failure,
    running: shown.waiting,
  }
  const onEmit = {
    RequestedRun: ({ source }: { readonly source: string }) => AppMessage.RequestedRunEditor({ source }),
    RequestedReset: () => AppMessage.RequestedResetEditor(),
  }
  const regex = report?.regex ?? null
  const xray = model.explainOpen ? xrayCopyFor(explainContextOf(model)) : null
  return h.aside
    .class("ledger-column")
    .attr("aria-label", "How the parser read it")
    .children(
      h.div.class("ledger-stack").children(
        h.div
          .class("telemetry-row")
          .children(
            StatStrip(h, specimen, shown),
            ExplainButton(h, { ...inlineExplain(model, "telemetry"), compact: true })
          ),
        xray !== null && XrayCallout(h, xray.telemetry),
        specimen === "redos" &&
          regex !== null &&
          StepInspector(h, { regex, step: model.step, explain: inlineExplain(model, "readings") }),
        Tabs(h, {
          key: "plates",
          props: { value: tabOf(plate), tabs: plateTabs },
          onEmit: { Selected: ({ value }) => AppMessage.SelectedPlateTab({ value }) },
          view: (companionTabs) =>
            companionTabs.root(h.section.class("companion")).children(
              companionTabs
                .list(h.div.class("plate-tabs").attr("aria-label", "Companion plates"))
                .children(
                  companionTabs
                    .tab({ element: h.button.attr("data-plate", "readings"), value: "readings" })
                    .children(specimen === "redos" ? "Rewind Trace" : "Readings"),
                  companionTabs
                    .tab({ element: h.button.attr("data-plate", "grammar"), value: "grammar" })
                    .children(
                      specimen === "redos" ? "Live Regex" : specimen === "precedence" ? "Live Grammar" : "Live Lexicon"
                    ),
                  companionTabs.indicator(h.span.class("plate-tab-indicator"))
                ),
              companionTabs
                .panel({ element: h.div.class("plate-panel"), value: "readings" })
                ?.children(
                  specimen === "redos"
                    ? regex === null
                      ? h.p.class("plate-empty").children("The trace arrives with the run.")
                      : RewindTrace(h, { regex, step: model.step })
                    : ReadingsPanel(h, model, report, model.reading, model.brackets)
                ),
              companionTabs.panel({ element: h.div.class("plate-panel"), value: "grammar" })?.children(
                h.div.class("editor-shell").children(
                  h.span
                    .class("editor-explain-slot")
                    .children(ExplainButton(h, { ...inlineExplain(model, "editor"), compact: true })),
                  // Kept alive: each specimen's editor keeps its draft while another plate or specimen is shown. A new
                  // bundled grammar or regex preset starts a fresh editor on it.
                  h.keepAlive(
                    ({ key, model }) => key === editorKey(model, key),
                    (s) =>
                      specimen === "telescope"
                        ? LiveGrammarEditor(s, { key: `telescope:${model.lexiconEpoch}`, props: editorProps, onEmit })
                        : specimen === "timeflies"
                          ? LiveGrammarEditor(s, { key: `timeflies:${model.lexiconEpoch}`, props: editorProps, onEmit })
                          : specimen === "precedence"
                            ? LiveGrammarEditor(s, {
                                key: `precedence:${model.precedenceBase}:${model.precedenceEpoch}`,
                                props: editorProps,
                                onEmit,
                              })
                            : LiveGrammarEditor(s, {
                                key: `redos:${model.redosBase}:${model.redosEpoch}`,
                                props: editorProps,
                                onEmit,
                              })
                  )
                )
              ),
              xray !== null && XrayCallout(h, xray.code),
              // Every plate's code stays anchored below whichever panel shows, so editing the grammar or the regex keeps
              // its `choose()` in view.
              specimen === "redos"
                ? // `choose(2, …)` is lit only when a quantifier fork ran: /a/ never forks, and a|b forks only on alternation.
                  MatcherCode(
                    h,
                    report === null
                      ? null
                      : {
                          // Counted over the whole run: the frame log stops at its limit, the count doesn't.
                          quantifierForked: regex !== null && regex.quantifierForks > 0,
                          totalForks: report.telemetry.forks,
                        },
                    inlineExplain(model, "code")
                  )
                : ReadingCode(
                    h,
                    specimen,
                    report === null
                      ? new Set()
                      : readingForks(specimen, readingOf(report, model.reading), report.readings),
                    inlineExplain(model, "code")
                  )
            ),
        })
      )
    )
})

/** The live editor key for a precedence or ReDoS key's family, from the Model the predicate reads. */
const editorKey = (model: AppModel, key: string): string =>
  key.startsWith("precedence:")
    ? `precedence:${model.precedenceBase}:${model.precedenceEpoch}`
    : key.startsWith("redos:")
      ? `redos:${model.redosBase}:${model.redosEpoch}`
      : key.startsWith("timeflies:")
        ? `timeflies:${model.lexiconEpoch}`
        : `telescope:${model.lexiconEpoch}`

// ---------------------------------------------------------------------------
// View: the page
// ---------------------------------------------------------------------------

const Atlas = AppDef.fragment((h, model: AppModel, queries: AppQueries) => {
  const { specimen } = searchOf(model.route)
  const shown = shownOf(queries, specimen)
  const view: PlateView = { model, specimen, shown, report: shown.run?.report ?? null }
  const explainCtx = explainContextOf(model)
  return Tabs(h, {
    key: "specimens",
    props: { value: specimen, tabs: specimenTabs },
    onEmit: { Selected: ({ value }) => AppMessage.SelectedSpecimenTab({ value }) },
    view: (specimenTabsParts) =>
      specimenTabsParts
        .root(
          h.main.class("atlas", model.explainOpen && "is-explaining").attrs({ id: "atlas", "data-specimen": specimen })
        )
        .children(
          h.header.class("masthead").children(
            h.div
              .class("brand")
              .children(
                h.a.class("back-demos").attr("href", "/").children("← All 10 Demos"),
                h.h1.class("wordmark").children("FORKPARSE")
              ),
            specimenTabsParts.list(h.div.class("specimen-tabs").attr("aria-label", "Specimens")).children(
              specimenIds.map((id) =>
                specimenTabsParts
                  .tab({ element: h.button.key(id).attr("data-specimen", id), value: id })
                  .children(
                    h.span.class("tab-num").children(specimenMeta[id].tab.slice(0, 2)),
                    " ",
                    h.span.class("tab-name").children(specimenMeta[id].tab.slice(3))
                  )
              ),
              specimenTabsParts.indicator(h.span.class("specimen-tab-indicator"))
            ),
            h.div.class("masthead-actions").children(
              h.button
                .class("btn", "btn-quiet", "explain-toggle", model.explainOpen && "is-on")
                .attrs({
                  id: "explain-toggle",
                  type: "button",
                  "aria-pressed": model.explainOpen ? "true" : "false",
                  title: "Illuminate guided callouts across every region on this screen",
                })
                .on("click", AppMessage.ToggledExplainGuide())
                .children(h.span.class("explain-toggle-q").attr("aria-hidden", "true").children("?"), " Explain"),
              EngineDialog(h, model.engineOpen, shown.run)
            )
          ),
          model.explainOpen && ExplainGuideBar(h, model.explainTopic !== null),
          specimenIds.map((id) =>
            specimenTabsParts.panel({ element: h.div.class("sheet").key(id), value: id })?.children(
              id === specimen && [
                // The sheet's first row: the plate head and the thesis, side by side on a desktop so their hairlines
                // sit on one line across the spine; on a phone the thesis follows the head, above the plate's controls.
                PlateHead(h, model, specimen),
                ThesisBand(h, specimen),
                h.section
                  .class("plate-primary")
                  .attrs({
                    "aria-label": specimenMeta[specimen].title,
                    "data-waiting": String(shown.waiting),
                  })
                  .children(PrimaryPlate(h, view)),
                Ledger(h, model, shown),
              ]
            )
          ),
          model.explainTopic !== null && ExplainPopover(h, model.explainTopic, explainCtx)
        ),
  })
})

export const webMcpSnapshotOf = (model: AppModel, queries: AppQueries) => {
  const { plate, specimen } = searchOf(model.route)
  const shown = shownOf(queries, specimen)
  return forkparseSnapshotOf({
    specimen,
    plate: tabOf(plate),
    states: model.states,
    precedenceBase: model.precedenceBase,
    redosBase: model.redosBase,
    draft: model.drafts[specimen],
    run: shown.run,
    failure: shown.failure,
    waiting: shown.waiting,
    status: statusOf(shown),
    reading: model.reading,
    compare: model.compare,
    brackets: model.brackets,
    step: model.step,
    explainOpen: model.explainOpen,
    explainTopic: model.explainTopic,
  })
}

const NotFound = (h: H) =>
  h.main
    .class("not-found")
    .children(
      h.p.class("micro").children("ERROR 404 · NO SUCH PLATE"),
      h.h1.children("Nothing here"),
      h.p.children("This page isn't one of the atlas's plates."),
      h.a.attrs({ href: AppRoute.Atlas.href(), id: "home-link" }).children("Return to forkparse")
    )

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

export const AppNoDeps = AppDef.make({
  init: ($) => ({
    route: $.props.route,
    states: initialStates,
    precedenceBase: "ambiguous",
    precedenceEpoch: 0,
    redosBase: "evil",
    redosEpoch: 0,
    lexiconEpoch: 0,
    drafts: draftsOf(initialStates),
    reading: 0,
    compare: false,
    brackets: false,
    step: AutoStep,
    engineOpen: false,
    explainOpen: false,
    explainTopic: null,
  }),
  update: {
    ChangedRoute: ($, { route }) =>
      searchOf(route).specimen === specimenOf($.model)
        ? $.evolve({ route, explainTopic: null })
        : $.evolve({
            route,
            reading: 0,
            step: AutoStep,
            compare: false,
            brackets: false,
            explainTopic: null,
            engineOpen: false,
          }),
    SelectedSpecimenTab: ($, { value }) =>
      isSpecimen(value) && value !== specimenOf($.model)
        ? $.run(...patchSearch($.model.route, { specimen: value }))
        : $.model,
    SelectedPlateTab: ($, { value }) => {
      const picked = plateTabs.map((tab) => tab.value).find((tab) => tab === value)
      return picked !== undefined && picked !== tabOf(searchOf($.model.route).plate)
        ? $.run(...patchSearch($.model.route, { plate: picked }))
        : $.model
    },
    ToggledExplainGuide: ($) =>
      $.model.explainOpen
        ? $.evolve({ explainOpen: false, explainTopic: null })
        : $.evolve({ explainOpen: true, explainTopic: null, engineOpen: false }),
    ToggledExplainTopic: ($, { topic }) =>
      $.evolve({
        explainTopic: $.model.explainTopic === topic ? null : topic,
        engineOpen: false,
      }),
    ClosedExplain: ($) =>
      $.model.explainTopic !== null
        ? $.evolve({ explainTopic: null })
        : $.model.explainOpen
          ? $.evolve({ explainOpen: false })
          : $.model,
    RequestedOpenEngineDialog: ($) => $.evolve({ engineOpen: true, explainTopic: null }),
    RequestedCloseEngineDialog: ($) => $.evolve({ engineOpen: false }),
    UpdatedDraft: ($, { text }) => {
      const specimen = specimenOf($.model)
      const clipped = text.slice(0, MAX_DRAFT)
      return $.evolve({
        drafts: (drafts) =>
          specimen === "telescope"
            ? UiStruct.evolve(drafts, { telescope: clipped })
            : specimen === "timeflies"
              ? UiStruct.evolve(drafts, { timeflies: clipped })
              : specimen === "precedence"
                ? UiStruct.evolve(drafts, { precedence: clipped })
                : UiStruct.evolve(drafts, { redos: clipped }),
      })
    },
    SubmittedDraft: ($) => {
      const specimen = specimenOf($.model)
      const draft = $.model.drafts[specimen]
      // A regex subject is matched as typed: its spaces are characters, and "" is a subject too. Sentences and
      // expressions are words and tokens, so their spacing is normalized.
      const text = specimen === "redos" ? draft : normalized(draft)
      if ((specimen !== "redos" && text === "") || text === committedDraft(specimen, $.model.states)) return $.model
      switch (specimen) {
        case "telescope":
        case "timeflies":
          return englishSentence($, specimen, text)
        case "precedence":
          return changeStates($, UiStruct.evolve({ precedence: UiStruct.evolve({ input: () => text }) }))
        case "redos":
          return changeStates($, UiStruct.evolve({ redos: UiStruct.evolve({ input: () => text }) }))
      }
    },
    ClickedAppendPhrase: ($, { phrase }) => {
      const sentence = $.model.states.telescope.sentence
      if (!telescopePhrases.includes(phrase)) return $.model
      // An applied phrase is a toggle: clicking it again takes it out, as whole words only.
      if (hasPhrase(sentence, phrase)) {
        const rest = withoutPhrase(sentence, phrase)
        return rest === "" ? $.model : englishSentence($, "telescope", rest)
      }
      return wordCount(sentence) <= 15 ? englishSentence($, "telescope", `${sentence} ${phrase}`) : $.model
    },
    ClickedResetSentence: ($) => englishSentence($, "telescope", telescopeSentence),
    ClickedPresetSentence: ($, { sentence }) =>
      timefliesPresets.includes(sentence) && sentence !== $.model.states.timeflies.sentence
        ? englishSentence($, "timeflies", sentence)
        : $.model,
    ClickedReading: ($, { index }) => (index >= 0 && index < readingCount($) ? $.evolve({ reading: index }) : $.model),
    ClickedPreviousReading: ($) => {
      const total = readingCount($)
      return total < 2
        ? $.model
        : $.evolve({ reading: (reading) => (Math.min(reading, total - 1) - 1 + total) % total })
    },
    ClickedNextReading: ($) => {
      const total = readingCount($)
      return total < 2 ? $.model : $.evolve({ reading: (reading) => (Math.min(reading, total - 1) + 1) % total })
    },
    ClickedCompareReadings: ($) => $.evolve({ compare: (compare) => !compare }),
    ClickedShowBrackets: ($) => $.evolve({ brackets: (brackets) => !brackets }),
    ToggledGrammarVariant: ($, { value }) => {
      const picked = firstOf(value)
      const variant = picked !== undefined && isVariant(picked) ? variantOf(picked) : undefined
      return variant === undefined || variant.value === $.model.states.precedence.variant
        ? $.model
        : changeStates(
            $,
            UiStruct.evolve({
              precedence: () => ({ variant: variant.value, grammar: variant.grammar, input: variant.input }),
            })
          ).evolve({ precedenceBase: variant.value, precedenceEpoch: (n) => n + 1 })
    },
    ToggledRegexPreset: ($, { value }) => {
      const picked = firstOf(value)
      const preset =
        picked !== undefined && isPreset(picked) ? regexPresets.find((item) => item.value === picked) : undefined
      return preset === undefined || preset.pattern === $.model.states.redos.pattern
        ? $.model
        : changeStates($, UiStruct.evolve({ redos: UiStruct.evolve({ pattern: () => preset.pattern }) })).evolve({
            redosBase: preset.value,
            redosEpoch: (n) => n + 1,
          })
    },
    ToggledSubjectLength: ($, { value }) => {
      const n = Number(firstOf(value))
      return subjectLengths.includes(n) && subjectOf(n) !== $.model.states.redos.input
        ? changeStates($, UiStruct.evolve({ redos: UiStruct.evolve({ input: () => subjectOf(n) }) }))
        : $.model
    },
    ClickedFixRegex: ($) =>
      $.model.states.redos.pattern === linearPattern
        ? $.model
        : changeStates($, UiStruct.evolve({ redos: UiStruct.evolve({ pattern: () => linearPattern }) })).evolve({
            redosBase: "fixed",
            redosEpoch: (n) => n + 1,
          }),
    MovedStepScrubber: ($, { value }) => {
      const step = Number(value)
      return Number.isInteger(step) && step >= 0 && step < 100_000 ? $.evolve({ step }) : $.model
    },
    RequestedRunEditor: ($, { source }) =>
      source === editableOf(specimenOf($.model), $.model.states) ? $.model : runEditorSource($, source),
    RequestedResetEditor: ($) => {
      const specimen = specimenOf($.model)
      switch (specimen) {
        case "telescope":
          return changeStates(
            $,
            UiStruct.evolve({ telescope: UiStruct.evolve({ lexicon: () => initialStates.telescope.lexicon }) })
          )
        case "timeflies":
          return changeStates(
            $,
            UiStruct.evolve({ timeflies: UiStruct.evolve({ lexicon: () => initialStates.timeflies.lexicon }) })
          )
        case "precedence": {
          const current = $.model.states.precedence
          const variant = variantOf($.model.precedenceBase) ?? grammarVariants[0]!
          return changeStates(
            $,
            UiStruct.evolve({
              precedence: () => ({ variant: variant.value, grammar: variant.grammar, input: current.input }),
            })
          )
        }
        case "redos": {
          // Return to whichever built-in preset was selected before custom edits ran.
          const pattern = regexPresets.find((item) => item.value === $.model.redosBase)?.pattern ?? evilPattern
          return changeStates($, UiStruct.evolve({ redos: UiStruct.evolve({ pattern: () => pattern }) }))
        }
      }
    },
    AgentEditedSource: ($, { source }) => {
      const specimen = specimenOf($.model)
      const ran = source === editableOf(specimen, $.model.states) ? $.evolve({}) : runEditorSource($, source)
      return specimen === "precedence"
        ? ran.evolve({ precedenceEpoch: (n) => n + 1 })
        : specimen === "redos"
          ? ran.evolve({ redosEpoch: (n) => n + 1 })
          : ran.evolve({ lexiconEpoch: (n) => n + 1 })
    },
  },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
  ],
  head: ({ model }) => [
    Head.title(
      model.route._tag === "NotFound"
        ? "Not found · forkparse"
        : `${specimenMeta[searchOf(model.route).specimen].tab.slice(3)} · forkparse`
    ),
    HtmlHead.lang("en"),
  ],
  view: (h, model) => {
    const shell = h.div.class("page").attr("id", "app-shell")
    return model.route._tag === "NotFound"
      ? shell.children(NotFound(h))
      : shell
          .onMount(ForkparseWebMcp({ snapshot: webMcpSnapshotOf(model, h.queries) }))
          .children(Atlas(h, model, h.queries))
  },
})

/** The page with its query. The entry modules provide the platform: the Router and the `ParseEngine`. */
export const App = AppNoDeps.pipe(Component.provide([Parses.layer]))
