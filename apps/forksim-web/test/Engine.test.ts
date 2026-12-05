/**
 * The simulation engine on the TypeScript VM: each domain's buggy and fixed rules against its 50 scenarios, the
 * auto-tune sweep, and the things `.map()` over a list can't do — one setup pass before 50 mid-stack forks,
 * copy-on-write isolation of everything the setup built, `k.abort()` unwinding a world while its `finally` still
 * runs — and the VM confining a policy that never returns.
 */
import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"

import { domainMeta, injectLoop, INJECTED_LOOP, policyTemplates } from "../src/domain/Domains.ts"
import { type AutotuneReport, domainIds, type SimRun, type StressReport } from "../src/domain/Sim.ts"
import { RustRunnerError, type RustRunnerFailure, RustSimRunner } from "../src/services/RustSimRunner.ts"
import { SimEngine } from "../src/services/SimEngine.ts"
import * as SimEngineServer from "../src/services/SimEngineServer.ts"
import { policyLineOf, programOf } from "../src/services/SimProgram.ts"
import { adversarialPricing, negativeCreditSla, requestFor, simulate, tamperingPricing } from "./fixtures.ts"

const stressOf = (run: SimRun): StressReport => {
  if (run.report.mode !== "stress") throw new Error("not a stress report")
  return run.report
}

const sweepOf = (run: SimRun): AutotuneReport => {
  if (run.report.mode !== "autotune") throw new Error("not an auto-tune report")
  return run.report
}

