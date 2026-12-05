import { Router } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { assert, describe, layer } from "@effect/vitest"
import { webMcpInspector } from "@forkscript-website/forkscript-runtime/webmcp"
import type { WebMcpRealm, WebMcpToolInput } from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Schema, Stream, SubscriptionRef } from "effect"

import { initialStates, linearPattern, telescopeLexicon, telescopeSentence } from "#domain/Specimens"

import { AppNoDeps, requestOf, searchOf, webMcpSnapshotOf } from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import { ParseEngine } from "../src/services/ParseEngine.ts"
import { serveForkparseWebMcp } from "../src/webmcp/forkparse-webmcp.ts"
import { atlasAt, PrecomputedEngine } from "./fixtures.ts"

const Reading = Schema.Struct({ index: Schema.Int, gloss: Schema.String, bracket: Schema.String })

const Frame = Schema.Struct({ index: Schema.Int, kind: Schema.String, action: Schema.String, captured: Schema.String })

const Brief = Schema.Struct({
  settled: Schema.Boolean,
  state: Schema.Struct({
    specimen: Schema.String,
    input: Schema.String,
    source: Schema.String,
    running: Schema.Boolean,
    status: Schema.String,
    failure: Schema.NullOr(Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) })),
    parses: Schema.NullOr(Schema.Int),
    forks: Schema.NullOr(Schema.Int),
    deadEnds: Schema.NullOr(Schema.Int),
    readings: Schema.Int,
    selectedReading: Schema.NullOr(Reading),
    regex: Schema.NullOr(
      Schema.Struct({ pattern: Schema.String, matched: Schema.Boolean, step: Schema.Int, frame: Schema.NullOr(Frame) })
    ),
  }),
})

const FullState = Schema.Struct({
  specimen: Schema.String,
  specimens: Schema.Array(Schema.Struct({ id: Schema.String, active: Schema.Boolean })),
  plate: Schema.String,
  input: Schema.Struct({ kind: Schema.String, text: Schema.String }),
  source: Schema.Struct({ kind: Schema.String, text: Schema.String, edited: Schema.Boolean }),
  presets: Schema.Struct({
    phrases: Schema.Array(Schema.Struct({ phrase: Schema.String, applied: Schema.Boolean })),
  }),
  run: Schema.Struct({
    status: Schema.String,
    telemetry: Schema.Struct({ parses: Schema.Int, forks: Schema.Int, deadEnds: Schema.Int }),
  }),
  readings: Schema.Struct({ index: Schema.Int, of: Schema.Int, list: Schema.Array(Reading) }),
  regex: Schema.Null,
  explain: Schema.Struct({ guideOpen: Schema.Boolean, topic: Schema.NullOr(Schema.String) }),
})

const Inspected = Schema.Struct({
  plate: Schema.String,
  selected: Schema.NullOr(
    Schema.Struct({
      index: Schema.Int,
      of: Schema.Int,
      reading: Schema.NullOr(Reading),
      compare: Schema.Boolean,
      comparedWith: Schema.NullOr(Reading),
      brackets: Schema.Boolean,
    })
  ),
  regex: Schema.NullOr(
    Schema.Struct({
      step: Schema.Int,
      autoStep: Schema.Boolean,
      firstAbort: Schema.Int,
      framesLogged: Schema.Int,
      frame: Schema.NullOr(Frame),
      nearby: Schema.Array(Frame),
    })
  ),
})

const Explained = Schema.Struct({
  guideOpen: Schema.optionalKey(Schema.Boolean),
  guide: Schema.optionalKey(Schema.Array(Schema.Struct({ title: Schema.String, topic: Schema.String }))),
  topic: Schema.optionalKey(Schema.String),
  open: Schema.optionalKey(Schema.Boolean),
  title: Schema.optionalKey(Schema.String),
  lookingAt: Schema.optionalKey(Schema.String),
  forkscript: Schema.optionalKey(Schema.String),
})

