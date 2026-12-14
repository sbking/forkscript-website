import { Router } from "@effect/ui"
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, Story, TestHost } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Predicate, Effect, Layer, Schema } from "effect"

import { lastStep } from "#domain/replay"
import { defaultSeed } from "#domain/sheet"

import { App, AppModelSchema, constraintsOf } from "../src/app.ts"
import { AppRoute, studioOf } from "../src/routes.ts"
import { SolverClient } from "../src/services/solver-client.ts"
import { generatorCode } from "../src/services/solver-engine.ts"
import { defaultRequest, holdingServices, eventually, initialReport, TestServices } from "./fixtures.ts"
import { required } from "./required.ts"

const byId = (id: string) => Locator.attr("id", id)

const pageAt = (url: string, flush: TestHost.Flush = "queued", services: typeof TestServices = TestServices) =>
  Layer.mergeAll(Router.memory({ routes: AppRoute, url }), services).pipe(Layer.provideMerge(TestHost.layer({ flush })))

const start = HtmlPlay.make(App, Router.props(AppRoute))

type AppPlay = Effect.Success<typeof start>

const status = (play: AppPlay, value: string) =>
  eventually(play.expect(byId("status-badge")).toHaveAttribute("data-status", value))

const sheet = (play: AppPlay, name: RegExp) =>
  eventually(play.expect(HtmlLocator.role("tab", { name })).toHaveAttribute("aria-selected", "true"))

const isModel = Schema.is(AppModelSchema)

const solves = (play: AppPlay) => ({
  commands: play.root
    .log()
    .filter((entry) => Predicate.isTagged(entry, "CommandStarted") && entry.name === "forkgen/RunSolve").length,
  fetches: play.root.fetches().length,
})

