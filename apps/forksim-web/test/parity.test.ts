import { NodeServices } from "@effect/platform-node"
import { assert, it as test } from "@effect/vitest"
import { Clock, Context, Deferred, Effect, Exit, Fiber, Layer } from "effect"
import { ChildProcessSpawner } from "effect/process"

import { domainMeta, policyTemplates } from "#domain/domains"
import { injectLoop } from "#domain/policy-ast"

import { gateOf, gateText } from "../src/components/view-format.ts"
import { domainIds } from "../src/domain/sim.ts"
import type { RuleVariant, SimRequest } from "../src/domain/sim.ts"
import { RustSimRunner } from "../src/services/rust-sim-runner.ts"
import * as SimEngineServer from "../src/services/sim-engine-server.ts"
import { layerInline } from "../src/services/sim-engine-typescript.ts"
import { SimEngine } from "../src/services/sim-engine.ts"
import type { SimEngineService } from "../src/services/sim-engine.ts"
import {
  adversarialPricing,
  negativeCreditSla,
  requestFor,
  tamperingPricing,
  tinyNegativeCreditSla,
} from "./fixtures.ts"

class Engines extends Context.Service<
  Engines,
  {
    readonly rust: SimEngineService
    readonly ts: SimEngineService
    readonly binary: string
  }
>()("@forkscript-website/forksim-web/test/Engines") {
  static readonly layer = Layer.effect(
    Engines,
    Effect.gen(function* layer() {
      const runner = yield* RustSimRunner

      if (!runner.available) {
        return yield* Effect.die(
          new Error(
            `The Rust runner isn't built at ${runner.binary}: set FORKSIM_RUST_RUNNER or run \`pnpm build:rust\``
          )
        )
      }

      const engine = Effect.service(SimEngine)

      const rust = yield* engine.pipe(
        Effect.provide(SimEngineServer.layerServer.pipe(Layer.provide(Layer.succeed(RustSimRunner, runner))))
      )

      const ts = yield* engine.pipe(Effect.provide(layerInline("server-ts")))

      return { rust, ts, binary: runner.binary }
    })
  ).pipe(Layer.provide(RustSimRunner.layer), Layer.provide(NodeServices.layer))
}

const both = (request: SimRequest) =>
  Effect.gen(function* compareBoth() {
    const { rust, ts } = yield* Engines

    const [onRust, onTs] = yield* Effect.all([
      rust.run({ ...request, engine: "rust" }),
      ts.run({ ...request, engine: "ts" }),
    ])

    assert.strictEqual(onRust.vmKind, "rust-native")
    assert.isNull(onRust.fallback)
    assert.strictEqual(onTs.vmKind, "server-ts")
    assert.deepStrictEqual(onRust.report, onTs.report)
    assert.strictEqual(onRust.outputBytes, onTs.outputBytes)
    assert.strictEqual(onRust.maxHeapBytes, 16 * 1024 * 1024)
    assert.isNull(onTs.maxHeapBytes)

    return { onRust, onTs }
  })

const variants: readonly RuleVariant[] = ["buggy", "fixed"]

