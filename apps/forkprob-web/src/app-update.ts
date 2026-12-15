import { Command, Router, UiStruct } from "@effect/ui"
import { Predicate, Record, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

import {
  BayesKindSchema,
  DemoIdSchema,
  GRID,
  initialTrueSkill,
  MAX_MATCHES,
  MAX_PINGS,
  MAX_STEPS,
  nextMatch,
  pingAt,
  stepPingCell,
} from "#domain/demos"
import type { DemoId, BayesState, DemoStates } from "#domain/demos"
import { EngineModeSchema } from "#domain/engine"
import type { EngineMode } from "#domain/engine"
import {
  clueFor,
  hiddenAnswer,
  isWord,
  MAX_CLUES,
  nextMark,
  nextRandomSecret,
  normalizeGuess,
  openingClues,
  rescoreClues,
} from "#domain/wordle"
import { bundledModelSource } from "#services/prob-engine"

import { AppDef, demoOf, demosHref, searchOf } from "./app-state.ts"
import type { EditedSources } from "./app-state.ts"
import { AppRoute, PlateSchema } from "./routes.ts"
import type { LocationRoute, Plate } from "./routes.ts"

const isDemo = Schema.is(DemoIdSchema)

const isEngine = Schema.is(EngineModeSchema)

const isPlate = Schema.is(PlateSchema)

const isBayesKind = Schema.is(BayesKindSchema)

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

const numberOr = (text: string, fallback: number) => {
  const value = Number(text)

  return text.trim() !== "" && Number.isFinite(value) ? value : fallback
}

const anyUpdate = AppDef.update(($) => $.model)

type Up = Parameters<typeof anyUpdate>[0]

const patchSearch = (
  route: LocationRoute,
  patch: { readonly demo?: DemoId; readonly engine?: EngineMode; readonly plate?: Plate }
) =>
  Predicate.isTagged(route, "Lab")
    ? [Router.patchSearch(AppRoute, route, patch, { history: "push" }).pipe(Command.asNoop)]
    : []

const goodSources = ($: Up): EditedSources => {
  const demo = demoOf($.model)
  const result = $.queries.inference

  if (!AsyncResult.isSuccess(result) || result.waiting || result.value.demo !== demo) {
    return $.model.lastGood
  }

  return Record.set($.model.lastGood, demo, result.value.source)
}

const changeStates = ($: Up, states: (states: DemoStates) => DemoStates) =>
  $.evolve({ states, inspected: null, lastGood: () => goodSources($) })

const changeBayes = ($: Up, change: (state: BayesState) => BayesState) =>
  changeStates($, UiStruct.evolve({ bayes: change }))

const firstOf = (values: readonly string[]): string | undefined => values[0]

const addClue = ($: Up, word: string) =>
  $.model.states.wordle.clues.length >= MAX_CLUES
    ? $.evolve({ guess: "" })
    : $.evolve({
        guess: "",
        inspected: null,
        lastGood: () => goodSources($),
        states: UiStruct.evolve({
          wordle: UiStruct.evolve({ clues: (clues) => [...clues, clueFor(word, $.model.wordleSecret)] }),
        }),
      })

export const update = AppDef.update({
  ToggledSound: ($) => $.evolve({ muted: !$.model.muted }),
  ChangedRoute: ($, { route }) =>
    $.evolve({
      route,
      inspected: searchOf(route).demo === demoOf($.model) ? $.model.inspected : null,
      explainTopic: searchOf(route).demo === demoOf($.model) ? $.model.explainTopic : null,
    }),
  ClickedDemosLink: ($) => $.run(Router.Load.make({ href: demosHref }).pipe(Command.asNoop)),
  SelectedDemoTab: ($, { value }) =>
    isDemo(value) && value !== demoOf($.model) ? $.run(...patchSearch($.model.route, { demo: value })) : $.model,
  ToggledEngineSwitch: ($, { value }) => {
    const engine = firstOf(value)

    return engine !== undefined && isEngine(engine) && engine !== searchOf($.model.route).engine
      ? $.evolve({ inspected: null }).run(...patchSearch($.model.route, { engine }))
      : $.model
  },
  SelectedPlateTab: ($, { value }) =>
    isPlate(value) && value !== searchOf($.model.route).plate
      ? $.run(...patchSearch($.model.route, { plate: value }))
      : $.model,
  ClickedOpenFailure: ($) =>
    searchOf($.model.route).plate === "model" ? $.model : $.run(...patchSearch($.model.route, { plate: "model" })),
  ClickedTile: ($, { col, row }) => {
    const switchedFromSecret = $.model.wordleSecret !== null

    return $.evolve({
      inspected: null,
      lastGood: () => goodSources($),
      wordleSecret: null,
      wordleSecretHidden: false,
      wordleManualNote: switchedFromSecret ? true : $.model.wordleManualNote,
      states: UiStruct.evolve({
        wordle: UiStruct.evolve({
          clues: (clues) =>
            clues.map((clue, r) =>
              r === row
                ? UiStruct.evolve(clue, {
                    marks: (marks) => marks.map((mark, c) => (c === col ? nextMark(mark) : mark)),
                  })
                : clue
            ),
        }),
      }),
    })
  },
  ClickedGuessWord: ($, { word }) => {
    const guess = normalizeGuess(word)

    return guess === null ? $.model : addClue($, guess)
  },
  UpdatedGuess: ($, { text }) =>
    $.evolve({
      guess: text
        .toUpperCase()
        .replaceAll(/[^A-Z]/gu, "")
        .slice(0, 5),
    }),
  SubmittedGuess: ($) => {
    const word = normalizeGuess($.model.guess)

    return word === null ? $.model : addClue($, word)
  },
  ClickedResetClues: ($) =>
    $.evolve({
      inspected: null,
      lastGood: () => goodSources($),
      wordleSecret: hiddenAnswer,
      wordleSecretHidden: false,
      wordleManualNote: false,
      states: UiStruct.evolve({ wordle: UiStruct.evolve({ clues: () => openingClues }) }),
    }),
  ClickedClearClues: ($) =>
    $.evolve({
      inspected: null,
      lastGood: () => goodSources($),
      wordleManualNote: false,
      states: UiStruct.evolve({ wordle: UiStruct.evolve({ clues: () => [] }) }),
    }),
  SelectedSecretWord: ($, { word }) => {
    if (word === "") {
      return $.evolve({
        wordleSecret: null,
        wordleSecretHidden: false,
        wordleManualNote: false,
      })
    }

    if (!isWord(word)) {
      return $.model
    }

    return $.evolve({
      inspected: null,
      lastGood: () => goodSources($),
      wordleSecret: word,
      wordleManualNote: false,
      states: UiStruct.evolve({
        wordle: UiStruct.evolve({ clues: (clues) => rescoreClues(clues, word) }),
      }),
    })
  },
  ClickedRandomSecretWord: ($) => {
    const next = nextRandomSecret($.model.wordleSecret, $.model.wordleSecretDraw)

    return $.evolve({
      inspected: null,
      lastGood: () => goodSources($),
      wordleSecret: next,
      wordleSecretDraw: $.model.wordleSecretDraw + 1,
      wordleManualNote: false,
      states: UiStruct.evolve({
        wordle: UiStruct.evolve({ clues: (clues) => rescoreClues(clues, next) }),
      }),
    })
  },
  ToggledSecretVisibility: ($) =>
    $.model.wordleSecret === null ? $.model : $.evolve({ wordleSecretHidden: !$.model.wordleSecretHidden }),
  ClickedCell: ($, { x, y }) =>
    $.model.states.sonar.pings.length >= MAX_PINGS || x < 0 || y < 0 || x >= GRID || y >= GRID
      ? $.model
      : changeStates(
          $,
          UiStruct.evolve({
            sonar: (sonar) => UiStruct.evolve(sonar, { pings: (pings) => [...pings, pingAt(sonar, x, y)] }),
          })
        ),
  ClickedStepSubmarine: ($) => {
    const { sonar } = $.model.states

    if (sonar.steps >= MAX_STEPS || sonar.pings.length >= MAX_PINGS) {
      return $.model
    }

    const moved = UiStruct.evolve(sonar, { steps: (steps) => steps + 1 })
    const [x, y] = stepPingCell(moved)

    return changeStates(
      $,
      UiStruct.evolve({ sonar: () => UiStruct.evolve(moved, { pings: (pings) => [...pings, pingAt(moved, x, y)] }) })
    )
  },
  ClickedClearPings: ($) =>
    changeStates($, UiStruct.evolve({ sonar: UiStruct.evolve({ pings: () => [], steps: () => 0 }) })),
  MovedNoiseSlider: ($, { value }) =>
    changeStates(
      $,
      UiStruct.evolve({
        sonar: UiStruct.evolve({ sigma: (sigma) => clamp(Math.round(numberOr(value, sigma) * 100) / 100, 0.3, 1.6) }),
      })
    ),
  ToggledRevealSub: ($, { checked }) => $.evolve({ reveal: checked }),
  ToggledBayesKind: ($, { value }) => {
    const kind = firstOf(value)

    return kind === undefined || !isBayesKind(kind) ? $.model : changeBayes($, UiStruct.evolve({ kind: () => kind }))
  },
  MovedBayesSlider: ($, { field, value }) => {
    const limits = {
      prevalence: [0.001, 0.2],
      sensitivity: [0.5, 0.999],
      falsePositive: [0.005, 0.2],
      hostBias: [0, 1],
    } as const

    const [min, max] = limits[field]

    return changeBayes($, (state) => {
      const next = clamp(numberOr(value, state[field]), min, max)

      return { ...state, [field]: next }
    })
  },
  ToggledPositives: ($, { value }) => {
    const positives = Number(firstOf(value))

    return positives === 1 || positives === 2
      ? changeBayes($, UiStruct.evolve({ positives: () => positives }))
      : $.model
  },
  ToggledDoors: ($, { value }) => {
    const doors = Number(firstOf(value))

    return doors === 3 || doors === 4
      ? changeBayes($, UiStruct.evolve({ doors: () => doors, pick: (pick) => Math.min(pick, doors - 1) }))
      : $.model
  },
  ToggledPick: ($, { value }) => {
    const pick = Number(firstOf(value))

    return Number.isInteger(pick) && pick >= 0 && pick < $.model.states.bayes.doors
      ? changeBayes($, UiStruct.evolve({ pick: () => pick }))
      : $.model
  },
  ClickedFlipWinner: ($, { index }) =>
    changeStates(
      $,
      UiStruct.evolve({
        trueskill: UiStruct.evolve({
          matches: (matches) =>
            matches.map((match, i) =>
              i === index ? UiStruct.evolve(match, { winner: () => match.loser, loser: () => match.winner }) : match
            ),
        }),
      })
    ),
  ClickedMargin: ($, { index }) =>
    changeStates(
      $,
      UiStruct.evolve({
        trueskill: UiStruct.evolve({
          matches: (matches) =>
            matches.map((match, i) =>
              i === index ? UiStruct.evolve(match, { decisive: (decisive) => !decisive }) : match
            ),
        }),
      })
    ),
  ClickedAddMatch: ($) =>
    $.model.states.trueskill.matches.length >= MAX_MATCHES
      ? $.model
      : changeStates(
          $,
          UiStruct.evolve({
            trueskill: (state) => UiStruct.evolve(state, { matches: (matches) => [...matches, nextMatch(state)] }),
          })
        ),
  ClickedResetMatches: ($) => changeStates($, UiStruct.evolve({ trueskill: () => initialTrueSkill })),
  ClickedTreeNode: ($, { id }) => $.evolve({ inspected: $.model.inspected === id ? null : id }),
  RequestedRunEditor: ($, { source }) => {
    const demo = demoOf($.model)

    return $.evolve({
      inspected: null,
      lastGood: () => goodSources($),
      edits: (edits) => Record.set(edits, demo, source === bundledModelSource[demo] ? null : source),
    })
  },
  RequestedResetEditor: ($) => {
    const demo = demoOf($.model)

    return $.evolve({
      inspected: null,
      edits: (edits) => Record.set(edits, demo, null),
      lastGood: (lastGood) => Record.set(lastGood, demo, null),
    })
  },
  RequestedModelSource: ($, { demo, source }) => {
    const edit = source === null || source === bundledModelSource[demo] ? null : source

    return $.evolve({
      inspected: null,
      edits: (edits) => Record.set(edits, demo, edit),
      lastGood: () => (edit === null ? Record.set(goodSources($), demo, null) : goodSources($)),
      editorRevisions: (revisions) => Record.set(revisions, demo, revisions[demo] + 1),
    })
  },
  RequestedOpenEngineDialog: ($) => $.evolve({ engineOpen: true, explainTopic: null }),
  RequestedCloseEngineDialog: ($) => $.evolve({ engineOpen: false }),
  ToggledExplainGuide: ($) => $.evolve({ explainGuide: !$.model.explainGuide, explainTopic: null }),
  ToggledExplainTopic: ($, { topic }) => $.evolve({ explainTopic: $.model.explainTopic === topic ? null : topic }),
  ClosedExplain: ($) => {
    if ($.model.explainTopic !== null) {
      return $.evolve({ explainTopic: null })
    }

    return $.model.explainGuide ? $.evolve({ explainGuide: false }) : $.model
  },
})
