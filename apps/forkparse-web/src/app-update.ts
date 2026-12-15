import { Command, Router, UiStruct } from "@effect/ui"
import { Predicate, Schema } from "effect"
import { absurd } from "effect/Function"

import { SpecimenIdSchema } from "#domain/parse"
import type { SpecimenId } from "#domain/parse"
import {
  editableOf,
  evilPattern,
  GrammarVariantSchema,
  grammarVariants,
  initialStates,
  linearPattern,
  RegexPresetSchema,
  regexPresets,
  subjectLengths,
  subjectOf,
  telescopePhrases,
  telescopeSentence,
  timefliesPresets,
  variantOf,
} from "#domain/specimens"
import type { SpecimenStates } from "#domain/specimens"

import {
  AppDef,
  AutoStep,
  committedDraft,
  draftsOf,
  hasPhrase,
  MAX_DRAFT,
  normalized,
  plateTabs,
  presetOf,
  searchOf,
  shownOf,
  specimenOf,
  tabOf,
  withoutPhrase,
  wordCount,
} from "./app-state.ts"
import { AppRoute } from "./routes.ts"
import type { LocationRoute, Plate } from "./routes.ts"

const isSpecimen = Schema.is(SpecimenIdSchema)

const isVariant = Schema.is(GrammarVariantSchema)

const isPreset = Schema.is(RegexPresetSchema)

const firstOf = (values: readonly string[]): string | undefined => values[0]

const anyUpdate = AppDef.update(($) => $.model)

type Up = Parameters<typeof anyUpdate>[0]

const patchSearch = (route: LocationRoute, patch: { readonly specimen?: SpecimenId; readonly plate?: Plate }) =>
  Predicate.isTagged(route, "Atlas")
    ? [Router.patchSearch(AppRoute, route, patch, { history: "push" }).pipe(Command.asNoop)]
    : []

const changeStates = ($: Up, states: (states: SpecimenStates) => SpecimenStates, edited = true) => {
  const next = states($.model.states)

  return $.evolve({
    states: () => next,
    drafts: () => draftsOf(next),
    reading: 0,
    step: AutoStep,
    compare: false,
    edited,
    revision: (n) => n + 1,
  })
}

const readingCount = ($: Up): number => shownOf($.queries, specimenOf($.model)).run?.report.readings.length ?? 0

const englishSentence = ($: Up, specimen: "telescope" | "timeflies", sentence: string, edited = true) =>
  changeStates(
    $,
    UiStruct.evolve(
      specimen === "telescope"
        ? { telescope: UiStruct.evolve({ sentence: () => sentence }) }
        : { timeflies: UiStruct.evolve({ sentence: () => sentence }) }
    ),
    edited
  )

const runEditorSource = ($: Up, source: string) => {
  const specimen = specimenOf($.model)

  switch (specimen) {
    case "telescope": {
      return changeStates($, UiStruct.evolve({ telescope: UiStruct.evolve({ lexicon: () => source }) }))
    }

    case "timeflies": {
      return changeStates($, UiStruct.evolve({ timeflies: UiStruct.evolve({ lexicon: () => source }) }))
    }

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
      const pattern = source.replace(/[\r\n]+$/u, "")
      const matched = presetOf(pattern)
      const next = changeStates($, UiStruct.evolve({ redos: UiStruct.evolve({ pattern: () => pattern }) }))

      return matched === null ? next : next.evolve({ redosBase: matched })
    }

    default: {
      return absurd<never>(specimen)
    }
  }
}

