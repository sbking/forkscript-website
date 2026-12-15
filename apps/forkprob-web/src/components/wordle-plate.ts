import { Array as Arr, Predicate } from "effect"

import type { WordleState } from "#domain/demos"
import type { EngineMode, PosteriorEntry } from "#domain/engine"
import {
  hiddenAnswer,
  infoGain,
  solvedIn,
  normalizeGuess,
  openingClues,
  openingSurvivorWords,
  otherDictionaryWords,
  recommend,
} from "#domain/wordle"

import { AppMessage } from "../app-message.ts"
import { scenarioQuestion } from "./explain.ts"
import { bits, Caption, count, pct } from "./plate.ts"
import type { H } from "./plate.ts"

const markName = { absent: "absent", present: "present elsewhere", exact: "exact" } as const

export const outcomeName = (entry: PosteriorEntry): string =>
  Predicate.isString(entry.value) ? entry.value : entry.key

export const isWordPosterior = (posterior: readonly PosteriorEntry[], edited = false): boolean =>
  posterior.every((entry) => Predicate.isString(entry.value) && (!edited || /^[A-Z]{5}$/u.test(entry.value)))

export const isOpeningBoard = (
  clues: WordleState["clues"],
  secretWord: string | null = hiddenAnswer,
  secretHidden = false
): boolean =>
  secretWord === hiddenAnswer &&
  !secretHidden &&
  clues.length === openingClues.length &&
  clues.every((clue, row) => {
    const opening = Arr.getUnsafe(openingClues, row)

    return clue.guess === opening.guess && clue.marks.every((mark, col) => mark === opening.marks[col])
  })

export const limitNote = (max: number) => `Maximum ${max} clues reached — click Reset or Clear to try another sequence.`

interface WordleOptions {
  readonly state: WordleState
  readonly guess: string
  readonly secretWord: string | null
  readonly secretHidden: boolean
  readonly manualNote: boolean
  readonly posterior: readonly PosteriorEntry[] | null
  readonly support: number
  readonly empty: string | null
  readonly edited: boolean
  readonly mode: EngineMode
  readonly loading: boolean
  readonly maxClues: number
}

const SecretBar = (h: H, options: WordleOptions) => {
  const mode = options.secretHidden ? "hidden" : "auto"

  return h.div
    .class("wordle-secret-bar")
    .attrs({
      id: "wordle-secret-bar",
      "data-secret-mode": options.secretWord === null ? "manual" : mode,
    })
    .children(
      options.secretWord !== null && options.secretHidden
        ? h.span
            .class("secret-label")
            .children(h.span.class("only-wide").children("SECRET WORD"), h.span.class("only-narrow").children("SECRET"))
        : h.label
            .class("secret-label")
            .attr("for", "secret-word-select")
            .children(
              h.span.class("only-wide").children("SECRET WORD"),
              h.span.class("only-narrow").children("SECRET")
            ),
      options.secretWord !== null && options.secretHidden
        ? h.span
            .class("secret-masked")
            .attrs({ id: "secret-word-masked", "aria-label": "Secret word hidden" })
            .children(
              h.span.class("secret-dots").attr("aria-hidden", "true").children("•••••"),
              h.span.class("secret-hidden-tag").children("Hidden")
            )
        : h.select
            .class("secret-select", options.secretWord === null && "is-manual")
            .attrs({
              id: "secret-word-select",
              "aria-label": "Secret word",
            })
            .value(options.secretWord ?? "")
            .on("change", ({ value }) => AppMessage.SelectedSecretWord({ word: value }))
            .children(
              h.option.key("__manual__").attr("value", "").children("Manual colors (none)"),
              h.optgroup
                .key("opening")
                .attr("label", "Opening puzzle")
                .children(openingSurvivorWords.map((word) => h.option.key(word).attr("value", word).children(word))),
              h.optgroup
                .key("dictionary")
                .attr("label", "Full dictionary (A–Z)")
                .children(otherDictionaryWords.map((word) => h.option.key(word).attr("value", word).children(word)))
            ),
      h.button
        .class("btn", "btn-small")
        .attrs({
          type: "button",
          id: "random-secret-word",
          title: "Pick a random secret word from the dictionary",
        })
        .on("click", AppMessage.ClickedRandomSecretWord())
        .children("Random"),
      options.secretWord !== null &&
        h.button
          .class("btn", "btn-small", "btn-quiet")
          .attrs({
            type: "button",
            id: "toggle-secret-visibility",
            "aria-pressed": options.secretHidden ? "true" : "false",
            title: options.secretHidden ? "Reveal the secret word" : "Hide the secret word to play blind",
          })
          .on("click", AppMessage.ToggledSecretVisibility())
          .children(options.secretHidden ? "Reveal" : "Hide")
    )
}

