import { Mount } from "@effect/ui"
import { registerWebMcpToolsScoped, textResult } from "@forkscript-website/forkscript-runtime/webmcp"
import type {
  WebMcpJsonSchema,
  WebMcpRealm,
  WebMcpToolDefinition,
  WebMcpToolInput,
  WebMcpToolResult,
} from "@forkscript-website/forkscript-runtime/webmcp"
import { Duration, Effect, Option, Predicate, Queue, Schema, Stream, SubscriptionRef } from "effect"

import { explainEntryFor, xrayCopyFor } from "#components/Explain"
import { SpecimenId, specimenIds } from "#domain/Parse"
import {
  editableOf,
  evilPattern,
  grammarVariants,
  initialStates,
  lengthOf,
  linearPattern,
  regexPresets,
  specimenMeta,
  subjectLengths,
  subjectOf,
  telescopePhrases,
  telescopeSentence,
  timefliesPresets,
} from "#domain/Specimens"
import type { GrammarVariant, RegexPreset, SpecimenStates } from "#domain/Specimens"

import { AppMessage, ExplainTopic } from "../AppMessage.ts"
import { ForkparseSnapshot, PlateTab } from "./forkparse-snapshot.ts"
import type { ForkparseRegex } from "./forkparse-snapshot.ts"

type Snapshot = typeof ForkparseSnapshot.Type

type Specimen = SpecimenId

type SnapshotRegex = typeof ForkparseRegex.Type

interface Settled {
  readonly settled: boolean
  readonly snapshot: Snapshot
}

export interface ForkparseLab {
  readonly current: Effect.Effect<Snapshot>
  readonly send: (message: AppMessage) => Effect.Effect<void>
  readonly settle: (done: (snapshot: Snapshot) => boolean) => Effect.Effect<Settled>
}

export const defaultSettleTimeout = Duration.seconds(20)

export const makeForkparseLab = (
  state: SubscriptionRef.SubscriptionRef<Snapshot>,
  send: (message: AppMessage) => Effect.Effect<void>,
  timeout: Duration.Input = defaultSettleTimeout
): ForkparseLab => ({
  current: SubscriptionRef.get(state),
  send,
  settle: (done) =>
    SubscriptionRef.changes(state).pipe(
      Stream.filter(done),
      Stream.runHead,
      Effect.timeoutOption(timeout),
      Effect.map(Option.flatten),
      Effect.flatMap(
        Option.match({
          onNone: (): Effect.Effect<Settled> =>
            SubscriptionRef.get(state).pipe(Effect.map((snapshot) => ({ settled: false, snapshot }))),
          onSome: (snapshot): Effect.Effect<Settled> => Effect.succeed({ settled: true, snapshot }),
        })
      )
    ),
})

const MAX_INPUT = 120

const MAX_ENGLISH_WORDS = 15

const SpecimenChoice = Schema.Literals([...SpecimenId.literals, "time-flies"])

const specimenOfChoice = (choice: typeof SpecimenChoice.Type): Specimen =>
  choice === "time-flies" ? "timeflies" : choice

const normalized = (text: string): string => text.trim().replaceAll(/\s+/gu, " ")

const wordsOf = (text: string): readonly string[] => text.split(" ").filter((word) => word !== "")

const phraseAt = (sentence: string, phrase: string): number => {
  const words = wordsOf(sentence)
  const wanted = wordsOf(phrase)

  return words.findIndex((_, start) => wanted.every((word, offset) => words[start + offset] === word))
}

const hasPhrase = (sentence: string, phrase: string): boolean => phraseAt(sentence, phrase) !== -1

const withoutPhrase = (sentence: string, phrase: string): string => {
  const start = phraseAt(sentence, phrase)
  const words = wordsOf(sentence)

  return start === -1 ? sentence : [...words.slice(0, start), ...words.slice(start + wordsOf(phrase).length)].join(" ")
}

const committedBy: Readonly<Record<Specimen, (states: SpecimenStates) => string>> = {
  telescope: (states) => states.telescope.sentence,
  timeflies: (states) => states.timeflies.sentence,
  precedence: (states) => states.precedence.input,
  redos: (states) => states.redos.input,
}

const committedOf = (specimen: Specimen, states: SpecimenStates): string => committedBy[specimen](states)

const lexiconForm = "One `word: Tag | Tag` line per word; a word with two tags forks on both."

const specimenText: Readonly<
  Record<Specimen, { readonly input: string; readonly source: string; readonly form: string }>
> = {
  telescope: { input: "sentence", source: "lexicon", form: lexiconForm },
  timeflies: { input: "sentence", source: "lexicon", form: lexiconForm },
  precedence: {
    input: "expression",
    source: "bnf-grammar",
    form: "BNF lines like `E -> E + T | T`; left recursion is fine.",
  },
  redos: {
    input: "subject",
    source: "regex-pattern",
    form: "A regex using literals, ., ( ), |, *, +, ? and $, matched from the first character.",
  },
}

const presetPatternOf = (preset: RegexPreset): string =>
  regexPresets.find((item) => item.value === preset)?.pattern ?? evilPattern