describe("App play", () => {
  it.live("solves sheet by sheet, and comes back to the same plates on Back and Forward", () =>
    Effect.gen(function* checkSolvesSheetBySheetAndComes() {
      const play = yield* start
      yield* status(play, "verified")
      yield* play.expect(byId("seed-input")).toHaveValue(String(defaultSeed))

      yield* play.click(HtmlLocator.role("tab", { name: /03 Circuit/u }))
      yield* sheet(play, /03 Circuit/u)
      yield* eventually(play.expect(Locator.className("plate-pcb")).toExist())
      yield* status(play, "verified")
      yield* play.click(byId("seed-next"))
      yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed + 1)))

      const router = yield* Router.Router
      assert.strictEqual(yield* router.back, "navigated")
      yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed)))
      yield* sheet(play, /03 Circuit/u)
      assert.strictEqual(yield* router.back, "navigated")
      yield* sheet(play, /Dungeon/u)
      yield* eventually(play.expect(Locator.className("plate-dungeon")).toExist())
      yield* status(play, "verified")
      assert.strictEqual(yield* router.forward, "navigated")
      yield* sheet(play, /03 Circuit/u)
      yield* eventually(play.expect(Locator.className("plate-pcb")).toExist())
      yield* status(play, "verified")
    }).pipe(Effect.scoped, Effect.provide(pageAt("/")))
  )

  it.live(
    "Back restores a seed's switches, plate, replay step, heatmap and ghosts together, and Forward the next's, with no solve",
    () =>
      Effect.gen(function* checkBackRestoresASeedSSwitches() {
        const report = yield* initialReport("dungeon")
        const total = report.events.length
        const play = yield* start
        yield* status(play, "verified")

        yield* play.click(byId("step-prev"))
        yield* play.click(byId("step-prev"))
        yield* play.click(byId("heatmap"))
        yield* play.expect(byId("step-pos")).toHaveText(`Step ${total - 2} / ${total}`)
        yield* play.expect(byId("heatmap")).toHaveAttribute("aria-checked", "false")
        yield* play.expect(byId("ghosts")).toHaveAttribute("aria-checked", "true")
        yield* play.expect(byId("c-sealCorridors")).toHaveAttribute("aria-checked", "false")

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
        yield* play.expect(byId("ghosts")).toHaveAttribute("aria-checked", "false")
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

        yield* status(play, "verified")
        yield* play.expect(byId("c-sealCorridors")).toHaveAttribute("aria-checked", "false")
        yield* play.expect(byId("plate-seed")).toHaveAttribute("data-seed", String(defaultSeed))
        yield* play.expect(byId("step-pos")).toHaveText(`Step ${total - 2} / ${total}`)
        yield* play.expect(Locator.className("plate-svg")).toHaveAttribute("data-step", String(lastStep(report) - 2))
        yield* play.expect(byId("heatmap")).toHaveAttribute("aria-checked", "false")
        yield* play.expect(Locator.className("heatmap")).toBeAbsent()
        yield* play.expect(byId("ghosts")).toHaveAttribute("aria-checked", "true")
        yield* play.expect(Locator.className("unsat-stamp")).toBeAbsent()
        assert.deepStrictEqual(solves(play), before, "Back solved nothing")

        assert.strictEqual(yield* router.forward, "navigated")
        yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed + 1)))
        yield* status(play, "unsat")
        yield* play.expect(byId("c-sealCorridors")).toHaveAttribute("aria-checked", "true")
        yield* play.expect(byId("heatmap")).toHaveAttribute("aria-checked", "true")
        yield* play.expect(byId("ghosts")).toHaveAttribute("aria-checked", "false")
        yield* play.expect(byId("step-pos")).toHaveText(sealed)
        assert.deepStrictEqual(solves(play), before, "Forward solved nothing")

        assert.strictEqual(yield* router.back, "navigated")
        yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed)))
        yield* play.click(byId("seed-next"))
        yield* eventually(play.expect(byId("plate-seed")).toHaveAttribute("data-seed", String(defaultSeed + 1)))
        yield* status(play, "verified")
        yield* play.expect(byId("c-sealCorridors")).toHaveAttribute("aria-checked", "false")
        yield* play.expect(byId("heatmap")).toHaveAttribute("aria-checked", "false")
        yield* play.expect(byId("ghosts")).toHaveAttribute("aria-checked", "true")
      }).pipe(Effect.scoped, Effect.provide(pageAt("/")))
  )

  it.live(
    "proves the impossible switch, runs an edited generator, and a broken one carried to a new seed says ERROR",
    () =>
      Effect.gen(function* checkProvesTheImpossibleSwitchRunsAn() {
        const play = yield* start
        yield* status(play, "verified")
        yield* play.click(byId("c-sealCorridors"))
        yield* status(play, "unsat")
        yield* play.expect(Locator.className("unsat-stamp")).toExist()
        yield* play.click(byId("c-sealCorridors"))
        yield* status(play, "verified")
        yield* play.click(HtmlLocator.role("tab", { name: "Code" }))
        yield* eventually(play.expect(byId("code-input")).toExist())
        const broken = "function generate(g, config) {\n  const crew = null\n  return crew.length\n}"
        yield* play.type(byId("code-input"), broken)
        yield* play.click(byId("code-run"))
        yield* status(play, "error")
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^RUNTIME · LINE 3/u))
        const errorNum = Locator.and(Locator.className("code-num"), Locator.className("is-error"))
        yield* play.expect(errorNum).toHaveText("3")

        yield* play.type(byId("code-input"), "function generate(g, config) { return 'ok' }")
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^UNSAVED EDIT/u))
        yield* play.expect(errorNum).toBeAbsent()

        yield* play.type(byId("code-input"), broken)
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^RUNTIME · LINE 3/u))
        yield* play.expect(errorNum).toHaveText("3")

        yield* play.click(byId("seed-next"))
        yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed + 1)))
        yield* status(play, "error")
        yield* play.expect(byId("status-badge")).toHaveText("CODE ERROR")
        yield* play
          .expect(Locator.className("error-card"))
          .toHaveText(new RegExp(`SEED ${defaultSeed + 1} · RUNTIME ERROR · LINE 3`, "u"))
        yield* play.expect(Locator.className("blank-label")).toBeAbsent()
        yield* play.expect(byId("code-diagnostic")).toHaveText(/^RUNTIME · LINE 3/u)
        yield* play.expect(byId("code-diagnostic")).toHaveAttribute("role", "alert")

        yield* play.type(byId("code-input"), "function generate(g, config) { return null.length }")
        yield* play.click(byId("code-run"))
        yield* eventually(
          play
            .expect(Locator.className("error-card"))
            .toHaveText(new RegExp(`SEED ${defaultSeed + 1} · RUNTIME ERROR · LINE 1`, "u"))
        )
        yield* play.expect(byId("code-diagnostic")).toHaveText(/^RUNTIME · LINE 1/u)
        yield* status(play, "error")
        yield* play.click(byId("code-reset"))
        yield* status(play, "verified")
        yield* play.expect(byId("code-diagnostic")).toHaveText(/^LIVE GENERATOR/u)

        const own = generatorCode("dungeon")
        yield* play.type(byId("code-input"), `${own}\n// mine`)
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^UNSAVED EDIT/u))
        yield* play.click(byId("code-run"))
        yield* eventually(play.expect(byId("edited-chip")).toExist())
        yield* status(play, "verified")
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^CUSTOM GENERATOR/u))
        yield* play.type(byId("code-input"), `${own}\n// mine, again`)
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^UNSAVED EDIT/u))
        yield* play.expect(byId("edited-chip")).toExist()

        yield* play.type(byId("code-input"), own)
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^UNSAVED EDIT/u))
        yield* play.click(byId("code-run"))
        yield* eventually(play.expect(byId("edited-chip")).toBeAbsent())
        yield* status(play, "verified")
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^LIVE GENERATOR/u))

        yield* play.type(byId("code-input"), "")
        yield* play.click(byId("code-run"))
        yield* status(play, "error")
        yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^COMPILE · LINE 1/u))
      }).pipe(Effect.scoped, Effect.provide(pageAt("/")))
  )
})

