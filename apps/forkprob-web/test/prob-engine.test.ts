import { assert, describe, layer } from "@effect/vitest"
import { makeGuestRuntime } from "@forkscript-website/forkscript-runtime"
import { isolateGuestFunction } from "@forkscript-website/forkscript-runtime/GuestBundle"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Predicate, Deferred, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"

import { emptyPosteriorNote, survivingReadout } from "#components/plate"
import {
  analyticSick,
  initialBayes,
  initialDemoStates,
  initialSonar,
  initialTrueSkill,
  players,
  TIERS,
} from "#domain/demos"
import type { BayesState, SonarState, TrueSkillState } from "#domain/demos"
import { InferenceFailed, particlesFor } from "#domain/engine"
import type { EngineMode, EngineReport } from "#domain/engine"
import { InferenceProtocol } from "#domain/inference"
import type { InferRequest } from "#domain/inference"
import { feedback, infoGain, lexicon, MarkSchema, openingClues } from "#domain/wordle"
import { makeWorkerEngine, modelLineOf, ProbEngine } from "#services/prob-engine"

import { probEngineSource } from "../src/guest/prob.guest.bundle.ts"
import { required, BundledRuns, infer, requestFor } from "./fixtures.ts"
import { LoopbackWorker } from "./loopback-worker.ts"

const sumOf = (values: readonly number[]) => values.reduce((total, value) => total + value, 0)

const nameOf = (entry: { readonly key: string; readonly value: unknown }) =>
  Predicate.isString(entry.value) ? entry.value : entry.key

const probOf = (report: EngineReport, name: string) =>
  report.posterior.find((entry) => nameOf(entry) === name)?.prob ?? 0

const distributionOf = (report: EngineReport) => new Map(report.posterior.map((entry) => [nameOf(entry), entry.prob]))

const totalVariation = (a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>) => {
  let distance = 0

  for (const key of new Set([...a.keys(), ...b.keys()])) {
    distance += Math.abs((a.get(key) ?? 0) - (b.get(key) ?? 0))
  }

  return distance / 2
}

const assertExactBookkeeping = (report: EngineReport) => {
  assert.strictEqual(report.mode, "exact")
  assert.strictEqual(
    report.finallyRuns,
    report.worlds + report.prunedWorlds,
    "one finally per finished or pruned world"
  )
  assert.strictEqual(report.catchRuns, 0, "k.abort() skips catch")
  assert.isAtLeast(report.aborts, report.prunedWorlds)
  assert.isAbove(report.resumes, 0)
}

const assertNormalized = (report: EngineReport) => {
  for (const entry of report.posterior) {
    assert.isAtLeast(entry.prob, 0)
  }

  const total = sumOf(report.posterior.map((entry) => entry.prob))

  if (report.posterior.length === 0) {
    return
  }

  if (report.support === report.posterior.length) {
    assert.closeTo(total, 1, 1e-9)
  } else {
    assert.isAtMost(total, 1 + 1e-9)
  }
}

const withBayes = (state: Partial<BayesState>) => ({
  states: { ...initialDemoStates, bayes: { ...initialBayes, ...state } },
})

const edited = (
  source: string,
  mode: EngineMode,
  budget: { readonly particles?: number; readonly samples?: number; readonly seed?: number } = {}
): InferRequest => ({ ...requestFor("bayes", mode), particles: 48, source, ...budget })

const lines = (...rows: readonly string[]) => rows.join("\n")

const modes: readonly EngineMode[] = ["exact", "importance", "smc"]

const sonarByHand = (state: SonarState) => {
  const size = 8

  const moves = [
    [0, 0, 2],
    [0, -1, 1],
    [1, 0, 1],
    [0, 1, 1],
    [-1, 0, 1],
  ] as const

  const clamp = (v: number) => Math.min(size - 1, Math.max(0, v))
  let belief = new Map<string, number>()

  for (let x = 0; x < size; x += 1) {
    for (let y = 0; y < size; y += 1) {
      belief.set(`${x},${y}`, 1 / (size * size))
    }
  }

  for (let t = 0; t <= state.steps; t += 1) {
    if (t > 0) {
      const next = new Map<string, number>()

      for (const [cell, mass] of belief) {
        const [x = Number.NaN, y = Number.NaN] = cell.split(",").map(Number)

        for (const [dx, dy, odds] of moves) {
          const key = `${clamp(x + dx)},${clamp(y + dy)}`
          next.set(key, (next.get(key) ?? 0) + (mass * odds) / 6)
        }
      }

      belief = next
    }

    for (const ping of state.pings) {
      if (ping.t !== t) {
        continue
      }

      for (const [cell, mass] of belief) {
        const [x = Number.NaN, y = Number.NaN] = cell.split(",").map(Number)
        const err = Math.hypot(x - ping.x, y - ping.y) - ping.d
        belief.set(cell, mass * Math.exp(-(err * err) / (2 * state.sigma * state.sigma)))
      }
    }
  }

  const evidence = sumOf([...belief.values()])

  return {
    posterior: new Map([...belief].map(([cell, mass]) => [cell, mass / evidence])),
    logEvidence: Math.log(evidence),
  }
}

const logistic = (z: number) => 1 / (1 + Math.exp(-z))

const trueSkillByHand = (state: TrueSkillState) => {
  const prior = [1]

  for (let i = 1; i < TIERS; i += 1) {
    prior.push((required(prior[i - 1]) * (TIERS - i)) / i)
  }

  const priorTotal = sumOf(prior)
  const marginals = players.map(() => Array.from({ length: TIERS }, () => 0))
  let evidence = 0
  const tiers = [0, 0, 0, 0]

  const visit = (player: number, mass: number): void => {
    if (player === players.length) {
      let lik = 1

      for (const match of state.matches) {
        const gap = required(tiers[match.winner]) - required(tiers[match.loser])
        const margin = match.decisive ? logistic(1.1 * gap - 0.6) : 1 - logistic(1.1 * gap - 0.6)
        lik *= logistic(0.9 * gap) * margin
      }

      evidence += mass * lik

      for (const [i, tier] of tiers.entries()) {
        const row = required(marginals[i])
        row[tier] = required(row[tier]) + mass * lik
      }

      return
    }

    for (let tier = 0; tier < TIERS; tier += 1) {
      tiers[player] = tier
      visit(player + 1, (mass * required(prior[tier])) / priorTotal)
    }
  }

  visit(0, 1)

  return { marginals: marginals.map((row) => row.map((mass) => mass / evidence)), logEvidence: Math.log(evidence) }
}

const resample = (weights: readonly number[], u: number) =>
  isolateGuestFunction(probEngineSource, "systematicResample").pipe(
    Effect.flatMap((js) =>
      makeGuestRuntime().execute(`${js}\nreturn systematicResample(weights,u)`, { bindings: { weights, u } })
    ),
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Schema.Int)))
  )

const Probed = Schema.Struct({
  threw: Schema.Boolean,
  message: Schema.NullOr(Schema.String),
  tag: Schema.NullOr(Schema.String),
  finallyRuns: Schema.Int,
})