const variantGrammarOf = (variant: GrammarVariant): string =>
  grammarVariants.find((each) => each.value === variant)?.grammar ?? initialStates.precedence.grammar

const bundledSourceBy: Readonly<Record<Specimen, (snapshot: Snapshot) => string>> = {
  telescope: () => initialStates.telescope.lexicon,
  timeflies: () => initialStates.timeflies.lexicon,
  precedence: (snapshot) => variantGrammarOf(snapshot.precedenceBase),
  redos: (snapshot) => presetPatternOf(snapshot.redosBase),
}

const bundledSourceOf = (snapshot: Snapshot): string => bundledSourceBy[snapshot.specimen](snapshot)

const deadEndsOf = (snapshot: Snapshot): number | null =>
  snapshot.telemetry === null ? null : snapshot.telemetry.branches - snapshot.telemetry.parses

const runOf = (snapshot: Snapshot) => ({
  running: snapshot.running,
  status: snapshot.status,
  failure: snapshot.failure,
  elapsedMs: snapshot.elapsedMs,
  telemetry: snapshot.telemetry === null ? null : { ...snapshot.telemetry, deadEnds: deadEndsOf(snapshot) },
})

const nextReadingOf = (snapshot: Snapshot) =>
  snapshot.readings.length < 2 ? null : (snapshot.readings[(snapshot.reading + 1) % snapshot.readings.length] ?? null)

const selectedOf = (snapshot: Snapshot) => ({
  index: snapshot.reading,
  of: snapshot.readings.length,
  reading: snapshot.readings[snapshot.reading] ?? null,
  compare: snapshot.compare,
  comparedWith: snapshot.compare ? nextReadingOf(snapshot) : null,
  brackets: snapshot.brackets,
})

const regexBriefOf = (regex: SnapshotRegex | null) =>
  regex === null ? null : { pattern: regex.pattern, matched: regex.matched, step: regex.step, frame: regex.frame }

const briefOf = (snapshot: Snapshot) => ({
  specimen: snapshot.specimen,
  input: committedOf(snapshot.specimen, snapshot.states),
  source: editableOf(snapshot.specimen, snapshot.states),
  running: snapshot.running,
  status: snapshot.status,
  failure: snapshot.failure,
  parses: snapshot.telemetry?.parses ?? null,
  forks: snapshot.telemetry?.forks ?? null,
  deadEnds: deadEndsOf(snapshot),
  capped: snapshot.telemetry?.capped ?? null,
  readings: snapshot.readings.length,
  selectedReading: snapshot.specimen === "redos" ? null : (snapshot.readings[snapshot.reading] ?? null),
  regex: regexBriefOf(snapshot.regex),
})

const isFixedVariant = (variant: GrammarVariant): boolean => variant === "fixed" || variant === "danglingFixed"

const presetsBy = {
  telescope: (snapshot: Snapshot) => ({
    original: { sentence: telescopeSentence, active: snapshot.states.telescope.sentence === telescopeSentence },
    phrases: telescopePhrases.map((phrase) => ({
      phrase,
      applied: hasPhrase(snapshot.states.telescope.sentence, phrase),
    })),
  }),
  timeflies: (snapshot: Snapshot) => ({
    sentences: timefliesPresets.map((sentence, index) => ({
      index,
      sentence,
      active: sentence === snapshot.states.timeflies.sentence,
    })),
  }),
  precedence: (snapshot: Snapshot) => ({
    grammars: grammarVariants.map((variant) => ({
      value: variant.value,
      label: variant.label,
      input: variant.input,
      active: variant.value === snapshot.states.precedence.variant,
    })),
    custom: snapshot.states.precedence.variant === "custom",
    fixApplied: isFixedVariant(snapshot.states.precedence.variant),
  }),
  redos: (snapshot: Snapshot) => ({
    patterns: regexPresets.map((preset) => ({
      value: preset.value,
      label: preset.label,
      pattern: preset.pattern,
      active: preset.pattern === snapshot.states.redos.pattern,
    })),
    lengths: subjectLengths.map((length) => ({ length, active: lengthOf(snapshot.states.redos.input) === length })),
    linearFixApplied: snapshot.states.redos.pattern === linearPattern,
  }),
}

const presetsOf = (snapshot: Snapshot) => presetsBy[snapshot.specimen](snapshot)

const fullStateOf = (snapshot: Snapshot) => {
  const meta = specimenMeta[snapshot.specimen]
  const text = specimenText[snapshot.specimen]
  const committed = committedOf(snapshot.specimen, snapshot.states)
  const source = editableOf(snapshot.specimen, snapshot.states)

  return {
    specimen: snapshot.specimen,
    title: meta.title,
    kicker: meta.kicker,
    specimens: specimenIds.map((id) => ({
      id,
      tab: specimenMeta[id].tab,
      title: specimenMeta[id].title,
      active: id === snapshot.specimen,
    })),
    plate: snapshot.plate,
    input: {
      kind: text.input,
      text: committed,
      unsubmittedDraft: snapshot.draft === committed ? null : snapshot.draft,
    },
    source: { kind: text.source, text: source, edited: source !== bundledSourceOf(snapshot), form: text.form },
    presets: presetsOf(snapshot),
    run: runOf(snapshot),
    tokens: snapshot.tokens,
    readings: { ...selectedOf(snapshot), list: snapshot.readings },
    regex: snapshot.regex,
    explain: { guideOpen: snapshot.explainOpen, topic: snapshot.explainTopic },
  }
}

