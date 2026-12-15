import { Component, Mount } from "@effect/ui"
import { Tabs } from "@effect/ui-kit"
import { Effect, Schema, Stream } from "effect"

import type { ParseReport, SpecimenId, Telemetry } from "#domain/parse"
import { bundledEditable, editableOf, regexPresets, variantOf } from "#domain/specimens"

import { AppMessage } from "../app-message.ts"
import { AppDef, plateTabs, searchOf, statusOf, tabOf } from "../app-state.ts"
import type { AppModel, Shown } from "../app-state.ts"
import { markOverflow, RewindTrace, StepInspector } from "./backtracking.ts"
import { MatcherCode, ReadingCode, readingForks } from "./engine-code.ts"
import { LiveGrammarEditor } from "./live-grammar-editor.ts"
import { afterPaint, count, ordinal } from "./plate-format.ts"
import type { H } from "./plate-format.ts"
import { readingOf, PosMatrix } from "./plates.ts"

const verdictOf = (matched: boolean | undefined, t: Telemetry) => {
  if (matched === undefined) {
    return "Matching…"
  }

  if (matched) {
    return "Matched"
  }

  return t.capped ? `No match before ${count(t.maxBranches)}-path cap` : "No match"
}

const statusLabels = { RUNNING: "Running…", FAILED: "Failed", SETTLED: "", CAPPED: "", "DEPTH LIMIT": "" } as const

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

  const primaryStat = (stats: Telemetry) => {
    if (specimen === "redos") {
      return h.span
        .class("stat", "stat-verdict", regex?.matched === true ? "tone-sage" : "tone-crimson")
        .key("verdict")
        .attr("data-stat", "verdict")
        .children(verdictOf(regex?.matched, stats))
    }

    if (stats.capped) {
      return h.span
        .class("stat")
        .key("parses")
        .attr("data-stat", "parses")
        .children(
          h.strong.class("stat-value").children(`${count(stats.parses)}+`),
          ` ${stats.parses === 1 ? "parse" : "parses"} (cap hit)`
        )
    }

    return stat("parses", stats.parses, "valid parse", "valid parses", false)
  }

  const stats =
    t === null
      ? []
      : [
          primaryStat(t),
          sep("s1"),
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
        .children(statusLabels[status])
    )
}