const openAtlas = Effect.gen(function* openAtlas() {
  const engine = yield* ParseEngine
  const s = yield* Story.make(AppNoDeps, { route: atlasAt() })

  const loadParses = Effect.suspend(() => {
    const request = requestOf(s.model)

    return request === undefined || !s.queries.parses.waiting
      ? Effect.void
      : engine.run(request).pipe(
          Effect.match({
            onFailure: (error) => {
              s.loadFailed("parses", error)
            },
            onSuccess: (run) => {
              s.loaded("parses", run)
            },
          })
        )
  })

  yield* loadParses

  const views = yield* SubscriptionRef.make(webMcpSnapshotOf(s.model, s.queries))

  const deliver = (message: AppMessage) =>
    Effect.gen(function* deliverMessage() {
      s.send(message)

      if (AppMessage.guards.SelectedSpecimenTab(message) || AppMessage.guards.SelectedPlateTab(message)) {
        const search = searchOf(s.model.route)

        const patch = AppMessage.guards.SelectedSpecimenTab(message)
          ? { specimen: message.value, plate: search.plate }
          : { specimen: search.specimen, plate: message.value }

        s.resolve(Router.PatchSearch, "navigated").send(AppMessage.ChangedRoute({ route: atlasAt(patch) }))
      }

      yield* loadParses
      yield* SubscriptionRef.set(views, webMcpSnapshotOf(s.model, s.queries))
    })

  const realm: WebMcpRealm = { document: {} }
  const changes = Stream.map(SubscriptionRef.changes(views), (snapshot) => ({ snapshot }))

  yield* serveForkparseWebMcp(yield* SubscriptionRef.get(views), changes, deliver, realm)

  const inspector = webMcpInspector(realm)

  assert.isDefined(inspector)

  const call = (name: string, input: WebMcpToolInput = {}) => Effect.promise(() => inspector.callTool(name, input))

  const decoded =
    <A>(schema: Schema.Decoder<A>) =>
    (name: string, input: WebMcpToolInput = {}) =>
      Effect.gen(function* callDecoded() {
        const result = yield* call(name, input)

        assert.isUndefined(result.isError, JSON.stringify(result.content))

        return yield* Schema.decodeUnknownEffect(schema)(result.structuredContent)
      })

  return { s, inspector, call, decoded }
})

