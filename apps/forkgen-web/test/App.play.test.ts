// @vitest-environment happy-dom
/**
 * The whole studio on `TestHost`, as someone uses it: real clicks and keys, Router history, the real inline solver
 * behind every Command. Back and Forward bring each seed's workspace back as it was left (its constraint switches, its
 * plate, its replay step, its view switches) without solving again, and the same session reaches the same state whenever the render flush runs
 * (`TestHost.layer({ flush })`).
 */
import { Router } from "@effect/ui"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Schedule, Schema } from "effect"

import { lastStep } from "#domain/Replay"
import { defaultSeed } from "#domain/Sheet"

import { App, AppModel, constraintsOf } from "../src/App.ts"
import { AppRoute, studioOf } from "../src/routes.ts"
import { SolverClient } from "../src/services/SolverClient.ts"
import { generatorCode } from "../src/services/SolverEngine.ts"
import { defaultRequest, holdingServices, initialReport, TestServices } from "./fixtures.ts"

const byId = (id: string) => Locator.attr("id", id)

/** The browser entry's services at `url`, on a TestHost whose render flush runs as `flush` says. */
const pageAt = (url: string, flush: TestHost.Flush = "queued", services: typeof TestServices = TestServices) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), services).pipe(Layer.provideMerge(TestHost.layer({ flush })))

const start = HtmlPlay.make(App, Router.props(AppRoute))

type AppPlay = Effect.Success<typeof start>

/** Retries an assertion until it holds: the VM answers on real `setImmediate` turns, which a settle doesn't wait for. */
const eventually = <E>(assertion: Effect.Effect<void, E>) =>
  assertion.pipe(
    // A failed expectation is a defect: retry on any cause, and report the last one.
    Effect.sandbox,
    Effect.retry({ schedule: Schedule.spaced("20 millis"), times: 500 }),
    Effect.catch((cause) => Effect.failCause(cause))
  )

const status = (play: AppPlay, value: string) =>
  eventually(play.expect(byId("status-badge")).toHaveAttribute("data-status", value))

const sheet = (play: AppPlay, name: RegExp) =>
  eventually(play.expect(HtmlLocator.role("tab", { name })).toHaveAttribute("aria-selected", "true"))

const isModel = Schema.is(AppModel)

/** How many solves the session has started, as Commands and as query fetches. */
const solves = (play: AppPlay) => ({
  commands: play.root.log().filter((entry) => entry._tag === "CommandStarted" && entry.name === "forkgen/RunSolve")
    .length,
  fetches: play.root.fetches().length,
})