const wordleHint = (wordsToClick: boolean, manual: boolean) => {
  if (!wordsToClick) {
    return { wide: "Click any tile to cycle absent / misplaced / exact.", narrow: "Tap a tile to cycle its color." }
  }

  if (manual) {
    return {
      wide: "Click any tile to cycle absent / misplaced / exact, or click a word below to guess it.",
      narrow: "Tap a tile to cycle its color; tap a word to guess it.",
    }
  }

  return {
    wide: "Click a word below to guess and auto-score, or click any tile for manual colors.",
    narrow: "Tap a word to auto-score; tap a tile for manual colors.",
  }
}

const WordleApparatus = (h: H, options: WordleOptions, wordsToClick: boolean, atLimit: boolean) => {
  const { state } = options
  const hint = wordleHint(wordsToClick, options.secretWord === null)
  const canAdd = normalizeGuess(options.guess) !== null && !atLimit

  const solvedGuesses = solvedIn(state.clues, options.secretWord, options.posterior)

  return h.div.class("wordle-apparatus").children(
    h.div
      .class("tile-grid")
      .attrs({ role: "group", "aria-label": "Clue rows: click a tile to cycle its feedback" })
      .children(
        state.clues.map((clue, row) =>
          h.div.class("tile-row").children(
            clue.guess.split("").map((letter, col) => {
              const mark = clue.marks[col] ?? "absent"

              return h.button
                .class("tile", `tile-${mark}`)
                .attrs({
                  type: "button",
                  "data-row": String(row),
                  "data-col": String(col),
                  "data-mark": mark,
                  "aria-label": `Clue ${row + 1}, letter ${col + 1} ${letter}: ${markName[mark]}. Click to cycle.`,
                })
                .on("click", AppMessage.ClickedTile({ row, col }))
                .children(letter)
            })
          )
        ),
        state.clues.length === 0 &&
          h.p
            .class("tile-empty")
            .children(
              options.edited
                ? "No clues entered — running your custom model with an empty clue list."
                : "No clues yet: every word in the dictionary is still possible."
            )
      ),
    h.div.class("wordle-controls").children(
      SecretBar(h, options),
      options.manualNote &&
        h.p
          .class("secret-note")
          .attrs({ id: "secret-manual-note", role: "status" })
          .children("Switched to manual colors — click tiles to customize, or choose a secret word above."),
      h.form
        .class("guess-form")
        .attr("aria-label", "Add a clue row")
        .on("submit", AppMessage.SubmittedGuess())
        .children(
          h.input
            .class("guess-input")
            .attrs({
              id: "guess-input",
              name: "guess",
              maxlength: "5",
              autocomplete: "off",
              spellcheck: "false",
              placeholder: "GUESS",
              "aria-label": "Five-letter guess",
              "aria-describedby": "wordle-hint",
            })
            .disabled(atLimit)
            .value(options.guess)
            .on("input", ({ value }) => AppMessage.UpdatedGuess({ text: value })),
          h.button
            .class("btn", "btn-primary")
            .attrs({ type: "submit", id: "add-guess" })
            .disabled(!canAdd)
            .children("Add clue"),
          h.button
            .class("btn")
            .attrs({ type: "button", id: "reset-clues" })
            .disabled(isOpeningBoard(state.clues, options.secretWord, options.secretHidden))
            .on("click", AppMessage.ClickedResetClues())
            .children("Reset"),
          h.button
            .class("btn", "btn-quiet")
            .attrs({ type: "button", id: "clear-clues" })
            .disabled(state.clues.length === 0)
            .on("click", AppMessage.ClickedClearClues())
            .children("Clear")
        ),
      solvedGuesses !== null &&
        h.p
          .class("wordle-solved-badge")
          .attrs({ id: "wordle-solved-badge", role: "status" })
          .children(
            h.span.class("wordle-solved-check").attr("aria-hidden", "true").children("✓"),
            `Solved in ${solvedGuesses} ${solvedGuesses === 1 ? "guess" : "guesses"}`
          ),
      atLimit
        ? h.p
            .class("apparatus-hint", "is-limit")
            .attrs({ id: "wordle-hint", role: "status" })
            .children(limitNote(options.maxClues))
        : h.p
            .class("apparatus-hint")
            .attr("id", "wordle-hint")
            .children(h.span.class("only-wide").children(hint.wide), h.span.class("only-narrow").children(hint.narrow))
    )
  )
}

const nextGuessNote = (options: WordleOptions, solved: boolean, atLimit: boolean) => {
  if (solved) {
    return options.mode === "exact"
      ? "Solved — only one candidate remains."
      : "Only one candidate appeared in this sample — switch to Exact to confirm."
  }

  return atLimit ? `${options.maxClues} clues used — reset or clear to try another sequence.` : null
}

