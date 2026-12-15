import { ToggleGroup } from "@effect/ui-kit"
import { absurd } from "effect/Function"

import type { ParseReport, Reading, SpecimenId } from "#domain/parse"
import { posTone } from "#domain/parse"
import {
  grammarVariants,
  lengthOf,
  linearPattern,
  regexPresets,
  specimenMeta,
  subjectLengths,
  telescopePhrases,
  telescopeSentence,
  timefliesPresets,
} from "#domain/specimens"

import { AppMessage } from "../app-message.ts"
import { canSubmit, hasPhrase, MAX_DRAFT, presetOf, withoutPhrase, wordCount } from "../app-state.ts"
import type { AppModel, Shown } from "../app-state.ts"
import { FlameStrip, ScalingChart } from "./backtracking.ts"
import { count, formatValue, ordinal, plural } from "./plate-format.ts"
import type { H } from "./plate-format.ts"
import { compareArcs, compareNote, layoutTree, minWidthOf, sharedKeys, SyntaxTree } from "./syntax-tree.ts"

interface PlateView {
  readonly model: AppModel
  readonly specimen: SpecimenId
  readonly shown: Shown
  readonly report: ParseReport | null
}

export const PlateHead = (h: H, specimen: SpecimenId) => {
  const meta = specimenMeta[specimen]

  return h.header
    .class("plate-head")
    .children(
      h.p.class("micro", "plate-ident").children(`${meta.plate} · ${meta.title.toUpperCase()}`),
      h.p.class("plate-kicker").children(meta.kicker)
    )
}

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

