import { Router } from "@effect/ui"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { assert, describe, it } from "@effect/vitest"
import { registerWebMcpTools, webMcpInspector } from "@forkscript-website/forkscript-runtime/webmcp"
import type {
  WebMcpClient,
  WebMcpInspector,
  WebMcpRealm,
  WebMcpToolDefinition,
  WebMcpToolInput,
} from "@forkscript-website/forkscript-runtime/webmcp"
import { Effect, Exit, Ref, Schema, Stream } from "effect"
import type { Cause } from "effect"
import { AsyncResult } from "effect/reactivity"

import type { InferenceFailed, InferenceRun } from "#domain/engine"
import { hiddenAnswer, openingClues } from "#domain/wordle"
import { bundledModelSource, ProbEngine } from "#services/prob-engine"

import type { AppModel } from "../src/app-state.ts"
import { requestOf } from "../src/app-state.ts"
import { App, webMcpSnapshotOf } from "../src/app.ts"
import { AppRoute } from "../src/routes.ts"
import { ForkprobWebMcp } from "../src/webmcp/agent-bridge.ts"
import { forkprobToolNames, forkprobWebMcpTools } from "../src/webmcp/forkprob-tools.ts"
import type { ForkprobPort } from "../src/webmcp/forkprob-tools.ts"
import { appAt, BundledRuns } from "./fixtures.ts"

const client: WebMcpClient = { requestUserInteraction: (interaction) => interaction() }

const ToolState = Schema.Struct({
  demo: Schema.Struct({ id: Schema.String }),
  solver: Schema.String,
  plate: Schema.String,
  status: Schema.String,
  model: Schema.Struct({ source: Schema.String, edited: Schema.Boolean }),
  telemetry: Schema.NullOr(
    Schema.Struct({ solver: Schema.String, prunedPaths: Schema.Int, worlds: Schema.Int, support: Schema.Int })
  ),
  wordle: Schema.Struct({
    clues: Schema.Array(Schema.Struct({ guess: Schema.String })),
    mode: Schema.String,
    secretWord: Schema.NullOr(Schema.String),
    secretDisplay: Schema.NullOr(Schema.String),
    secretHidden: Schema.Boolean,
  }),
  explain: Schema.Struct({
    guide: Schema.Boolean,
    topic: Schema.NullOr(Schema.String),
    lesson: Schema.NullOr(Schema.Struct({ title: Schema.String })),
  }),
})

const ToolPayload = Schema.Struct({
  note: Schema.String,
  state: ToolState,
  lesson: Schema.optionalKey(Schema.Struct({ title: Schema.String, tryThis: Schema.String })),
  guide: Schema.optionalKey(Schema.Array(Schema.Struct({ topic: Schema.String, title: Schema.String }))),
})

const toolNamed = (tools: readonly WebMcpToolDefinition[], name: string) => {
  const tool = tools.find((candidate) => candidate.name === name)

  if (tool === undefined) {
    throw new Error(`No tool named ${name}`)
  }

  return tool
}

const call = (tools: readonly WebMcpToolDefinition[], name: string, input: WebMcpToolInput = {}) =>
  Effect.promise(() => Promise.resolve(toolNamed(tools, name).execute(input, client)))

const callOk = (tools: readonly WebMcpToolDefinition[], name: string, input: WebMcpToolInput = {}) =>
  call(tools, name, input).pipe(
    Effect.flatMap((result) => {
      assert.isUndefined(result.isError, result.content[0]?.text)

      return Schema.decodeUnknownEffect(ToolPayload)(result.structuredContent)
    }),
    Effect.orDie
  )

const inspectorOf = (realm: WebMcpRealm): WebMcpInspector => {
  const inspector = webMcpInspector(realm)

  if (inspector === undefined) {
    throw new Error("The realm has no WebMCP inspector")
  }

  return inspector
}

const playApp = HtmlPlay.make(App, Router.props(AppRoute))

const modelOf = (root: { readonly model: () => AppModel | undefined }) => {
  const model = root.model()

  if (model === undefined) {
    throw new Error("The app has no model")
  }

  return model
}

