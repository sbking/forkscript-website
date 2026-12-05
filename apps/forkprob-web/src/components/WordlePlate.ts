/**
 * FIG. 01: Wordle. Letterpress clue tiles the user cycles (absent, present, exact), a guess field, and a Tufte bar
 * chart of the probability of each answer that survives the clues, beside how much it would tell you as a guess.
 *
 * An edited model may return something other than a five-letter word (a number, `"Heads"`): its outcomes are drawn
 * as they are, with no Wordle reading laid over them. At the clue limit every control that would add a row is
 * disabled, and says so.
 */
import type { WordleState } from "#domain/Demos"
import type { EngineMode, PosteriorEntry } from "#domain/Engine"
import {
  hiddenAnswer,
  infoGain,
  isExactClue,
  normalizeGuess,
  openingClues,
  openingSurvivorWords,
  otherDictionaryWords,
  recommend,
} from "#domain/Wordle"

import { AppMessage, type ExplainTopic } from "../AppMessage.ts"
import { ExplainButton, scenarioQuestion } from "./Explain.ts"
import { bits, CaptionHead, count, type H, pct } from "./Plate.ts"

const markName = { absent: "absent", present: "present elsewhere", exact: "exact" } as const

/** An outcome's name: the string the model returned, else its JSON. */
export const outcomeName = (entry: PosteriorEntry): string =>
  typeof entry.value === "string" ? entry.value : entry.key

/**
 * Whether a run's outcomes are answers the game can guess: a model that returns anything else is a custom model. The
 * bundled model returns lexicon words; an edit counts as Wordle only when every outcome is a five-letter capital word.
 */
export const isWordPosterior = (posterior: ReadonlyArray<PosteriorEntry>, edited = false): boolean =>
  posterior.every((entry) => typeof entry.value === "string" && (!edited || /^[A-Z]{5}$/.test(entry.value)))

/** Whether the board holds the canonical opening clues and default secret word: Reset would change nothing. */
export const isOpeningBoard = (
  clues: WordleState["clues"],
  secretWord: string | null = hiddenAnswer,
  secretHidden = false
): boolean =>
  secretWord === hiddenAnswer &&
  !secretHidden &&
  clues.length === openingClues.length &&
  clues.every((clue, row) => {
    const opening = openingClues[row]!
    return clue.guess === opening.guess && clue.marks.every((mark, col) => mark === opening.marks[col])
  })

export const limitNote = (max: number) => `Maximum ${max} clues reached — click Reset or Clear to try another sequence.`