const SentenceBar = (h: H, options: { readonly draft: string; readonly committed: string }) => {
  const edited = canSubmit("telescope", options.draft, options.committed)

  return h.form
    .class("sentence-bar", edited && "is-edited", options.draft.length > 32 && "is-long")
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

const tokenKey = (report: ParseReport, index: number) =>
  report.tokens
    .slice(0, index + 1)
    .map((token) => token.text)
    .join(" ")

const TokenStrip = (h: H, report: ParseReport, reading: Reading | null) => {
  const shifting = shiftingTokens(report)

  return h.ol
    .class("token-strip")
    .attrs({ id: "token-strip", "aria-label": "Tokens" })
    .children(
      report.tokens.map((token, index) => {
        const fallback = token.tags.length > 0 ? token.tags.join("|") : String(index)
        const activeTag = reading?.tags[index] ?? fallback

        const shifted = shifting.has(index)
        const tone = shifted ? posTone(activeTag) : null

        const tokenAttrs =
          tone === null ? { "data-token": String(index) } : { "data-token": String(index), "data-pos": tone }

        return h.li
          .class("token", shifted && "is-shift", !token.known && "is-unknown")
          .key(tokenKey(report, index))
          .attrs(tokenAttrs)
          .children(h.span.class("token-word").children(token.text), h.span.class("token-tag").children(activeTag))
      })
    )
}

export const shiftingTokens = (report: ParseReport): ReadonlySet<number> => {
  const out = new Set<number>()

  for (const index of report.tokens.keys()) {
    const tags = new Set(report.readings.map((reading) => reading.tags[index]))

    if (tags.size > 1) {
      out.add(index)
    }
  }

  return out
}

const noneBeforeCap = (report: ParseReport) => report.telemetry.parses === 0 && report.telemetry.capped

const cutByDepth = (report: ParseReport) => !report.telemetry.capped && report.telemetry.depthCapped

export const parseCountOf = (report: ParseReport) => {
  const { parses } = report.telemetry

  if (noneBeforeCap(report)) {
    return { value: "0", label: "parses before the cap" }
  }

  if (report.telemetry.capped) {
    return { value: `${count(parses)}+`, label: `${parses === 1 ? "parse" : "parses"} (cap hit)` }
  }

  if (cutByDepth(report)) {
    return { value: count(parses), label: `${parses === 1 ? "parse" : "parses"} within the depth limit` }
  }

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

export const readingOf = (report: ParseReport | null, index: number): Reading | null => {
  if (report === null || report.readings.length === 0) {
    return null
  }

  return report.readings[Math.min(Math.max(0, index), report.readings.length - 1)] ?? null
}

const matchedKey = (specimen: SpecimenId) => (specimen === "precedence" ? "Matched tokens" : "Matched words")

const noParse = (report: ParseReport) => {
  if (noneBeforeCap(report)) {
    return `None before the cap: ${count(report.telemetry.branches)} branches explored without a parse, then the cap stopped the search. It was stopped, not exhausted.`
  }

  return report.telemetry.depthCapped
    ? "No reading within the depth limit: every branch hit a dead end or nested too deep."
    : "No valid parse: every branch hit a dead end. Try another sentence or grammar."
}

const TreeFigure = (h: H, view: PlateView, aside: ReturnType<typeof ValueStrip> = false) => {
  const { report } = view

  if (report === null) {
    return PendingNote(h, view.shown)
  }

  const index = Math.min(view.model.reading, Math.max(0, report.readings.length - 1))
  const reading = readingOf(report, index)

  if (reading === null) {
    return h.p
      .class("plate-empty", noneBeforeCap(report) && "is-capped")
      .attr("id", "no-parse")
      .children(noParse(report))
  }

  const total = report.readings.length
  const next = total > 1 ? (report.readings[(index + 1) % total] ?? null) : null
  const tokens = report.tokens.map((token) => token.text)
  const english = view.specimen === "telescope" || view.specimen === "timeflies"
  const wide = minWidthOf(tokens) > 358
  const compare = english && view.model.compare ? next : null
  const compact = view.specimen === "timeflies"
  const moved = compare !== null && compareArcs(layoutTree(reading.tree, tokens, compact), reading, compare).length > 0

  const nav = h.div
    .class("reading-nav")
    .attrs({ role: "toolbar", "aria-label": "Readings" })
    .children(
      h.button
        .class("btn", "btn-square")
        .attrs({
          id: "prev-reading",
          type: "button",
          "aria-label": "Previous reading",
          title: "Previous reading [",
          "aria-keyshortcuts": "[",
        })
        .disabled(total < 2)
        .on("click", AppMessage.ClickedPreviousReading())
        .children("‹"),
      h.p
        .class("reading-index")
        .attrs({ id: "reading-index", "aria-label": `Reading ${index + 1} of ${total}` })
        .children(`${index + 1} / ${total}`),
      h.button
        .class("btn", "btn-square")
        .attrs({
          id: "next-reading",
          type: "button",
          "aria-label": "Next reading",
          title: "Next reading ]",
          "aria-keyshortcuts": "]",
        })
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
            title: "Compare this reading with the next",
          })
          .disabled(total < 2)
          .on("click", AppMessage.ClickedCompareReadings())
          .children("Compare")
    )

  return h.figure.class("tree-figure").children(
    h.div.class("reading-bar").children(ParseCount(h, report), aside, nav),
    h.p
      .class("gloss")
      .attrs({ id: "gloss", "aria-live": "polite" })
      .children(
        h.span.class("gloss-index").children(ordinal(index)),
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
      wide && h.span.class("scroll-hint").attr("aria-hidden", "true").children("Scroll →"),
      h.span.class("key key-divergent").children("Differs from other readings"),
      h.span.class("key key-leaf").children(matchedKey(view.specimen)),
      compare !== null &&
        (moved
          ? h.span.class("key key-arc").children("Next attachment")
          : h.span
              .class("compare-note")
              .attr("id", "compare-note")
              .children(compareNote(reading, compare, ((index + 1) % total) + 1)))
    )
  )
}

const PendingNote = (h: H, shown: Shown) =>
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

const TelescopePlate = (h: H, view: PlateView) => {
  const { sentence } = view.model.states.telescope
  const full = wordCount(sentence) > 15

  return h.div.class("plate-stack").children(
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
    TreeFigure(h, view)
  )
}