describe("App play, in flight", () => {
  const heldSeal = holdingServices(
    (request) =>
      request.sheet === "dungeon" && request.seed === defaultSeed && request.constraints.sealCorridors === true
  )

  it.live("leaving while a switch's solve runs saves the seed with the switches its plate was solved with", () =>
    Effect.gen(function* checkLeavingWhileASwitchSSolve() {
      const play = yield* start
      yield* status(play, "verified")
      yield* play.click(byId("c-sealCorridors"))
      yield* play.expect(byId("c-sealCorridors")).toHaveAttribute("aria-checked", "true")
      yield* status(play, "solving")

      yield* play.click(byId("seed-next"))
      yield* eventually(play.expect(byId("plate-seed")).toHaveAttribute("data-seed", String(defaultSeed + 1)))
      yield* status(play, "unsat")
      yield* play.expect(byId("c-sealCorridors")).toHaveAttribute("aria-checked", "true")
      const before = solves(play)

      const router = yield* Router.Router
      assert.strictEqual(yield* router.back, "navigated")
      yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed)))
      yield* status(play, "verified")
      yield* play.expect(byId("c-sealCorridors")).toHaveAttribute("aria-checked", "false")
      yield* play.expect(byId("plate-seed")).toHaveAttribute("data-seed", String(defaultSeed))
      yield* play.expect(Locator.className("unsat-stamp")).toBeAbsent()
      assert.deepStrictEqual(solves(play), before, "Back solved nothing")
    }).pipe(Effect.scoped, Effect.provide(pageAt("/", "queued", heldSeal)))
  )

  const brokenOneLiner = "function generate(g, config) { return null.length }"
  let brokenRuns = 0

  const heldRetry = holdingServices((request) => {
    if (request.seed !== defaultSeed || request.code !== brokenOneLiner) {
      return false
    }

    brokenRuns += 1

    return brokenRuns > 1
  })

  it.live("leaving while a retry of a failed edit runs saves the seed with the failure its last answer left", () =>
    Effect.gen(function* checkLeavingWhileARetryOfA() {
      const play = yield* start
      yield* status(play, "verified")
      yield* play.click(HtmlLocator.role("tab", { name: "Code" }))
      yield* eventually(play.expect(byId("code-input")).toExist())
      yield* play.type(byId("code-input"), brokenOneLiner)
      yield* play.click(byId("code-run"))
      yield* status(play, "error")
      yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^RUNTIME · LINE 1/u))

      yield* play.click(byId("code-run"))
      yield* status(play, "solving")
      yield* play.click(byId("seed-next"))
      yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed + 1)))
      yield* status(play, "error")

      const router = yield* Router.Router
      assert.strictEqual(yield* router.back, "navigated")
      yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed)))
      yield* status(play, "error")
      yield* play.expect(byId("status-badge")).toHaveText("CODE ERROR")
      yield* eventually(play.expect(byId("code-diagnostic")).toHaveText(/^RUNTIME · LINE 1/u))
    }).pipe(Effect.scoped, Effect.provide(pageAt("/", "queued", heldRetry)))
  )

  it.live("a seed field that isn't a whole number goes nowhere, and shows the dial's seed again", () =>
    Effect.gen(function* checkASeedFieldThatIsnT() {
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
    }).pipe(Effect.scoped, Effect.provide(pageAt("/")))
  )

  it.live(
    "a seed typed right after a sheet tab round trip survives the renders, and Enter commits it the first time",
    () =>
      Effect.gen(function* checkASeedTypedRightAfterA() {
        const play = yield* start
        yield* status(play, "verified")
        yield* play.click(HtmlLocator.role("tab", { name: /02 Pipes/u }))
        yield* sheet(play, /02 Pipes/u)
        yield* status(play, "verified")
        yield* play.click(HtmlLocator.role("tab", { name: /Dungeon/u }))
        yield* sheet(play, /Dungeon/u)

        yield* play.type(byId("seed-input"), "12")
        yield* status(play, "verified")
        yield* play.expect(byId("seed-input")).toHaveValue("12")
        yield* play.keydown(byId("seed-input"), "Enter")
        yield* eventually(play.expect(byId("plate-seed")).toHaveAttribute("data-seed", "12"))
        yield* play.expect(byId("seed-input")).toHaveValue("12")
        const router = yield* Router.Router
        assert.strictEqual(yield* router.back, "navigated")
        yield* eventually(play.expect(byId("seed-input")).toHaveValue(String(defaultSeed)))
      }).pipe(Effect.scoped, Effect.provide(pageAt("/")))
  )
})