const settledResult = <const Extra extends object>(outcome: Settled, extra: Extra) =>
  textResult({ settled: outcome.settled, ...extra, state: briefOf(outcome.snapshot) })

const fail = (message: string): Effect.Effect<WebMcpToolResult> => Effect.succeed(textResult(message, true))

const objectSchema = (
  properties: Readonly<Record<string, WebMcpJsonSchema>>,
  required: readonly string[] = []
): WebMcpJsonSchema => ({ type: "object", properties, required, additionalProperties: false })

const ranOn =
  (specimen: Specimen, expected: (states: SpecimenStates) => boolean) =>
  (snapshot: Snapshot): boolean =>
    snapshot.specimen === specimen && expected(snapshot.states) && !snapshot.running

const openingBy: Readonly<Record<Specimen, (states: SpecimenStates) => boolean>> = {
  telescope: ({ telescope }) =>
    telescope.sentence === initialStates.telescope.sentence && telescope.lexicon === initialStates.telescope.lexicon,
  timeflies: ({ timeflies }) =>
    timeflies.sentence === initialStates.timeflies.sentence && timeflies.lexicon === initialStates.timeflies.lexicon,
  precedence: ({ precedence }) =>
    precedence.variant === initialStates.precedence.variant &&
    precedence.grammar === initialStates.precedence.grammar &&
    precedence.input === initialStates.precedence.input,
  redos: ({ redos }) => redos.pattern === initialStates.redos.pattern && redos.input === initialStates.redos.input,
}

const unless = (same: boolean, ...messages: readonly AppMessage[]): readonly AppMessage[] => (same ? [] : messages)

const restorePrecedence = ({ precedence }: SpecimenStates): readonly AppMessage[] => {
  const opening = initialStates.precedence

  if (precedence.variant !== opening.variant || precedence.grammar !== opening.grammar) {
    return [AppMessage.ToggledGrammarVariant({ value: [opening.variant] })]
  }

  return unless(
    precedence.input === opening.input,
    AppMessage.UpdatedDraft({ text: opening.input }),
    AppMessage.SubmittedDraft()
  )
}

const restoreBy: Readonly<Record<Specimen, (states: SpecimenStates) => readonly AppMessage[]>> = {
  telescope: ({ telescope }) => [
    ...unless(telescope.sentence === telescopeSentence, AppMessage.ClickedResetSentence()),
    ...unless(
      telescope.lexicon === initialStates.telescope.lexicon,
      AppMessage.AgentEditedSource({ source: initialStates.telescope.lexicon })
    ),
  ],
  timeflies: ({ timeflies }) => [
    ...unless(
      timeflies.sentence === initialStates.timeflies.sentence,
      AppMessage.ClickedPresetSentence({ sentence: initialStates.timeflies.sentence })
    ),
    ...unless(
      timeflies.lexicon === initialStates.timeflies.lexicon,
      AppMessage.AgentEditedSource({ source: initialStates.timeflies.lexicon })
    ),
  ],
  precedence: restorePrecedence,
  redos: ({ redos }) => [
    ...unless(redos.pattern === initialStates.redos.pattern, AppMessage.ToggledRegexPreset({ value: ["evil"] })),
    ...unless(
      redos.input === initialStates.redos.input,
      AppMessage.ToggledSubjectLength({ value: [String(lengthOf(initialStates.redos.input))] })
    ),
  ],
}

const sendAll = (lab: ForkparseLab, messages: readonly AppMessage[]) =>
  Effect.forEach(messages, (message) => lab.send(message), { discard: true })

const restoreOpening = (lab: ForkparseLab) =>
  Effect.gen(function* restore() {
    const before = yield* lab.current
    const opening = ranOn(before.specimen, openingBy[before.specimen])

    yield* sendAll(lab, restoreBy[before.specimen](before.states))

    const restored = yield* lab.settle(opening)

    yield* sendAll(lab, [
      ...unless(restored.snapshot.reading === 0, AppMessage.ClickedReading({ index: 0 })),
      ...unless(!restored.snapshot.compare, AppMessage.ClickedCompareReadings()),
    ])

    return yield* lab.settle((snapshot) => opening(snapshot) && snapshot.reading === 0 && !snapshot.compare)
  })

const switchTo = (lab: ForkparseLab, specimen: Specimen) =>
  Effect.gen(function* switchSpecimen() {
    const before = yield* lab.current

    yield* sendAll(lab, unless(before.specimen === specimen, AppMessage.SelectedSpecimenTab({ value: specimen })))

    return yield* lab.settle((snapshot) => snapshot.specimen === specimen && !snapshot.running)
  })