export const matrixCaption = (report: ParseReport): string => {
  const { capped, depthCapped, parses } = report.telemetry
  const shown = report.readings.length
  const truncated = parses > shown || capped
  const of = truncated ? ` OF ${count(parses)}${capped ? "+" : ""}` : ""

  if (depthCapped) {
    return `SHOWING ${count(shown)}${of} ${shown === 1 && !truncated ? "READING" : "READINGS"} (DEPTH LIMIT) · SIDE BY SIDE`
  }

  return truncated ? `SHOWING ${count(shown)}${of} READINGS · SIDE BY SIDE` : "EVERY READING · SIDE BY SIDE"
}

export const PosMatrix = (h: H, report: ParseReport, selected: number) => {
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
              .children(h.span.class("micro").attr("id", "pos-matrix-caption").children(matrixCaption(report)))
          ),
        h.thead.children(
          h.tr.children(
            h.th.attr("scope", "col").children("#"),
            report.tokens.map((token, index) =>
              h.th.key(tokenKey(report, index)).attr("scope", "col").children(token.text)
            )
          )
        ),
        h.tbody.children(
          report.readings.map((reading, row) =>
            h.tr
              .class(row === selected && "is-selected")
              .key(reading.bracket)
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
                    .key(tokenKey(report, index))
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
  const { report } = view
  const { sentence } = view.model.states.timeflies

  return h.div.class("plate-stack", "is-compact").children(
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
    TreeFigure(h, view),
    InputBar(h, {
      id: "sentence-input",
      label: "YOUR OWN SENTENCE",
      specimen: "timeflies",
      draft: view.model.drafts.timeflies,
      committed: view.model.states.timeflies.sentence,
      button: "Parse",
    })
  )
}

const variantItems = grammarVariants.map(({ value }) => ({ value }))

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
  const { report } = view
  const { variant } = view.model.states.precedence
  const selected = report === null ? -1 : Math.min(view.model.reading, Math.max(0, report.readings.length - 1))

  return h.div.class("plate-stack").children(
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

export const fixRegexAction = (pattern: string) => {
  if (pattern === linearPattern) {
    return { label: "Linear: a+$", tone: "btn-sage", disabled: true }
  }

  return presetOf(pattern) === null
    ? { label: "Load linear preset (a+$)", tone: "btn-load", disabled: false }
    : { label: "Fix Evil Regex → a+$", tone: "btn-sage", disabled: false }
}

const verdictLabel = (report: ParseReport, regex: NonNullable<ParseReport["regex"]>) => {
  if (regex.matched) {
    return `MATCH · first match ends at ${regex.matchEnd} after ${plural(report.telemetry.branches, "branch", "branches")}`
  }

  return report.telemetry.capped
    ? `No match found before the ${count(report.telemetry.maxBranches)}-path cap`
    : `NO MATCH · ${plural(report.telemetry.branches, "branch", "branches")} explored, every one rewound`
}

const RedosPlate = (h: H, view: PlateView) => {
  const { report } = view
  const { input, pattern } = view.model.states.redos
  const n = lengthOf(input)
  const preset = presetOf(pattern)
  const fix = fixRegexAction(pattern)
  const regex = report?.regex ?? null

  return h.div.class("plate-stack").children(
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
            .children(verdictLabel(report, regex)),
          FlameStrip(h, {
            regex,
            telemetry: report.telemetry,
            step: view.model.step,
          }),
          SubjectBar(h, view),
          ScalingChart(h, {
            active: regex.active,
            linear: regex.linear,
            pattern: regex.pattern,
            cap: report.telemetry.maxBranches,
            n: lengthOf(regex.input),
          })
        )
  )
}

export const PrimaryPlate = (h: H, view: PlateView) => {
  switch (view.specimen) {
    case "telescope": {
      return TelescopePlate(h, view)
    }

    case "timeflies": {
      return TimeFliesPlate(h, view)
    }

    case "precedence": {
      return PrecedencePlate(h, view)
    }

    case "redos": {
      return RedosPlate(h, view)
    }

    default: {
      return absurd<never>(view.specimen)
    }
  }
}