describe("App play", () => {
  it.live(
    "solves sheet by sheet, and comes back to the same plates on Back and Forward",
    () =>
      Effect.gen(function* () {
        const play = yield* start
        yield* status(play, "verified")
        yield* play.expect(byId("seed-input")).toHaveValue(String(defaultSeed))

        // A sheet tab is a real navigation, and the new sheet solves in the VM.
        yield* play.click(HtmlLocator.role("tab", { name: /03 Circuit/ }))
        yield* sheet(play, /03 Circuit/)
        yield* eventually(play.expect(Locator.className("plate-pcb")).toExist())
        yield* status(play, "verified")
        yield* play.click(byId("seed-next"))
        yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed + 1)))

        const router = yield* Router.Router
        assert.strictEqual(yield* router.back, "navigated")
        yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed)))
        yield* sheet(play, /03 Circuit/)
        assert.strictEqual(yield* router.back, "navigated")
        yield* sheet(play, /Dungeon/)
        yield* eventually(play.expect(Locator.className("plate-dungeon")).toExist())
        yield* status(play, "verified")
        assert.strictEqual(yield* router.forward, "navigated")
        yield* sheet(play, /03 Circuit/)
        yield* eventually(play.expect(Locator.className("plate-pcb")).toExist())
        yield* status(play, "verified")
      }).pipe(Effect.scoped, Effect.provide(pageAt("/"))),
    120_000
  )

  it.live(
    "Back restores a seed's switches, plate, replay step, heatmap and ghosts together, and Forward the next's, with no solve",
    () =>
      Effect.gen(function* () {
        const report = yield* initialReport("dungeon")
        const total = report.events.length
        const play = yield* start
        yield* status(play, "verified")
        // Seed 58: two steps back from the end, heatmap off, ghosts off (the default), every default switch.
        yield* play.click(byId("step-prev"))
        yield* play.click(byId("step-prev"))
        yield* play.click(byId("heatmap"))
        yield* play.expect(byId("step-pos")).toHaveText(`Step ${total - 2} / ${total}`)
        yield* play.expect(byId("heatmap")).toHaveAttribute("aria-checked", "false")
        yield* play.expect(byId("ghosts")).toHaveAttribute("aria-checked", "false")
        yield* play.expect(byId("c-sealCorridors")).toHaveAttribute("aria-checked", "false")
        // Seed 59 starts from the switches the last plate left, then seals the corridors (proved impossible), turns the
        // heatmap back on, the ghosts on, and steps back once.
        yield* play.click(byId("seed-next"))
        yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed + 1)))
        yield* status(play, "verified")
        yield* play.expect(byId("heatmap")).toHaveAttribute("aria-checked", "false")
        yield* play.click(byId("c-sealCorridors"))
        yield* status(play, "unsat")
        yield* play.expect(byId("c-sealCorridors")).toHaveAttribute("aria-checked", "true")
        yield* play.click(byId("heatmap"))
        yield* play.click(byId("ghosts"))
        yield* play.expect(byId("heatmap")).toHaveAttribute("aria-checked", "true")
        yield* play.expect(byId("ghosts")).toHaveAttribute("aria-checked", "true")
        yield* play.click(byId("step-prev"))
        const solver = yield* SolverClient
        const sealedReport = yield* Effect.orDie(
          solver.solve({
            ...defaultRequest("dungeon", defaultSeed + 1),
            constraints: { ...defaultRequest("dungeon").constraints, sealCorridors: true },
          })
        )
        const sealed = `Step ${sealedReport.events.length - 1} / ${sealedReport.events.length}`
        yield* play.expect(byId("step-pos")).toHaveText(sealed)
        const before = solves(play)

        const router = yield* Router.Router
        assert.strictEqual(yield* router.back, "navigated")
        yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed)))
        // Seed 58 as it was left: its own switches beside its own verified plate.
        yield* status(play, "verified")
        yield* play.expect(byId("c-sealCorridors")).toHaveAttribute("aria-checked", "false")
        yield* play.expect(byId("plate-seed")).toHaveAttribute("data-seed", String(defaultSeed))
        yield* play.expect(byId("step-pos")).toHaveText(`Step ${total - 2} / ${total}`)
        yield* play.expect(Locator.className("plate-svg")).toHaveAttribute("data-step", String(lastStep(report) - 2))
        yield* play.expect(byId("heatmap")).toHaveAttribute("aria-checked", "false")
        yield* play.expect(Locator.className("heatmap")).toBeAbsent()
        yield* play.expect(byId("ghosts")).toHaveAttribute("aria-checked", "false")
        yield* play.expect(Locator.className("unsat-stamp")).toBeAbsent()
        assert.deepStrictEqual(solves(play), before, "Back solved nothing")

        assert.strictEqual(yield* router.forward, "navigated")
        yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed + 1)))
        yield* status(play, "unsat")
        yield* play.expect(byId("c-sealCorridors")).toHaveAttribute("aria-checked", "true")
        yield* play.expect(byId("heatmap")).toHaveAttribute("aria-checked", "true")
        yield* play.expect(byId("ghosts")).toHaveAttribute("aria-checked", "true")
        yield* play.expect(byId("step-pos")).toHaveText(sealed)
        assert.deepStrictEqual(solves(play), before, "Forward solved nothing")

        // Back on seed 58, a step forward carries 58's own switches, not the seal last moved on 59.
        assert.strictEqual(yield* router.back, "navigated")
        yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed)))
        yield* play.click(byId("seed-next"))
        yield* eventually(play.expect(byId("plate-seed")).toHaveAttribute("data-seed", String(defaultSeed + 1)))
        yield* status(play, "verified")
        yield* play.expect(byId("c-sealCorridors")).toHaveAttribute("aria-checked", "false")
        yield* play.expect(byId("heatmap")).toHaveAttribute("aria-checked", "false")
        yield* play.expect(byId("ghosts")).toHaveAttribute("aria-checked", "false")
      }).pipe(Effect.scoped, Effect.provide(pageAt("/"))),
    120_000
  )

  it.live(
    "proves the impossible switch, runs an edited generator, and a broken one carried to a new seed says ERROR",
    () =>
      Effect.gen(function* () {
        const play = yield* start
        yield* status(play, "verified")
        yield* play.click(byId("c-sealCorridors"))
        yield* status(play, "unsat")
        yield* play.expect(Locator.className("unsat-stamp")).toExist()
        yield* play.click(byId("c-sealCorridors"))
        yield* status(play, "verified")
        yield* play.click(HtmlLocator.role("tab", { name: "Generator Code" }))
        yield* eventually(play.expect(byId("code-input")).toExist())
        const broken = "function generate(g, config) {\n  const crew = null\n  return crew.length\n}"
        yield* play.type(byId("code-input"), broken)
        yield* play.click(byId("code-run"))
        yield* status(play, "error")
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^RUNTIME · LINE 3/))
        const errorNum = Locator.and(Locator.className("code-num"), Locator.className("is-error"))
        yield* play.expect(errorNum).toHaveText("3")
        // Edited after the failed run, not yet run: the stale error and its line mark give way to UNSAVED EDIT.
        yield* play.type(byId("code-input"), "function generate(g, config) { return 'ok' }")
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^UNSAVED EDIT/))
        yield* play.expect(errorNum).toBeAbsent()
        // Typed back to the code that failed: that run's error is current again.
        yield* play.type(byId("code-input"), broken)
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^RUNTIME · LINE 3/))
        yield* play.expect(errorNum).toHaveText("3")
        // The broken edit rides to the next seed: its opening solve fails, and the badge, the plate and the editor say
        // so, never READY or SOLVING.
        yield* play.click(byId("seed-next"))
        yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed + 1)))
        yield* status(play, "error")
        yield* play.expect(byId("status-badge")).toHaveText("CODE ERROR")
        yield* play
          .expect(Locator.className("error-card"))
          .toHaveText(new RegExp(`SEED ${defaultSeed + 1} · RUNTIME ERROR · LINE 3`))
        yield* play.expect(Locator.className("blank-label")).toBeAbsent()
        yield* play.expect(byId("code-diagnostic")).toHaveText(/^RUNTIME · LINE 3/)
        yield* play.expect(byId("code-diagnostic")).toHaveAttribute("role", "alert")
        // A different broken run: the plate's card and the editor's diagnostic both move to its line, together.
        yield* play.type(byId("code-input"), "function generate(g, config) { return null.length }")
        yield* play.click(byId("code-run"))
        yield* eventually(
          play
            .expect(Locator.className("error-card"))
            .toHaveText(new RegExp(`SEED ${defaultSeed + 1} · RUNTIME ERROR · LINE 1`))
        )
        yield* play.expect(byId("code-diagnostic")).toHaveText(/^RUNTIME · LINE 1/)
        yield* status(play, "error")
        yield* play.click(byId("code-reset"))
        yield* status(play, "verified")
        yield* play.expect(byId("code-diagnostic")).toHaveText(/^LIVE GENERATOR/)
        // An edit, run: the plate shows it. Edited again: the plate still shows the run, and the tab says it is unsaved.
        const own = generatorCode("dungeon")
        yield* play.type(byId("code-input"), `${own}\n// mine`)
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^UNSAVED EDIT/))
        yield* play.click(byId("code-run"))
        yield* eventually(play.expect(byId("edited-chip")).toExist())
        yield* status(play, "verified")
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^EDITED CODE ON PLATE/))
        yield* play.type(byId("code-input"), `${own}\n// mine, again`)
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^UNSAVED EDIT/))
        yield* play.expect(byId("edited-chip")).toExist()
        // Typed back to the sheet's own source and run: the sheet's own generator, never EDITED CODE.
        yield* play.type(byId("code-input"), own)
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^UNSAVED EDIT/))
        yield* play.click(byId("code-run"))
        yield* eventually(play.expect(byId("edited-chip")).toBeAbsent())
        yield* status(play, "verified")
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^LIVE GENERATOR/))
        // An emptied buffer is a compile error on its only line.
        yield* play.type(byId("code-input"), "")
        yield* play.click(byId("code-run"))
        yield* status(play, "error")
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^COMPILE · LINE 1/))
      }).pipe(Effect.scoped, Effect.provide(pageAt("/"))),
    120_000
  )
})