it.layer(SimEngine.layerInline("server-ts"), { timeout: 120_000 })("the engine", (it) => {
  describe("stress passes", () => {
    it.effect("blocks the pricing buggy rule on 6 to 9 adversarial scenarios, and only edge scenarios", () =>
      Effect.gen(function* () {
        const run = yield* simulate(requestFor("pricing"))
        const report = stressOf(run)
        assert.strictEqual(run.vmKind, "server-ts")
        assert.lengthOf(report.scenarios, 50)
        assert.isAtLeast(report.violations, 6)
        assert.isAtMost(report.violations, 9)
        const failing = report.scenarios.filter((scenario) => !scenario.pass)
        assert.strictEqual(failing.length, report.violations)
        for (const scenario of failing) assert.strictEqual(scenario.kind, "edge", scenario.id)
        // Store credit on a cheap item under the stacked discount: the invoice goes negative.
        const credit = report.scenarios.find((scenario) => scenario.id === "S18")
        assert.isDefined(credit)
        assert.isFalse(credit?.checks.find((check) => check.name === "invoice")?.pass)
      })
    )

    it.effect("passes every domain's fixed rule 50/50, and blocks every buggy rule", () =>
      Effect.gen(function* () {
        for (const domain of domainIds) {
          const fixed = stressOf(yield* simulate(requestFor(domain, "stress", { variant: "fixed" })))
          assert.strictEqual(fixed.violations, 0, `${domain} fixed`)
          const buggy = stressOf(yield* simulate(requestFor(domain)))
          assert.isAbove(buggy.violations, 0, `${domain} buggy`)
          assert.strictEqual(buggy.paramName, domainMeta[domain].paramName)
        }
      })
    )

    it.effect(
      "sets up once, then forks 50 copy-on-write worlds that each run their finally (the anti-.map() proof)",
      () =>
        Effect.gen(function* () {
          const report = stressOf(yield* simulate(requestFor("order-risk")))
          assert.deepStrictEqual(report.stats, {
            setupRuns: 1,
            worldsForked: 50,
            aborts: 0,
            finallyRuns: 50,
            catchRuns: 0,
            ops: report.stats.ops,
            cowLeaks: 0,
          })
          // The ledger was allocated before the fork and written in every world: each saw it untouched.
          assert.isTrue(report.scenarios.every((scenario) => scenario.ledgerSeen === 0))
          assert.deepStrictEqual(
            report.scenarios.map((scenario) => scenario.index),
            Array.from({ length: 50 }, (_, i) => i)
          )
          // Each world's trace came back through the handler's `trace` clause.
          assert.match(report.scenarios[0]!.trace[0] ?? "", /^S01 · world forked after setup #1$/)
        })
    )

    it.effect("isolates a policy's module state and input mutations per world, where .map() would leak them", () =>
      Effect.gen(function* () {
        const source = [
          "let calls = 0",
          "export default function policy(cart: any, params: any) {",
          "  calls = calls + 1",
          "  cart.qty = cart.qty * 100",
          "  return { discountPct: calls, creditUsd: 0, invoice: cart.qty }",
          "}",
        ].join("\n")
        const report = stressOf(yield* simulate(requestFor("pricing", "stress", { source })))
        // In every world the module's counter starts where setup left it, so each scenario is call number 1.
        for (const scenario of report.scenarios) {
          assert.strictEqual(scenario.output.find((row) => row.key === "discount")?.value, "1%", scenario.id)
        }
        assert.strictEqual(report.stats.setupRuns, 1)
        assert.strictEqual(report.stats.cowLeaks, 0)
      })
    )

    it.effect("reports a policy that throws in every world as that world's error, with every world's finally run", () =>
      Effect.gen(function* () {
        const source = 'export default function policy() {\n  throw new Error("no pricing today")\n}'
        const report = stressOf(yield* simulate(requestFor("pricing", "stress", { source })))
        assert.strictEqual(report.violations, 50)
        // The policy's throw is the scenario's error; the catch around Sim.guard never ran.
        assert.strictEqual(report.stats.catchRuns, 0)
        assert.strictEqual(report.stats.finallyRuns, 50)
        assert.match(report.scenarios[0]?.error ?? "", /no pricing today/)
      })
    )

    it.effect("grades a policy against the canonical input, whatever it writes to its own copy", () =>
      Effect.gen(function* () {
        const honest = stressOf(yield* simulate(requestFor("pricing")))
        // An adversarial policy zeroes its unit cost and FX rate, then charges a single unit: graded against the
        // input it rewrote, every cart would show a 100% margin and pass.
        const report = stressOf(yield* simulate(requestFor("pricing", "stress", { source: adversarialPricing })))
        // Graded against the canonical cost and FX rate instead, every margin is far under the floor.
        assert.strictEqual(report.violations, 50)
        for (const scenario of report.scenarios) {
          assert.isFalse(scenario.checks.find((check) => check.name === "margin")?.pass, scenario.id)
        }
        // The report's input rows are the canonical ones, identical to the honest run's.
        assert.deepStrictEqual(
          report.scenarios.map((scenario) => scenario.input),
          honest.scenarios.map((scenario) => scenario.input)
        )
        assert.strictEqual(report.stats.setupRuns, 1)
      })
    )

    it.effect("keeps the grader out of the policy's scope: a policy that tries to rewrite it is graded honestly", () =>
      Effect.gen(function* () {
        const report = stressOf(yield* simulate(requestFor("pricing", "stress", { source: tamperingPricing })))
        // The policy saw none of the engine's bindings: its discount is the count it could read.
        for (const scenario of report.scenarios) {
          assert.strictEqual(scenario.output.find((row) => row.key === "discount")?.value, "0%", scenario.id)
          assert.isNull(scenario.error, scenario.id)
          assert.lengthOf(scenario.checks, 2, scenario.id)
          assert.isFalse(scenario.checks.find((check) => check.name === "margin")?.pass, scenario.id)
        }
        // Charging nothing fails every margin floor: the real grader graded all 50, under the request as bound.
        assert.strictEqual(report.violations, 50)
        assert.strictEqual(report.domain, "pricing")
        assert.strictEqual(report.paramValue, domainMeta.pricing.defaultParam)
        assert.strictEqual(report.stats.setupRuns, 1)
        assert.strictEqual(report.stats.cowLeaks, 0)
        // Under auto-tune too: every candidate fails, and none is picked.
        const sweep = sweepOf(yield* simulate(requestFor("pricing", "autotune", { source: tamperingPricing })))
        assert.isNull(sweep.optimal)
        assert.isTrue(sweep.candidates.every((candidate) => candidate.violations === 50))
      })
    )

    it.effect(
      "blocks a Cloud SLA policy that charges customers: negative or non-finite credits break the credit floor",
      () =>
        Effect.gen(function* () {
          const negative = stressOf(yield* simulate(requestFor("cloud-sla", "stress", { source: negativeCreditSla })))
          assert.strictEqual(negative.violations, 50)
          for (const scenario of negative.scenarios) {
            const credit = scenario.checks.find((check) => check.name === "credit")
            assert.isFalse(credit?.pass, scenario.id)
            assert.strictEqual(credit?.actual, -10, scenario.id)
          }
          const sweep = sweepOf(yield* simulate(requestFor("cloud-sla", "autotune", { source: negativeCreditSla })))
          assert.isNull(sweep.optimal)
          assert.isTrue(sweep.candidates.every((candidate) => !candidate.pass))
          // A credit that isn't a finite number fails the floor too, whatever the other cohorts get.
          const infinite =
            "export default function policy(o: any) {\n  return o.cohorts.map((c: any, i: number) => (i === 0 ? Infinity : 0))\n}"
          const nonFinite = stressOf(yield* simulate(requestFor("cloud-sla", "stress", { source: infinite })))
          assert.strictEqual(nonFinite.violations, 50)
          assert.isTrue(
            nonFinite.scenarios.every(
              (scenario) => scenario.checks.find((check) => check.name === "credit")?.pass === false
            )
          )
          // The fixed rule pays every cohort something it can't be charged: the floor holds everywhere.
          const fixed = stressOf(yield* simulate(requestFor("cloud-sla", "stress", { variant: "fixed" })))
          assert.isTrue(
            fixed.scenarios.every((scenario) => scenario.checks.find((check) => check.name === "credit")?.pass === true)
          )
        })
    )

    it.effect("titles every scenario from its own payload", () =>
      Effect.gen(function* () {
        for (const domain of domainIds) {
          const report = stressOf(yield* simulate(requestFor(domain)))
          for (const scenario of report.scenarios) {
            const field = (key: string) => String(scenario.input.find((row) => row.key === key)?.value)
            if (domain === "pricing") {
              assert.include(scenario.label, field("sku"), scenario.id)
              assert.include(scenario.label, field("currency").split(" ")[0]!, scenario.id)
            }
            if (domain === "order-risk")
              assert.isTrue(scenario.label.startsWith(`${field("symbol")} · `), `${scenario.id} ${scenario.label}`)
            if (domain === "rate-limiter")
              assert.isTrue(scenario.label.startsWith(`${field("endpoint")} · `), `${scenario.id} ${scenario.label}`)
            if (domain === "cloud-sla")
              assert.isTrue(scenario.label.startsWith(`${field("region")} · `), `${scenario.id} ${scenario.label}`)
          }
        }
        const pricing = stressOf(yield* simulate(requestFor("pricing")))
        assert.include(pricing.scenarios[17]?.label ?? "", "Sticker pack")
        const orders = stressOf(yield* simulate(requestFor("order-risk")))
        assert.match(orders.scenarios[22]?.label ?? "", /^BTC · /)
      })
    )
  })

  describe("the auto-tune sweep", () => {
    it.effect(
      "forks 7 candidate worlds after one setup, aborts every violating world, and picks the best 50/50 value",
      () =>
        Effect.gen(function* () {
          const sweep = sweepOf(yield* simulate(requestFor("pricing", "autotune")))
          const { stats } = sweep
          assert.strictEqual(stats.setupRuns, 1)
          assert.strictEqual(stats.worldsForked, 7 + 7 * 50)
          // Sim.guard sits in a try { } catch { catchRuns++ } finally { finallyRuns++ }: k.abort() unwound every
          // violating world through the finally (all 350 counted) and past the catch (never counted).
          assert.isAbove(stats.aborts, 0)
          assert.strictEqual(stats.finallyRuns, 7 * 50)
          assert.strictEqual(stats.catchRuns, 0)
          const violations = sweep.candidates.reduce((sum, candidate) => sum + candidate.violations, 0)
          assert.strictEqual(stats.aborts, violations)
          assert.isTrue(sweep.candidates.every((candidate) => candidate.aborted === candidate.violations))
          assert.strictEqual(sweep.optimal, 15)
          const optimal = sweep.candidates.find((candidate) => candidate.value === sweep.optimal)
          assert.isTrue(optimal?.pass)
          // Every candidate that scores higher breaks an invariant somewhere.
          for (const candidate of sweep.candidates) {
            if (candidate.objective > (optimal?.objective ?? Infinity))
              assert.isFalse(candidate.pass, String(candidate.value))
          }
        })
    )

    it.effect("agrees with a stress pass at every candidate, and applying the optimum opens the gate", () =>
      Effect.gen(function* () {
        const sweep = sweepOf(yield* simulate(requestFor("pricing", "autotune")))
        for (const candidate of sweep.candidates) {
          const stress = stressOf(yield* simulate(requestFor("pricing", "stress", { param: candidate.value })))
          assert.strictEqual(stress.violations, candidate.violations, `maxDiscountPct ${candidate.value}`)
          assert.strictEqual(stress.objective, candidate.objective, `maxDiscountPct ${candidate.value}`)
        }
        const applied = stressOf(yield* simulate(requestFor("pricing", "stress", { param: sweep.optimal ?? -1 })))
        assert.strictEqual(applied.violations, 0)
      })
    )

    it.effect(
      "finds the fixed rule's optimum at the loosest cap, and no safe threshold for the buggy rate limiter",
      () =>
        Effect.gen(function* () {
          const fixed = sweepOf(yield* simulate(requestFor("pricing", "autotune", { variant: "fixed" })))
          assert.strictEqual(fixed.optimal, 40)
          assert.isTrue(fixed.candidates.every((candidate) => candidate.pass))
          const limiter = sweepOf(yield* simulate(requestFor("rate-limiter", "autotune")))
          // Credential stuffing is slow: no burst threshold blocks it without blocking people.
          assert.isNull(limiter.optimal)
          assert.isTrue(limiter.candidates.every((candidate) => !candidate.pass))
        })
    )
  })

  describe("confinement and diagnostics", () => {
    it.effect("confines an injected while(true) at the time budget, and the next run still works", () =>
      Effect.gen(function* () {
        const source = injectLoop(policyTemplates.pricing.buggy)
        assert.include(source, INJECTED_LOOP)
        const failure = yield* Effect.flip(simulate(requestFor("pricing", "stress", { source })))
        assert.strictEqual(failure.reason, "timeout")
        assert.strictEqual(failure.timeoutMs, 450)
        assert.match(failure.message, /TimeoutExceeded/)
        const after = stressOf(yield* simulate(requestFor("pricing", "stress", { variant: "fixed" })))
        assert.strictEqual(after.violations, 0)
      })
    )

    it.effect("pins a syntax error and a top-level throw to the policy's own line", () =>
      Effect.gen(function* () {
        const syntax = yield* Effect.flip(
          simulate(requestFor("pricing", "stress", { source: "export default function policy() {\n  return {\n}" }))
        )
        assert.strictEqual(syntax.reason, "compile")
        // A TypeError while the module loads, before any fork: the VM points at the policy's line 2.
        const thrown = yield* Effect.flip(
          simulate(
            requestFor("pricing", "stress", {
              source:
                "const config: any = null\nconst rate = config.rate\nexport default function policy() {\n  return rate\n}",
            })
          )
        )
        assert.strictEqual(thrown.reason, "runtime")
        assert.strictEqual(thrown.line, 2)
        assert.match(thrown.message, /^ExecutionFailure: TypeError/)
        assert.notMatch(thrown.message, /\(line \d+, col \d+\)/)
      })
    )
  })

  it.effect.prop(
    "holds the 15% margin floor under the fixed pricing rule at any discount cap",
    { cap: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 90 })) },
    ({ cap }) =>
      Effect.gen(function* () {
        const report = stressOf(yield* simulate(requestFor("pricing", "stress", { variant: "fixed", param: cap })))
        assert.strictEqual(report.violations, 0)
        for (const scenario of report.scenarios) {
          for (const check of scenario.checks) assert.isAtLeast(check.margin, 0, `${scenario.id} ${check.name}`)
        }
      }),
    { timeout: 120_000, arbitrary: { runs: 5 } }
  )

  it.effect.prop(
    "counts a violation exactly where some invariant's margin is negative, for any buggy cap",
    { cap: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 60 })) },
    ({ cap }) =>
      Effect.gen(function* () {
        const report = stressOf(yield* simulate(requestFor("pricing", "stress", { param: cap })))
        let violations = 0
        for (const scenario of report.scenarios) {
          const broken = scenario.checks.some((check) => check.margin < 0)
          assert.strictEqual(scenario.pass, !broken && scenario.error === null, scenario.id)
          for (const check of scenario.checks) assert.strictEqual(check.pass, check.margin >= 0)
          if (!scenario.pass) violations++
        }
        assert.strictEqual(report.violations, violations)
        assert.strictEqual(report.stats.setupRuns, 1)
      }),
    { timeout: 120_000, arbitrary: { runs: 5 } }
  )
})