test.layer(Engines.layer, { excludeTestServices: true })("TS ↔ Rust parity", (it) => {
  for (const domain of domainIds) {
    for (const variant of variants) {
      it.effect(`${domain} ${variant}: all 50 scenario outcomes are identical`, () =>
        Effect.gen(function* verify() {
          const { onRust } = yield* both(requestFor(domain, "stress", { variant }))
          const { report } = onRust
          assert.strictEqual(report.mode, "stress")

          if (report.mode === "stress") {
            assert.lengthOf(report.scenarios, 50)
            assert.strictEqual(report.stats.setupRuns, 1)
            assert.strictEqual(report.stats.worldsForked, 50)

            if (variant === "fixed") {
              assert.strictEqual(report.violations, 0)
            } else {
              assert.isAbove(report.violations, 0)
            }
          }
        })
      )

      it.effect(`${domain} ${variant}: the auto-tune sweep picks the same optimum`, () =>
        Effect.gen(function* verify() {
          const { onRust, onTs } = yield* both(requestFor(domain, "autotune", { variant }))
          assert.strictEqual(onRust.report.mode, "autotune")

          if (onRust.report.mode === "autotune" && onTs.report.mode === "autotune") {
            assert.strictEqual(onRust.report.optimal, onTs.report.optimal)
            assert.strictEqual(onRust.report.stats.worldsForked, 357)
            assert.strictEqual(onRust.report.stats.finallyRuns, 350)
          }
        })
      )
    }
  }

  it.effect("an edited policy that mutates its module state and input is isolated the same way", () =>
    Effect.gen(function* verify() {
      const source = [
        "let calls = 0",
        "export default function policy(cart: any) {",
        "  calls = calls + 1",
        "  cart.qty = cart.qty * 100",
        "  return { discountPct: calls, creditUsd: 0, invoice: cart.qty }",
        "}",
      ].join("\n")

      const { onRust } = yield* both(requestFor("pricing", "stress", { source }))

      if (onRust.report.mode === "stress") {
        assert.isTrue(onRust.report.scenarios.every((scenario) => scenario.output[0]?.value === "1%"))
      }
    })
  )

  it.effect("a policy that rewrites nested input fields is graded against the canonical input on both VMs", () =>
    Effect.gen(function* verify() {
      const { onRust } = yield* both(requestFor("pricing", "stress", { source: adversarialPricing }))
      assert.strictEqual(onRust.report.mode, "stress")

      if (onRust.report.mode !== "stress") {
        return
      }

      assert.strictEqual(onRust.report.violations, 50)

      const limiter = [
        "export default function policy(t: any) {",
        '  for (const b of t.buckets) { b.kind = "human"; b.clients = 0 }',
        '  t.buckets.push({ kind: "human", clients: 1 })',
        '  return t.buckets.map(() => "allow")',
        "}",
      ].join("\n")

      const graded = yield* both(requestFor("rate-limiter", "stress", { source: limiter }))

      if (graded.onRust.report.mode === "stress") {
        assert.strictEqual(graded.onRust.report.violations, 50)
        assert.isTrue(
          graded.onRust.report.scenarios.every(
            (scenario) => scenario.checks.find((check) => check.name === "botBlock")?.pass === false
          )
        )
      }
    })
  )

  it.effect("both VMs keep the grader out of an edited policy's scope, and grade it honestly", () =>
    Effect.gen(function* verify() {
      const { onRust } = yield* both(requestFor("pricing", "stress", { source: tamperingPricing }))
      assert.strictEqual(onRust.report.mode, "stress")

      if (onRust.report.mode !== "stress") {
        return
      }

      assert.isTrue(
        onRust.report.scenarios.every((scenario) => scenario.output[0]?.value === "0%" && scenario.error === null)
      )
      assert.strictEqual(onRust.report.violations, 50)
      assert.strictEqual(onRust.report.domain, "pricing")
      assert.strictEqual(onRust.report.paramValue, domainMeta.pricing.defaultParam)
      assert.strictEqual(onRust.report.stats.cowLeaks, 0)
      const sweep = yield* both(requestFor("pricing", "autotune", { source: tamperingPricing }))

      if (sweep.onRust.report.mode === "autotune") {
        assert.isNull(sweep.onRust.report.optimal)
        assert.isTrue(sweep.onRust.report.candidates.every((candidate) => candidate.violations === 50))
      }
    })
  )

  it.effect("both VMs block a Cloud SLA policy that pays negative credits, 50/50, and auto-tune picks nothing", () =>
    Effect.gen(function* verify() {
      const { onRust } = yield* both(requestFor("cloud-sla", "stress", { source: negativeCreditSla }))
      assert.strictEqual(onRust.report.mode, "stress")

      if (onRust.report.mode !== "stress") {
        return
      }

      assert.strictEqual(onRust.report.violations, 50)
      assert.isTrue(
        onRust.report.scenarios.every(
          (scenario) => scenario.checks.find((check) => check.name === "credit")?.pass === false
        )
      )
      const sweep = yield* both(requestFor("cloud-sla", "autotune", { source: negativeCreditSla }))

      if (sweep.onRust.report.mode === "autotune") {
        assert.isNull(sweep.onRust.report.optimal)
        assert.isTrue(sweep.onRust.report.candidates.every((candidate) => !candidate.pass))
      }
    })
  )

  it.effect(
    "both VMs judge the credit floor before rounding: −$0.00001 per cohort is blocked 50/50 and never tuned",
    () =>
      Effect.gen(function* verify() {
        const { onRust, onTs } = yield* both(requestFor("cloud-sla", "stress", { source: tinyNegativeCreditSla }))

        for (const run of [onRust, onTs]) {
          assert.strictEqual(
            gateText(gateOf({ run, failure: null, waiting: false })),
            "COMMIT BLOCKED · 50/50 VIOLATIONS"
          )
        }

        for (const report of [onRust.report, onTs.report]) {
          assert.strictEqual(report.mode, "stress")

          if (report.mode !== "stress") {
            continue
          }

          assert.strictEqual(report.violations, 50)

          for (const scenario of report.scenarios) {
            assert.isFalse(scenario.pass, scenario.id)
            const credit = scenario.checks.find((check) => check.name === "credit")
            assert.isFalse(credit?.pass, scenario.id)
            assert.isBelow(credit?.margin ?? 0, 0, scenario.id)
            assert.isBelow(credit?.actual ?? 0, 0, scenario.id)
            assert.isTrue(
              scenario.trace.some((line) => line.includes("credit -0.00001 >= 0.00 · FAIL")),
              scenario.id
            )
            assert.isTrue(
              scenario.trace.some((line) => line.includes("payout -0.00004 <=")),
              scenario.id
            )
            const payout = scenario.checks.find((check) => check.name === "payout")
            assert.strictEqual(payout?.actual, -0.00004, scenario.id)
            assert.strictEqual(
              scenario.output.find((row) => row.key === "total payout")?.value,
              "-$0.00004",
              scenario.id
            )
            assert.strictEqual(
              scenario.output.find((row) => row.key.startsWith("credit · "))?.value,
              "-$0.00001",
              scenario.id
            )
            const fairness = scenario.checks.find((check) => check.name === "fairness")
            assert.strictEqual(fairness?.actual, 0, scenario.id)
            assert.isFalse(fairness?.pass, scenario.id)
          }
        }

        const sweep = yield* both(requestFor("cloud-sla", "autotune", { source: tinyNegativeCreditSla }))

        for (const report of [sweep.onRust.report, sweep.onTs.report]) {
          assert.strictEqual(report.mode, "autotune")

          if (report.mode !== "autotune") {
            continue
          }

          assert.isNull(report.optimal)
          assert.lengthOf(report.candidates, 7)
          assert.isTrue(report.candidates.every((candidate) => !candidate.pass && candidate.violations === 50))
        }
      })
  )

  it.effect("both VMs pin a top-level throw to the policy's own line", () =>
    Effect.gen(function* verify() {
      const { rust, ts } = yield* Engines

      const source =
        "const config: any = null\nconst rate = config.rate\nexport default function policy() {\n  return rate\n}"

      const request = requestFor("pricing", "stress", { source })

      const [onRust, onTs] = yield* Effect.all([
        Effect.flip(rust.run({ ...request, engine: "rust" })),
        Effect.flip(ts.run({ ...request, engine: "ts" })),
      ])

      assert.strictEqual(onRust.reason, "runtime")
      assert.strictEqual(onTs.reason, "runtime")
      assert.strictEqual(onRust.line, 2)
      assert.strictEqual(onTs.line, 2)
    })
  )

  it.effect("both VMs confine an injected while(true) at the same budget", () =>
    Effect.gen(function* verify() {
      const { rust, ts } = yield* Engines
      const request = requestFor("pricing", "stress", { source: injectLoop(policyTemplates.pricing.buggy) })

      const [onRust, onTs] = yield* Effect.all([
        Effect.flip(rust.run({ ...request, engine: "rust" })),
        Effect.flip(ts.run({ ...request, engine: "ts" })),
      ])

      assert.strictEqual(onRust.reason, "timeout")
      assert.strictEqual(onRust.vmKind, "rust-native")
      assert.strictEqual(onTs.reason, "timeout")
      assert.strictEqual(onRust.message, onTs.message)
      assert.isAtLeast(onRust.elapsedMs, 440)
      assert.isBelow(onRust.elapsedMs, 3000)
    })
  )
})

test.live("interrupting a Rust run kills the runner process and returns promptly", () =>
  Effect.gen(function* verify() {
    const startedProcess = yield* Deferred.make<boolean>()
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

    const observed = ChildProcessSpawner.make((command) =>
      spawner.spawn(command).pipe(Effect.tap(() => Deferred.succeed(startedProcess, true)))
    )

    const rust = SimEngineServer.layerServer.pipe(
      Layer.provide(RustSimRunner.layer),
      Layer.provide(Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, observed))
    )

    const request = requestFor("pricing", "autotune", { source: injectLoop(policyTemplates.pricing.fixed) })

    const fiber = yield* Effect.forkChild(
      SimEngine.pipe(
        Effect.flatMap((engine) => engine.run(request)),
        Effect.provide(rust)
      )
    )

    yield* Deferred.await(startedProcess)
    const started = yield* Clock.currentTimeMillis
    yield* Fiber.interrupt(fiber)
    const ended = yield* Clock.currentTimeMillis
    assert.isBelow(ended - started, 1500)
    const exit = yield* Fiber.await(fiber)
    assert.isTrue(Exit.hasInterrupts(exit))
  }).pipe(Effect.provide(NodeServices.layer))
)