const probe = (
  model: string,
  mode: EngineMode,
  budget: { readonly particles?: number; readonly samples?: number; readonly seed?: number } = {}
) =>
  makeGuestRuntime({ timeout: "60 seconds" })
    .execute(
      lines(
        probEngineSource,
        "const __probe = Fx.shared({ started: 0, finallyRuns: 0 })",
        `const __factory = () => ${model}`,
        "try {",
        "  runInference(__factory, request)",
        "  return { threw: false, message: null, tag: null, finallyRuns: __probe.value.finallyRuns }",
        "} catch (error) {",
        "  let message = null",
        '  try { message = typeof error.message === "string" ? error.message : null } catch {}',
        '  const tag = typeof error === "object" && error !== null && typeof error.tag === "string" ? error.tag : null',
        "  return { threw: true, message, tag, finallyRuns: __probe.value.finallyRuns }",
        "}"
      ),
      {
        bindings: {
          request: {
            mode,
            input: null,
            samples: budget.samples ?? 600,
            particles: budget.particles ?? 48,
            seed: budget.seed ?? 20_261_130,
          },
        },
      }
    )
    .pipe(Effect.flatMap(Schema.decodeUnknownEffect(Probed)))

const invalidCalls: readonly (readonly [call: string, message: RegExp])[] = [
  ['p.factor(NaN, "bad")', /p\.factor got NaN/u],
  ['p.factor(undefined, "bad")', /p\.factor needs a number, not undefined/u],
  ['p.flip(2, "bad")', /p\.flip needs a probability from 0 to 1, not 2/u],
  ['p.categorical([1, -1], ["a", "b"], "bad")', /p\.categorical got the weight -1/u],
  ['p.uniformInt(NaN, 5, "bad")', /p\.uniformInt needs safe integers/u],
]

const Probability = (minimum: number, maximum: number) => Schema.Finite.check(Schema.isBetween({ minimum, maximum }))

const Marks = Schema.Array(MarkSchema).check(Schema.isBetweenLength(5, 5))

const assertSmc = (report: EngineReport, particles = 48) => {
  const { smc } = report
  assert.isNotNull(smc)

  if (smc === null) {
    return
  }

  assert.strictEqual(smc.particles, particles)
  assert.isAbove(smc.checkpoints.length, 0)
  assert.strictEqual(smc.checkpoints.length, Math.min(64, smc.checkpointCount))

  for (const checkpoint of smc.checkpoints) {
    assert.lengthOf(checkpoint.weights, smc.particles)
    assert.isFalse(checkpoint.extinct)
    assert.lengthOf(checkpoint.parents, smc.particles)

    if (checkpoint.alive > 0) {
      assert.closeTo(sumOf(checkpoint.weights), 1, 1e-9, checkpoint.label)
    }

    if (checkpoint.resampled) {
      for (const parent of checkpoint.parents) {
        assert.isAbove(required(checkpoint.weights[parent]), 0)
      }
    }

    if (!checkpoint.resampled) {
      assert.deepStrictEqual(
        checkpoint.parents,
        checkpoint.weights.map((_, i) => i)
      )
    }

    assert.isAtMost(checkpoint.ess, smc.particles + 1e-9)
  }

  if (smc.checkpointCount <= 64) {
    assert.strictEqual(smc.resamples, smc.checkpoints.filter((checkpoint) => checkpoint.resampled).length)
  }

  assert.isAbove(smc.resamples, 0)
  assert.isAbove(smc.clones, 0)
  assert.isAtLeast(report.aborts, smc.clones)
  assert.strictEqual(report.catchRuns, 0, "k.abort() skips catch")
  assert.closeTo(sumOf(smc.finals.map((final) => final.weight)), 1, 1e-9)
  assertNormalized(report)
}