const playTools = Effect.gen(function* playToolsGen() {
  const p = yield* playApp
  const engine = yield* ProbEngine
  const version = yield* Ref.make(0)

  const snapshotNow = Effect.gen(function* snapshotGen() {
    const model = modelOf(p.root)
    const request = requestOf(model)
    const exit = request === undefined ? undefined : yield* Effect.exit(engine.run(request))

    const inference: AsyncResult.AsyncResult<InferenceRun, InferenceFailed> =
      exit === undefined
        ? AsyncResult.initial()
        : Exit.match(exit, {
            onSuccess: (run) => AsyncResult.success(run),
            onFailure: (cause: Cause.Cause<InferenceFailed>) => AsyncResult.failure(cause),
          })

    return {
      version: yield* Ref.get(version),
      snapshot: webMcpSnapshotOf(model, { inference, fallback: AsyncResult.initial() }),
    }
  })

  const port: ForkprobPort = {
    current: snapshotNow,
    changes: Stream.fromEffect(snapshotNow),
    dispatch: (message) =>
      p.mounted(ForkprobWebMcp, message).pipe(Effect.andThen(Ref.update(version, (n) => n + 1)), Effect.orDie),
  }

  const tools = yield* forkprobWebMcpTools(port)

  return { p, tools, model: () => modelOf(p.root) }
})

describe("WebMCP registration", () => {
  it.effect("registers all six forkprob tools, with only the state reader marked read-only", () =>
    Effect.gen(function* registersTools() {
      const port: ForkprobPort = {
        current: Effect.die("unused"),
        changes: Stream.empty,
        dispatch: () => Effect.void,
      }

      const tools = yield* forkprobWebMcpTools(port)
      const realm = { document: {} }
      const handle = registerWebMcpTools(tools, realm)
      const inspector = inspectorOf(realm)
      const listed = inspector.listTools()
      assert.deepStrictEqual(
        listed.map((tool) => tool.name),
        [...forkprobToolNames]
      )
      assert.deepStrictEqual(
        listed.filter((tool) => tool.annotations?.readOnlyHint === true).map((tool) => tool.name),
        ["forkprob_get_state"]
      )
      const invalid = yield* Effect.promise(() => inspector.callTool("forkprob_select_demo", { demo: "chess" }))
      assert.isTrue(invalid.isError)
      assert.match(invalid.content[0]?.text ?? "", /^Invalid input/u)
      handle.dispose()
      assert.deepStrictEqual(inspector.listTools(), [])
    })
  )
})