const scripted = Effect.gen(function* runScripted() {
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
  it.live("reaches the same state whenever the render flush runs", () =>
    Effect.gen(function* checkReachesTheSameStateWheneverThe() {
      const flushes = ["queued", "first", "last", { seed: 7 }, { seed: 1234 }] as const

      const runs = yield* Effect.forEach((flush: TestHost.Flush) =>
        scripted.pipe(Effect.scoped, Effect.provide(pageAt("/", flush)))
      )(flushes)

      const states = runs.map(({ replay, text }) => {
        assert.isUndefined(replay.divergence, JSON.stringify(replay.divergence?.message))
        const { model } = replay

        if (!isModel(model)) {
          return assert.fail("the replay reached an App Model")
        }

        return { state: model, text: text.replaceAll(/\d+(?:\.\d+)? ms/gu, "– ms") }
      })

      const [baseline, ...others] = states

      for (const other of others) {
        assert.deepStrictEqual(other.state, required(baseline).state)
        assert.strictEqual(other.text, required(baseline).text)
      }

      assert.strictEqual(studioOf(required(baseline).state.route).seed, defaultSeed + 1)
      assert.isFalse(required(baseline).state.view.ghosts)
      assert.isTrue(constraintsOf(required(baseline).state, "dungeon").sealCorridors)
      assert.include(required(baseline).text, "PROVED IMPOSSIBLE")
    })
  )
})