describe("pure helpers", () => {
  it.prop(
    "injects the loop once, right after the policy's signature, keeping every other line",
    { body: Schema.Array(Schema.String.check(Schema.isMaxLength(30))) },
    ({ body }) => {
      const lines = body.map((line) => line.replace(/\n/g, " "))
      const source = ["// header", "export default function policy(x: number) {", ...lines, "}"].join("\n")
      const injected = injectLoop(source)
      assert.strictEqual(injectLoop(injected), injected)
      const out = injected.split("\n")
      assert.strictEqual(out[2], INJECTED_LOOP)
      assert.deepStrictEqual([...out.slice(0, 2), ...out.slice(3)], source.split("\n"))
    }
  )

  it.prop(
    "maps a program line to the policy line it came from, and engine lines to none",
    {
      line: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2000 })),
      policyLines: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 })),
    },
    ({ line, policyLines }) => {
      // The program opens the factory on line 1; the policy's lines follow it, and the engine comes after them.
      const mapped = policyLineOf(line, policyLines)
      if (line <= 1 || line > 1 + policyLines) assert.isNull(mapped)
      else assert.strictEqual(mapped, line - 1)
    }
  )

  it("defines the policy's factory before the engine, which runs in a closure of its own", () => {
    const factory = "function() {\nconst x = 1\n;return policy;\n}"
    const program = programOf(factory)
    const lines = program.split("\n")
    assert.strictEqual(lines[0], "const __forksimPolicyFactory = (function() {")
    assert.strictEqual(lines[1], "const x = 1")
    // Nothing of the engine precedes the factory, so no engine binding is in its scope.
    assert.notInclude(lines.slice(0, 4).join("\n"), "function runSim")
    assert.strictEqual(lines[4], "return (function (__policyFactory, __request) {")
    assert.strictEqual(lines.at(-2), "return runSim(__policyFactory, cloneJson(__request));")
    assert.strictEqual(lines.at(-1), "})(__forksimPolicyFactory, request)")
  })
})