export const WordlePlate = (
  h: H,
  options: {
    readonly state: WordleState
    readonly guess: string
    /** Selected secret word for auto-scoring clues, or `null` for manual tile colors. */
    readonly secretWord: string | null
    /** Whether the selected secret word is masked for blind play. */
    readonly secretHidden: boolean
    /** Whether clicking a tile just switched out of secret-word mode into manual colors. */
    readonly manualNote: boolean
    readonly posterior: ReadonlyArray<PosteriorEntry> | null
    /** How many distinct outcomes the run found: the posterior list holds only the most likely of them. */
    readonly support: number
    /** What an empty posterior means under the run's solver, when it is empty. */
    readonly empty: string | null
    /** The run on screen is the user's edit, not the bundled model. */
    readonly edited: boolean
    /** The solver of the run on screen: only Exact can say one candidate is all that remains. */
    readonly mode: EngineMode
    readonly loading: boolean
    /** The most clue rows the board takes. */
    readonly maxClues: number
    /** Active inline explain popover topic, if any. */
    readonly activeExplain?: ExplainTopic | null
  }
) => {
  const { state } = options
  const posterior = options.posterior ?? []
  const support = Math.max(options.support, posterior.length)
  // The run found more outcomes than its posterior list holds: a gain computed from the list alone would be wrong,
  // so the plate draws no gains and suggests no guess.
  const truncated = support > posterior.length
  const atLimit = state.clues.length >= options.maxClues
  const words = isWordPosterior(posterior, options.edited)
  const scored = words && !truncated
  const recommendations = scored ? recommend(posterior) : []
  const shown = posterior.slice(0, 8)
  // The hint offers a word to click only when one is on the page: an empty board has none.
  const wordsToClick = words && (shown.length > 0 || recommendations.length > 0)
  const top = shown[0]?.prob ?? 1
  const canAdd = normalizeGuess(options.guess) !== null && !atLimit
  // With one candidate left, or no room for another row, every suggestion would be a dead 0.00-bit chip: say why.
  const solved = shown.length === 1 && recommendations.every((entry) => entry.gain < 0.005)
  const solvedRowIndex = state.clues.findIndex(
    (clue) =>
      isExactClue(clue) &&
      (options.secretWord !== null
        ? clue.guess === options.secretWord
        : options.posterior === null || options.posterior.some((entry) => entry.value === clue.guess))
  )
  const solvedGuesses = solvedRowIndex >= 0 ? solvedRowIndex + 1 : null
  const guessNote =
    recommendations.length === 0
      ? null
      : solved
        ? options.mode === "exact"
          ? "Solved — only one candidate remains."
          : "Only one candidate appeared in this sample — switch to Exact to confirm."
        : atLimit
          ? `${options.maxClues} clues used — reset or clear to try another sequence.`
          : null
  return h.div.class("fig", "fig-wordle").children(
    CaptionHead(h, "FIG. 01", "Wordle · surviving candidates", {
      topic: "primary",
      label: "Explain the Wordle board and surviving answers",
      active: options.activeExplain === "primary",
    }),
    !options.edited &&
      h.p.class("scenario-lead").attr("id", "scenario-lead").children(scenarioQuestion("wordle", "medical")),
    h.div.class("wordle-apparatus").children(
      h.div
        .class("tile-grid")
        .attrs({ role: "group", "aria-label": "Clue rows: click a tile to cycle its feedback" })
        .children(
          state.clues.map((clue, row) =>
            h.div
              .class("tile-row")
              .key(`${row}-${clue.guess}`)
              .children(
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
        h.div
          .class("wordle-secret-bar")
          .attrs({
            id: "wordle-secret-bar",
            "data-secret-mode": options.secretWord === null ? "manual" : options.secretHidden ? "hidden" : "auto",
          })
          .children(
            options.secretWord !== null && options.secretHidden
              ? h.span
                  .class("secret-label")
                  .children(
                    h.span.class("only-wide").children("SECRET WORD"),
                    h.span.class("only-narrow").children("SECRET")
                  )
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
                      .children(
                        openingSurvivorWords.map((word) => h.option.key(word).attr("value", word).children(word))
                      ),
                    h.optgroup
                      .key("dictionary")
                      .attr("label", "Full dictionary (A–Z)")
                      .children(
                        otherDictionaryWords.map((word) => h.option.key(word).attr("value", word).children(word))
                      )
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
          ),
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
            // Neither ever does nothing when clicked: Reset is off on the opening board, Clear on an empty one.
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
              .children(
                // A custom model's outcomes aren't guess rows, and an empty board has none: the hint promises only the tiles.
                h.span
                  .class("only-wide")
                  .children(
                    wordsToClick
                      ? options.secretWord !== null
                        ? "Click a word below to guess and auto-score, or click any tile for manual colors."
                        : "Click any tile to cycle absent / misplaced / exact, or click a word below to guess it."
                      : "Click any tile to cycle absent / misplaced / exact."
                  ),
                h.span
                  .class("only-narrow")
                  .children(
                    wordsToClick
                      ? options.secretWord !== null
                        ? "Tap a word to auto-score; tap a tile for manual colors."
                        : "Tap a tile to cycle its color; tap a word to guess it."
                      : "Tap a tile to cycle its color."
                  )
              )
      )
    ),
    h.div
      .class("post-chart")
      .attrs({ id: "wordle-posterior", "data-loading": String(options.loading) })
      .children(
        h.div.class("post-head").children(
          h.span.class("post-head-label").children(
            words ? "SURVIVING ANSWERS" : "MODEL OUTCOMES",
            ExplainButton(h, {
              topic: "evidence",
              label: "Explain probability bars and info gain",
              active: options.activeExplain === "evidence",
              compact: true,
            })
          ),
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
                  .children(
                    h.span.class("post-bar").style({ width: `${Math.max(1.5, (entry.prob / top) * 100).toFixed(1)}%` })
                  ),
                h.span.class("post-pct").children(pct(entry.prob)),
                // Every answer drawn gets its own gain, whether or not the lexicon the suggestions rank holds it.
                scored && h.span.class("post-gain").children(`${infoGain(name, posterior).toFixed(2)} bits`),
              ]
              // A row is a guess only when its outcome is a five-letter word and the board has room for it.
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
      ),
    truncated &&
      h.p
        .class("next-note")
        .attrs({ id: "wordle-truncated", role: "status" })
        .children(
          `Showing top ${shown.length} of ${count(support)} ${words ? "answers" : "outcomes"}.` +
            (words ? " Info gain needs every answer's probability, so no gain or next guess is shown." : "")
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