describe("App play, in flight", () => {
  /** Seed 58's sealed solve never answers: the worker is still searching when the user leaves. */
  const heldSeal = holdingServices(
    (request) =>
      request.sheet === "dungeon" && request.seed === defaultSeed && request.constraints["sealCorridors"] === true
  )

  it.live(
    "leaving while a switch's solve runs saves the seed with the switches its plate was solved with",
    () =>
      Effect.gen(function* () {
        const play = yield* start
        yield* status(play, "verified")
        yield* play.click(byId("c-sealCorridors"))
        yield* play.expect(byId("c-sealCorridors")).toHaveAttribute("aria-checked", "true")
        yield* status(play, "solving")
        // Seed 59 before 58's sealed solve answers: 59 starts from the switches 58 showed, and proves the seal.
        yield* play.click(byId("seed-next"))
        yield* eventually(play.expect(byId("plate-seed")).toHaveAttribute("data-seed", String(defaultSeed + 1)))
        yield* status(play, "unsat")
        yield* play.expect(byId("c-sealCorridors")).toHaveAttribute("aria-checked", "true")
        const before = solves(play)

        // Back on 58: the verified plate beside the switches it was solved with, and no solve pending.
        const router = yield* Router.Router
        assert.strictEqual(yield* router.back, "navigated")
        yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed)))
        yield* status(play, "verified")
        yield* play.expect(byId("c-sealCorridors")).toHaveAttribute("aria-checked", "false")
        yield* play.expect(byId("plate-seed")).toHaveAttribute("data-seed", String(defaultSeed))
        yield* play.expect(Locator.className("unsat-stamp")).toBeAbsent()
        assert.deepStrictEqual(solves(play), before, "Back solved nothing")
      }).pipe(Effect.scoped, Effect.provide(pageAt("/", "queued", heldSeal))),
    120_000
  )

  /** A broken one-line edit whose first run on seed 58 fails, and whose retry there never answers. */
  const brokenOneLiner = "function generate(g, config) { return null.length }"
  let brokenRuns = 0
  const heldRetry = holdingServices(
    (request) => request.seed === defaultSeed && request.code === brokenOneLiner && ++brokenRuns > 1
  )

  it.live(
    "leaving while a retry of a failed edit runs saves the seed with the failure its last answer left",
    () =>
      Effect.gen(function* () {
        const play = yield* start
        yield* status(play, "verified")
        yield* play.click(HtmlLocator.role("tab", { name: "Generator Code" }))
        yield* eventually(play.expect(byId("code-input")).toExist())
        yield* play.type(byId("code-input"), brokenOneLiner)
        yield* play.click(byId("code-run"))
        yield* status(play, "error")
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^RUNTIME · LINE 1/))
        // The same edit again: this run is still in flight when the user steps to seed 59.
        yield* play.click(byId("code-run"))
        yield* status(play, "solving")
        yield* play.click(byId("seed-next"))
        yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed + 1)))
        yield* status(play, "error")

        // Back on 58: the error the broken code last produced, never the older verified plate's badge.
        const router = yield* Router.Router
        assert.strictEqual(yield* router.back, "navigated")
        yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed)))
        yield* status(play, "error")
        yield* play.expect(byId("status-badge")).toHaveText("CODE ERROR")
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^RUNTIME · LINE 1/))
      }).pipe(Effect.scoped, Effect.provide(pageAt("/", "queued", heldRetry))),
    120_000
  )

  it.live(
    "a seed field that isn't a whole number goes nowhere, and shows the dial's seed again",
    () =>
      Effect.gen(function* () {
        const play = yield* start
        yield* status(play, "verified")
        const router = yield* Router.Router
        const before = router.location()
        for (const typed of ["12.5", "12abc", "-3", ""]) {
          yield* play.type(byId("seed-input"), typed)
          yield* play.keydown(byId("seed-input"), "Enter")
          yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed)))
          yield* play.expect(byId("plate-seed")).toHaveAttribute("data-seed", String(defaultSeed))
          assert.strictEqual(router.location().url, before.url, JSON.stringify(typed))
          assert.strictEqual(router.location().seq, before.seq, JSON.stringify(typed))
        }
      }).pipe(Effect.scoped, Effect.provide(pageAt("/"))),
    120_000
  )

  it.live(
    "a seed typed right after a sheet tab round trip survives the renders, and Enter commits it the first time",
    () =>
      Effect.gen(function* () {
        const play = yield* start
        yield* status(play, "verified")
        yield* play.click(HtmlLocator.role("tab", { name: /02 Pipes/ }))
        yield* sheet(play, /02 Pipes/)
        yield* status(play, "verified")
        yield* play.click(HtmlLocator.role("tab", { name: /Dungeon/ }))
        yield* sheet(play, /Dungeon/)
        // Typed while the sheet may still be solving: the plate landing re-renders the dial, which keeps the draft.
        yield* play.type(byId("seed-input"), "12")
        yield* status(play, "verified")
        yield* play.expect(byId("seed-input")).toHaveValue("12")
        yield* play.keydown(byId("seed-input"), "Enter")
        yield* eventually(play.expect(byId("plate-seed")).toHaveAttribute("data-seed", "12"))
        yield* play.expect(byId("seed-input")).toHaveValue("12")
        const router = yield* Router.Router
        assert.strictEqual(yield* router.back, "navigated")
        yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed)))
      }).pipe(Effect.scoped, Effect.provide(pageAt("/"))),
    120_000
  )
})