export const update = AppDef.update({
  ToggledSound: ($) => $.evolve({ muted: !$.model.muted }),
  ChangedRoute: ($, { route }) =>
    searchOf(route).specimen === specimenOf($.model)
      ? $.evolve({ route })
      : $.evolve({
          route,
          reading: 0,
          step: AutoStep,
          compare: false,
          brackets: false,
          edited: false,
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
  RequestedOpenEngineDialog: ($) => $.evolve({ engineOpen: true }),
  RequestedCloseEngineDialog: ($) => $.evolve({ engineOpen: false }),
  UpdatedDraft: ($, { text }) => {
    const specimen = specimenOf($.model)
    const clipped = text.slice(0, MAX_DRAFT)

    return $.evolve({
      drafts: (drafts) => ({ ...drafts, [specimen]: clipped }),
    })
  },
  SubmittedDraft: ($) => {
    const specimen = specimenOf($.model)
    const draft = $.model.drafts[specimen]
    const text = specimen === "redos" ? draft : normalized(draft)

    if ((specimen !== "redos" && text === "") || text === committedDraft(specimen, $.model.states)) {
      return $.model
    }

    switch (specimen) {
      case "telescope":
      case "timeflies": {
        return englishSentence($, specimen, text)
      }

      case "precedence": {
        return changeStates($, UiStruct.evolve({ precedence: UiStruct.evolve({ input: () => text }) }))
      }

      case "redos": {
        return changeStates($, UiStruct.evolve({ redos: UiStruct.evolve({ input: () => text }) }))
      }

      default: {
        return absurd<never>(specimen)
      }
    }
  },
  ClickedAppendPhrase: ($, { phrase }) => {
    const { sentence } = $.model.states.telescope

    if (!telescopePhrases.includes(phrase)) {
      return $.model
    }

    if (hasPhrase(sentence, phrase)) {
      const rest = withoutPhrase(sentence, phrase)

      return rest === "" ? $.model : englishSentence($, "telescope", rest)
    }

    return wordCount(sentence) <= 15 ? englishSentence($, "telescope", `${sentence} ${phrase}`) : $.model
  },
  ClickedResetSentence: ($) => englishSentence($, "telescope", telescopeSentence),
  ClickedPresetSentence: ($, { sentence }) =>
    timefliesPresets.includes(sentence) && sentence !== $.model.states.timeflies.sentence
      ? englishSentence($, "timeflies", sentence, false)
      : $.model,
  ClickedReading: ($, { index }) => (index >= 0 && index < readingCount($) ? $.evolve({ reading: index }) : $.model),
  ClickedPreviousReading: ($) => {
    const total = readingCount($)

    return total < 2 ? $.model : $.evolve({ reading: (reading) => (Math.min(reading, total - 1) - 1 + total) % total })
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
          }),
          false
        ).evolve({ precedenceBase: variant.value, precedenceEpoch: (n) => n + 1 })
  },
  ToggledRegexPreset: ($, { value }) => {
    const picked = firstOf(value)

    const preset =
      picked !== undefined && isPreset(picked) ? regexPresets.find((item) => item.value === picked) : undefined

    return preset === undefined || preset.pattern === $.model.states.redos.pattern
      ? $.model
      : changeStates($, UiStruct.evolve({ redos: UiStruct.evolve({ pattern: () => preset.pattern }) }), false).evolve({
          redosBase: preset.value,
          redosEpoch: (n) => n + 1,
        })
  },
  ToggledSubjectLength: ($, { value }) => {
    const n = Number(firstOf(value))

    return subjectLengths.includes(n) && subjectOf(n) !== $.model.states.redos.input
      ? changeStates($, UiStruct.evolve({ redos: UiStruct.evolve({ input: () => subjectOf(n) }) }), false)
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
      case "telescope": {
        return changeStates(
          $,
          UiStruct.evolve({ telescope: UiStruct.evolve({ lexicon: () => initialStates.telescope.lexicon }) })
        )
      }

      case "timeflies": {
        return changeStates(
          $,
          UiStruct.evolve({ timeflies: UiStruct.evolve({ lexicon: () => initialStates.timeflies.lexicon }) })
        )
      }

      case "precedence": {
        const current = $.model.states.precedence
        const variant = variantOf($.model.precedenceBase) ?? grammarVariants[0]

        return changeStates(
          $,
          UiStruct.evolve({
            precedence: () => ({ variant: variant.value, grammar: variant.grammar, input: current.input }),
          })
        )
      }

      case "redos": {
        const pattern = regexPresets.find((item) => item.value === $.model.redosBase)?.pattern ?? evilPattern

        return changeStates($, UiStruct.evolve({ redos: UiStruct.evolve({ pattern: () => pattern }) }))
      }

      default: {
        return absurd<never>(specimen)
      }
    }
  },
  AgentEditedSource: ($, { source }) => {
    const specimen = specimenOf($.model)
    const ran = source === editableOf(specimen, $.model.states) ? $.evolve({}) : runEditorSource($, source)

    switch (specimen) {
      case "precedence": {
        return ran.evolve({ precedenceEpoch: (n) => n + 1 })
      }

      case "redos": {
        return ran.evolve({ redosEpoch: (n) => n + 1 })
      }

      case "telescope":
      case "timeflies": {
        return ran.evolve({ lexiconEpoch: (n) => n + 1 })
      }

      default: {
        return absurd<never>(specimen)
      }
    }
  },
})