layer(Layer.mergeAll(ProbEngine.layerInline, BundledRuns.layer), { excludeTestServices: true })(
  "ProbEngine",
  (suite) => {
    describe("exact enumeration", () => {
      suite.effect("prunes the opening Wordle clues down to the seven answers that survive them", () =>
        Effect.gen(function* prunesTheOpeningWordleCluesDown() {
          const { report } = (yield* BundledRuns).wordleExact
          assertExactBookkeeping(report)
          assertNormalized(report)
          assert.strictEqual(report.worlds, 7)
          assert.strictEqual(report.prunedWorlds, lexicon.length - 7)
          assert.sameMembers(report.posterior.map(nameOf), [
            "MOIST",
            "POSIT",
            "JOIST",
            "FOIST",
            "JOUST",
            "TOMBS",
            "TOPSY",
          ])
          assert.closeTo(probOf(report, "MOIST"), 9 / 29, 1e-12)
          assert.isNotNull(report.tree)
        })
      )

      suite.effect.prop(
        "keeps exactly the words a plain filter over the lexicon keeps, for any feedback on the opening guesses",
        { first: Marks, second: Marks },
        ({ first, second }) =>
          Effect.gen(function* keepsExactlyTheWordsAPlain() {
            const clues = [
              { guess: required(openingClues[0]).guess, marks: first },
              { guess: required(openingClues[1]).guess, marks: second },
            ]

            const { report } = yield* infer(
              requestFor("wordle", "exact", { states: { ...initialDemoStates, wordle: { clues } } })
            )

            const kept = lexicon.filter(([word]) =>
              clues.every((clue) => feedback(clue.guess, word).every((mark, i) => mark === clue.marks[i]))
            )

            const total = sumOf(kept.map(([, weight]) => weight))
            assertExactBookkeeping(report)
            assertNormalized(report)
            assert.strictEqual(report.worlds + report.prunedWorlds, lexicon.length)
            assert.strictEqual(report.worlds, kept.length)
            assert.sameMembers(
              report.posterior.map(nameOf),
              kept.map(([word]) => word)
            )

            for (const [word, weight] of kept) {
              assert.closeTo(probOf(report, word), weight / total, 1e-12, word)
            }

            if (kept.length === 0) {
              assert.strictEqual(report.survivingMass, 0)
            }
          }),
        { arbitrary: { runs: 30 } }
      )

      suite.effect.prop(
        "agrees with Bayes' theorem on the screening test, for any prevalence, sensitivity and false-positive rate",
        {
          prevalence: Probability(0.001, 0.2),
          sensitivity: Probability(0.5, 0.999),
          falsePositive: Probability(0.005, 0.2),
          positives: Schema.Literals([1, 2]),
        },
        (bayes) =>
          Effect.gen(function* agreesWithBayesTheoremOnThe() {
            const { report } = yield* infer(requestFor("bayes", "exact", withBayes(bayes)))
            assertExactBookkeeping(report)
            assertNormalized(report)
            assert.closeTo(probOf(report, "Sick"), analyticSick({ ...initialBayes, ...bayes }), 1e-9)

            const evidence =
              bayes.prevalence * bayes.sensitivity ** bayes.positives +
              (1 - bayes.prevalence) * bayes.falsePositive ** bayes.positives

            assert.closeTo(report.survivingMass, evidence, 1e-9)
          }),
        { arbitrary: { runs: 40 } }
      )

      suite.effect.prop(
        "agrees with the closed form of Monty Hall for any host bias: stay (1 - b) / (2 - b), switch 1 / (2 - b)",
        { hostBias: Probability(0, 1), pick: Schema.Literals([0, 1, 2]) },
        ({ hostBias, pick }) =>
          Effect.gen(function* agreesWithTheClosedFormOf() {
            const state = { kind: "monty" as const, doors: 3, pick, hostBias }
            const { report } = yield* infer(requestFor("bayes", "exact", withBayes(state)))
            assertExactBookkeeping(report)
            assertNormalized(report)
            const opened = pick === 2 ? 1 : 2
            const other = required([0, 1, 2].find((door) => door !== pick && door !== opened))
            assert.closeTo(probOf(report, `Door ${pick + 1}`), (1 - hostBias) / (2 - hostBias), 1e-9)
            assert.closeTo(probOf(report, `Door ${other + 1}`), 1 / (2 - hostBias), 1e-9)
            assert.strictEqual(probOf(report, `Door ${opened + 1}`), 0)
          }),
        { arbitrary: { runs: 30 } }
      )

      suite.effect("weighs every sonar position by its pings with p.factor, pruning none", () =>
        Effect.gen(function* weighsEverySonarPositionByIts() {
          const { report } = (yield* BundledRuns).sonarExact
          assertExactBookkeeping(report)
          assertNormalized(report)
          assert.strictEqual(report.prunedWorlds, 0)
          assert.isAbove(report.worlds, 64)
          assert.isNotNull(report.logEvidence)
        })
      )

      suite.effect("enumerates all 7⁴ TrueSkill tier assignments", () =>
        Effect.gen(function* enumeratesAll7TrueSkillTierAssignments() {
          const { report } = (yield* BundledRuns).trueskillExact
          assertExactBookkeeping(report)
          assertNormalized(report)
          assert.strictEqual(report.worlds, 7 ** 4)
          assert.strictEqual(report.marginals.length, 4)

          for (const marginal of report.marginals) {
            assert.closeTo(sumOf(marginal.values.map((value) => value.prob)), 1, 1e-9, marginal.field)
          }
        })
      )

      suite.effect("matches the sonar posterior and evidence computed by forward filtering, cell by cell", () =>
        Effect.gen(function* matchesTheSonarPosteriorAndEvidence() {
          const { report } = (yield* BundledRuns).sonarExact
          const hand = sonarByHand(initialSonar)

          for (const [cell, prob] of hand.posterior) {
            const [x, y] = cell.split(",").map(Number)
            assert.closeTo(probOf(report, JSON.stringify({ x, y })), prob, 1e-9, cell)
          }

          assert.closeTo(required(report.logEvidence), hand.logEvidence, 1e-9)
        })
      )

      suite.effect("matches every TrueSkill marginal and the evidence computed by enumerating tiers by hand", () =>
        Effect.gen(function* matchesEveryTrueSkillMarginalAndThe() {
          const { report } = (yield* BundledRuns).trueskillExact
          const hand = trueSkillByHand(initialTrueSkill)

          for (const [i, player] of players.entries()) {
            const marginal = report.marginals.find((entry) => entry.field === player)
            assert.isDefined(marginal, player)

            for (const { prob, value } of marginal.values) {
              assert.closeTo(
                prob,
                required(required(hand.marginals[i])[Number(value) - 1]),
                1e-9,
                `${player} tier ${Number(value)}`
              )
            }
          }

          assert.closeTo(required(report.logEvidence), hand.logEvidence, 1e-9)
        })
      )
    })

    describe("sequential Monte Carlo", () => {
      suite.effect("resamples the Wordle particles as each clue prunes them, cloning the survivors", () =>
        Effect.gen(function* resamplesTheWordleParticlesAsEach() {
          const { wordleExact, wordleSmc } = yield* BundledRuns
          assertSmc(wordleSmc.report, particlesFor("wordle"))
          const exact = new Set(wordleExact.report.posterior.map(nameOf))

          for (const entry of wordleSmc.report.posterior) {
            assert.isTrue(exact.has(nameOf(entry)), nameOf(entry))
          }
        })
      )

      suite.effect(
        "estimates the surviving probability as Exact defines it, never 100% after resampling refills the population",
        () =>
          Effect.gen(function* estimatesTheSurvivingProbabilityAsExact() {
            const { sonarExact, sonarSmc, wordleExact, wordleSmc } = yield* BundledRuns
            const smc = wordleSmc.report
            assert.isAbove(smc.prunedWorlds, 0)
            assert.isAbove(smc.survivingMass, 0)
            assert.isBelow(smc.survivingMass, 0.2)
            assert.closeTo(smc.prunedMass, 1 - smc.survivingMass, 1e-12)
            assert.closeTo(smc.survivingMass, Math.exp(smc.logEvidence ?? -Infinity), 1e-12)
            assert.closeTo(wordleExact.report.survivingMass, 0.064, 0.0005)
            assert.closeTo(sonarExact.report.survivingMass, 1, 1e-12)
            assert.strictEqual(sonarSmc.report.survivingMass, 1)
            assert.isAtLeast(smc.posterior.length, 4)
            assert.isAbove(smc.entropyBits, 1)
          })
      )

      for (const penalized of ["tails", "heads"] as const) {
        suite.effect(
          `keeps the surviving probability at Exact's 50% when ${penalized} is penalized before observe(heads)`,
          () =>
            Effect.gen(function* sequentialMonteCarlo() {
              const source = lines(
                "export function model(p) {",
                '  const heads = p.flip(0.5, "coin")',
                `  p.factor(${penalized === "heads" ? "heads" : "!heads"} ? Math.log(0.01) : 0, "penalty")`,
                '  p.observe(heads, "heads")',
                '  return heads ? "Heads" : "Tails"',
                "}"
              )

              const exact = (yield* infer(edited(source, "exact"))).report
              assert.closeTo(exact.survivingMass, 0.5, 1e-12)
              const smc = (yield* infer(edited(source, "smc", { particles: 256 }))).report
              assert.deepStrictEqual(smc.posterior.map(nameOf), ["Heads"])
              assert.isAbove(required(smc.smc).resamples, 0)
              assert.closeTo(smc.survivingMass, 0.5, 0.1)
              assert.closeTo(smc.prunedMass, 1 - smc.survivingMass, 1e-12)
            })
        )
      }

      suite.effect("keeps 100% surviving when a factor of −1000 underflows a particle's linear weight", () =>
        Effect.gen(function* keeps100SurvivingWhenAFactor() {
          const source = lines(
            "export function model(p) {",
            '  const heads = p.flip(0.5, "coin")',
            '  p.observe(true, "always")',
            '  p.factor(heads ? 0 : -1000, "penalty")',
            '  return heads ? "Heads" : "Tails"',
            "}"
          )

          const exact = (yield* infer(edited(source, "exact"))).report
          assert.closeTo(exact.survivingMass, 1, 1e-12)
          const smc = (yield* infer(edited(source, "smc", { particles: 256 }))).report
          assert.strictEqual(required(smc.smc).resamples, 0)
          assert.deepStrictEqual(smc.posterior.map(nameOf), ["Heads"])
          assert.closeTo(smc.survivingMass, 1, 1e-12)
          assert.closeTo(smc.prunedMass, 0, 1e-12)
        })
      )

      for (const penalized of ["tails", "heads"] as const) {
        suite.effect(
          `keeps exactly 100% surviving when observe(true) passes and ${penalized} gets a factor of −1000`,
          () =>
            Effect.gen(function* sequentialMonteCarlo() {
              const source = lines(
                "export function model(p) {",
                '  const heads = p.flip(0.5, "coin")',
                '  p.observe(true, "always")',
                `  p.factor(heads ? ${penalized === "heads" ? "-1000 : 0" : "0 : -1000"}, "penalty")`,
                '  return heads ? "Heads" : "Tails"',
                "}"
              )

              for (const mode of modes) {
                const { report } = yield* infer(edited(source, mode, { particles: 256 }))

                if (mode === "exact") {
                  assert.closeTo(report.survivingMass, 1, 1e-12, mode)
                } else {
                  assert.strictEqual(report.survivingMass, 1, mode)
                }

                assert.closeTo(report.prunedMass, 0, 1e-12, mode)
              }
            })
        )
      }

      suite.effect("estimates Exact's 50% surviving when observe(heads) comes before a −1000 factor on heads", () =>
        Effect.gen(function* estimatesExactS50SurvivingWhen() {
          const source = lines(
            "export function model(p) {",
            '  const heads = p.flip(0.5, "coin")',
            '  p.observe(heads, "heads")',
            '  p.factor(heads ? -1000 : 0, "penalty")',
            '  return heads ? "Heads" : "Tails"',
            "}"
          )

          const exact = (yield* infer(edited(source, "exact"))).report
          assert.closeTo(exact.survivingMass, 0.5, 1e-12)
          const smc = (yield* infer(edited(source, "smc", { particles: 256 }))).report
          assert.deepStrictEqual(smc.posterior.map(nameOf), ["Heads"])
          assert.closeTo(smc.survivingMass, 0.5, 0.1)
          assert.closeTo(smc.prunedMass, 1 - smc.survivingMass, 1e-12)
        })
      )

      suite.effect("estimates Exact's 50% surviving when a factor of log 0.01 comes before observe(heads)", () =>
        Effect.gen(function* estimatesExactS50SurvivingWhen() {
          const source = lines(
            "export function model(p) {",
            '  const heads = p.flip(0.5, "coin")',
            '  p.factor(Math.log(0.01), "penalty")',
            '  p.observe(heads, "heads")',
            '  return heads ? "Heads" : "Tails"',
            "}"
          )

          const exact = (yield* infer(edited(source, "exact"))).report
          assert.closeTo(exact.survivingMass, 0.5, 1e-12)
          const smc = (yield* infer(edited(source, "smc", { particles: 256 }))).report
          assert.deepStrictEqual(smc.posterior.map(nameOf), ["Heads"])
          assert.closeTo(smc.survivingMass, 0.5, 0.1)
          assert.closeTo(smc.prunedMass, 1 - smc.survivingMass, 1e-12)
        })
      )

      suite.effect("averages to Exact's surviving probability over many seeds: the estimate is unbiased", () =>
        Effect.gen(function* averagesToExactSSurvivingProbability() {
          const { bayesExact } = yield* BundledRuns
          const seeds = Array.from({ length: 40 }, (_, i) => 1000 + i * 7919)

          const runs = yield* Effect.forEach(seeds, (seed) => infer({ ...requestFor("bayes", "smc"), seed }), {
            concurrency: 4,
          })

          const mean = sumOf(runs.map((run) => run.report.survivingMass)) / runs.length
          assert.closeTo(mean, bayesExact.report.survivingMass, 0.012)

          for (const run of runs) {
            assert.isBelow(run.report.survivingMass, 0.5)
          }
        })
      )

      suite.effect("tracks the submarine through its moves, resampling at the pings", () =>
        Effect.gen(function* tracksTheSubmarineThroughItsMoves() {
          const { sonarSmc } = yield* BundledRuns
          assertSmc(sonarSmc.report)
          assert.isTrue(
            required(sonarSmc.report.smc).checkpoints.some((checkpoint) => checkpoint.label.startsWith("ping"))
          )
        })
      )

      suite.effect.prop(
        "keeps its particle bookkeeping for any seed",
        { seed: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })) },
        ({ seed }) =>
          Effect.gen(function* keepsItsParticleBookkeepingForAny() {
            const { report } = yield* infer({ ...requestFor("sonar", "smc"), seed })
            assertSmc(report)
          }),
        { arbitrary: { runs: 12 } }
      )
    })

    describe("importance sampling", () => {
      suite.effect.prop(
        "lands near the exact Monty Hall posterior for any seed",
        { seed: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })) },
        ({ seed }) =>
          Effect.gen(function* landsNearTheExactMontyHall() {
            const state = withBayes({ kind: "monty", doors: 3, pick: 0, hostBias: 0.5 })
            const exact = yield* infer(requestFor("bayes", "exact", state))
            const sampled = yield* infer({ ...requestFor("bayes", "importance", state), seed })
            const { importance } = sampled.report
            assert.isNotNull(importance)

            if (importance === null) {
              return
            }

            assert.strictEqual(importance.samples, 600)
            assert.closeTo(importance.accepted / importance.samples, 0.5, 0.12)
            assert.strictEqual(sampled.report.catchRuns, 0)
            assertNormalized(sampled.report)
            assert.isBelow(totalVariation(distributionOf(sampled.report), distributionOf(exact.report)), 0.12)
          }),
        { arbitrary: { runs: 12 } }
      )

      suite.effect("converges on the Wordle posterior as samples accumulate", () =>
        Effect.gen(function* convergesOnTheWordlePosteriorAs() {
          const { wordleExact, wordleImportance } = yield* BundledRuns
          const importance = required(wordleImportance.report.importance)
          const { trace } = importance
          assert.isAbove(trace.length, 3)

          for (let i = 1; i < trace.length; i += 1) {
            assert.isAbove(required(trace[i]).n, required(trace[i - 1]).n)
          }

          assert.strictEqual(required(trace.at(-1)).n, importance.samples)

          for (const point of trace) {
            assert.isAtMost(point.ess, point.n + 1e-9)
          }

          const exact = new Map(wordleExact.report.posterior.map((entry) => [entry.key, entry.prob]))

          const at = (point: (typeof trace)[number]) =>
            totalVariation(new Map(point.estimates.map((estimate) => [estimate.key, estimate.prob])), exact)

          assert.isBelow(at(required(trace.at(-1))), at(required(trace[0])))
          assert.isBelow(at(required(trace.at(-1))), 0.3)
        })
      )
    })

    describe("every handler", () => {
      suite.effect("evaluates the model module once per world: a top-level counter never leaks between worlds", () =>
        Effect.gen(function* evaluatesTheModelModuleOncePer() {
          const source = lines("let n = 0", "export function model(p) {", "  p.flip(0.5)", "  return ++n", "}")

          for (const mode of modes) {
            const { report } = yield* infer(edited(source, mode))
            assert.deepStrictEqual(
              report.posterior.map((entry) => entry.value),
              [1],
              mode
            )
            assert.strictEqual(required(report.posterior[0]).prob, 1, mode)
          }
        })
      )

      suite.effect("hands every operation its continuation with or without the optional label, under all three", () =>
        Effect.gen(function* everyOperationGetsItsContinuation() {
          const source = lines(
            "export function model(p) {",
            "  const coin = p.flip(0.5)",
            '  const side = p.categorical([1, 1], ["left", "right"])',
            "  const die = p.uniformInt(1, 2)",
            '  p.observe(coin || side === "left")',
            "  p.factor(0)",
            '  p.flip(0.5, "labelled")',
            '  p.observe(true, "always")',
            '  p.factor(0, "neutral")',
            '  return die === 1 ? "one" : "two"',
            "}"
          )

          for (const mode of modes) {
            const { report } = yield* infer(edited(source, mode))

            assert.includeMembers(["one", "two"], report.posterior.map(nameOf), mode)
            assert.closeTo(sumOf(report.posterior.map((entry) => entry.prob)), 1, 1e-9, mode)
            assert.strictEqual(report.catchRuns, 0, mode)
          }

          const { report } = yield* infer(edited(source, "exact"))

          assert.closeTo(probOf(report, "one"), 0.5, 1e-12)
          assert.closeTo(probOf(report, "two"), 0.5, 1e-12)
        })
      )

      suite.effect("reports the evidence of a deterministic factor, log 0.5, under all three", () =>
        Effect.gen(function* reportsTheEvidenceOfADeterministic() {
          const source = lines("export function model(p) {", '  p.factor(Math.log(0.5), "half")', '  return "x"', "}")

          for (const mode of modes) {
            const { report } = yield* infer(edited(source, mode))
            assert.closeTo(required(report.logEvidence), Math.log(0.5), 1e-12, mode)
          }
        })
      )

      suite.effect(
        "prunes a zero-weight factor with k.abort() under all three: finally runs, nothing after it does",
        () =>
          Effect.gen(function* prunesAZeroWeightFactorWith() {
            const source = lines(
              "export function model(p) {",
              '  const keep = p.flip(0.5, "keep")',
              '  p.factor(keep ? 0 : -Infinity, "gate")',
              '  if (!keep) throw new Error("ran past a zero-weight factor")',
              '  return "kept"',
              "}"
            )

            for (const mode of modes) {
              const { report } = yield* infer(edited(source, mode))
              assert.deepStrictEqual(
                report.posterior.map((entry) => entry.value),
                ["kept"],
                mode
              )
              assert.strictEqual(report.catchRuns, 0, mode)
            }

            const { report } = yield* infer(edited(source, "importance"))
            const importance = required(report.importance)
            assert.strictEqual(report.finallyRuns, importance.samples)
            assert.strictEqual(report.aborts, importance.samples - importance.accepted)
            assert.strictEqual(report.prunedWorlds, report.aborts)
            assert.closeTo(importance.accepted / importance.samples, 0.5, 0.1)
          })
      )

      suite.effect("names a zero posterior honestly: a proof under Exact, an exhausted sampler otherwise", () =>
        Effect.gen(function* namesAZeroPosteriorHonestlyA() {
          const source = lines("export function model(p) {", '  p.observe(false, "never")', "  return 1", "}")
          const exact = (yield* infer(edited(source, "exact"))).report
          assert.strictEqual(survivingReadout(exact), "0 · exact proof")
          assert.strictEqual(
            emptyPosteriorNote(exact),
            "0% surviving (exact proof): no word in the model's dictionary matches these clues. Cycle a tile or reset."
          )
          assert.match(
            required(emptyPosteriorNote(exact, true)),
            /^0% surviving \(exact proof\): every path was ruled out/u
          )
          const importance = (yield* infer(edited(source, "importance"))).report
          assert.strictEqual(survivingReadout(importance), "0 / 600 samples")
          assert.isNull(importance.logEvidence)
          const smc = (yield* infer(edited(source, "smc"))).report
          assert.strictEqual(survivingReadout(smc), "0 / 48 particles")
          assert.match(required(emptyPosteriorNote(smc)), /^0 \/ 48 particles survived/u)
          assert.match(
            required(emptyPosteriorNote(smc, true)),
            /That may be sampler exhaustion rather than an impossible model/u
          )
          assert.isNull(smc.logEvidence)
          const last = required(required(smc.smc).checkpoints.at(-1))
          assert.isTrue(last.extinct)
          assert.isFalse(last.resampled)
          assert.deepStrictEqual(last.parents, [])
          assert.strictEqual(last.alive, 0)
          assert.lengthOf(required(smc.smc).finals, 0)
        })
      )

      suite.effect("never calls a surviving world whose prior mass underflows to 0 an exact proof of zero", () =>
        Effect.gen(function* neverCallsASurvivingWorldWhose() {
          const source = lines(
            "export function model(p) {",
            '  p.observe(p.flip(1e-200, "a"), "a")',
            '  p.observe(p.flip(1e-200, "b"), "b")',
            '  return "both"',
            "}"
          )

          const { report } = yield* infer(edited(source, "exact"))
          assert.strictEqual(report.worlds, 1)
          assert.strictEqual(report.survivingMass, 0)
          assert.closeTo(required(report.logEvidence), 2 * Math.log(1e-200), 1e-9)
          assert.deepStrictEqual(
            report.posterior.map((entry) => [entry.value, entry.prob]),
            [["both", 1]]
          )
          assert.notStrictEqual(survivingReadout(report), "0 · exact proof")
          assert.strictEqual(survivingReadout(report), "<0.1%")
          assert.isNull(emptyPosteriorNote(report))
        })
      )

      suite.effect("weighs categorical choices near Number.MAX_VALUE without overflowing", () =>
        Effect.gen(function* weighsCategoricalChoicesNearNumberMAX() {
          const source = lines(
            "export function model(p) {",
            '  return p.categorical([1e308, 1e308, 1e308], ["a", "b", "c"])',
            "}"
          )

          const { report } = yield* infer(edited(source, "exact"))

          for (const name of ["a", "b", "c"]) {
            assert.closeTo(probOf(report, name), 1 / 3, 1e-12, name)
          }
        })
      )

      suite.effect(
        "keeps a categorical outcome whose linear share underflows, so Exact never proves it impossible",
        () =>
          Effect.gen(function* keepsACategoricalOutcomeWhoseLinear() {
            const source = lines(
              "export function model(p) {",
              '  const pick = p.categorical([1e-200, 1e200], ["rare", "common"], "pick")',
              '  p.observe(pick === "rare", "rare")',
              "  return pick",
              "}"
            )

            const { report } = yield* infer(edited(source, "exact"))
            assert.strictEqual(report.worlds, 1)
            assert.strictEqual(report.prunedWorlds, 1)
            assert.strictEqual(probOf(report, "rare"), 1)
            assert.isTrue(Number.isFinite(required(report.logEvidence)))
            assert.closeTo(required(report.logEvidence), Math.log(1e-200) - Math.log(1e200), 1e-9)
            assert.notStrictEqual(survivingReadout(report), "0 · exact proof")
            assert.isNull(emptyPosteriorNote(report))
            assertExactBookkeeping(report)
          })
      )

      suite.effect("counts an unconditioned outcome whose linear share underflows to 0 in the support", () =>
        Effect.gen(function* countsAnUnconditionedOutcomeWhoseLinear() {
          const source = lines(
            "export function model(p) {",
            '  return p.categorical([1e-200, 1e200], ["rare", "common"])',
            "}"
          )

          const { report } = yield* infer(edited(source, "exact"))
          assert.strictEqual(report.worlds, 2)
          assert.strictEqual(report.support, 2)
          assert.deepStrictEqual(
            report.posterior.map((entry) => entry.value),
            ["common", "rare"]
          )
          assert.strictEqual(probOf(report, "common"), 1)
          assert.strictEqual(probOf(report, "rare"), 0)
          assert.closeTo(required(report.logEvidence), 0, 1e-9)
          assertExactBookkeeping(report)
        })
      )

      suite.effect(
        "sums each cell over the whole support, however many outcomes share it, under all three handlers",
        () =>
          Effect.gen(function* sumsEachCellOverTheWhole() {
            for (const [hi, kept] of [
              [127, 128],
              [511, 256],
            ] as const) {
              const source = lines(
                "export function model(p) {",
                `  return { x: 0, y: 0, tag: p.uniformInt(0, ${hi}) }`,
                "}"
              )

              const { report } = yield* infer(edited(source, "exact"))
              assert.strictEqual(report.support, hi + 1)
              assert.strictEqual(report.posterior.length, kept)
              assert.strictEqual(report.cells.length, 1)
              assert.deepInclude(required(report.cells[0]), { x: 0, y: 0 })
              assert.closeTo(required(report.cells[0]).prob, 1, 1e-9)

              for (const mode of ["importance", "smc"] as const) {
                const sampled = (yield* infer(edited(source, mode))).report
                assert.strictEqual(sampled.cells.length, 1, mode)
                assert.closeTo(required(sampled.cells[0]).prob, 1, 1e-9, mode)
              }
            }
          })
      )

      suite.effect("reports no cells for outcomes that aren't positions, and one per cell for the bundled sonar", () =>
        Effect.gen(function* reportsNoCellsForOutcomesThat() {
          const { sonarExact, wordleExact, trueskillExact } = yield* BundledRuns
          assert.deepStrictEqual(wordleExact.report.cells, [])
          assert.deepStrictEqual(trueskillExact.report.cells, [])

          const fractional = lines(
            "export function model(p) {",
            "  return p.flip(0.5) ? { x: 0.5, y: 1 } : [0, 1]",
            "}"
          )

          assert.deepStrictEqual((yield* infer(edited(fractional, "exact"))).report.cells, [])
          assert.strictEqual(sonarExact.report.cells.length, sonarExact.report.support)

          for (const cell of sonarExact.report.cells) {
            const entry = sonarExact.report.posterior.find((e) => e.key === JSON.stringify({ x: cell.x, y: cell.y }))
            assert.strictEqual(entry?.prob, cell.prob)
          }
        })
      )

      suite.effect("keeps all 128 answers of an edit's Wordle model, so each guess's gain is over all of them", () =>
        Effect.gen(function* keepsAll128AnswersOfAn() {
          const source = lines(
            "export function model(p) {",
            "  const i = p.uniformInt(0, 127)",
            '  let word = ""',
            '  for (let k = 0; k < 5; k++) word += "ABCD"[Math.floor(i / Math.pow(4, k)) % 4]',
            "  return word",
            "}"
          )

          const { report } = yield* infer(edited(source, "exact"))
          assert.strictEqual(report.support, 128)
          assert.strictEqual(report.posterior.length, 128)
          assert.strictEqual(infoGain("AAAAA", report.posterior).toFixed(2), "3.43")
        })
      )

      suite.effect("aborts the world whose argument is invalid, so its finally runs, under all three handlers", () =>
        Effect.gen(function* abortsTheWorldWhoseArgumentIs() {
          for (const mode of modes) {
            for (const [call, message] of invalidCalls) {
              const model = lines(
                "function model(p) {",
                '  p.flip(0.5, "a")',
                "  try {",
                `    ${call}`,
                "    return 1",
                "  } finally {",
                "    __probe.value.finallyRuns++",
                "  }",
                "}"
              )

              const result = yield* probe(model, mode)
              assert.isTrue(result.threw, `${mode} ${call}`)
              assert.match(result.message ?? "", message, `${mode} ${call}`)
              assert.strictEqual(result.finallyRuns, 1, `${mode} ${call}`)
            }
          }
        })
      )

      suite.effect("rejects p.uniformInt bounds past the safe integers", () =>
        Effect.gen(function* rejectsPUniformIntBoundsPastThe() {
          const source = lines(
            "export function model(p) {",
            "  return p.uniformInt(9007199254740992, 9007199254740993)",
            "}"
          )

          const error = yield* Effect.flip(infer(edited(source, "exact")))
          assert.match(error.message, /safe integers/u)
        })
      )
    })

    describe("SMC driver", () => {
      suite.effect("estimates the evidence of a model it resamples, within Monte Carlo error of the exact value", () =>
        Effect.gen(function* estimatesTheEvidenceOfAModel() {
          const source = lines(
            "export function model(p) {",
            "  let hits = 0",
            "  for (let i = 0; i < 5; i++) {",
            '    const hit = p.flip(0.5, "hit")',
            "    if (hit) hits++",
            '    p.factor(hit ? 0 : Math.log(0.05), "score")',
            "  }",
            "  return hits",
            "}"
          )

          const exact = (yield* infer(edited(source, "exact"))).report
          assert.closeTo(required(exact.logEvidence), 5 * Math.log(0.525), 1e-12)

          for (const seed of [20_261_130, 7, 99]) {
            const { report } = yield* infer(edited(source, "smc", { particles: 256, seed }))
            assert.isAbove(required(report.smc).resamples, 0, `seed ${seed}`)
            assert.closeTo(required(report.logEvidence), required(exact.logEvidence), 0.4, `seed ${seed}`)
            assert.isBelow(totalVariation(distributionOf(report), distributionOf(exact)), 0.15, `seed ${seed}`)
          }
        })
      )

      suite.effect("runs past 256 checkpoints to the end, recording the first 64", () =>
        Effect.gen(function* runsPast256CheckpointsToThe() {
          const source = lines(
            "export function model(p) {",
            '  for (let i = 0; i < 260; i++) p.factor(0, "step")',
            '  return "done"',
            "}"
          )

          const { report } = yield* infer(edited(source, "smc", { particles: 4 }))
          assert.strictEqual(required(report.smc).checkpointCount, 260)
          assert.lengthOf(required(report.smc).checkpoints, 64)
          assert.deepStrictEqual(
            report.posterior.map((entry) => [entry.value, entry.prob]),
            [["done", 1]]
          )
          assert.closeTo(required(report.logEvidence), 0, 1e-12)
        })
      )

      suite.effect("stops with an error past its checkpoint budget instead of publishing a partial posterior", () =>
        Effect.gen(function* stopsWithAnErrorPastIts() {
          const source = lines(
            "export function model(p) {",
            '  for (let i = 0; i < 1100; i++) p.factor(0, "step")',
            '  return "done"',
            "}"
          )

          const error = yield* Effect.flip(infer(edited(source, "smc", { particles: 2 })))
          assert.instanceOf(error, InferenceFailed)
          assert.match(error.message, /SMC checkpoint budget exceeded: the model passed 1024/u)
        })
      )

      suite.effect("carries finished particles alongside ones that pass more checkpoints, through resampling", () =>
        Effect.gen(function* carriesFinishedParticlesAlongsideOnesThat() {
          const source = lines(
            "export function model(p) {",
            '  const short = p.flip(0.3, "short")',
            '  p.factor(0, "a")',
            '  if (short) return "short"',
            '  p.factor(Math.log(0.05), "b")',
            '  p.factor(Math.log(0.05), "c")',
            '  p.factor(Math.log(0.05), "d")',
            '  return "long"',
            "}"
          )

          const exact = (yield* infer(edited(source, "exact"))).report
          assert.closeTo(required(exact.logEvidence), Math.log(0.3 + 0.7 * 0.05 ** 3), 1e-12)
          const { report } = yield* infer(edited(source, "smc", { particles: 128 }))
          const smc = required(report.smc)
          assert.isAbove(smc.resamples, 0)
          assert.lengthOf(smc.finals, 128)
          assert.strictEqual(report.worlds, 128)
          assert.closeTo(probOf(report, "short"), probOf(exact, "short"), 0.02)
          assert.closeTo(required(report.logEvidence), required(exact.logEvidence), 0.4)
          assert.strictEqual(report.catchRuns, 0)
        })
      )

      suite.effect("aborts every parked sibling when one particle throws, so their finally blocks run", () =>
        Effect.gen(function* abortsEveryParkedSiblingWhenOne() {
          const source = lines(
            "export function model(p) {",
            '  const bad = p.flip(0.25, "bad")',
            '  p.factor(0, "park")',
            '  if (bad) throw new Error("particle failed")',
            '  p.factor(0, "again")',
            '  return "ok"',
            "}"
          )

          const error = yield* Effect.flip(infer(edited(source, "smc")))
          assert.include(error.message, "particle failed")

          const match =
            /SMC aborted (?<aborted>\d+) parked sibling particles with k\.abort\(\); (?<unwound>\d+) finally blocks ran/u.exec(
              error.message
            )

          assert.isNotNull(match, error.message)
          assert.strictEqual(Number(match[1]), 47)
          assert.strictEqual(Number(match[2]), 47)
        })
      )

      suite.effect(
        "unwinds every sibling when some of their finally blocks throw, and keeps the particle's own error",
        () =>
          Effect.gen(function* unwindsEverySiblingWhenSomeOf() {
            const source = lines(
              "export function model(p) {",
              '  const role = p.categorical([1, 1, 2], ["primary", "cleanup", "normal"], "role")',
              "  let finished = false",
              "  try {",
              '    p.factor(0, "park")',
              '    if (role === "primary") throw new Error("particle failed")',
              '    p.factor(0, "again")',
              "    finished = true",
              "    return role",
              "  } finally {",
              '    if (role === "cleanup" && !finished) throw new Error("cleanup finally threw")',
              "  }",
              "}"
            )

            const error = yield* Effect.flip(infer(edited(source, "smc")))
            assert.match(error.message, /^.*particle failed/u)
            assert.notInclude(error.message, "cleanup finally threw")

            const match =
              /SMC aborted (?<aborted>\d+) parked sibling particles with k\.abort\(\); (?<unwound>\d+) finally blocks ran; (?<suppressed>\d+) of those aborts? threw/u.exec(
                error.message
              )

            assert.isNotNull(match, error.message)
            assert.strictEqual(Number(match[1]), 47)
            assert.strictEqual(Number(match[2]), 47)
            assert.isAbove(Number(match[3]), 0)
            assert.isBelow(Number(match[3]), 47)
          })
      )

      suite.effect(
        "unwinds every owned continuation when a resampled-out particle's finally throws mid-resampling",
        () =>
          Effect.gen(function* unwindsEveryOwnedContinuationWhenA() {
            const model = lines(
              "function model(p) {",
              "  const index = __probe.value.started++",
              "  const drop = index % 4 !== 0",
              "  let finished = false",
              "  try {",
              '    p.factor(drop ? Math.log(1e-9) : 0, "weigh")',
              '    p.factor(0, "again")',
              "    finished = true",
              "    return drop",
              "  } finally {",
              "    __probe.value.finallyRuns++",
              '    if (drop && !finished) throw new Error("resampled-out finally threw")',
              "  }",
              "}"
            )

            const result = yield* probe(model, "smc", { particles: 48 })
            assert.isTrue(result.threw)
            const message = result.message ?? ""
            assert.match(message, /^resampled-out finally threw/u)

            const match =
              /SMC aborted (?<aborted>\d+) parked sibling particles with k\.abort\(\); (?<unwound>\d+) finally blocks ran; (?<suppressed>\d+) of those aborts threw/u.exec(
                message
              )

            assert.isNotNull(match, message)
            assert.strictEqual(Number(match[1]), 50)
            assert.strictEqual(Number(match[2]), 50)
            assert.strictEqual(Number(match[3]), 35)
            assert.strictEqual(result.finallyRuns, 51)
          })
      )

      suite.effect(
        "aborts a particle whose argument is invalid, and every parked sibling, so all their finally blocks run",
        () =>
          Effect.gen(function* abortsAParticleWhoseArgumentIs() {
            for (const [call, message] of invalidCalls) {
              const model = lines(
                "function model(p) {",
                "  const index = __probe.value.started++",
                "  try {",
                '    p.factor(0, "park")',
                `    if (index === 5) ${call}`,
                '    p.factor(0, "again")',
                "    return index",
                "  } finally {",
                "    __probe.value.finallyRuns++",
                "  }",
                "}"
              )

              const result = yield* probe(model, "smc", { particles: 48 })
              assert.isTrue(result.threw, call)
              assert.match(result.message ?? "", message, call)
              assert.include(
                result.message ?? "",
                "[SMC aborted 47 parked sibling particles with k.abort(); 47 finally blocks ran]",
                call
              )
              assert.strictEqual(result.finallyRuns, 48, call)
            }
          })
      )

      suite.effect(
        "leaves a thrown object whose message getter throws as it was, never replaced by the getter's error",
        () =>
          Effect.gen(function* leavesAThrownObjectWhoseMessage() {
            const model = lines(
              "function model(p) {",
              "  const index = __probe.value.started++",
              '  p.factor(0, "park")',
              '  if (index === 5) throw { tag: "original", get message() { throw new Error("boom") } }',
              '  p.factor(0, "again")',
              "  return index",
              "}"
            )

            const result = yield* probe(model, "smc", { particles: 48 })
            assert.isTrue(result.threw)
            assert.strictEqual(result.tag, "original")
            assert.isNull(result.message)
          })
      )

      suite.effect("records an extinction that comes after the first 64 checkpoints", () =>
        Effect.gen(function* recordsAnExtinctionThatComesAfter() {
          const source = lines(
            "export function model(p) {",
            '  for (let i = 0; i < 70; i++) p.factor(0, "step")',
            '  p.observe(false, "late")',
            "  return 1",
            "}"
          )

          const { report } = yield* infer(edited(source, "smc", { particles: 4 }))
          const smc = required(report.smc)
          assert.strictEqual(smc.checkpointCount, 71)
          assert.lengthOf(smc.checkpoints, 65)
          const last = required(smc.checkpoints.at(-1))
          assert.isTrue(last.extinct)
          assert.strictEqual(last.t, 71)
          assert.strictEqual(last.label, "late")
          assert.strictEqual(smc.checkpoints.filter((checkpoint) => checkpoint.extinct).length, 1)
          assert.match(required(emptyPosteriorNote(report)), /^0 \/ 4 particles survived/u)
        })
      )
    })

    describe("systematic resampling", () => {
      suite.effect("never picks a parent with zero weight, even at u = 0 with leading zeros", () =>
        Effect.gen(function* neverPicksAParentWithZero() {
          assert.deepStrictEqual(yield* resample([0, 0, 0.5, 0, 0.5], 0), [0, 0, 3, 0, 2])
          assert.deepStrictEqual(yield* resample([0, 1], 0), [0, 2])
          assert.deepStrictEqual(yield* resample([0, 0, 0], 0.5), [0, 0, 0])
          assert.deepStrictEqual(yield* resample([0.3, 0.3, 0.3999999999, 0], 0.9999999999), [1, 1, 2, 0])
        })
      )

      suite.effect.prop(
        "keeps N offspring, each from a parent with weight, within one copy of N times its weight",
        {
          raw: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))).check(
            Schema.isBetweenLength(1, 12)
          ),
          u: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 0.999999 })),
        },
        ({ raw, u }) =>
          Effect.gen(function* keepsNOffspringEachFromA() {
            const total = sumOf(raw)

            if (total === 0) {
              return
            }

            const weights = raw.map((w) => w / total)
            const counts = yield* resample(weights, u)
            assert.strictEqual(sumOf(counts), weights.length)

            for (const [i, copies] of counts.entries()) {
              if (copies > 0) {
                assert.isAbove(required(weights[i]), 0, `parent ${i}`)
              }

              assert.isBelow(Math.abs(copies - weights.length * required(weights[i])), 1 + 1e-9, `parent ${i}`)
            }
          }),
        { arbitrary: { runs: 200 } }
      )
    })

    describe("runs", () => {
      suite.effect("are reproducible: the same request gives the same report", () =>
        Effect.gen(function* areReproducibleTheSameRequestGives() {
          const request = requestFor("sonar", "importance")
          const first = yield* infer(request)
          const second = yield* infer(request)
          assert.deepStrictEqual(second.report, first.report)
          assert.isFalse(first.edited)
        })
      )

      suite.effect("run an edited model through the same handlers", () =>
        Effect.gen(function* runAnEditedModelThroughThe() {
          const source = [
            `import type { BayesInput, Prob } from "#forkprob"`,
            ``,
            `export function model(p: Prob, input: BayesInput) {`,
            `  const coin = p.flip(0.5, "coin")`,
            `  p.factor(coin ? Math.log(3) : 0, "weigh")`,
            `  return coin ? "Heads" : "Tails"`,
            `}`,
          ].join("\n")

          const run = yield* infer({ ...requestFor("bayes", "exact"), source })
          assert.isTrue(run.edited)
          assert.closeTo(probOf(run.report, "Heads"), 0.75, 1e-12)
          assertExactBookkeeping(run.report)
        })
      )

      suite.effect(
        "point a model's runtime error at its own line, through the engine's catch, without the VM's location",
        () =>
          Effect.gen(function* pointAModelSRuntimeError() {
            const source = [
              `import type { BayesInput, Prob } from "#forkprob"`,
              `export function model(p: Prob, input: BayesInput) {`,
              `  const sick = p.flip(0.5, "sick")`,
              `  const chart: { notes?: { text: string } } = {}`,
              `  if (sick) return chart.notes!.text`,
              `  return "Healthy"`,
              `}`,
            ].join("\n")

            const error = yield* Effect.flip(infer({ ...requestFor("bayes", "exact"), source }))
            assert.instanceOf(error, InferenceFailed)
            assert.match(error.message, /^ExecutionFailure: TypeError/u)
            assert.notMatch(error.message, /\(line \d+, col \d+\)/u)
            assert.strictEqual(error.line, 5)
          })
      )

      suite.effect("report a model's own throw with its message at the line that threw it", () =>
        Effect.gen(function* reportAModelSOwnThrow() {
          const source = `export function model(p, input) {\n  if (p.flip(0.5)) throw new Error("no such patient")\n  return 1\n}`
          const error = yield* Effect.flip(infer({ ...requestFor("bayes", "exact"), source }))
          assert.include(error.message, "no such patient")
          assert.strictEqual(error.line, 2)
        })
      )

      suite.effect("report a model that doesn't compile at its line", () =>
        Effect.gen(function* reportAModelThatDoesnT() {
          const source = `export function model(p, input) {\n  const x = ;\n}`
          const error = yield* Effect.flip(infer({ ...requestFor("wordle", "exact"), source }))
          assert.strictEqual(error.line, 2)
        })
      )

      suite.prop(
        "map a program line to the model's line, and a line in the engine or past the model to none",
        {
          programLine: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3000 })),
          modelLines: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 400 })),
        },
        ({ modelLines, programLine }) => {
          const engineLines = probEngineSource.split("\n").length
          const line = modelLineOf(programLine, modelLines)
          const inModel = programLine >= engineLines + 2 && programLine <= engineLines + 1 + modelLines
          assert.strictEqual(line, inModel ? programLine - engineLines - 1 : null)
        }
      )
    })

    describe("through the worker protocol", () => {
      suite.effect("arrives as it left: the same report, and a failure with its line", () =>
        Effect.gen(function* arrivesAsItLeftTheSame() {
          const inline = yield* ProbEngine
          const worker = new LoopbackWorker()
          const engine = yield* makeWorkerEngine(() => worker, inline)
          yield* attachWorkerEndpoint(
            InferenceProtocol,
            { Infer: (request) => inline.run(request) },
            { port: worker.scope }
          )
          assert.strictEqual(engine.kind, "worker")
          const request = requestFor("bayes", "smc")
          const direct = yield* inline.run(request)
          const relayed = yield* engine.run(request)
          assert.deepStrictEqual(relayed.report, direct.report)
          assert.isAbove(worker.posted.length, 0)
          const broken = { ...request, source: "export function model(p, input) {\n  return p.nope()\n}" }
          const error = yield* Effect.flip(engine.run(broken))
          assert.instanceOf(error, InferenceFailed)
          assert.strictEqual(error.line, 2)
        }).pipe(Effect.scoped)
      )

      suite.effect("cancels a superseded run, takes answers out of order, and detaches and terminates on close", () =>
        Effect.gen(function* cancelsASupersededRunTakesAnswers() {
          const inline = yield* ProbEngine
          const worker = new LoopbackWorker()
          const started = Deferred.makeUnsafe<boolean>()
          const cancelled = Deferred.makeUnsafe<boolean>()
          const slow = requestFor("wordle", "exact")
          const fast = requestFor("bayes", "exact")
          const scope = yield* Scope.make()
          const engine = yield* makeWorkerEngine(() => worker, inline).pipe(Scope.provide(scope))
          yield* attachWorkerEndpoint(
            InferenceProtocol,
            {
              Infer: (request) =>
                Predicate.isTagged(request.input, "wordle")
                  ? Deferred.succeed(started, true).pipe(
                      Effect.andThen(Effect.never),
                      Effect.onInterrupt(() => Deferred.succeed(cancelled, true))
                    )
                  : inline.run(request),
            },
            { port: worker.scope }
          ).pipe(Scope.provide(scope))
          assert.strictEqual(worker.listeners(), 4, "the page's three listeners and the endpoint's one")
          worker.hold = true
          const superseded = yield* Effect.forkChild(engine.run(slow))
          yield* Deferred.await(started)
          const firstId = worker.posted.find((message) => Predicate.isTagged(message, "Call"))?.id
          yield* Fiber.interrupt(superseded)
          yield* Deferred.await(cancelled)
          assert.isDefined(firstId)
          assert.strictEqual(worker.posted.find((m) => Predicate.isTagged(m, "Cancel"))?.id, firstId)
          const current = yield* Effect.forkChild(engine.run(fast))
          yield* Deferred.await(worker.completed)
          assert.deepStrictEqual(
            worker.held.map((message) => message._tag),
            ["Cancelled", "Success"]
          )
          worker.flushReversed()
          const run = yield* Fiber.join(current)
          assert.strictEqual(run.demo, "bayes")
          assert.deepStrictEqual(run.report, (yield* inline.run(fast)).report)
          yield* Scope.close(scope, Exit.void)
          assert.isTrue(worker.terminated)
          assert.strictEqual(worker.listeners(), 0, "every listener was removed")
        })
      )
    })
  }
)