/** A Rust runner that is there but fails every run with `reason`. */
const brokenRunner = (reason: RustRunnerFailure) =>
  Layer.succeed(
    RustSimRunner,
    RustSimRunner.of({
      available: true,
      binary: "forksim-rust-runner",
      execute: () => Effect.fail(new RustRunnerError({ reason, message: `the runner failed: ${reason}` })),
    })
  )

describe("the server engine never runs an edited policy in its own process", () => {
  // A loop the server's TypeScript VM would spend its whole 450 ms budget on: a refusal comes back at once.
  const edited = injectLoop(policyTemplates.pricing.buggy)
  const runners = [
    ["not built", RustSimRunner.layerUnavailable],
    ["ExitedAbnormally", brokenRunner("ExitedAbnormally")],
    ["MalformedOutput", brokenRunner("MalformedOutput")],
    ["SpawnFailed", brokenRunner("SpawnFailed")],
    ["Hung", brokenRunner("Hung")],
  ] as const

  for (const [name, runner] of runners) {
    it.effect(`answers an edited policy with a typed failure when the Rust runner is ${name}`, () =>
      Effect.gen(function* () {
        const failure = yield* Effect.flip(simulate(requestFor("pricing", "stress", { source: edited })))
        assert.strictEqual(failure.reason, "engine")
        assert.strictEqual(failure.vmKind, "rust-native")
        assert.strictEqual(failure.elapsedMs, 0)
        assert.isFalse(failure.rustAvailable)
        assert.match(failure.message, /only in the isolated Rust VM process, never in-process/)
        assert.match(failure.message, /TS Sandbox/)
        // A runner whose process started and then failed may have run the edit: the failure says so. One that was
        // never built, or never spawned, never ran it, and carries no such mark.
        const started = name === "ExitedAbnormally" || name === "MalformedOutput" || name === "Hung"
        assert.strictEqual(failure.mayHaveExecuted, started ? true : undefined, name)
        // A bundled template is the server's own code: it still falls back to the server's TypeScript VM.
        const bundled = yield* simulate(requestFor("pricing"))
        assert.strictEqual(bundled.vmKind, "server-ts")
        assert.match(bundled.fallback ?? "", /ran the server TS VM$/)
        assert.isFalse(bundled.rustAvailable)
      }).pipe(Effect.provide(SimEngineServer.layerServer.pipe(Layer.provide(runner))))
    )
  }

  it.effect("refuses an edited policy that asks the server for the TypeScript VM", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(simulate(requestFor("pricing", "stress", { source: edited, engine: "ts" })))
      assert.strictEqual(failure.reason, "engine")
      assert.strictEqual(failure.vmKind, "server-ts")
      assert.strictEqual(failure.elapsedMs, 0)
      // Refused before the runner was asked: nothing ran.
      assert.isUndefined(failure.mayHaveExecuted)
      const bundled = yield* simulate(requestFor("pricing", "stress", { engine: "ts" }))
      assert.strictEqual(bundled.vmKind, "server-ts")
      assert.isNull(bundled.fallback)
    }).pipe(Effect.provide(SimEngineServer.layerServer.pipe(Layer.provide(brokenRunner("ExitedAbnormally")))))
  )
})