export const WordlePlate = (h: H, options: WordleOptions) => {
  const { state } = options
  const posterior = options.posterior ?? []
  const support = Math.max(options.support, posterior.length)
  const truncated = support > posterior.length
  const atLimit = state.clues.length >= options.maxClues
  const words = isWordPosterior(posterior, options.edited)
  const scored = words && !truncated
  const recommendations = scored ? recommend(posterior) : []
  const shown = posterior.slice(0, 8)
  const wordsToClick = words && (shown.length > 0 || recommendations.length > 0)
  const top = shown[0]?.prob ?? 1
  const solved = shown.length === 1 && recommendations.every((entry) => entry.gain < 0.005)

  const guessNote = recommendations.length === 0 ? null : nextGuessNote(options, solved, atLimit)

  const posteriorChart = () =>
    h.div
      .class("post-chart")
      .attrs({ id: "wordle-posterior", "data-loading": String(options.loading) })
      .children(
        h.div
          .class("post-head")
          .children(
            h.span.class("post-head-label").children(words ? "SURVIVING ANSWERS" : "MODEL OUTCOMES"),
            h.span.class("post-head-col").children("PROBABILITY"),
            scored && h.span.class("post-head-col", "muted").children("INFO GAIN")
          ),
        !words &&
          h.p
            .class("post-custom")
            .attr("id", "wordle-custom")
            .children(
              "Custom model output: these outcomes aren't five-letter answers, so there is no next guess to suggest."
            ),
        shown.length === 0 && options.posterior !== null
          ? h.p
              .class("post-empty")
              .children(
                options.empty ?? "No word in the model's dictionary matches these clues. Cycle a tile or reset."
              )
          : shown.map((entry) => {
              const name = outcomeName(entry)

              const bar = [
                h.span.class("post-word").children(name),
                h.span
                  .class("post-track")
                  .children(h.span.class("post-bar").style({ width: `${((entry.prob / top) * 100).toFixed(2)}%` })),
                h.span.class("post-pct").children(pct(entry.prob)),
                scored && h.span.class("post-gain").children(`${infoGain(name, posterior).toFixed(2)} bits`),
              ]

              const guessable = words && normalizeGuess(name) !== null

              return guessable
                ? h.button
                    .class("post-row")
                    .key(name)
                    .attrs({
                      type: "button",
                      "data-word": name,
                      "aria-label": `Guess ${name}: probability ${pct(entry.prob)}`,
                    })
                    .disabled(atLimit)
                    .on("click", AppMessage.ClickedGuessWord({ word: name }))
                    .children(bar)
                : h.div
                    .class("post-row", "is-static", !words && "is-custom")
                    .key(name)
                    .attr("data-outcome", name)
                    .children(bar)
            }),
        support > shown.length &&
          h.p
            .class("post-more")
            .children(`+ ${count(support - shown.length)} smaller ${words ? "answers" : "outcomes"}`)
      )

  return h.div.class("fig", "fig-wordle").children(
    Caption(h, "FIG. 01", "Wordle · surviving candidates"),
    !options.edited &&
      h.p.class("scenario-lead").attr("id", "scenario-lead").children(scenarioQuestion("wordle", "medical")),
    WordleApparatus(h, options, wordsToClick, atLimit),
    posteriorChart(),
    truncated &&
      h.p
        .class("next-note")
        .attrs({ id: "wordle-truncated", role: "status" })
        .children(
          `Showing top ${shown.length} of ${count(support)} ${words ? "answers" : "outcomes"}.${
            words ? " Info gain needs every answer's probability, so no gain or next guess is shown." : ""
          }`
        ),
    guessNote !== null && h.p.class("next-note").attrs({ id: "next-guess-note", role: "status" }).children(guessNote),
    recommendations.length > 0 &&
      guessNote === null &&
      h.div.class("next-guess").children(
        h.span
          .class("next-label")
          .children(
            h.span
              .class("only-wide")
              .children("SUGGESTED NEXT GUESS · EXPECTED INFO GAIN (BITS) · BLUE = POSSIBLE ANSWER"),
            h.span.class("only-narrow").children("SUGGESTED NEXT GUESS · INFO GAIN · BLUE = POSSIBLE ANSWER")
          ),
        h.div.class("next-list").children(
          recommendations.map((entry) =>
            h.button
              .class("chip", entry.candidate && "chip-candidate")
              .key(entry.word)
              .attrs({ type: "button", "data-guess": entry.word, title: `Expected to remove ${bits(entry.gain)}` })
              .disabled(atLimit)
              .on("click", AppMessage.ClickedGuessWord({ word: entry.word }))
              .children(
                h.span.class("chip-word").children(entry.word),
                h.span.class("chip-bits").children(entry.gain.toFixed(2))
              )
          )
        )
      )
  )
}