const toolOf = <A>(name: string, input: Schema.Decoder<A>, handle: (value: A) => Effect.Effect<WebMcpToolResult>) =>
  Effect.fn(name)(function* decodeAndHandle(raw: WebMcpToolInput) {
    return yield* Schema.decodeEffect(input)(raw).pipe(
      Effect.matchEffect({
        onFailure: (error) => fail(`Invalid input for ${name}: ${error.message}`),
        onSuccess: handle,
      })
    )
  })

const GetStateInput = Schema.Struct({})

const SelectSpecimenInput = Schema.Struct({
  specimen: SpecimenChoice,
  reset: Schema.optionalKey(Schema.Boolean),
})

const SelectPresetInput = Schema.Struct({
  preset: Schema.optionalKey(Schema.String),
  phrase: Schema.optionalKey(Schema.String),
  length: Schema.optionalKey(Schema.Int),
  fix: Schema.optionalKey(Schema.Boolean),
  reset: Schema.optionalKey(Schema.Boolean),
})

type PresetInput = typeof SelectPresetInput.Type

const EditInput = Schema.Struct({
  specimen: Schema.optionalKey(SpecimenChoice),
  input: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(MAX_INPUT))),
  source: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1))),
  resetSource: Schema.optionalKey(Schema.Boolean),
})

const StepMove = Schema.Literals(["first-abort", "first", "previous", "next", "last", "match"])

const InspectInput = Schema.Struct({
  reading: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  move: Schema.optionalKey(Schema.Literals(["previous", "next"])),
  compare: Schema.optionalKey(Schema.Boolean),
  brackets: Schema.optionalKey(Schema.Boolean),
  step: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  stepTo: Schema.optionalKey(StepMove),
  plate: Schema.optionalKey(PlateTab),
})

type Inspect = typeof InspectInput.Type

const ExplainInput = Schema.Struct({
  topic: Schema.optionalKey(ExplainTopic),
  open: Schema.optionalKey(Schema.Boolean),
})

const selectSpecimen = (lab: ForkparseLab) => (input: typeof SelectSpecimenInput.Type) =>
  Effect.gen(function* selectSpecimenTool() {
    const specimen = specimenOfChoice(input.specimen)
    const before = yield* lab.current
    const switched = yield* switchTo(lab, specimen)
    const changed = before.specimen !== specimen
    const meta = specimenMeta[specimen]

    if (input.reset === false || !switched.settled) {
      return settledResult(switched, { changed, reset: false, title: meta.title })
    }

    const restored = yield* restoreOpening(lab)

    return settledResult(restored, {
      changed,
      reset: true,
      title: meta.title,
      kicker: meta.kicker,
      presets: presetsOf(restored.snapshot),
    })
  })

interface PresetPlan {
  readonly messages: readonly AppMessage[]
  readonly expected: (states: SpecimenStates) => boolean
  readonly applied: string
}

const telescopePhrasePlan = (sentence: string, phrase: string): PresetPlan | string => {
  if (!telescopePhrases.includes(phrase)) {
    return `Telescope phrases are: ${telescopePhrases.join(", ")}.`
  }

  const applied = hasPhrase(sentence, phrase)
  const target = applied ? withoutPhrase(sentence, phrase) : `${sentence} ${phrase}`

  if (target === "") {
    return `Removing "${phrase}" would leave an empty sentence.`
  }

  if (!applied && wordsOf(sentence).length > MAX_ENGLISH_WORDS) {
    return `The sentence already has ${wordsOf(sentence).length} words; remove a phrase first.`
  }

  return {
    messages: [AppMessage.ClickedAppendPhrase({ phrase })],
    expected: (states) => states.telescope.sentence === target,
    applied: applied ? `removed "${phrase}"` : `appended "${phrase}"`,
  }
}

const telescopePlan = (snapshot: Snapshot, input: PresetInput): PresetPlan | string => {
  const { sentence } = snapshot.states.telescope

  if (input.phrase !== undefined) {
    return telescopePhrasePlan(sentence, input.phrase)
  }

  if (input.preset === "original" || input.preset === telescopeSentence) {
    return {
      messages: [AppMessage.ClickedResetSentence()],
      expected: (states) => states.telescope.sentence === telescopeSentence,
      applied: "original sentence",
    }
  }

  return `Telescope takes phrase (${telescopePhrases.join(", ")}) to toggle a prepositional phrase, or preset "original".`
}

const timefliesPresetOf = (preset: string): string | undefined =>
  /^\d+$/u.test(preset)
    ? timefliesPresets[Number(preset)]
    : timefliesPresets.find((each) => each === normalized(preset).toLowerCase())

const timefliesPlan = (_snapshot: Snapshot, input: PresetInput): PresetPlan | string => {
  const sentence = timefliesPresetOf(input.preset ?? "")

  if (sentence === undefined) {
    return `Time Flies presets are: ${timefliesPresets.map((each, index) => `${index}: "${each}"`).join(", ")}.`
  }

  return {
    messages: [AppMessage.ClickedPresetSentence({ sentence })],
    expected: (states) => states.timeflies.sentence === sentence,
    applied: `preset "${sentence}"`,
  }
}

