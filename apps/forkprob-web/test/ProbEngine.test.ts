import { assert, describe, layer } from "@effect/vitest"
import { makeGuestRuntime } from "@forkscript-website/forkscript-runtime"
import { isolateGuestFunction } from "@forkscript-website/forkscript-runtime/GuestBundle"
import {
  attachWorkerEndpoint,
  type WorkerEndpointPort,
  type WorkerPort,
  type WorkerPortEvent,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Deferred, Effect, Exit, Fiber, Layer, Schema, Scope } from "effect"

/**
 * The inference engine on the real ForkScript VM: what each handler computes, checked against what can be computed
 * without it. Exact enumeration must agree with Bayes' theorem and with a plain filter over the Wordle lexicon; its
 * `k.abort()` must run every `finally` and skip every `catch`; SMC must clone and drop particles with `k.clone()` and
 * `k.abort()`; importance sampling must land near the exact answer; and a run through the worker protocol must arrive
 * as it left.
 */
import { emptyPosteriorNote, survivingReadout } from "#components/Plate"
import {
  analyticSick,
  type BayesState,
  initialBayes,
  initialDemoStates,
  initialSonar,
  initialTrueSkill,
  players,
  type SonarState,
  TIERS,
  type TrueSkillState,
} from "#domain/Demos"
import { type EngineMode, type EngineReport, InferenceFailed, particlesFor } from "#domain/Engine"
import { type InferRequest, InferenceProtocol } from "#domain/Inference"
import { feedback, infoGain, lexicon, MarkSchema, openingClues } from "#domain/Wordle"

import { probEngineSource } from "../src/guest/prob.guest.bundle.ts"
import { makeWorkerEngine, modelLineOf, ProbEngine } from "../src/services/ProbEngine.ts"
import { BundledRuns, infer, requestFor } from "./fixtures.ts"

const sumOf = (values: ReadonlyArray<number>) => values.reduce((total, value) => total + value, 0)
/** An outcome's name: the string a model returned, or the JSON of anything else. */
const nameOf = (entry: { readonly key: string; readonly value: unknown }) =>
  typeof entry.value === "string" ? entry.value : entry.key
const probOf = (report: EngineReport, name: string) =>
  report.posterior.find((entry) => nameOf(entry) === name)?.prob ?? 0
/** The posterior as a map from each outcome's name to its probability. */
const distributionOf = (report: EngineReport) => new Map(report.posterior.map((entry) => [nameOf(entry), entry.prob]))
const totalVariation = (a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>) => {
  let distance = 0
  for (const key of new Set([...a.keys(), ...b.keys()])) distance += Math.abs((a.get(key) ?? 0) - (b.get(key) ?? 0))
  return distance / 2
}

/** Every `k.abort()` ran the model's `finally` and none of its `catch`, once per world. */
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

/** The posterior is a distribution: the shown outcomes sum to one, or to less when the list was cut. */
const assertNormalized = (report: EngineReport) => {
  for (const entry of report.posterior) assert.isAtLeast(entry.prob, 0)
  const total = sumOf(report.posterior.map((entry) => entry.prob))
  if (report.posterior.length === 0) return
  if (report.support === report.posterior.length) assert.closeTo(total, 1, 1e-9)
  else assert.isAtMost(total, 1 + 1e-9)
}

const withBayes = (state: Partial<BayesState>) => ({
  states: { ...initialDemoStates, bayes: { ...initialBayes, ...state } },
})

/** A request for `demo` under `mode` running the edited model `source`, with optional sampling budgets. */
const edited = (
  source: string,
  mode: EngineMode,
  budget: { readonly particles?: number; readonly samples?: number; readonly seed?: number } = {}
): InferRequest => ({ ...requestFor("bayes", mode), particles: 48, source, ...budget })

const lines = (...rows: ReadonlyArray<string>) => rows.join("\n")
const modes: ReadonlyArray<EngineMode> = ["exact", "importance", "smc"]

/** The sonar posterior over the submarine's current cell and the log evidence, by forward filtering, without the VM. */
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
  for (let x = 0; x < size; x++) for (let y = 0; y < size; y++) belief.set(`${x},${y}`, 1 / (size * size))
  for (let t = 0; t <= state.steps; t++) {
    if (t > 0) {
      const next = new Map<string, number>()
      for (const [cell, mass] of belief) {
        const [x, y] = cell.split(",").map(Number) as [number, number]
        for (const [dx, dy, odds] of moves) {
          const key = `${clamp(x + dx)},${clamp(y + dy)}`
          next.set(key, (next.get(key) ?? 0) + (mass * odds) / 6)
        }
      }
      belief = next
    }
    for (const ping of state.pings) {
      if (ping.t !== t) continue
      for (const [cell, mass] of belief) {
        const [x, y] = cell.split(",").map(Number) as [number, number]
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

/** The TrueSkill marginals and log evidence by enumerating all 7⁴ tier assignments, without the VM. */
const trueSkillByHand = (state: TrueSkillState) => {
  const prior = [1]
  for (let i = 1; i < TIERS; i++) prior.push((prior[i - 1]! * (TIERS - i)) / i)
  const priorTotal = sumOf(prior)
  const logistic = (z: number) => 1 / (1 + Math.exp(-z))
  const marginals = players.map(() => new Array<number>(TIERS).fill(0))
  let evidence = 0
  const tiers = [0, 0, 0, 0]
  const visit = (player: number, mass: number): void => {
    if (player === players.length) {
      let lik = 1
      for (const match of state.matches) {
        const gap = tiers[match.winner]! - tiers[match.loser]!
        const margin = match.decisive ? logistic(1.1 * gap - 0.6) : 1 - logistic(1.1 * gap - 0.6)
        lik *= logistic(0.9 * gap) * margin
      }
      evidence += mass * lik
      tiers.forEach((tier, i) => (marginals[i]![tier] = marginals[i]![tier]! + mass * lik))
      return
    }
    for (let tier = 0; tier < TIERS; tier++) {
      tiers[player] = tier
      visit(player + 1, (mass * prior[tier]!) / priorTotal)
    }
  }
  visit(0, 1)
  return { marginals: marginals.map((row) => row.map((mass) => mass / evidence)), logEvidence: Math.log(evidence) }
}

/** The shipped text of `systematicResample`, cut from the engine bundle and evaluated on its own. */
const shippedResample = Effect.map(
  isolateGuestFunction(probEngineSource, "systematicResample"),
  (js) =>
    new Function(`${js}\nreturn systematicResample`)() as (weights: ReadonlyArray<number>, u: number) => Array<number>
)

/** What `probe` saw: whether the run threw, and what; and how many of the model's own `finally` blocks ran. */
interface Probed {
  readonly threw: boolean
  /** The thrown value's `message`, or `null` when it has none or reading it throws. */
  readonly message: string | null
  /** The thrown value's own `tag` field, so a test can tell the model's thrown object from a replacement. */
  readonly tag: string | null
  readonly finallyRuns: number
}

/**
 * Runs the shipped engine on `model`, a plain JavaScript `function model(p) { … }`, in a fresh VM. The model sees one
 * program-level shared cell, `__probe`, that no world or particle copies: `__probe.value.started` numbers particles
 * as they start, and the model counts its own `finally` blocks in `__probe.value.finallyRuns`, which a test can read
 * even from a run that throws, when the report is lost.
 */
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
            seed: budget.seed ?? 20261130,
          },
        },
      }
    )
    .pipe(Effect.map((value) => value as Probed))