it.layer(appAt("/"), { buildPerTest: true })("WebMCP tools on the running app", (appIt) => {
  appIt.effect("reads the demo, solver, model source, telemetry and Wordle board", () =>
    Effect.gen(function* readsState() {
      const { wordleExact } = yield* BundledRuns
      const { tools } = yield* playTools
      const payload = yield* callOk(tools, "forkprob_get_state")
      assert.strictEqual(payload.state.demo.id, "wordle")
      assert.strictEqual(payload.state.solver, "exact")
      assert.strictEqual(payload.state.status, "ready")
      assert.strictEqual(payload.state.model.source, bundledModelSource.wordle)
      assert.isFalse(payload.state.model.edited)
      assert.strictEqual(payload.state.telemetry?.prunedPaths, wordleExact.report.prunedWorlds)
      assert.strictEqual(payload.state.telemetry?.worlds, wordleExact.report.worlds)
      assert.deepStrictEqual(
        payload.state.wordle.clues.map((clue) => clue.guess),
        openingClues.map((clue) => clue.guess)
      )
      assert.strictEqual(payload.state.wordle.secretWord, hiddenAnswer)
      assert.strictEqual(payload.state.wordle.mode, "secret")
    })
  )

  appIt.effect("switches the solver and the demo through the page's own messages", () =>
    Effect.gen(function* switchesSolverAndDemo() {
      const { model, tools } = yield* playTools
      const router = yield* Router.Router
      const particles = yield* callOk(tools, "forkprob_set_solver", { solver: "particles" })
      assert.strictEqual(particles.state.solver, "particles")
      assert.strictEqual(particles.state.telemetry?.solver, "particles")
      assert.strictEqual(router.location().url, "/?engine=smc")
      const sonar = yield* callOk(tools, "forkprob_select_demo", { demo: "sonar" })
      assert.strictEqual(sonar.state.demo.id, "sonar")
      assert.strictEqual(model().route._tag, "Lab")
      assert.strictEqual(router.location().url, "/?demo=sonar&engine=smc")
    })
  )

  appIt.effect("plays Wordle: a hidden secret, a guess, a refused word, clear and reset", () =>
    Effect.gen(function* playsWordle() {
      const { model, tools } = yield* playTools

      const hidden = yield* callOk(tools, "forkprob_wordle_action", {
        action: "set_secret",
        word: "foist",
        hidden: true,
      })

      assert.strictEqual(model().wordleSecret, "FOIST")
      assert.isTrue(model().wordleSecretHidden)
      assert.isNull(hidden.state.wordle.secretWord)
      assert.strictEqual(hidden.state.wordle.secretDisplay, "•••••")
      const read = yield* callOk(tools, "forkprob_get_state")
      assert.isNull(read.state.wordle.secretWord)
      const guessed = yield* callOk(tools, "forkprob_wordle_action", { action: "guess", word: "joust" })
      assert.deepStrictEqual(
        guessed.state.wordle.clues.map((clue) => clue.guess),
        ["CRANE", "SLOTH", "JOUST"]
      )
      const refused = yield* call(tools, "forkprob_wordle_action", { action: "set_secret", word: "qzxvw" })
      assert.isTrue(refused.isError)
      assert.match(refused.content[0]?.text ?? "", /not a secret word forkprob knows/u)
      const manual = yield* callOk(tools, "forkprob_wordle_action", { action: "set_secret", word: "manual" })
      assert.strictEqual(manual.state.wordle.mode, "manual")
      const cleared = yield* callOk(tools, "forkprob_wordle_action", { action: "clear" })
      assert.lengthOf(cleared.state.wordle.clues, 0)
      const reset = yield* callOk(tools, "forkprob_wordle_action", { action: "reset" })
      assert.lengthOf(reset.state.wordle.clues, openingClues.length)
      assert.strictEqual(reset.state.wordle.secretWord, hiddenAnswer)
    })
  )

  appIt.effect("teaches with the Guide and an anchored popover, then closes both", () =>
    Effect.gen(function* teachesExplainers() {
      const { model, tools } = yield* playTools
      const guide = yield* callOk(tools, "forkprob_toggle_explain", { target: "guide", open: true })
      assert.isTrue(model().explainGuide)
      assert.lengthOf(guide.guide ?? [], 5)
      const trace = yield* callOk(tools, "forkprob_toggle_explain", { target: "trace" })
      assert.strictEqual(model().explainTopic, "trace")
      assert.isAbove(trace.lesson?.title.length ?? 0, 0)
      assert.strictEqual(trace.state.explain.lesson?.title, trace.lesson?.title)

      for (const target of ["solver", "telemetry", "primary", "evidence", "model"] as const) {
        const other = yield* callOk(tools, "forkprob_toggle_explain", { target, open: true })
        assert.strictEqual(model().explainTopic, target)
        assert.isAbove(other.lesson?.title.length ?? 0, 0)
      }

      yield* callOk(tools, "forkprob_toggle_explain", { target: "close" })
      assert.isFalse(model().explainGuide)
      assert.isNull(model().explainTopic)
    })
  )
})

it.layer(appAt("/?plate=model"), { buildPerTest: true })("WebMCP model edits on the running app", (appIt) => {
  appIt.effect("runs an agent's model edit, shows it in a fresh editor, and resets to the bundled model", () =>
    Effect.gen(function* runsAgentEdit() {
      const { model, p, tools } = yield* playTools
      const source = `${bundledModelSource.wordle}\n// tuned by an agent`
      const ran = yield* callOk(tools, "forkprob_edit_model_code", { action: "run", source })
      assert.strictEqual(model().edits.wordle, source)
      assert.strictEqual(model().editorRevisions.wordle, 1)
      assert.strictEqual(ran.state.plate, "model")
      assert.strictEqual(ran.state.model.source, source)
      assert.isTrue(ran.state.model.edited)
      yield* p.expect(HtmlLocator.role("textbox", { name: "Model TypeScript source" })).toHaveValue(source)
      const reset = yield* callOk(tools, "forkprob_edit_model_code", { action: "reset" })
      assert.isNull(model().edits.wordle)
      assert.strictEqual(reset.state.model.source, bundledModelSource.wordle)
      yield* p
        .expect(HtmlLocator.role("textbox", { name: "Model TypeScript source" }))
        .toHaveValue(bundledModelSource.wordle)
    })
  )
})