const isDangling = (snapshot: Snapshot): boolean =>
  [snapshot.states.precedence.variant, snapshot.precedenceBase].some(
    (variant) => variant === "dangling" || variant === "danglingFixed"
  )

const fixVariantOf = (snapshot: Snapshot, fix: boolean): string => {
  if (isDangling(snapshot)) {
    return fix ? "danglingFixed" : "dangling"
  }

  return fix ? "fixed" : "ambiguous"
}

const precedencePlan = (snapshot: Snapshot, input: PresetInput): PresetPlan | string => {
  const wanted = input.fix === undefined ? input.preset : fixVariantOf(snapshot, input.fix)
  const variant = grammarVariants.find((each) => each.value === wanted)

  if (variant === undefined) {
    return `Precedence presets are: ${grammarVariants.map((each) => each.value).join(", ")}; or pass fix: true/false.`
  }

  return {
    messages: [AppMessage.ToggledGrammarVariant({ value: [variant.value] })],
    expected: (states) => states.precedence.variant === variant.value && states.precedence.grammar === variant.grammar,
    applied: `${variant.label} grammar`,
  }
}

const redosPatternOf = (snapshot: Snapshot, input: PresetInput): string | undefined => {
  if (input.fix !== undefined) {
    return input.fix ? linearPattern : evilPattern
  }

  if (input.preset === undefined) {
    return snapshot.states.redos.pattern
  }

  return regexPresets.find((each) => each.value === input.preset || each.pattern === input.preset)?.pattern
}

const redosPlan = (snapshot: Snapshot, input: PresetInput): PresetPlan | string => {
  const pattern = redosPatternOf(snapshot, input)
  const preset = regexPresets.find((each) => each.pattern === pattern)

  if (pattern === undefined || preset === undefined) {
    return `ReDoS presets are: ${regexPresets.map((each) => `${each.value} (${each.pattern})`).join(", ")}; or pass fix: true for the linear a+$.`
  }

  if (input.length !== undefined && !subjectLengths.includes(input.length)) {
    return `ReDoS subject lengths are: ${subjectLengths.join(", ")}.`
  }

  const subject = input.length === undefined ? snapshot.states.redos.input : subjectOf(input.length)

  return {
    messages: [
      ...unless(pattern === snapshot.states.redos.pattern, AppMessage.ToggledRegexPreset({ value: [preset.value] })),
      ...unless(
        subject === snapshot.states.redos.input,
        AppMessage.ToggledSubjectLength({ value: [String(input.length)] })
      ),
    ],
    expected: (states) => states.redos.pattern === pattern && states.redos.input === subject,
    applied: `/${pattern}/ on ${JSON.stringify(subject)}`,
  }
}

const presetPlanBy: Readonly<Record<Specimen, (snapshot: Snapshot, input: PresetInput) => PresetPlan | string>> = {
  telescope: telescopePlan,
  timeflies: timefliesPlan,
  precedence: precedencePlan,
  redos: redosPlan,
}

const hasPresetChoice = (input: PresetInput): boolean =>
  [input.reset, input.preset, input.phrase, input.length, input.fix].some((value) => value !== undefined)

const selectPreset = (lab: ForkparseLab) => (input: PresetInput) =>
  Effect.gen(function* selectPresetTool() {
    if (!hasPresetChoice(input)) {
      return yield* fail("Pass preset, phrase, length, fix or reset. See forkparse_get_state presets for the options.")
    }

    const before = yield* lab.settle((snapshot) => !snapshot.running)

    if (input.reset === true) {
      const restored = yield* restoreOpening(lab)

      return settledResult(restored, { applied: "opening state", presets: presetsOf(restored.snapshot) })
    }

    const plan = presetPlanBy[before.snapshot.specimen](before.snapshot, input)

    if (Predicate.isString(plan)) {
      return yield* fail(plan)
    }

    yield* sendAll(lab, plan.messages)

    const outcome = yield* lab.settle(ranOn(before.snapshot.specimen, plan.expected))

    return settledResult(outcome, { applied: plan.applied, presets: presetsOf(outcome.snapshot) })
  })

const editSource = (lab: ForkparseLab, source: string) =>
  Effect.gen(function* editSourceStep() {
    const { specimen } = yield* lab.current
    const ran = specimen === "redos" ? source.replace(/[\r\n]+$/u, "") : source

    yield* lab.send(AppMessage.AgentEditedSource({ source }))

    return yield* lab.settle(ranOn(specimen, (states) => editableOf(specimen, states) === ran))
  })

const editCommitted = (lab: ForkparseLab, text: string) =>
  Effect.gen(function* editInputStep() {
    const { specimen } = yield* lab.current
    const committed = specimen === "redos" ? text : normalized(text)

    yield* sendAll(lab, [AppMessage.UpdatedDraft({ text }), AppMessage.SubmittedDraft()])

    return yield* lab.settle(ranOn(specimen, (states) => committedOf(specimen, states) === committed))
  })