const ReadingsLedger = (h: H, report: ParseReport | null, selected: number, brackets: boolean) => {
  if (report === null) {
    return h.p.class("plate-empty").children("The readings arrive with the run.")
  }

  if (report.readings.length === 0) {
    const limited = report.telemetry.depthCapped ? " before the depth limit" : ""
    const why = report.telemetry.capped ? " before the branch cap" : limited

    return h.p.class("plate-empty").children(`No complete parse${why}.`)
  }

  const index = Math.min(selected, report.readings.length - 1)
  const scrolls = report.readings.length > LEDGER_ROWS
  const ol = h.ol.class("ledger").attrs({ id: "readings-ledger", "aria-label": "Readings" })

  const list = (scrolls ? ol.onMount(FollowLedgerOverflow({ rows: report.readings.length })) : ol).children(
    report.readings.map((reading, row) =>
      h.li
        .class("ledger-row", row === index && "is-selected")
        .key(reading.bracket)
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

const LEDGER_ROWS = 5

export const FollowLedgerOverflow = Mount.make(
  "FollowLedgerOverflow",
  { args: { rows: Schema.Int } },
  (list: HTMLElement, _args, changes) => {
    const measure = () => {
      markOverflow(list)
    }

    return Effect.sync(() => {
      list.addEventListener("scroll", measure, { passive: true })
      window.addEventListener("resize", measure, { passive: true })
      measure()
    }).pipe(
      Effect.andThen(Stream.runForEach(changes, () => Effect.andThen(afterPaint(list), Effect.sync(measure)))),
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

const ReadingsPanel = (h: H, model: AppModel, report: ParseReport | null, specimen: SpecimenId) =>
  h.div
    .class("readings")
    .children(
      specimen === "timeflies" &&
        report !== null &&
        report.readings.length > 0 &&
        PosMatrix(h, report, Math.min(model.reading, report.readings.length - 1)),
      ReadingsLedger(h, report, model.reading, model.brackets)
    )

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

export const thesisOf = (specimen: SpecimenId): string =>
  specimen === "redos"
    ? "A backtracking regex matcher in ForkScript. Each quantifier forks via Parse.choose() until it matches, unwinds, or hits the branch cap."
    : "A recursive-descent parser in ForkScript. Each Parse.choose() forks the live call stack and collects every valid parse tree."

export const ThesisBand = (h: H, specimen: SpecimenId) => {
  const [lead, tail] = thesisOf(specimen).split("Parse.choose()")

  return h.div
    .class("thesis-band")
    .children(
      h.p.class("thesis").attr("id", "thesis").children(lead, h.code.class("tok-fork").children("Parse.choose()"), tail)
    )
}

const editorSource = (model: AppModel, specimen: SpecimenId) => {
  if (specimen === "precedence") {
    return variantOf(model.precedenceBase)?.grammar ?? bundledEditable.precedence
  }

  if (specimen === "redos") {
    return regexPresets.find((item) => item.value === model.redosBase)?.pattern ?? bundledEditable.redos
  }

  return bundledEditable[specimen]
}

const editorTab = {
  telescope: "Live Lexicon",
  timeflies: "Live Lexicon",
  precedence: "Live Grammar",
  redos: "Live Regex",
} as const

export const Ledger = AppDef.fragment((h, model: AppModel, shown: Shown) => {
  const { plate, specimen } = searchOf(model.route)
  const report = shown.run?.report ?? null

  const editorProps = {
    ...editorMeta[specimen],
    bundled: editorSource(model, specimen),
    initialSource: editableOf(specimen, model.states),
    ran: editableOf(specimen, model.states),
    stripTrailingNewlines: specimen === "redos",
    failure: shown.failure,
    running: shown.waiting,
  }

  const onEmit = {
    RequestedRun: ({ source }: { readonly source: string }) => AppMessage.RequestedRunEditor({ source }),
    RequestedReset: () => AppMessage.RequestedResetEditor(),
  }

  const regex = report?.regex ?? null

  const readings = () => {
    if (specimen !== "redos") {
      return ReadingsPanel(h, model, report, specimen)
    }

    return regex === null
      ? h.p.class("plate-empty").children("The trace arrives with the run.")
      : RewindTrace(h, { regex, step: model.step })
  }

  return h.aside
    .class("ledger-column")
    .attr("aria-label", "Readings and source")
    .children(
      h.div.class("ledger-stack").children(
        StatStrip(h, specimen, shown),
        specimen === "redos" && regex !== null && StepInspector(h, { regex, step: model.step }),
        Tabs(h, {
          key: "plates",
          props: { value: tabOf(plate), tabs: plateTabs },
          onEmit: { Selected: ({ value }) => AppMessage.SelectedPlateTab({ value }) },
          view: (companionTabs) =>
            companionTabs.root(h.section.class("companion")).children(
              h.div.class("companion-bar").children(
                companionTabs
                  .list(h.div.class("plate-tabs").attr("aria-label", "Companion plates"))
                  .children(
                    companionTabs
                      .tab({ element: h.button.attr("data-plate", "readings"), value: "readings" })
                      .children(specimen === "redos" ? "Rewind Trace" : "Readings"),
                    companionTabs
                      .tab({ element: h.button.attr("data-plate", "grammar"), value: "grammar" })
                      .children(editorTab[specimen]),
                    companionTabs.indicator(h.span.class("plate-tab-indicator"))
                  ),
                tabOf(plate) === "readings" &&
                  specimen !== "redos" &&
                  h.button
                    .class("btn-text")
                    .attrs({ id: "toggle-brackets", type: "button", "aria-pressed": model.brackets ? "true" : "false" })
                    .disabled(report === null || report.readings.length === 0)
                    .on("click", AppMessage.ClickedShowBrackets())
                    .children(model.brackets ? "Hide brackets" : "Show brackets")
              ),
              companionTabs.panel({ element: h.div.class("plate-panel"), value: "readings" })?.children(readings()),
              companionTabs.panel({ element: h.div.class("plate-panel"), value: "grammar" })?.children(
                h.div.class("editor-shell").children(
                  h.keepAlive(
                    ({ key, model: current }) => key === editorKey(current, key),
                    (s) => LiveGrammarEditor(s, { key: editorKey(model, specimen), props: editorProps, onEmit })
                  )
                )
              ),
              specimen === "redos"
                ? MatcherCode(
                    h,
                    report === null
                      ? null
                      : {
                          quantifierForked: regex !== null && regex.quantifierForks > 0,
                          totalForks: report.telemetry.forks,
                        }
                  )
                : ReadingCode(
                    h,
                    specimen,
                    report === null
                      ? new Set()
                      : readingForks(specimen, readingOf(report, model.reading), report.readings)
                  )
            ),
        })
      )
    )
})

const editorKey = (model: AppModel, key: string): string => {
  if (key.startsWith("precedence")) {
    return `precedence:${model.precedenceBase}:${model.precedenceEpoch}`
  }

  if (key.startsWith("redos")) {
    return `redos:${model.redosBase}:${model.redosEpoch}`
  }

  return `${key.startsWith("timeflies") ? "timeflies" : "telescope"}:${model.lexiconEpoch}`
}