/** One scripted session: a seed step, a replay scrub, a switch, the impossible proof. */
const scripted = Effect.gen(function* () {
  const play = yield* start
  yield* status(play, "verified")
  yield* play.click(byId("seed-next"))
  yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed + 1)))
  yield* status(play, "verified")
  yield* play.click(byId("step-prev"))
  yield* play.click(byId("step-prev"))
  yield* play.click(byId("ghosts"))
  yield* play.click(byId("c-sealCorridors"))
  yield* status(play, "unsat")
  const replay = Story.fromLog(App, play.root.log())
  return { replay, text: play.root.text() }
})

describe("App schedules", () => {
  it.live(
    "reaches the same state whenever the render flush runs",
    () =>
      Effect.gen(function* () {
        const runs = yield* Effect.forEach(
          ["queued", "first", "last", { seed: 7 }, { seed: 1_234 }] as const,
          (flush) => scripted.pipe(Effect.scoped, Effect.provide(pageAt("/", flush)))
        )
        const states = runs.map(({ replay, text }) => {
          assert.isUndefined(replay.divergence, JSON.stringify(replay.divergence?.message))
          const model = replay.model
          if (!isModel(model)) return assert.fail("the replay reached an App Model")
          // Everything but the wall-clock solve time.
          return { state: model, text: text.replace(/\d+(\.\d+)? ms/g, "– ms") }
        })
        const [baseline, ...others] = states
        for (const other of others) {
          assert.deepStrictEqual(other.state, baseline!.state)
          assert.strictEqual(other.text, baseline!.text)
        }
        assert.strictEqual(studioOf(baseline!.state.route).seed, defaultSeed + 1)
        assert.isTrue(baseline!.state.view.ghosts)
        assert.isTrue(constraintsOf(baseline!.state, "dungeon")["sealCorridors"])
        assert.include(baseline!.text, "PROVED IMPOSSIBLE")
      }),
    240_000
  )
})