const editProblemOf = (input: typeof EditInput.Type): string | null => {
  if (input.input === undefined && input.source === undefined && input.resetSource !== true) {
    return "Pass input (sentence, expression or subject), source (lexicon, grammar or regex) or resetSource."
  }

  if (input.source !== undefined && input.resetSource === true) {
    return "Pass either source or resetSource, not both."
  }

  return null
}

const editInput = (lab: ForkparseLab) => (input: typeof EditInput.Type) =>
  Effect.gen(function* editInputTool() {
    const problem = editProblemOf(input)

    if (problem !== null) {
      return yield* fail(problem)
    }

    const switched =
      input.specimen === undefined
        ? yield* lab.settle((snapshot) => !snapshot.running)
        : yield* switchTo(lab, specimenOfChoice(input.specimen))

    const { specimen } = switched.snapshot
    const text = specimenText[specimen]

    if (input.input !== undefined && specimen !== "redos" && normalized(input.input) === "") {
      return yield* fail(`The ${text.input} cannot be empty.`)
    }

    const source = input.resetSource === true ? bundledSourceOf(switched.snapshot) : input.source
    const afterSource = source === undefined ? switched : yield* editSource(lab, source)
    const outcome = input.input === undefined ? afterSource : yield* editCommitted(lab, input.input)

    return settledResult(outcome, {
      edited: {
        source: source === undefined ? null : text.source,
        input: input.input === undefined ? null : text.input,
      },
      run: runOf(outcome.snapshot),
      tokens: outcome.snapshot.tokens,
      readings: outcome.snapshot.readings.slice(0, 8).map((reading) => ({
        index: reading.index,
        gloss: reading.gloss,
        bracket: reading.bracket,
        value: reading.value,
      })),
    })
  })

interface InspectStep {
  readonly messages: readonly AppMessage[]
  readonly check: (snapshot: Snapshot) => boolean
}

type InspectPart = InspectStep | string | null

const noRedosLog = "Only the ReDoS specimen has a step log to scrub; switch with forkparse_select_specimen."

const stepBy: Readonly<Record<typeof StepMove.Type, (regex: SnapshotRegex) => number | string>> = {
  "first-abort": (regex) => regex.firstAbort,
  first: () => 0,
  previous: (regex) => Math.max(0, regex.step - 1),
  next: (regex) => Math.min(regex.framesLogged - 1, regex.step + 1),
  last: (regex) => regex.framesLogged - 1,
  match: (regex) =>
    regex.matchStep ??
    `/${regex.pattern}/ has no match frame in the log for ${JSON.stringify(regex.subject)}: every logged path rewound.`,
}

const platePart = (before: Snapshot, input: Inspect): InspectPart =>
  input.plate === undefined || input.plate === before.plate
    ? null
    : {
        messages: [AppMessage.SelectedPlateTab({ value: input.plate })],
        check: (snapshot) => snapshot.plate === input.plate,
      }

const readingTargetOf = (before: Snapshot, input: Inspect): number => {
  const total = before.readings.length

  if (input.reading !== undefined) {
    return input.reading
  }

  return input.move === "previous" ? (before.reading - 1 + total) % total : (before.reading + 1) % total
}

const readingPart = (before: Snapshot, input: Inspect): InspectPart => {
  if (input.reading === undefined && input.move === undefined) {
    return null
  }

  const total = before.readings.length

  if (before.specimen === "redos" || total === 0) {
    return `There are no readings to select on ${before.specimen}; use step or stepTo to scrub ReDoS frames.`
  }

  const target = readingTargetOf(before, input)

  if (target >= total) {
    return `Reading ${target} is out of range: this run lists ${total} readings (0-${total - 1}).`
  }

  return {
    messages: [AppMessage.ClickedReading({ index: target })],
    check: (snapshot) => snapshot.reading === target,
  }
}

const togglePart = (
  current: boolean,
  wanted: boolean | undefined,
  message: AppMessage,
  read: (snapshot: Snapshot) => boolean
): InspectPart =>
  wanted === undefined || wanted === current
    ? null
    : { messages: [message], check: (snapshot) => read(snapshot) === wanted }

const stepPart = (before: Snapshot, input: Inspect): InspectPart => {
  if (input.step === undefined && input.stepTo === undefined) {
    return null
  }

  const { regex } = before

  if (regex === null || regex.framesLogged === 0) {
    return noRedosLog
  }

  const target = input.step ?? stepBy[input.stepTo ?? "next"](regex)

  if (Predicate.isString(target)) {
    return target
  }

  if (target >= regex.framesLogged) {
    return `Step ${target} is out of range: the log holds frames 0-${regex.framesLogged - 1} of ${regex.frameTotal}.`
  }

  return {
    messages: [AppMessage.MovedStepScrubber({ value: String(target) })],
    check: (snapshot) => snapshot.regex?.step === target && !snapshot.regex.autoStep,
  }
}

const inspectParts = (before: Snapshot, input: Inspect): readonly InspectPart[] => [
  platePart(before, input),
  readingPart(before, input),
  togglePart(before.compare, input.compare, AppMessage.ClickedCompareReadings(), (snapshot) => snapshot.compare),
  togglePart(before.brackets, input.brackets, AppMessage.ClickedShowBrackets(), (snapshot) => snapshot.brackets),
  stepPart(before, input),
]