/** Each argument a handler must reject, and what it says. */
const invalidCalls: ReadonlyArray<readonly [call: string, message: RegExp]> = [
  ['p.factor(NaN, "bad")', /p\.factor got NaN/],
  // A Live Model edit is stripped, not type-checked: a missing log weight must still be refused.
  ['p.factor(undefined, "bad")', /p\.factor needs a number, not undefined/],
  ['p.flip(2, "bad")', /p\.flip needs a probability from 0 to 1, not 2/],
  ['p.categorical([1, -1], ["a", "b"], "bad")', /p\.categorical got the weight -1/],
  ['p.uniformInt(NaN, 5, "bad")', /p\.uniformInt needs safe integers/],
]

const Probability = (minimum: number, maximum: number) => Schema.Finite.check(Schema.isBetween({ minimum, maximum }))
const Marks = Schema.Array(MarkSchema).check(Schema.isBetweenLength(5, 5))

layer(Layer.mergeAll(ProbEngine.layerInline, BundledRuns.layer), { timeout: "300 seconds", excludeTestServices: true })(
  "ProbEngine",
  (it) => {
    describe("exact enumeration", () => {
      it.effect("prunes the opening Wordle clues down to the seven answers that survive them", () =>
        Effect.gen(function* () {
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
          // Each survivor's posterior is its prior weight over the survivors' total weight: 9 / 29 for MOIST.
          assert.closeTo(probOf(report, "MOIST"), 9 / 29, 1e-12)
          assert.isNotNull(report.tree)
        })
      )

      it.effect.prop(
        "keeps exactly the words a plain filter over the lexicon keeps, for any feedback on the opening guesses",
        { first: Marks, second: Marks },
        ({ first, second }) =>
          Effect.gen(function* () {
            const clues = [
              { guess: openingClues[0]!.guess, marks: first },
              { guess: openingClues[1]!.guess, marks: second },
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
            for (const [word, weight] of kept) assert.closeTo(probOf(report, word), weight / total, 1e-12, word)
            if (kept.length === 0) assert.strictEqual(report.survivingMass, 0)
          }),
        { arbitrary: { runs: 30 } }
      )

      it.effect.prop(
        "agrees with Bayes' theorem on the screening test, for any prevalence, sensitivity and false-positive rate",
        {
          prevalence: Probability(0.001, 0.2),
          sensitivity: Probability(0.5, 0.999),
          falsePositive: Probability(0.005, 0.2),
          positives: Schema.Literals([1, 2]),
        },
        (bayes) =>
          Effect.gen(function* () {
            const { report } = yield* infer(requestFor("bayes", "exact", withBayes(bayes)))
            assertExactBookkeeping(report)
            assertNormalized(report)
            assert.closeTo(probOf(report, "Sick"), analyticSick({ ...initialBayes, ...bayes }), 1e-9)
            // The evidence is the probability of the observed positives.
            const evidence =
              bayes.prevalence * bayes.sensitivity ** bayes.positives +
              (1 - bayes.prevalence) * bayes.falsePositive ** bayes.positives
            assert.closeTo(report.survivingMass, evidence, 1e-9)
          }),
        { arbitrary: { runs: 40 } }
      )

      it.effect.prop(
        "agrees with the closed form of Monty Hall for any host bias: stay (1 - b) / (2 - b), switch 1 / (2 - b)",
        { hostBias: Probability(0, 1), pick: Schema.Literals([0, 1, 2]) },
        ({ hostBias, pick }) =>
          Effect.gen(function* () {
            const state = { kind: "monty" as const, doors: 3, pick, hostBias }
            const { report } = yield* infer(requestFor("bayes", "exact", withBayes(state)))
            assertExactBookkeeping(report)
            assertNormalized(report)
            const opened = pick === 2 ? 1 : 2
            const other = [0, 1, 2].find((door) => door !== pick && door !== opened)!
            assert.closeTo(probOf(report, `Door ${pick + 1}`), (1 - hostBias) / (2 - hostBias), 1e-9)
            assert.closeTo(probOf(report, `Door ${other + 1}`), 1 / (2 - hostBias), 1e-9)
            assert.strictEqual(probOf(report, `Door ${opened + 1}`), 0)
          }),
        { arbitrary: { runs: 30 } }
      )

      it.effect("weighs every sonar position by its pings with p.factor, pruning none", () =>
        Effect.gen(function* () {
          const { report } = (yield* BundledRuns).sonarExact
          assertExactBookkeeping(report)
          assertNormalized(report)
          assert.strictEqual(report.prunedWorlds, 0)
          assert.isAbove(report.worlds, 64)
          assert.isNotNull(report.logEvidence)
        })
      )

      it.effect("enumerates all 7⁴ TrueSkill tier assignments", () =>
        Effect.gen(function* () {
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

      it.effect("matches the sonar posterior and evidence computed by forward filtering, cell by cell", () =>
        Effect.gen(function* () {
          const { report } = (yield* BundledRuns).sonarExact
          const hand = sonarByHand(initialSonar)
          for (const [cell, prob] of hand.posterior) {
            const [x, y] = cell.split(",").map(Number)
            assert.closeTo(probOf(report, JSON.stringify({ x, y })), prob, 1e-9, cell)
          }
          assert.closeTo(report.logEvidence!, hand.logEvidence, 1e-9)
        })
      )

      it.effect("matches every TrueSkill marginal and the evidence computed by enumerating tiers by hand", () =>
        Effect.gen(function* () {
          const { report } = (yield* BundledRuns).trueskillExact
          const hand = trueSkillByHand(initialTrueSkill)
          players.forEach((player, i) => {
            const marginal = report.marginals.find((entry) => entry.field === player)
            assert.isDefined(marginal, player)
            for (const { prob, value } of marginal!.values) {
              assert.closeTo(prob, hand.marginals[i]![Number(value) - 1]!, 1e-9, `${player} tier ${value}`)
            }
          })
          assert.closeTo(report.logEvidence!, hand.logEvidence, 1e-9)
        })
      )
    })

    describe("sequential Monte Carlo", () => {
      const assertSmc = (report: EngineReport, particles = 48) => {
        const smc = report.smc
        assert.isNotNull(smc)
        if (smc === null) return
        assert.strictEqual(smc.particles, particles)
        assert.isAbove(smc.checkpoints.length, 0)
        assert.strictEqual(smc.checkpoints.length, Math.min(64, smc.checkpointCount))
        for (const checkpoint of smc.checkpoints) {
          assert.lengthOf(checkpoint.weights, smc.particles)
          assert.isFalse(checkpoint.extinct)
          assert.lengthOf(checkpoint.parents, smc.particles)
          if (checkpoint.alive > 0) assert.closeTo(sumOf(checkpoint.weights), 1, 1e-9, checkpoint.label)
          // Resampling only ever picks a parent with weight.
          if (checkpoint.resampled)
            for (const parent of checkpoint.parents) assert.isAbove(checkpoint.weights[parent]!, 0)
          if (!checkpoint.resampled)
            assert.deepStrictEqual(
              checkpoint.parents,
              checkpoint.weights.map((_, i) => i)
            )
          assert.isAtMost(checkpoint.ess, smc.particles + 1e-9)
        }
        if (smc.checkpointCount <= 64) {
          assert.strictEqual(smc.resamples, smc.checkpoints.filter((checkpoint) => checkpoint.resampled).length)
        }
        assert.isAbove(smc.resamples, 0)
        // Resampling copies the heavy particles' continuations and drops the light ones with k.abort().
        assert.isAbove(smc.clones, 0)
        assert.isAtLeast(report.aborts, smc.clones)
        assert.strictEqual(report.catchRuns, 0, "k.abort() skips catch")
        assert.closeTo(sumOf(smc.finals.map((final) => final.weight)), 1, 1e-9)
        assertNormalized(report)
      }

      it.effect("resamples the Wordle particles as each clue prunes them, cloning the survivors", () =>
        Effect.gen(function* () {
          const { wordleExact, wordleSmc } = yield* BundledRuns
          assertSmc(wordleSmc.report, particlesFor("wordle"))
          // Every particle that survives the clues is one of the exact survivors.
          const exact = new Set(wordleExact.report.posterior.map(nameOf))
          for (const entry of wordleSmc.report.posterior) assert.isTrue(exact.has(nameOf(entry)), nameOf(entry))
        })
      )

      it.effect(
        "estimates the surviving probability as Exact defines it, never 100% after resampling refills the population",
        () =>
          Effect.gen(function* () {
            const { sonarExact, sonarSmc, wordleExact, wordleSmc } = yield* BundledRuns
            const smc = wordleSmc.report
            assert.isAbove(smc.prunedWorlds, 0)
            assert.isAbove(smc.survivingMass, 0)
            assert.isBelow(smc.survivingMass, 0.2)
            assert.closeTo(smc.prunedMass, 1 - smc.survivingMass, 1e-12)
            // With hard evidence alone, the surviving probability is the filter's evidence estimate Ẑ itself.
            assert.closeTo(smc.survivingMass, Math.exp(smc.logEvidence ?? -Infinity), 1e-12)
            assert.closeTo(wordleExact.report.survivingMass, 0.064, 0.0005)
            // Soft evidence rules nothing out: both solvers say every path survives.
            assert.closeTo(sonarExact.report.survivingMass, 1, 1e-12)
            assert.strictEqual(sonarSmc.report.survivingMass, 1)
            // Wordle's population still holds several answers, not one word at 100%.
            assert.isAtLeast(smc.posterior.length, 4)
            assert.isAbove(smc.entropyBits, 1)
          })
      )

      // A soft factor that resampling acts on before a hard observation must not tilt the surviving probability: it
      // is the prior chance of passing `p.observe`, 50% for a fair coin, whichever side the factor penalizes.
      for (const penalized of ["tails", "heads"] as const) {
        it.effect(
          `keeps the surviving probability at Exact's 50% when ${penalized} is penalized before observe(heads)`,
          () =>
            Effect.gen(function* () {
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
              assert.isAbove(smc.smc!.resamples, 0)
              // The weight share that passed the observation is 99% (or 1%); the prior chance of passing it is 50%.
              assert.closeTo(smc.survivingMass, 0.5, 0.1)
              assert.closeTo(smc.prunedMass, 1 - smc.survivingMass, 1e-12)
            })
        )
      }

      // A finite soft weight so small that its linear share rounds to 0 must still cancel against its own soft
      // evidence: an observation every path passes leaves 100% surviving, never the share of the unpenalized side.
      it.effect("keeps 100% surviving when a factor of −1000 underflows a particle's linear weight", () =>
        Effect.gen(function* () {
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
          // Every particle reaches the end at this seed, the Tails ones at a linear weight of exactly 0.
          assert.strictEqual(smc.smc!.resamples, 0)
          assert.deepStrictEqual(smc.posterior.map(nameOf), ["Heads"])
          assert.closeTo(smc.survivingMass, 1, 1e-12)
          assert.closeTo(smc.prunedMass, 0, 1e-12)
        })
      )

      // Resampling on a soft factor may drop every lineage of the penalized side, but no particle failed a hard
      // constraint: the surviving probability is exactly 100%, whichever side carries the −1000.
      for (const penalized of ["tails", "heads"] as const) {
        it.effect(
          `keeps exactly 100% surviving when observe(true) passes and ${penalized} gets a factor of −1000`,
          () =>
            Effect.gen(function* () {
              const source = lines(
                "export function model(p) {",
                '  const heads = p.flip(0.5, "coin")',
                '  p.observe(true, "always")',
                `  p.factor(heads ? ${penalized === "heads" ? "-1000 : 0" : "0 : -1000"}, "penalty")`,
                '  return heads ? "Heads" : "Tails"',
                "}"
              )
              for (const mode of modes) {
                const report = (yield* infer(edited(source, mode, { particles: 256 }))).report
                // Exact sums its worlds' prior mass; the samplers count no hard failure at all, so they say 1 exactly.
                if (mode === "exact") assert.closeTo(report.survivingMass, 1, 1e-12, mode)
                else assert.strictEqual(report.survivingMass, 1, mode)
                assert.closeTo(report.prunedMass, 0, 1e-12, mode)
              }
            })
        )
      }

      // A hard observation that kills particles is estimated where it kills them, before a later soft factor can
      // resample away the lineages the estimate rests on; and a soft factor before it cancels out of the estimate.
      it.effect("estimates Exact's 50% surviving when observe(heads) comes before a −1000 factor on heads", () =>
        Effect.gen(function* () {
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

      it.effect("estimates Exact's 50% surviving when a factor of log 0.01 comes before observe(heads)", () =>
        Effect.gen(function* () {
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

      it.effect("averages to Exact's surviving probability over many seeds: the estimate is unbiased", () =>
        Effect.gen(function* () {
          const { bayesExact } = yield* BundledRuns
          const seeds = Array.from({ length: 40 }, (_, i) => 1000 + i * 7919)
          const runs = yield* Effect.forEach(seeds, (seed) => infer({ ...requestFor("bayes", "smc"), seed }), {
            concurrency: 4,
          })
          const mean = sumOf(runs.map((run) => run.report.survivingMass)) / runs.length
          // One run's estimate has a standard deviation near 0.015 at 256 particles; forty average to within 0.0025.
          assert.closeTo(mean, bayesExact.report.survivingMass, 0.012)
          for (const run of runs) assert.isBelow(run.report.survivingMass, 0.5)
        })
      )

      it.effect("tracks the submarine through its moves, resampling at the pings", () =>
        Effect.gen(function* () {
          const { sonarSmc } = yield* BundledRuns
          assertSmc(sonarSmc.report)
          assert.isTrue(sonarSmc.report.smc!.checkpoints.some((checkpoint) => checkpoint.label.startsWith("ping")))
        })
      )

      it.effect.prop(
        "keeps its particle bookkeeping for any seed",
        { seed: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })) },
        ({ seed }) =>
          Effect.gen(function* () {
            const { report } = yield* infer({ ...requestFor("sonar", "smc"), seed })
            assertSmc(report)
          }),
        { arbitrary: { runs: 12 } }
      )
    })

    describe("importance sampling", () => {
      it.effect.prop(
        "lands near the exact Monty Hall posterior for any seed",
        { seed: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })) },
        ({ seed }) =>
          Effect.gen(function* () {
            const state = withBayes({ kind: "monty", doors: 3, pick: 0, hostBias: 0.5 })
            const exact = yield* infer(requestFor("bayes", "exact", state))
            const sampled = yield* infer({ ...requestFor("bayes", "importance", state), seed })
            const importance = sampled.report.importance
            assert.isNotNull(importance)
            if (importance === null) return
            assert.strictEqual(importance.samples, 600)
            // Half the hosts open the door the player saw opened; the rest are pruned.
            assert.closeTo(importance.accepted / importance.samples, 0.5, 0.12)
            assert.strictEqual(sampled.report.catchRuns, 0)
            assertNormalized(sampled.report)
            // 300 accepted samples: four standard errors of a 1/3 estimate is about 0.11.
            assert.isBelow(totalVariation(distributionOf(sampled.report), distributionOf(exact.report)), 0.12)
          }),
        { arbitrary: { runs: 12 } }
      )

      it.effect("converges on the Wordle posterior as samples accumulate", () =>
        Effect.gen(function* () {
          const { wordleExact, wordleImportance } = yield* BundledRuns
          const importance = wordleImportance.report.importance!
          const trace = importance.trace
          assert.isAbove(trace.length, 3)
          for (let i = 1; i < trace.length; i++) assert.isAbove(trace[i]!.n, trace[i - 1]!.n)
          assert.strictEqual(trace.at(-1)!.n, importance.samples)
          for (const point of trace) assert.isAtMost(point.ess, point.n + 1e-9)
          // The trace's estimates are keyed as the posterior's keys are: by the outcome's JSON.
          const exact = new Map(wordleExact.report.posterior.map((entry) => [entry.key, entry.prob]))
          const at = (point: (typeof trace)[number]) =>
            totalVariation(new Map(point.estimates.map((estimate) => [estimate.key, estimate.prob])), exact)
          assert.isBelow(at(trace.at(-1)!), at(trace[0]!))
          // Few samples survive the clues, so the estimate is rough: it closes in, and stays within 0.3.
          assert.isBelow(at(trace.at(-1)!), 0.3)
        })
      )
    })

    describe("every handler", () => {
      it.effect("evaluates the model module once per world: a top-level counter never leaks between worlds", () =>
        Effect.gen(function* () {
          const source = lines("let n = 0", "export function model(p) {", "  p.flip(0.5)", "  return ++n", "}")
          for (const mode of modes) {
            const { report } = yield* infer(edited(source, mode))
            assert.deepStrictEqual(
              report.posterior.map((entry) => entry.value),
              [1],
              mode
            )
            assert.strictEqual(report.posterior[0]!.prob, 1, mode)
          }
        })
      )

      it.effect("hands every operation its continuation with or without the optional label, under all three", () =>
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

      it.effect("reports the evidence of a deterministic factor, log 0.5, under all three", () =>
        Effect.gen(function* () {
          const source = lines("export function model(p) {", '  p.factor(Math.log(0.5), "half")', '  return "x"', "}")
          for (const mode of modes) {
            const { report } = yield* infer(edited(source, mode))
            assert.closeTo(report.logEvidence!, Math.log(0.5), 1e-12, mode)
          }
        })
      )

      it.effect("prunes a zero-weight factor with k.abort() under all three: finally runs, nothing after it does", () =>
        Effect.gen(function* () {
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
          const importance = report.importance!
          // Every draw ran its finally once: the kept ones at their end, the pruned ones as k.abort() unwound them.
          assert.strictEqual(report.finallyRuns, importance.samples)
          assert.strictEqual(report.aborts, importance.samples - importance.accepted)
          assert.strictEqual(report.prunedWorlds, report.aborts)
          assert.closeTo(importance.accepted / importance.samples, 0.5, 0.1)
        })
      )

      it.effect("names a zero posterior honestly: a proof under Exact, an exhausted sampler otherwise", () =>
        Effect.gen(function* () {
          const source = lines("export function model(p) {", '  p.observe(false, "never")', "  return 1", "}")
          const exact = (yield* infer(edited(source, "exact"))).report
          assert.strictEqual(survivingReadout(exact), "0 · exact proof")
          // The clues may contradict each other, or the answer may simply not be in the demo's dictionary.
          assert.strictEqual(
            emptyPosteriorNote(exact),
            "0% surviving (exact proof): no word in the model's dictionary matches these clues. Cycle a tile or reset."
          )
          // An edit's zero is its own observations' doing, never the clues contradicting each other.
          assert.match(emptyPosteriorNote(exact, true)!, /^0% surviving \(exact proof\): every path was ruled out/)
          const importance = (yield* infer(edited(source, "importance"))).report
          assert.strictEqual(survivingReadout(importance), "0 / 600 samples")
          assert.isNull(importance.logEvidence)
          const smc = (yield* infer(edited(source, "smc"))).report
          assert.strictEqual(survivingReadout(smc), "0 / 48 particles")
          assert.match(emptyPosteriorNote(smc)!, /^0 \/ 48 particles survived/)
          // A sampler's zero is never called luck: it may be exhaustion, and Exact settles which.
          assert.match(emptyPosteriorNote(smc, true)!, /That may be sampler exhaustion rather than an impossible model/)
          assert.isNull(smc.logEvidence)
          // Extinction is recorded as it is: no offspring, nothing resampled, no line on to the end.
          const last = smc.smc!.checkpoints.at(-1)!
          assert.isTrue(last.extinct)
          assert.isFalse(last.resampled)
          assert.deepStrictEqual(last.parents, [])
          assert.strictEqual(last.alive, 0)
          assert.lengthOf(smc.smc!.finals, 0)
        })
      )

      it.effect("never calls a surviving world whose prior mass underflows to 0 an exact proof of zero", () =>
        Effect.gen(function* () {
          const source = lines(
            "export function model(p) {",
            '  p.observe(p.flip(1e-200, "a"), "a")',
            '  p.observe(p.flip(1e-200, "b"), "b")',
            '  return "both"',
            "}"
          )
          const { report } = yield* infer(edited(source, "exact"))
          // 1e-400 is below the smallest double: the mass reads 0, but one world survived and the evidence says so.
          assert.strictEqual(report.worlds, 1)
          assert.strictEqual(report.survivingMass, 0)
          assert.closeTo(report.logEvidence!, 2 * Math.log(1e-200), 1e-9)
          assert.deepStrictEqual(
            report.posterior.map((entry) => [entry.value, entry.prob]),
            [["both", 1]]
          )
          assert.notStrictEqual(survivingReadout(report), "0 · exact proof")
          assert.strictEqual(survivingReadout(report), "<0.1%")
          assert.isNull(emptyPosteriorNote(report))
        })
      )

      it.effect("weighs categorical choices near Number.MAX_VALUE without overflowing", () =>
        Effect.gen(function* () {
          const source = lines(
            "export function model(p) {",
            '  return p.categorical([1e308, 1e308, 1e308], ["a", "b", "c"])',
            "}"
          )
          const { report } = yield* infer(edited(source, "exact"))
          for (const name of ["a", "b", "c"]) assert.closeTo(probOf(report, name), 1 / 3, 1e-12, name)
        })
      )

      it.effect("keeps a categorical outcome whose linear share underflows, so Exact never proves it impossible", () =>
        Effect.gen(function* () {
          const source = lines(
            "export function model(p) {",
            '  const pick = p.categorical([1e-200, 1e200], ["rare", "common"], "pick")',
            '  p.observe(pick === "rare", "rare")',
            "  return pick",
            "}"
          )
          const { report } = yield* infer(edited(source, "exact"))
          // 1e-200 / (1e-200 + 1e200) rounds to 0 in linear space; in log space it is e^-921, a world like any other.
          assert.strictEqual(report.worlds, 1)
          assert.strictEqual(report.prunedWorlds, 1)
          assert.strictEqual(probOf(report, "rare"), 1)
          assert.isTrue(Number.isFinite(report.logEvidence!))
          assert.closeTo(report.logEvidence!, Math.log(1e-200) - Math.log(1e200), 1e-9)
          assert.notStrictEqual(survivingReadout(report), "0 · exact proof")
          assert.isNull(emptyPosteriorNote(report))
          assertExactBookkeeping(report)
        })
      )

      it.effect("counts an unconditioned outcome whose linear share underflows to 0 in the support", () =>
        Effect.gen(function* () {
          const source = lines(
            "export function model(p) {",
            '  return p.categorical([1e-200, 1e200], ["rare", "common"])',
            "}"
          )
          const { report } = yield* infer(edited(source, "exact"))
          // Both worlds survive; "rare" is grouped in log space, so its share rounding to 0 doesn't drop it.
          assert.strictEqual(report.worlds, 2)
          assert.strictEqual(report.support, 2)
          assert.deepStrictEqual(
            report.posterior.map((entry) => entry.value),
            ["common", "rare"]
          )
          assert.strictEqual(probOf(report, "common"), 1)
          assert.strictEqual(probOf(report, "rare"), 0)
          assert.closeTo(report.logEvidence!, 0, 1e-9)
          assertExactBookkeeping(report)
        })
      )

      it.effect("sums each cell over the whole support, however many outcomes share it, under all three handlers", () =>
        Effect.gen(function* () {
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
            // Every outcome is cell (0, 0): the posterior list keeps at most 256 of them, the cell sum all of them.
            assert.strictEqual(report.support, hi + 1)
            assert.strictEqual(report.posterior.length, kept)
            assert.strictEqual(report.cells.length, 1)
            assert.deepInclude(report.cells[0]!, { x: 0, y: 0 })
            assert.closeTo(report.cells[0]!.prob, 1, 1e-9)
            for (const mode of ["importance", "smc"] as const) {
              const sampled = (yield* infer(edited(source, mode))).report
              assert.strictEqual(sampled.cells.length, 1, mode)
              assert.closeTo(sampled.cells[0]!.prob, 1, 1e-9, mode)
            }
          }
        })
      )

      it.effect("reports no cells for outcomes that aren't positions, and one per cell for the bundled sonar", () =>
        Effect.gen(function* () {
          const { sonarExact, wordleExact, trueskillExact } = yield* BundledRuns
          assert.deepStrictEqual(wordleExact.report.cells, [])
          assert.deepStrictEqual(trueskillExact.report.cells, [])
          const fractional = lines(
            "export function model(p) {",
            "  return p.flip(0.5) ? { x: 0.5, y: 1 } : [0, 1]",
            "}"
          )
          assert.deepStrictEqual((yield* infer(edited(fractional, "exact"))).report.cells, [])
          // The bundled model returns `{ x, y }` alone: each cell is its own outcome, at the same probability.
          assert.strictEqual(sonarExact.report.cells.length, sonarExact.report.support)
          for (const cell of sonarExact.report.cells) {
            const entry = sonarExact.report.posterior.find((e) => e.key === JSON.stringify({ x: cell.x, y: cell.y }))
            assert.strictEqual(entry?.prob, cell.prob)
          }
        })
      )

      it.effect("keeps all 128 answers of an edit's Wordle model, so each guess's gain is over all of them", () =>
        Effect.gen(function* () {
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

      it.effect("aborts the world whose argument is invalid, so its finally runs, under all three handlers", () =>
        Effect.gen(function* () {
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
              // The handler aborted the k it was handed before rethrowing: the performing world's finally ran.
              assert.strictEqual(result.finallyRuns, 1, `${mode} ${call}`)
            }
          }
        })
      )

      it.effect("rejects p.uniformInt bounds past the safe integers", () =>
        Effect.gen(function* () {
          const source = lines(
            "export function model(p) {",
            "  return p.uniformInt(9007199254740992, 9007199254740993)",
            "}"
          )
          const error = yield* Effect.flip(infer(edited(source, "exact")))
          assert.match(error.message, /safe integers/)
        })
      )
    })

    describe("SMC driver", () => {
      it.effect("estimates the evidence of a model it resamples, within Monte Carlo error of the exact value", () =>
        Effect.gen(function* () {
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
          assert.closeTo(exact.logEvidence!, 5 * Math.log(0.525), 1e-12)
          for (const seed of [20261130, 7, 99]) {
            const { report } = yield* infer(edited(source, "smc", { particles: 256, seed }))
            assert.isAbove(report.smc!.resamples, 0, `seed ${seed}`)
            // 256 particles over five weighings: about 0.13 of standard error on the log scale.
            assert.closeTo(report.logEvidence!, exact.logEvidence!, 0.4, `seed ${seed}`)
            assert.isBelow(totalVariation(distributionOf(report), distributionOf(exact)), 0.15, `seed ${seed}`)
          }
        })
      )

      it.effect("runs past 256 checkpoints to the end, recording the first 64", () =>
        Effect.gen(function* () {
          const source = lines(
            "export function model(p) {",
            '  for (let i = 0; i < 260; i++) p.factor(0, "step")',
            '  return "done"',
            "}"
          )
          const { report } = yield* infer(edited(source, "smc", { particles: 4 }))
          assert.strictEqual(report.smc!.checkpointCount, 260)
          assert.lengthOf(report.smc!.checkpoints, 64)
          assert.deepStrictEqual(
            report.posterior.map((entry) => [entry.value, entry.prob]),
            [["done", 1]]
          )
          assert.closeTo(report.logEvidence!, 0, 1e-12)
        })
      )

      it.effect("stops with an error past its checkpoint budget instead of publishing a partial posterior", () =>
        Effect.gen(function* () {
          const source = lines(
            "export function model(p) {",
            '  for (let i = 0; i < 1100; i++) p.factor(0, "step")',
            '  return "done"',
            "}"
          )
          const error = yield* Effect.flip(infer(edited(source, "smc", { particles: 2 })))
          assert.instanceOf(error, InferenceFailed)
          assert.match(error.message, /SMC checkpoint budget exceeded: the model passed 1024/)
        })
      )

      it.effect("carries finished particles alongside ones that pass more checkpoints, through resampling", () =>
        Effect.gen(function* () {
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
          assert.closeTo(exact.logEvidence!, Math.log(0.3 + 0.7 * 0.05 ** 3), 1e-12)
          const { report } = yield* infer(edited(source, "smc", { particles: 128 }))
          const smc = report.smc!
          assert.isAbove(smc.resamples, 0)
          assert.lengthOf(smc.finals, 128)
          // Every particle finished: the short ones at once, the long ones three checkpoints later.
          assert.strictEqual(report.worlds, 128)
          assert.closeTo(probOf(report, "short"), probOf(exact, "short"), 0.02)
          assert.closeTo(report.logEvidence!, exact.logEvidence!, 0.4)
          assert.strictEqual(report.catchRuns, 0)
        })
      )

      it.effect("aborts every parked sibling when one particle throws, so their finally blocks run", () =>
        Effect.gen(function* () {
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
          const match = /SMC aborted (\d+) parked sibling particles with k\.abort\(\); (\d+) finally blocks ran/.exec(
            error.message
          )
          assert.isNotNull(match, error.message)
          // The thrower unwound itself; the other 47, parked before or after it, were each aborted and cleaned up.
          assert.strictEqual(Number(match![1]), 47)
          assert.strictEqual(Number(match![2]), 47)
        })
      )

      it.effect(
        "unwinds every sibling when some of their finally blocks throw, and keeps the particle's own error",
        () =>
          Effect.gen(function* () {
            // A quarter of the particles throw from their own `finally` when the driver aborts them; the rest have an
            // ordinary one. One "primary" particle fails after the first checkpoint, so the driver unwinds the 47
            // others: those it already stepped to "again" and those still parked at "park".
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
            // The primary error survives: no cleanup failure replaces it.
            assert.match(error.message, /^.*particle failed/)
            assert.notInclude(error.message, "cleanup finally threw")
            const match =
              /SMC aborted (\d+) parked sibling particles with k\.abort\(\); (\d+) finally blocks ran; (\d+) of those aborts? threw/.exec(
                error.message
              )
            assert.isNotNull(match, error.message)
            // Every one of the 47 siblings was aborted and ran its finally, the ones whose finally threw included, and
            // a throwing sibling never stopped the siblings after it from being unwound.
            assert.strictEqual(Number(match![1]), 47)
            assert.strictEqual(Number(match![2]), 47)
            assert.isAbove(Number(match![3]), 0)
            assert.isBelow(Number(match![3]), 47)
          })
      )

      it.effect("unwinds every owned continuation when a resampled-out particle's finally throws mid-resampling", () =>
        Effect.gen(function* () {
          // Particle 0 and every fourth after it are heavy; the rest are all but weightless at "weigh", so the ESS is
          // 12 of 48 and resampling gives each heavy parent its 4 evenly spaced positions. Parent 0 is visited first
          // and leaves 4 offspring (3 clones and itself); parent 1 is resampled out, and its finally throws. Then the
          // 4 offspring and the 46 parents not yet visited must all be unwound, 35 of them throwing from finally too.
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
          assert.match(message, /^resampled-out finally threw/)
          const match =
            /SMC aborted (\d+) parked sibling particles with k\.abort\(\); (\d+) finally blocks ran; (\d+) of those aborts threw/.exec(
              message
            )
          assert.isNotNull(match, message)
          // 4 offspring of parent 0 (clones included) and the 46 unvisited parents 2..47: 50 aborts, 50 finally blocks.
          assert.strictEqual(Number(match![1]), 50)
          assert.strictEqual(Number(match![2]), 50)
          // The light ones among parents 2..47 throw from finally: 46 less the 11 heavy (4, 8, …, 44).
          assert.strictEqual(Number(match![3]), 35)
          // Parent 1's own finally, and the 50 it was unwound with.
          assert.strictEqual(result.finallyRuns, 51)
        })
      )

      it.effect(
        "aborts a particle whose argument is invalid, and every parked sibling, so all their finally blocks run",
        () =>
          Effect.gen(function* () {
            for (const [call, message] of invalidCalls) {
              // Particle 5 makes the bad call after the first checkpoint: 0..4 are parked at "again", 6..47 at "park".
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
              // The thrower's own finally, as its handler aborted it, and the 47 siblings'.
              assert.strictEqual(result.finallyRuns, 48, call)
            }
          })
      )

      it.effect(
        "leaves a thrown object whose message getter throws as it was, never replaced by the getter's error",
        () =>
          Effect.gen(function* () {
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

      it.effect("records an extinction that comes after the first 64 checkpoints", () =>
        Effect.gen(function* () {
          const source = lines(
            "export function model(p) {",
            '  for (let i = 0; i < 70; i++) p.factor(0, "step")',
            '  p.observe(false, "late")',
            "  return 1",
            "}"
          )
          const { report } = yield* infer(edited(source, "smc", { particles: 4 }))
          const smc = report.smc!
          assert.strictEqual(smc.checkpointCount, 71)
          assert.lengthOf(smc.checkpoints, 65)
          const last = smc.checkpoints.at(-1)!
          assert.isTrue(last.extinct)
          assert.strictEqual(last.t, 71)
          assert.strictEqual(last.label, "late")
          assert.strictEqual(smc.checkpoints.filter((checkpoint) => checkpoint.extinct).length, 1)
          assert.match(emptyPosteriorNote(report)!, /^0 \/ 4 particles survived/)
        })
      )
    })

    describe("systematic resampling", () => {
      it.effect("never picks a parent with zero weight, even at u = 0 with leading zeros", () =>
        Effect.gen(function* () {
          const resample = yield* shippedResample
          assert.deepStrictEqual(resample([0, 0, 0.5, 0, 0.5], 0), [0, 0, 3, 0, 2])
          assert.deepStrictEqual(resample([0, 1], 0), [0, 2])
          assert.deepStrictEqual(resample([0, 0, 0], 0.5), [0, 0, 0])
          // Rounding at the top of the CDF falls back to the last parent with weight, never a trailing zero.
          assert.deepStrictEqual(resample([0.3, 0.3, 0.3999999999, 0], 0.9999999999), [1, 1, 2, 0])
        })
      )

      it.effect.prop(
        "keeps N offspring, each from a parent with weight, within one copy of N times its weight",
        {
          raw: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))).check(
            Schema.isBetweenLength(1, 12)
          ),
          u: Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 0.999999 })),
        },
        ({ raw, u }) =>
          Effect.gen(function* () {
            const total = sumOf(raw)
            if (total === 0) return
            const weights = raw.map((w) => w / total)
            const counts = (yield* shippedResample)(weights, u)
            assert.strictEqual(sumOf(counts), weights.length)
            counts.forEach((copies, i) => {
              if (copies > 0) assert.isAbove(weights[i]!, 0, `parent ${i}`)
              assert.isBelow(Math.abs(copies - weights.length * weights[i]!), 1 + 1e-9, `parent ${i}`)
            })
          }),
        { arbitrary: { runs: 200 } }
      )
    })

    describe("runs", () => {
      it.effect("are reproducible: the same request gives the same report", () =>
        Effect.gen(function* () {
          const request = requestFor("sonar", "importance")
          const first = yield* infer(request)
          const second = yield* infer(request)
          assert.deepStrictEqual(second.report, first.report)
          assert.isFalse(first.edited)
        })
      )

      it.effect("run an edited model through the same handlers", () =>
        Effect.gen(function* () {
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

      it.effect(
        "point a model's runtime error at its own line, through the engine's catch, without the VM's location",
        () =>
          Effect.gen(function* () {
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
            assert.match(error.message, /^ExecutionFailure: TypeError/)
            assert.notMatch(error.message, /\(line \d+, col \d+\)/)
            assert.strictEqual(error.line, 5)
          })
      )

      it.effect("report a model's own throw with its message at the line that threw it", () =>
        Effect.gen(function* () {
          const source = `export function model(p, input) {\n  if (p.flip(0.5)) throw new Error("no such patient")\n  return 1\n}`
          const error = yield* Effect.flip(infer({ ...requestFor("bayes", "exact"), source }))
          assert.include(error.message, "no such patient")
          assert.strictEqual(error.line, 2)
        })
      )

      it.effect("report a model that doesn't compile at its line", () =>
        Effect.gen(function* () {
          const source = `export function model(p, input) {\n  const x = ;\n}`
          const error = yield* Effect.flip(infer({ ...requestFor("wordle", "exact"), source }))
          assert.strictEqual(error.line, 2)
        })
      )

      it.prop(
        "map a program line to the model's line, and a line in the engine or past the model to none",
        {
          programLine: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3_000 })),
          modelLines: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 400 })),
        },
        ({ modelLines, programLine }) => {
          // The program is the engine, one line opening the model's factory, then the model.
          const engineLines = probEngineSource.split("\n").length
          const line = modelLineOf(programLine, modelLines)
          const inModel = programLine >= engineLines + 2 && programLine <= engineLines + 1 + modelLines
          assert.strictEqual(line, inModel ? programLine - engineLines - 1 : null)
        }
      )
    })

    describe("through the worker protocol", () => {
      it.effect("arrives as it left: the same report, and a failure with its line", () =>
        Effect.gen(function* () {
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
          assert.isAbove(worker.posted, 0)
          const broken = { ...request, source: "export function model(p, input) {\n  return p.nope()\n}" }
          const error = yield* Effect.flip(engine.run(broken))
          assert.instanceOf(error, InferenceFailed)
          assert.strictEqual(error.line, 2)
        }).pipe(Effect.scoped)
      )

      it.effect("cancels a superseded run, takes answers out of order, and detaches and terminates on close", () =>
        Effect.gen(function* () {
          const inline = yield* ProbEngine
          const worker = new DelayedWorker()
          const started = Deferred.makeUnsafe<void>()
          const cancelled = Deferred.makeUnsafe<void>()
          const slow = requestFor("wordle", "exact")
          const fast = requestFor("bayes", "exact")
          const scope = yield* Scope.make()
          const engine = yield* makeWorkerEngine(() => worker, inline).pipe(Scope.provide(scope))
          yield* attachWorkerEndpoint(
            InferenceProtocol,
            {
              // The first run never finishes on its own: only its cancellation ends it.
              Infer: (request) =>
                request.input._tag === "wordle"
                  ? Deferred.succeed(started, undefined).pipe(
                      Effect.andThen(Effect.never),
                      Effect.onInterrupt(() => Deferred.succeed(cancelled, undefined))
                    )
                  : inline.run(request),
            },
            { port: worker.scope }
          ).pipe(Scope.provide(scope))
          assert.strictEqual(worker.listeners(), 4, "the page's three listeners and the endpoint's one")
          // Hold every answer from here on, to deliver them late and in reverse.
          worker.hold = true
          const superseded = yield* Effect.forkChild(engine.run(slow))
          yield* Deferred.await(started)
          const firstId = worker.posted.find((message) => message["_tag"] === "Call")?.["id"]
          // A newer request supersedes it: the page interrupts the old call, which cancels it in the worker.
          yield* Fiber.interrupt(superseded)
          yield* Deferred.await(cancelled)
          assert.deepInclude(worker.posted, { _tag: "Cancel", id: firstId })
          const current = yield* Effect.forkChild(engine.run(fast))
          yield* waitFor(() => worker.held.some((message) => message["_tag"] === "Success"))
          // Held: the old call's Cancelled, then the new call's Success. They arrive the other way round.
          assert.deepStrictEqual(
            worker.held.map((message) => message["_tag"]),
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

/**
 * A Worker served in this thread: what the page posts is cloned to the worker's side on a microtask, as a browser
 * would structured-clone it, and the worker's answers come back the same way.
 */
class LoopbackWorker implements WorkerPort {
  posted = 0
  private readonly page = new EventTarget()
  private readonly inside = new EventTarget()

  readonly scope: WorkerEndpointPort = {
    postMessage: (message) => {
      const data = structuredClone(message)
      queueMicrotask(() => this.page.dispatchEvent(new MessageEvent("message", { data })))
    },
    addEventListener: (type, listener) => this.inside.addEventListener(type, (event) => listener(asPortEvent(event))),
    removeEventListener: () => {},
  }

  postMessage(message: unknown): void {
    this.posted++
    const data = structuredClone(message)
    queueMicrotask(() => this.inside.dispatchEvent(new MessageEvent("message", { data })))
  }
  terminate(): void {}
  addEventListener(type: "message" | "messageerror" | "error", listener: (event: WorkerPortEvent) => void): void {
    this.page.addEventListener(type, (event) => listener(asPortEvent(event)))
  }
  removeEventListener(): void {}
}

/** Lets real time pass until `done` holds: the VM yields on real timers, which `Effect.yieldNow` alone won't run. */
const waitFor = (done: () => boolean) =>
  Effect.gen(function* () {
    for (let turn = 0; turn < 2_000 && !done(); turn++) yield* Effect.sleep("5 millis")
    assert.isTrue(done(), "the condition never held")
  })

/**
 * A Worker whose listeners are real and counted, which records `terminate()`, and which can hold the worker's
 * answers to deliver them late and in reverse order, as a busy worker thread can.
 */
class DelayedWorker implements WorkerPort {
  readonly posted: Array<Record<string, unknown>> = []
  readonly held: Array<Record<string, unknown>> = []
  hold = false
  terminated = false
  private readonly page = new EventTarget()
  private readonly inside = new EventTarget()
  private readonly attached = new Map<unknown, (event: Event) => void>()

  /** How many listeners are attached on both ends. */
  listeners(): number {
    return this.attached.size
  }

  private on(target: EventTarget, type: string, listener: (event: WorkerPortEvent) => void) {
    const wrapped = (event: Event) => listener(asPortEvent(event))
    this.attached.set(listener, wrapped)
    target.addEventListener(type, wrapped)
  }
  private off(target: EventTarget, type: string, listener: (event: WorkerPortEvent) => void) {
    const wrapped = this.attached.get(listener)
    if (wrapped === undefined) return
    this.attached.delete(listener)
    target.removeEventListener(type, wrapped)
  }

  readonly scope: WorkerEndpointPort = {
    postMessage: (message) => {
      const data = structuredClone(message) as Record<string, unknown>
      if (this.hold) return void this.held.push(data)
      queueMicrotask(() => this.page.dispatchEvent(new MessageEvent("message", { data })))
    },
    addEventListener: (type, listener) => this.on(this.inside, type, listener),
    removeEventListener: (type, listener) => this.off(this.inside, type, listener),
  }

  postMessage(message: unknown): void {
    const data = structuredClone(message) as Record<string, unknown>
    this.posted.push(data)
    queueMicrotask(() => this.inside.dispatchEvent(new MessageEvent("message", { data })))
  }
  terminate(): void {
    this.terminated = true
  }
  addEventListener(type: "message" | "messageerror" | "error", listener: (event: WorkerPortEvent) => void): void {
    this.on(this.page, type, listener)
  }
  removeEventListener(type: "message" | "messageerror" | "error", listener: (event: WorkerPortEvent) => void): void {
    this.off(this.page, type, listener)
  }
  /** Delivers every held answer, newest first, and stops holding. */
  flushReversed(): void {
    this.hold = false
    for (const data of this.held.splice(0).reverse()) this.page.dispatchEvent(new MessageEvent("message", { data }))
  }
}

const asPortEvent = (event: Event): WorkerPortEvent =>
  event instanceof MessageEvent ? { type: event.type, data: event.data } : { type: event.type }