layer(PrecomputedEngine, { timeout: 120_000 })("forkparse WebMCP", (it) => {
  describe("registration", () => {
    it.effect("lists the six forkparse tools, with only the state reader marked read-only", () =>
      Effect.gen(function* listsSixTools() {
        const { inspector } = yield* openAtlas
        const tools = inspector.listTools()

        assert.deepStrictEqual(
          tools.map((tool) => tool.name),
          [
            "forkparse_get_state",
            "forkparse_select_specimen",
            "forkparse_select_preset",
            "forkparse_edit_input",
            "forkparse_inspect_reading",
            "forkparse_toggle_explain",
          ]
        )
        assert.deepStrictEqual(
          tools.filter((tool) => tool.annotations?.readOnlyHint === true).map((tool) => tool.name),
          ["forkparse_get_state"]
        )
      }).pipe(Effect.scoped)
    )

    it.effect("unregisters every tool when the mount's scope closes", () =>
      Effect.gen(function* unregistersOnClose() {
        const listed = yield* openAtlas.pipe(
          Effect.map(({ inspector }) => inspector),
          Effect.scoped
        )

        assert.deepStrictEqual(listed.listTools(), [])
      })
    )
  })

  describe("forkparse_get_state", () => {
    it.effect("reads the telescope sentence's two readings, telemetry, phrases and specimens", () =>
      Effect.gen(function* readsTelescope() {
        const { decoded } = yield* openAtlas
        const state = yield* decoded(FullState)("forkparse_get_state")

        assert.strictEqual(state.specimen, "telescope")
        assert.deepStrictEqual(
          state.specimens.map((each) => each.id),
          ["telescope", "timeflies", "precedence", "redos"]
        )
        assert.strictEqual(state.input.text, telescopeSentence)
        assert.strictEqual(state.source.text, telescopeLexicon)
        assert.isFalse(state.source.edited)
        assert.strictEqual(state.run.status, "SETTLED")
        assert.strictEqual(state.run.telemetry.parses, 2)
        assert.isAbove(state.run.telemetry.forks, 0)
        assert.strictEqual(state.readings.list.length, 2)
        assert.strictEqual(state.readings.index, 0)
        assert.isTrue(state.presets.phrases.every((phrase) => !phrase.applied))
        assert.isFalse(state.explain.guideOpen)
      }).pipe(Effect.scoped)
    )
  })

  describe("forkparse_select_specimen", () => {
    it.effect("switches to ReDoS and reports the evil regex's dead ends", () =>
      Effect.gen(function* switchesToRedos() {
        const { decoded, s } = yield* openAtlas
        const result = yield* decoded(Brief)("forkparse_select_specimen", { specimen: "redos" })

        assert.isTrue(result.settled)
        assert.strictEqual(searchOf(s.model.route).specimen, "redos")
        assert.strictEqual(result.state.specimen, "redos")
        assert.strictEqual(result.state.regex?.pattern, initialStates.redos.pattern)
        assert.isFalse(result.state.regex?.matched)
        assert.isAbove(result.state.deadEnds ?? 0, 100)
      }).pipe(Effect.scoped)
    )

    it.effect("accepts time-flies, and restores a specimen's opening unless reset is false", () =>
      Effect.gen(function* restoresOpening() {
        const { decoded } = yield* openAtlas

        const edited = yield* decoded(Brief)("forkparse_edit_input", {
          specimen: "time-flies",
          input: "fruit flies like a banana",
        })

        assert.strictEqual(edited.state.specimen, "timeflies")
        assert.strictEqual(edited.state.input, "fruit flies like a banana")

        yield* decoded(Brief)("forkparse_select_specimen", { specimen: "telescope" })

        const kept = yield* decoded(Brief)("forkparse_select_specimen", { specimen: "timeflies", reset: false })

        assert.strictEqual(kept.state.input, "fruit flies like a banana")

        yield* decoded(Brief)("forkparse_select_specimen", { specimen: "telescope" })

        const reset = yield* decoded(Brief)("forkparse_select_specimen", { specimen: "time-flies" })

        assert.isTrue(reset.settled)
        assert.strictEqual(reset.state.input, initialStates.timeflies.sentence)
        assert.isAbove(reset.state.parses ?? 0, 1)
      }).pipe(Effect.scoped)
    )

    it.effect("rejects a specimen the atlas doesn't have", () =>
      Effect.gen(function* rejectsUnknown() {
        const { call } = yield* openAtlas
        const result = yield* call("forkparse_select_specimen", { specimen: "garden-path" })

        assert.isTrue(result.isError)
        assert.match(result.content[0]?.text ?? "", /Invalid input for forkparse_select_specimen/u)
      }).pipe(Effect.scoped)
    )
  })

  describe("forkparse_select_preset", () => {
    it.effect("appends a prepositional phrase and the parses grow from 2 to 5", () =>
      Effect.gen(function* appendsPhrase() {
        const { decoded } = yield* openAtlas
        const result = yield* decoded(Brief)("forkparse_select_preset", { phrase: "in the park" })

        assert.isTrue(result.settled)
        assert.strictEqual(result.state.input, `${telescopeSentence} in the park`)
        assert.strictEqual(result.state.parses, 5)

        const removed = yield* decoded(Brief)("forkparse_select_preset", { phrase: "in the park" })

        assert.strictEqual(removed.state.input, telescopeSentence)
        assert.strictEqual(removed.state.parses, 2)
      }).pipe(Effect.scoped)
    )

    it.effect("applies the ReDoS linear fix and the layered precedence fix", () =>
      Effect.gen(function* appliesFixes() {
        const { decoded } = yield* openAtlas
        const evil = yield* decoded(Brief)("forkparse_select_specimen", { specimen: "redos" })
        const linear = yield* decoded(Brief)("forkparse_select_preset", { fix: true })

        assert.strictEqual(linear.state.regex?.pattern, linearPattern)
        assert.isBelow(linear.state.deadEnds ?? Number.POSITIVE_INFINITY, evil.state.deadEnds ?? 0)

        const shorter = yield* decoded(Brief)("forkparse_select_preset", { preset: "evil", length: 6 })

        assert.strictEqual(shorter.state.regex?.pattern, initialStates.redos.pattern)
        assert.strictEqual(shorter.state.input, "aaaaaa!")

        yield* decoded(Brief)("forkparse_select_specimen", { specimen: "precedence" })

        const fixed = yield* decoded(Brief)("forkparse_select_preset", { fix: true })

        assert.strictEqual(fixed.state.parses, 1)
        assert.include(fixed.state.source, "T -> T * F | F")
      }).pipe(Effect.scoped)
    )

    it.effect("refuses a preset the active specimen doesn't offer", () =>
      Effect.gen(function* refusesPreset() {
        const { call } = yield* openAtlas
        const wrong = yield* call("forkparse_select_preset", { phrase: "under the bridge" })
        const nothing = yield* call("forkparse_select_preset", {})

        assert.isTrue(wrong.isError)
        assert.match(wrong.content[0]?.text ?? "", /Telescope phrases are/u)
        assert.isTrue(nothing.isError)
      }).pipe(Effect.scoped)
    )
  })

  describe("forkparse_edit_input", () => {
    it.effect("re-parses an edited expression, then a custom grammar the editor remounts on", () =>
      Effect.gen(function* editsPrecedence() {
        const { decoded, s } = yield* openAtlas

        yield* decoded(Brief)("forkparse_select_specimen", { specimen: "precedence" })

        const expression = yield* decoded(Brief)("forkparse_edit_input", { input: "1 + 2" })

        assert.strictEqual(expression.state.input, "1 + 2")
        assert.strictEqual(expression.state.parses, 1)

        const epoch = s.model.precedenceEpoch
        const grammar = "E -> E + E | num"
        const custom = yield* decoded(Brief)("forkparse_edit_input", { source: grammar, input: "1 + 2 + 3" })

        assert.strictEqual(custom.state.source, grammar)
        assert.strictEqual(custom.state.parses, 2)
        assert.strictEqual(s.model.states.precedence.variant, "custom")
        assert.strictEqual(s.model.precedenceEpoch, epoch + 1)

        const reset = yield* decoded(Brief)("forkparse_edit_input", { resetSource: true })

        assert.strictEqual(reset.state.source, initialStates.precedence.grammar)
      }).pipe(Effect.scoped)
    )

    it.effect("runs an edited lexicon on a fresh editor and refuses an empty sentence", () =>
      Effect.gen(function* editsLexicon() {
        const { call, decoded, s } = yield* openAtlas
        const lexicon = telescopeLexicon.replace("saw: Verb", "saw: Verb | Noun")
        const result = yield* decoded(Brief)("forkparse_edit_input", { source: lexicon })

        assert.strictEqual(result.state.source, lexicon)
        assert.strictEqual(s.model.lexiconEpoch, 1)
        assert.isFalse(result.state.running)

        const empty = yield* call("forkparse_edit_input", { input: "   " })

        assert.isTrue(empty.isError)
      }).pipe(Effect.scoped)
    )
  })

  describe("forkparse_inspect_reading", () => {
    it.effect("selects a reading, compares it with the next and shows brackets", () =>
      Effect.gen(function* inspectsReading() {
        const { call, decoded, s } = yield* openAtlas

        const result = yield* decoded(Inspected)("forkparse_inspect_reading", {
          reading: 1,
          compare: true,
          brackets: true,
        })

        assert.strictEqual(result.selected?.index, 1)
        assert.strictEqual(result.selected?.of, 2)
        assert.isTrue(result.selected?.compare)
        assert.strictEqual(result.selected?.comparedWith?.index, 0)
        assert.isTrue(result.selected?.brackets)
        assert.strictEqual(s.model.reading, 1)

        const outOfRange = yield* call("forkparse_inspect_reading", { reading: 9 })

        assert.isTrue(outOfRange.isError)
      }).pipe(Effect.scoped)
    )

    it.effect("scrubs the ReDoS log from its first abort, one step at a time", () =>
      Effect.gen(function* scrubsRedos() {
        const { decoded, s } = yield* openAtlas

        yield* decoded(Brief)("forkparse_select_specimen", { specimen: "redos" })

        const abort = yield* decoded(Inspected)("forkparse_inspect_reading", { stepTo: "first-abort" })

        assert.strictEqual(abort.regex?.frame?.kind, "abort")
        assert.strictEqual(abort.regex?.step, abort.regex?.firstAbort)
        assert.isFalse(abort.regex?.autoStep)

        const next = yield* decoded(Inspected)("forkparse_inspect_reading", { stepTo: "next" })

        assert.strictEqual(next.regex?.step, (abort.regex?.step ?? 0) + 1)
        assert.strictEqual(s.model.step, next.regex?.step)

        const first = yield* decoded(Inspected)("forkparse_inspect_reading", { step: 0 })

        assert.strictEqual(first.regex?.frame?.index, 0)
        assert.isAbove(first.regex?.nearby.length ?? 0, 1)
      }).pipe(Effect.scoped)
    )
  })

  describe("forkparse_toggle_explain", () => {
    it.effect("opens the guide with its callouts, then one inline topic", () =>
      Effect.gen(function* explains() {
        const { decoded, s } = yield* openAtlas
        const guide = yield* decoded(Explained)("forkparse_toggle_explain", { open: true })

        assert.isTrue(guide.guideOpen)
        assert.strictEqual(guide.guide?.length, 4)
        assert.isTrue(s.model.explainOpen)

        const topic = yield* decoded(Explained)("forkparse_toggle_explain", { topic: "scaling" })

        assert.isTrue(topic.open)
        assert.isAbove(topic.title?.length ?? 0, 0)
        assert.isAbove(topic.forkscript?.length ?? 0, 0)
        assert.strictEqual(s.model.explainTopic, "scaling")

        const closed = yield* decoded(Explained)("forkparse_toggle_explain", { topic: "scaling", open: false })

        assert.isFalse(closed.open)
        assert.isNull(s.model.explainTopic)
      }).pipe(Effect.scoped)
    )
  })
})