const inspectReading = (lab: ForkparseLab) => (input: Inspect) =>
  Effect.gen(function* inspectReadingTool() {
    const ready = yield* lab.settle((snapshot) => !snapshot.running)
    const parts = inspectParts(ready.snapshot, input)
    const problem = parts.find(Predicate.isString)

    if (problem !== undefined) {
      return yield* fail(problem)
    }

    const steps = parts.flatMap((part) => (part === null || Predicate.isString(part) ? [] : [part]))

    yield* sendAll(
      lab,
      steps.flatMap((step) => step.messages)
    )

    const outcome = yield* lab.settle((snapshot) => steps.every((step) => step.check(snapshot)))
    const { snapshot } = outcome

    return settledResult(outcome, {
      plate: snapshot.plate,
      tokens: snapshot.tokens.map((token) => token.text),
      selected: snapshot.specimen === "redos" ? null : selectedOf(snapshot),
      regex: snapshot.regex,
    })
  })

const explainContextOf = (snapshot: Snapshot) => ({ specimen: snapshot.specimen, plateTab: snapshot.plate })

const toggleGuide = (lab: ForkparseLab, open: boolean | undefined) =>
  Effect.gen(function* toggleGuideStep() {
    const before = yield* lab.current
    const wanted = open ?? !before.explainOpen

    yield* sendAll(lab, unless(wanted === before.explainOpen, AppMessage.ToggledExplainGuide()))

    const outcome = yield* lab.settle((snapshot) => snapshot.explainOpen === wanted)
    const callouts = Object.values(xrayCopyFor(explainContextOf(outcome.snapshot)))

    return settledResult(outcome, {
      guideOpen: wanted,
      guide: wanted ? callouts.map(({ body, num, title, topic }) => ({ num, title, body, topic })) : [],
      topics: ExplainTopic.literals,
    })
  })

const toggleTopic = (lab: ForkparseLab, topic: ExplainTopic, open: boolean | undefined) =>
  Effect.gen(function* toggleTopicStep() {
    const before = yield* lab.current
    const wasOpen = before.explainTopic === topic
    const wanted = open ?? !wasOpen

    yield* sendAll(lab, unless(wanted === wasOpen, AppMessage.ToggledExplainTopic({ topic })))

    const outcome = yield* lab.settle((snapshot) => (snapshot.explainTopic === topic) === wanted)
    const entry = explainEntryFor(topic, explainContextOf(outcome.snapshot))

    return settledResult(outcome, { topic, open: wanted, ...entry })
  })

const toggleExplain = (lab: ForkparseLab) => (input: typeof ExplainInput.Type) =>
  input.topic === undefined ? toggleGuide(lab, input.open) : toggleTopic(lab, input.topic, input.open)

export const forkparseTools = (
  lab: ForkparseLab,
  run: (effect: Effect.Effect<WebMcpToolResult>) => Promise<WebMcpToolResult>
): readonly WebMcpToolDefinition[] => {
  const getState = toolOf("forkparse_get_state", GetStateInput, () =>
    lab.current.pipe(Effect.map((snapshot) => textResult(fullStateOf(snapshot))))
  )

  const specimen = toolOf("forkparse_select_specimen", SelectSpecimenInput, selectSpecimen(lab))
  const preset = toolOf("forkparse_select_preset", SelectPresetInput, selectPreset(lab))
  const edit = toolOf("forkparse_edit_input", EditInput, editInput(lab))
  const inspect = toolOf("forkparse_inspect_reading", InspectInput, inspectReading(lab))
  const explain = toolOf("forkparse_toggle_explain", ExplainInput, toggleExplain(lab))

  return [
    {
      name: "forkparse_get_state",
      title: "Read the forkparse atlas",
      description:
        "Reads the live atlas: the active specimen (telescope, timeflies, precedence or redos) and the others, the input it parses, its lexicon, BNF grammar or regex, the presets and fixes on offer, the run's telemetry (parses, forks, dead ends, branch cap), the tokens, every listed reading with its gloss and bracketing, the selected reading, the ReDoS step the scrubber shows with its neighbours and the scaling curve, and the Explain state. Start here before teaching or changing anything.",
      inputSchema: objectSchema({}),
      annotations: { readOnlyHint: true, idempotentHint: true },
      execute: (input) => run(getState(input)),
    },
    {
      name: "forkparse_select_specimen",
      title: "Switch specimen",
      description:
        "Switches the atlas to another specimen plate and waits for its parse. By default it also restores the specimen's opening state (original sentence, bundled lexicon or grammar, the evil regex on a 12-character near miss) and the first reading; pass reset: false to keep earlier edits.",
      inputSchema: objectSchema(
        {
          specimen: { type: "string", enum: SpecimenChoice.literals },
          reset: { type: "boolean", description: "Restore the opening state (default true)." },
        },
        ["specimen"]
      ),
      annotations: { idempotentHint: true },
      execute: (input) => run(specimen(input)),
    },
    {
      name: "forkparse_select_preset",
      title: "Pick a preset or apply a fix",
      description:
        'Changes what the active specimen parses through its own controls. telescope: phrase toggles one of its prepositional phrases, preset "original" restores the sentence. timeflies: preset is one of its preset sentences (or its index). precedence: preset is ambiguous, fixed, dangling or danglingFixed, or fix: true/false applies or removes the layered fix. redos: preset is evil, fixed or overlap, length is the near-miss subject length, fix: true applies the linear a+$ fix and fix: false brings back the evil regex. reset: true restores the opening state. Waits for the run and returns the new parse counts.',
      inputSchema: objectSchema({
        preset: { type: "string", description: "A preset value for the active specimen." },
        phrase: { type: "string", enum: telescopePhrases, description: "Telescope only: toggle this phrase." },
        length: { type: "integer", enum: subjectLengths, description: "ReDoS only: the subject aⁿ! length." },
        fix: { type: "boolean", description: "Precedence or ReDoS: apply (true) or remove (false) the fix." },
        reset: { type: "boolean", description: "Restore the specimen's opening state." },
      }),
      annotations: { idempotentHint: true },
      execute: (input) => run(preset(input)),
    },
    {
      name: "forkparse_edit_input",
      title: "Edit the input or grammar and re-parse",
      description:
        "Edits the active specimen (or specimen, switching first without resetting) and re-runs the ForkScript parser live. input replaces the sentence, expression or ReDoS subject (at most 120 characters). source replaces the lexicon (telescope, timeflies: `word: Tag | Tag` lines), the BNF grammar (precedence: `E -> E + T | T` lines) or the regex pattern (redos), and the Live editor shows it. resetSource restores the bundled text. Returns the run's telemetry, any diagnostic with its line, and the first readings.",
      inputSchema: objectSchema({
        specimen: { type: "string", enum: SpecimenChoice.literals },
        input: { type: "string", maxLength: MAX_INPUT, description: "The sentence, expression or subject to parse." },
        source: { type: "string", minLength: 1, description: "The lexicon, BNF grammar or regex to run." },
        resetSource: { type: "boolean", description: "Restore the bundled lexicon, grammar or regex." },
      }),
      annotations: { destructiveHint: true },
      execute: (input) => run(edit(input)),
    },
    {
      name: "forkparse_inspect_reading",
      title: "Inspect a reading or scrub a ReDoS step",
      description:
        "Selects which parse the tree shows (reading index from 0, or move previous/next), toggles compare (dashed arcs to where the next reading attaches each phrase, English specimens) and brackets (each reading's labelled bracketing in the ledger), switches the companion plate (readings or grammar), and on ReDoS scrubs the backtracking log to step (a frame index) or stepTo (first-abort, first, previous, next, last, match). Returns the selected reading, or the frame with what the matcher had captured and did there.",
      inputSchema: objectSchema({
        reading: { type: "integer", minimum: 0, description: "Reading index, from 0." },
        move: { type: "string", enum: ["previous", "next"] },
        compare: { type: "boolean" },
        brackets: { type: "boolean" },
        step: { type: "integer", minimum: 0, description: "ReDoS: the frame index to show." },
        stepTo: { type: "string", enum: StepMove.literals },
        plate: { type: "string", enum: PlateTab.literals },
      }),
      annotations: { idempotentHint: true },
      execute: (input) => run(inspect(input)),
    },
    {
      name: "forkparse_toggle_explain",
      title: "Open the Explain guide",
      description:
        "Without topic: toggles (or sets, with open) the page-wide ? Explain guide and returns its callouts for the active specimen. With topic (specimen, visual, scaling, telemetry, readings, editor, code): opens or closes that inline ? explainer and returns what the viewer is looking at, what ForkScript is doing there and what to try next, so you can teach alongside the page.",
      inputSchema: objectSchema({
        topic: { type: "string", enum: ExplainTopic.literals },
        open: { type: "boolean", description: "Open (true) or close (false); toggles when omitted." },
      }),
      annotations: { idempotentHint: true },
      execute: (input) => run(explain(input)),
    },
  ]
}

export const serveForkparseWebMcp = (
  snapshot: Snapshot,
  changes: Stream.Stream<{ readonly snapshot: Snapshot }>,
  send: (message: AppMessage) => Effect.Effect<void>,
  realm: WebMcpRealm = globalThis
) =>
  Effect.gen(function* serve() {
    const state = yield* SubscriptionRef.make(snapshot)

    yield* Effect.forkScoped(Stream.runForEach(changes, (next) => SubscriptionRef.set(state, next.snapshot)))

    const context = yield* Effect.context()

    return yield* registerWebMcpToolsScoped(
      forkparseTools(makeForkparseLab(state, send), Effect.runPromiseWith(context)),
      realm
    )
  })

export const ForkparseWebMcp = Mount.makeStream(
  "ForkparseWebMcp",
  { args: { snapshot: ForkparseSnapshot } },
  (_node: HTMLElement, { snapshot }, changes) =>
    Stream.callback<AppMessage>((queue) =>
      serveForkparseWebMcp(snapshot, changes, (message) => Effect.asVoid(Queue.offer(queue, message)))
    )
)
