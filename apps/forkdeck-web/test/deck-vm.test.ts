import { assert, describe, it as suite, layer } from "@effect/vitest"
import { Host, makeGuestRuntime } from "@forkscript-website/forkscript-runtime"
import { Duration, Effect, Fiber, Predicate, Schema } from "effect"

import { CardCatalog, cardRules } from "#domain/cards"
import { puzzleOf, PuzzleIdSchema, Puzzles } from "#domain/puzzles"
import { orderBadges, percent, resolveChoice } from "#domain/timeline"
import type {
  TurnNode,
  CardId,
  EnemyState,
  ExpectimaxReport,
  HeroState,
  Objective,
  OptimalReport,
  PuzzleSpec,
  RelicSetup,
  SolveMode,
  SolveReport,
  SolveStep,
  TurnView,
} from "#domain/turn"
import { GuestReportSchema, TurnOutcomeSchema, TurnViewSchema } from "#domain/turn"
import { DeckVm } from "#services/deck-vm"
import { timedReport } from "#services/inline-deck-vm"

import { deckGuestSource, solveProgram } from "../src/guest/deck.guest.bundle.ts"
import { initialOf, playCards, playThrough, uidOf, required } from "./fixtures.ts"

const optimal = (report: SolveReport): OptimalReport => {
  if (report.mode !== "optimal") {
    throw new Error("Expected an optimal line report")
  }

  return report
}

const expectimax = (report: SolveReport): ExpectimaxReport => {
  if (report.mode !== "expectimax") {
    throw new Error("Expected weighted draw worlds")
  }

  return report
}

const playsOf = (report: OptimalReport, index = 0) =>
  required(report.lines[index])
    .steps.filter((step) => step.kind === "play")
    .map((step) => step.card)

layer(DeckVm.layerInline, { timeout: "180 seconds", excludeTestServices: true })("DeckVm puzzles", (test) => {
  for (const mode of ["optimal", "expectimax"] as const) {
    test.effect(`reports every legal opening and matches each played continuation in ${mode}`, () =>
      Effect.gen(function* allRootChoices() {
        const vm = yield* DeckVm
        const { root, sessionId } = yield* vm.openSession("brass-warden")
        const report = yield* vm.solve(sessionId, root.id, mode, "exact-lethal")
        const { openings } = report
        assert.sameMembers(
          openings.map((o) => o.choice),
          [...root.view.hand.map((c) => c.uid), "end"]
        )
        assert.sameMembers(
          openings.slice(0, 2).map((o) => o.card),
          ["hex", "cogwork-fury"]
        )

        for (const opening of openings) {
          const [branch] = opening.branches
          assert.strictEqual(branch?.probability, 1)
          assert.strictEqual(branch?.steps[0]?.choice, opening.choice)
          let node = root

          for (const step of branch?.steps ?? []) {
            node = yield* vm.step(sessionId, node.id, step.choice ?? "end")
          }

          assert.deepStrictEqual(node.view.outcome, branch?.outcome)
          assert.strictEqual(node.view.outcome?.damageDealt, opening.damage)
          assert.strictEqual(node.view.outcome?.enemyHp, opening.enemyHp)
          assert.strictEqual(opening.lethal, Number(node.view.outcome?.result === "lethal"))

          if (opening.card === "quick-dagger" || opening.card === "strike") {
            assert.strictEqual(opening.enemyHp, 3)
            assert.strictEqual(opening.lethal, 0)
          }

          if (opening.card === "hex" || opening.card === "cogwork-fury") {
            assert.strictEqual(opening.enemyHp, 0)
            assert.strictEqual(opening.lethal, 1)
          }
        }

        yield* vm.closeSession(sessionId)
      })
    )
  }

  test.effect(
    "I · Exact Lethal: Strength and Vulnerable before the hits lands at exactly 0; naive orders leave 3",
    () =>
      Effect.gen(function* orderWardenHits() {
        const { report, root } = yield* initialOf("brass-warden")
        assert.strictEqual(root.enemy.hp, 36)
        assert.deepStrictEqual(
          root.hand.map((card) => card.card),
          ["arc-coil", "strike", "hex", "quick-dagger", "cogwork-fury"]
        )
        const best = optimal(report)
        const top = required(best.lines[0])
        assert.strictEqual(top.outcome.result, "lethal")
        assert.strictEqual(top.outcome.enemyHp, 0)
        assert.strictEqual(top.outcome.overkill, 0)
        const plays = playsOf(best)
        assert.sameMembers(plays.slice(0, 2), ["hex", "cogwork-fury"])
        assert.sameMembers(plays.slice(2), ["arc-coil", "quick-dagger"])
        const early = yield* playThrough("brass-warden", ["cogwork-fury", "quick-dagger", "hex", "arc-coil", "end"])
        assert.strictEqual(early.view.outcome?.result, "survived")
        assert.strictEqual(early.view.outcome?.enemyHp, 3)
        const noVuln = yield* playThrough("brass-warden", ["cogwork-fury", "arc-coil", "strike", "quick-dagger", "end"])
        assert.strictEqual(noVuln.view.outcome?.enemyHp, 3)
        const exact = yield* playThrough("brass-warden", ["hex", "cogwork-fury", "arc-coil", "quick-dagger", "end"])
        assert.strictEqual(exact.view.outcome?.poisonTick, 3)
        assert.strictEqual(exact.view.outcome?.enemyHp, 0)
      })
  )

  test.effect("II · Vuln Order: only stripping Artifact first is lethal; Bash first wastes Vulnerable", () =>
    Effect.gen(function* stripArtifact() {
      const { report } = yield* initialOf("gilded-sentinel")
      const best = optimal(report)
      assert.strictEqual(required(best.lines[0]).outcome.result, "lethal")
      assert.deepStrictEqual(playsOf(best), ["scales", "bash", "twin-slash"])
      assert.notStrictEqual(best.lines[1]?.outcome.result, "lethal", "the lethal line is the only one")
      const bashFirst = yield* playThrough("gilded-sentinel", ["bash", "twin-slash", "scales", "end"])
      assert.strictEqual(bashFirst.view.outcome?.result, "survived")
      assert.strictEqual(bashFirst.view.outcome?.enemyHp, 4)
      assert.isTrue(bashFirst.view.log.some((entry) => entry.text === "Artifact negates Bash's Vulnerable"))
    })
  )

  test.effect("III · Relic Cascade: card #3 refunds energy and attack #3 grants Strength before the coil", () =>
    Effect.gen(function* cascadeRelics() {
      const { report } = yield* initialOf("clockwork-sovereign")
      const best = optimal(report)
      const top = required(best.lines[0])
      assert.strictEqual(top.outcome.result, "lethal")
      assert.strictEqual(top.outcome.enemyHp, 0)
      assert.strictEqual(playsOf(best).at(-1), "arc-coil")
      const line = yield* playThrough("clockwork-sovereign", ["twin-slash", "strike", "quick-dagger"])
      const relic = (id: string) => required(line.view.relics.find((entry) => entry.id === id))
      assert.isTrue(relic("brass-pendulum").fired)
      assert.isTrue(relic("clockwork-shuriken").fired)
      assert.isTrue(relic("aegis-brooch").fired)
      assert.strictEqual(line.view.hero.energy, 1)
      assert.strictEqual(line.view.hero.strength, 2)

      const early = yield* playThrough("clockwork-sovereign", [
        "quick-dagger",
        "strike",
        "arc-coil",
        "twin-slash",
        "end",
      ])

      assert.strictEqual(early.view.outcome?.result, "survived")
      assert.strictEqual(early.view.outcome?.enemyHp, 4)
    })
  )

  test.effect("IV · Thorns & Survive: blades kill you on Thorns; poison, Catalyst and the Brooch kill it cleanly", () =>
    Effect.gen(function* evadeThorns() {
      const naive = yield* playThrough("thorned-automaton", ["arc-coil", "twin-slash"])
      assert.strictEqual(naive.view.outcome?.result, "dead")
      const survival = optimal((yield* initialOf("thorned-automaton", "optimal", "max-survival")).report)
      const clean = required(survival.lines[0])
      assert.strictEqual(clean.outcome.result, "lethal")
      assert.strictEqual(clean.outcome.heroHp, 18)
      assert.includeMembers(playsOf(survival), ["venom-flask", "catalyst"])
      const lethal = optimal((yield* initialOf("thorned-automaton")).report)
      assert.strictEqual(required(lethal.lines[0]).outcome.result, "lethal")
      assert.isAbove(lethal.stats.deadEndsPruned, 0, "the search met lines where Thorns killed you")
    })
  )

  test.effect("V · Blind Expectimax: drawing first prices at 75%, Twin Slash first 50%, committing 25%", () =>
    Effect.gen(function* splitOracleDraw() {
      const report = expectimax((yield* initialOf("mirror-oracle", "expectimax")).report)
      assert.strictEqual(report.best.lethal, 0.75)
      assert.lengthOf(report.openings, 5)

      for (const opening of report.openings) {
        const weight = opening.branches.reduce((sum, b) => sum + b.probability, 0)
        assert.strictEqual(weight, 1)
        assert.strictEqual(opening.unexplored, 0)
        assert.strictEqual(
          opening.lethal,
          opening.branches.reduce((sum, b) => sum + (b.outcome?.result === "lethal" ? b.probability : 0), 0)
        )
      }

      assert.strictEqual(report.best.card, "hourglass")
      assert.deepStrictEqual(report.openings.map((opening) => [opening.card, opening.lethal]).slice(0, 2), [
        ["hourglass", 0.75],
        ["twin-slash", 0.5],
      ])
      assert.strictEqual(required(report.openings[2]).lethal, 0.25)
      assert.strictEqual(report.branches.length, 4)

      for (const branch of report.branches) {
        assert.strictEqual(branch.probability, 0.25)
      }

      assert.strictEqual(report.branches.filter((branch) => branch.outcome?.result === "lethal").length, 3)
      assert.sameMembers(
        report.branches.map((branch) => branch.draws[0]),
        ["heavy-blade", "hex", "arc-coil", "aegis"]
      )
      assert.deepStrictEqual(
        report.prefix.map((step) => step.card),
        ["hourglass"]
      )
      assert.strictEqual(percent(report.best.lethal), "75%")
      const assumed = optimal((yield* initialOf("mirror-oracle")).report)
      assert.isTrue(assumed.assumedDraws)
      assert.strictEqual(required(assumed.lines[0]).outcome.result, "lethal")
    })
  )

  test.effect("every puzzle's telemetry is real: states, worlds and transposition hits", () =>
    Effect.gen(function* verifyTelemetry() {
      for (const puzzle of Puzzles) {
        const { report } = yield* initialOf(puzzle.id)
        assert.isAbove(report.stats.statesExplored, 1, puzzle.id)
        assert.isAtLeast(report.stats.worldsForked, report.stats.statesExplored, puzzle.id)
        assert.isFalse(report.stats.truncated, puzzle.id)
      }

      const { report } = yield* initialOf("brass-warden")
      assert.isAbove(report.stats.transpositionHits, 0, "Hex then Fury and Fury then Hex meet in one state")
    })
  )
})

layer(DeckVm.layerInline, { timeout: "180 seconds", excludeTestServices: true })("DeckVm sessions", (test) => {
  test.effect("keeps every paused decision: a jump back and a different card branch without replay", () =>
    Effect.gen(function* reusePausedDecisions() {
      const vm = yield* DeckVm
      const { root, sessionId } = yield* vm.openSession("brass-warden")
      const [afterHex, afterFury] = yield* playCards(sessionId, root, ["hex", "cogwork-fury"])
      assert.strictEqual(required(afterHex).parentId, root.id)
      assert.strictEqual(required(afterFury).view.hero.strength, 2)
      assert.strictEqual(required(afterFury).view.enemy.vulnerable, 2)
      const again = yield* vm.step(sessionId, root.id, uidOf(root.view, "hex"))
      assert.strictEqual(again.id, required(afterHex).id)
      const coil = yield* vm.step(sessionId, root.id, uidOf(root.view, "arc-coil"))
      assert.strictEqual(coil.parentId, root.id)
      assert.strictEqual(coil.view.enemy.hp, 28)
      assert.strictEqual(coil.view.enemy.vulnerable, 0)
      assert.strictEqual(coil.view.hero.strength, 0)
      const deeper = yield* vm.step(sessionId, required(afterFury).id, uidOf(required(afterFury).view, "arc-coil"))
      assert.strictEqual(deeper.view.enemy.hp, 36 - 24)
      yield* vm.closeSession(sessionId)
    })
  )

  test.effect("solves live from any paused node, mid-turn", () =>
    Effect.gen(function* solveFromNode() {
      const vm = yield* DeckVm
      const { root, sessionId } = yield* vm.openSession("brass-warden")
      const [afterHex] = yield* playCards(sessionId, root, ["hex"])
      const fromHex = optimal(yield* vm.solve(sessionId, required(afterHex).id, "optimal", "exact-lethal"))
      assert.strictEqual(required(fromHex.lines[0]).outcome.result, "lethal")
      assert.strictEqual(required(fromHex.lines[0]).outcome.enemyHp, 0)
      const [afterCoil] = yield* playCards(sessionId, root, ["arc-coil"])
      const fromCoil = optimal(yield* vm.solve(sessionId, required(afterCoil).id, "optimal", "exact-lethal"))
      assert.strictEqual(
        required(fromCoil.lines[0]).outcome.result,
        "survived",
        "Arc Coil first throws the lethal away"
      )
      yield* vm.closeSession(sessionId)
    })
  )

  test.effect("an interrupted solve releases the session: the next step still runs", () =>
    Effect.gen(function* interruptSearch() {
      const vm = yield* DeckVm
      const { root, sessionId } = yield* vm.openSession("mirror-oracle")
      const fiber = yield* Effect.forkChild(vm.solve(sessionId, root.id, "expectimax", "exact-lethal"))
      yield* Effect.yieldNow
      yield* Fiber.interrupt(fiber)
      const next = yield* vm.step(sessionId, root.id, uidOf(root.view, "strike"))
      assert.strictEqual(next.view.enemy.hp, 14)
      yield* vm.closeSession(sessionId)
      const closed = yield* Effect.flip(vm.step(sessionId, root.id, "end"))
      assert.isTrue(Predicate.isTagged(closed, "DeckVmError"))
      assert.isDefined(closed.cause)
    })
  )

  test.effect("rejects an unplayable card without ending the session", () =>
    Effect.gen(function* rejectIllegalCard() {
      const vm = yield* DeckVm
      const { root, sessionId } = yield* vm.openSession("gilded-sentinel")
      const [afterBash] = yield* playCards(sessionId, root, ["bash"])
      const error = yield* Effect.flip(vm.step(sessionId, required(afterBash).id, uidOf(root.view, "bash")))
      assert.match(error.message, /can't be played/u)
      const ok = yield* vm.step(sessionId, required(afterBash).id, "end")
      assert.strictEqual(ok.view.phase, "ended")
      yield* vm.closeSession(sessionId)
    })
  )
})

const cardCount = (view: TurnView) =>
  view.hand.length +
  view.drawPile.length +
  view.discard.length +
  view.exhaust.length +
  view.played.filter((card) => cardRules(card).type === "Power").length

const Picks = Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 9 }))).check(
  Schema.isBetweenLength(0, 8)
)

const AnyPuzzle = PuzzleIdSchema

layer(DeckVm.layerInline, { timeout: "300 seconds", excludeTestServices: true })("DeckVm properties", (test) => {
  test.effect.prop(
    "any legal play keeps every invariant of the table",
    { puzzle: AnyPuzzle, picks: Picks },
    ({ picks, puzzle }) =>
      Effect.gen(function* checkPlayInvariants() {
        const vm = yield* DeckVm
        const { root, sessionId } = yield* vm.openSession(puzzle)
        const total = cardCount(root.view)
        let node: TurnNode = root

        for (const pick of picks) {
          if (node.view.phase !== "choose") {
            break
          }

          const playable = node.view.hand.filter((card) => card.playable)
          const choice = pick < playable.length ? required(playable[pick]).uid : "end"
          const next = yield* vm.step(sessionId, node.id, choice)
          assert.isAtMost(next.view.enemy.hp, node.view.enemy.hp, "enemy HP never rises")
          assert.isAtLeast(next.view.hero.energy, 0)
          assert.isAtMost(next.view.hero.hp, next.view.hero.maxHp)
          assert.strictEqual(cardCount(next.view), total, "cards are conserved")
          assert.isAbove(next.view.log.length, node.view.log.length, "every play is logged")
          assert.deepStrictEqual(next.view.played.slice(0, node.view.played.length), node.view.played)
          node = next
        }

        yield* vm.closeSession(sessionId)
      }),
    { arbitrary: { runs: 40 } }
  )

  test.effect.prop(
    "a proved line replays in the engine to the outcome the solver claimed",
    { puzzle: AnyPuzzle, picks: Picks.check(Schema.isBetweenLength(0, 2)) },
    ({ picks, puzzle }) =>
      Effect.gen(function* replayProof() {
        const vm = yield* DeckVm
        const { root, sessionId } = yield* vm.openSession(puzzle)
        let node: TurnNode = root

        for (const pick of picks) {
          const playable = node.view.hand.filter((card) => card.playable)

          if (node.view.phase !== "choose" || pick >= playable.length) {
            break
          }

          node = yield* vm.step(sessionId, node.id, required(playable[pick]).uid)
        }

        if (node.view.phase === "choose" && !puzzleOf(puzzle).blindDraw) {
          const report = optimal(yield* vm.solve(sessionId, node.id, "optimal", "exact-lethal"))
          const line = required(report.lines[0])
          let cursor = node

          for (const step of line.steps) {
            if (step.kind === "draw") {
              continue
            }

            const choice = resolveChoice(cursor.view, step)
            assert.isDefined(choice, "every step of a proved line is playable")
            cursor = yield* vm.step(sessionId, cursor.id, required(choice))
          }

          assert.deepStrictEqual(cursor.view.outcome, line.outcome)
        }

        yield* vm.closeSession(sessionId)
      }),
    { arbitrary: { runs: 25 } }
  )
})

describe("Timeline helpers", () => {
  suite.prop(
    "order badges number distinct cards in hand, in play order",
    {
      picks: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))).check(
        Schema.isBetweenLength(0, 6)
      ),
    },
    ({ picks }) => {
      const hand = required(Puzzles[0]).hand.map((card, index) => ({
        uid: `c${index + 1}`,
        card,
        playable: true,
        damage: 0,
        hits: 0,
        block: 0,
      }))

      const steps = picks.map((pick) => ({
        kind: "play" as const,
        choice: `c${pick + 1}`,
        card: required(hand[pick]).card,
      }))

      const badges = orderBadges(hand, steps)
      const numbers = [...badges.values()]
      assert.strictEqual(badges.size, numbers.length)
      assert.strictEqual(new Set(numbers).size, numbers.length, "no two cards share a number")

      for (const number of numbers) {
        assert.isAtMost(number, steps.length)
      }
    }
  )

  suite.prop(
    "percent prints an exact probability with at most one decimal",
    { numerator: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 24 })) },
    ({ numerator }) => {
      const text = percent(numerator / 24)
      assert.match(text, /^\d{1,3}(?:\.\d)?%$/u)
      assert.closeTo(Number(text.slice(0, -1)), (numerator / 24) * 100, 0.05)
    }
  )
})

const guest = makeGuestRuntime({
  timeout: Duration.seconds(60),
  maxOutputBytes: 8 * 1024 * 1024,
  globals: () => ({ cancelled: Host.fn(() => false) }),
})

interface Table {
  readonly hero?: Partial<HeroState>
  readonly enemy?: Partial<EnemyState>
  readonly hand: readonly CardId[]
  readonly drawPile?: readonly CardId[]
  readonly relics?: readonly RelicSetup[]
  readonly blindDraw?: boolean
}

const specOfTable = (table: Table): PuzzleSpec => {
  const drawPile = table.drawPile ?? []
  const cards = new Set<CardId>([...table.hand, ...drawPile])
  const hp = table.enemy?.hp ?? 30

  return {
    id: "test-table",
    hero: { hp: 40, maxHp: 40, block: 0, energy: 3, maxEnergy: 3, strength: 0, weak: 0, frail: 0, ...table.hero },
    enemy: {
      name: "The Test Dummy",
      hp,
      maxHp: hp,
      block: 0,
      vulnerable: 0,
      weak: 0,
      poison: 0,
      thorns: 0,
      artifact: 0,
      intent: { damage: 5, hits: 1 },
      ...table.enemy,
    },
    hand: table.hand,
    drawPile,
    relics: table.relics ?? [],
    blindDraw: table.blindDraw ?? false,
    catalog: Object.fromEntries([...cards].map((card) => [card, CardCatalog[card]])),
  }
}

const Solved = Schema.Struct({ root: TurnViewSchema, report: GuestReportSchema })

const solveTable = (table: Table, mode: SolveMode, objective: Objective, maxStates = 25_000) =>
  guest.execute(solveProgram, { bindings: { puzzle: specOfTable(table), mode, objective, maxStates } }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Solved)),
    Effect.map(({ report }) => timedReport(report, Duration.zero)),
    Effect.orDie
  )

const playTable = (table: Table, cards: readonly (CardId | "end")[]) =>
  guest
    .execute(
      `${deckGuestSource}
let node = settleDraws(openTurn(puzzle))
const views = []
for (const card of cards) {
  if (node.kind !== "choose") break
  const held = card === "end" ? null : node.view.hand.find((entry) => entry.card === card && entry.playable)
  if (held === undefined) throw new Error("No playable " + card)
  const next = settleDraws(node.k.resume(held === null ? "end" : held.uid))
  node.k.abort()
  node = next
  views.push(node.view)
}
if (node.kind !== "ended") node.k.abort()
return views`,
      { bindings: { puzzle: specOfTable(table), cards } }
    )
    .pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(TurnViewSchema))), Effect.orDie)

const Replayed = Schema.Struct({ problems: Schema.Array(Schema.String), outcome: Schema.NullOr(TurnOutcomeSchema) })

const replayStrict = (table: Table, steps: readonly SolveStep[]) =>
  guest
    .execute(
      `${deckGuestSource}
let node = openTurn(puzzle)
const problems = []
for (const step of steps) {
  if (node.kind === "ended") { problems.push("the turn ended before " + JSON.stringify(step)); break }
  let answer
  if (step.kind === "draw") {
    if (node.kind !== "draw") { problems.push("expected a draw of " + step.card); break }
    answer = node.uids.indexOf(step.choice)
    if (answer < 0 || node.cardIds[answer] !== step.card) {
      problems.push("uid " + step.choice + " is not a face-down " + step.card + " here")
      break
    }
  } else {
    if (node.kind !== "choose") { problems.push("expected a decision for " + step.choice); break }
    if (step.choice !== "end" && !node.view.hand.some((card) => card.uid === step.choice && card.card === step.card && card.playable)) {
      problems.push("uid " + step.choice + " is not a playable " + step.card + " here")
      break
    }
    answer = step.choice
  }
  const next = node.k.resume(answer)
  node.k.abort()
  node = next
}
const outcome = node.kind === "ended" ? node.outcome : null
if (node.kind !== "ended") node.k.abort()
return { problems, outcome }`,
      { bindings: { puzzle: specOfTable(table), steps } }
    )
    .pipe(Effect.flatMap(Schema.decodeUnknownEffect(Replayed)), Effect.orDie)

describe("DeckVm regressions", () => {
  suite.effect("Expectimax never memoises a draw: Venom Chalice's trigger after each mid-card draw still counts", () =>
    Effect.gen(function* preserveDrawHistory() {
      const table: Table = {
        hero: { energy: 2, maxEnergy: 2 },
        enemy: { hp: 18 },
        hand: ["hourglass", "hourglass", "strike"],
        drawPile: ["strike", "twin-slash", "aegis"],
        relics: [{ id: "venom-chalice", counter: 0 }],
        blindDraw: true,
      }

      const report = expectimax(yield* solveTable(table, "expectimax", "exact-lethal"))
      assert.strictEqual(report.best.lethal, 1)
      assert.strictEqual(report.best.unexplored, 0)
      assert.isFalse(report.stats.truncated)
      assert.isAbove(report.branches.length, 1)

      for (const branch of report.branches) {
        assert.strictEqual(branch.outcome?.result, "lethal", JSON.stringify(branch.draws))
        assert.strictEqual(branch.outcome?.poisonTick, 6, JSON.stringify(branch.draws))
        const replayed = yield* replayStrict(table, branch.steps)
        assert.deepStrictEqual(replayed.problems, [])
        assert.deepStrictEqual(replayed.outcome, branch.outcome, "the world plays out as the solver priced it")
      }
    })
  )

  suite.effect("an Expectimax plan reused from the memo names cards that exist in the world reusing it", () =>
    Effect.gen(function* replayCachedPlan() {
      const table: Table = {
        enemy: { hp: 60 },
        hand: ["strike", "strike", "hourglass", "twin-slash"],
        drawPile: ["strike", "heavy-blade", "aegis"],
        blindDraw: true,
      }

      for (const objective of ["max-damage", "exact-lethal"] as const) {
        const report = expectimax(yield* solveTable(table, "expectimax", objective))
        assert.isAbove(report.stats.transpositionHits, 0, "the memo was used")

        for (const branch of report.branches) {
          const replayed = yield* replayStrict(table, branch.steps)
          assert.deepStrictEqual(replayed.problems, [], `${objective} ${JSON.stringify(branch.draws)}`)
          assert.deepStrictEqual(replayed.outcome, branch.outcome)
        }
      }
    })
  )

  suite.effect("Exact Lethal keeps the 0-overkill ordering over an overkill one of the same cards and length", () =>
    Effect.gen(function* preferExactLethal() {
      const table: Table = {
        hero: { energy: 4, maxEnergy: 4 },
        enemy: { hp: 24 },
        hand: ["hex", "strike", "heavy-blade"],
      }

      const best = optimal(yield* solveTable(table, "optimal", "exact-lethal"))
      assert.strictEqual(required(best.lines[0]).outcome.result, "lethal")
      assert.strictEqual(required(best.lines[0]).outcome.overkill, 0)
      assert.deepStrictEqual(playsOf(best), ["strike", "hex", "heavy-blade"])
      const priced = expectimax(yield* solveTable(table, "expectimax", "exact-lethal"))
      assert.strictEqual(priced.best.lethal, 1)
      assert.strictEqual(priced.best.card, "strike")
      assert.strictEqual(priced.best.overkill, 0)
    })
  )

  suite.effect("fatal Thorns ends the turn mid-card: no Exhaust, no Aegis Brooch, and never a lethal verdict", () =>
    Effect.gen(function* stopOnFatalThorns() {
      const table: Table = {
        hero: { hp: 4 },
        enemy: { hp: 8, thorns: 4, intent: { damage: 1, hits: 1 } },
        hand: ["quick-dagger"],
        relics: [{ id: "aegis-brooch", counter: 0 }],
      }

      const after = required((yield* playTable(table, ["quick-dagger"]))[0])
      assert.strictEqual(after.outcome?.result, "dead")
      assert.strictEqual(after.enemy.hp, 4)
      assert.deepStrictEqual(after.exhaust, ["quick-dagger"], "the card is still accounted for")
      assert.isFalse(after.log.some((entry) => entry.text.includes("Aegis Brooch")))
      assert.isFalse(required(after.relics[0]).fired)
      const best = optimal(yield* solveTable(table, "optimal", "exact-lethal"))
      assert.isFalse(best.lines.some((line) => line.outcome.result === "lethal"))
      assert.strictEqual(
        required(best.lines[0]).outcome.result,
        "survived",
        "ending the turn is the only line that lives"
      )
      assert.strictEqual(expectimax(yield* solveTable(table, "expectimax", "exact-lethal")).best.lethal, 0)
    })
  )

  suite.effect("Max Damage keeps you alive first: End Turn outranks a Quick Dagger that Thorns makes fatal", () =>
    Effect.gen(function* surviveBeforeMaximizingDamage() {
      const table: Table = {
        hero: { hp: 4 },
        enemy: { hp: 8, thorns: 4, intent: { damage: 1, hits: 1 } },
        hand: ["quick-dagger"],
        relics: [{ id: "aegis-brooch", counter: 0 }],
      }

      const best = optimal(yield* solveTable(table, "optimal", "max-damage"))
      assert.strictEqual(required(best.lines[0]).outcome.result, "survived")
      assert.strictEqual(required(best.lines[0]).outcome.heroHp, 3)
      assert.deepStrictEqual(
        required(best.lines[0]).steps.map((step) => step.kind),
        ["end"]
      )
      const fatal = best.lines.find((line) => line.outcome.result === "dead")
      assert.isDefined(fatal, "the fatal Dagger line is still listed, below the surviving one")
      assert.isAbove(required(fatal).outcome.damageDealt, required(best.lines[0]).outcome.damageDealt)
      const priced = expectimax(yield* solveTable(table, "expectimax", "max-damage"))
      assert.isNull(priced.best.card, "Expectimax ends the turn too")
      assert.strictEqual(priced.best.alive, 1)
      assert.strictEqual(required(priced.openings[0]).card, null)
      assert.strictEqual(required(priced.openings[1]).card, "quick-dagger")
      assert.strictEqual(required(priced.openings[1]).alive, 0)
    })
  )

  suite.effect(
    "two identical face-down Strikes are two distinct draws, and each world replays to its exact outcome",
    () =>
      Effect.gen(function* distinguishIdenticalDraws() {
        const table: Table = {
          hero: { energy: 1, maxEnergy: 1 },
          enemy: { hp: 6 },
          hand: ["hourglass"],
          drawPile: ["strike", "strike"],
          blindDraw: true,
        }

        const report = expectimax(yield* solveTable(table, "expectimax", "exact-lethal"))
        assert.strictEqual(report.best.lethal, 1)
        assert.strictEqual(report.branches.length, 2)
        const drawnUids = report.branches.map((branch) => branch.steps.find((step) => step.kind === "draw")?.choice)
        assert.sameMembers(drawnUids, ["c2", "c3"], "each world names the physical card it drew")

        for (const branch of report.branches) {
          assert.deepStrictEqual(branch.draws, ["strike"])
          const drawn = required(branch.steps.find((step) => step.kind === "draw")).choice
          const played = branch.steps.filter((step) => step.kind === "play").map((step) => step.choice)
          assert.include(played, drawn, "the world plays the very Strike it drew")
          const replayed = yield* replayStrict(table, branch.steps)
          assert.deepStrictEqual(replayed.problems, [], JSON.stringify(branch.steps))
          assert.deepStrictEqual(replayed.outcome, branch.outcome)
        }

        const assumed = optimal(yield* solveTable(table, "optimal", "exact-lethal"))
        assert.isTrue(assumed.assumedDraws)

        for (const line of assumed.lines) {
          const draw = line.steps.find((step) => step.kind === "draw")

          if (draw !== undefined) {
            assert.strictEqual(draw.choice, "c2")
          }

          const replayed = yield* replayStrict(table, line.steps)
          assert.deepStrictEqual(replayed.problems, [], JSON.stringify(line.steps))
          assert.deepStrictEqual(replayed.outcome, line.outcome)
        }
      })
  )

  suite.effect("a bounded Expectimax claims lower bounds, and its expected HP covers only the explored worlds", () =>
    Effect.gen(function* boundIncompleteSearch() {
      const small: Table = {
        hero: { energy: 1, maxEnergy: 1 },
        enemy: { hp: 6 },
        hand: ["hourglass"],
        drawPile: ["strike", "aegis", "hex"],
        blindDraw: true,
      }

      const bounded = expectimax(yield* solveTable(small, "expectimax", "exact-lethal", 3))
      assert.isTrue(bounded.stats.truncated)
      assert.strictEqual(bounded.best.card, "hourglass")
      assert.closeTo(bounded.best.unexplored, 2 / 3, 1e-9)
      assert.closeTo(bounded.best.lethal, 1 / 3, 1e-9)
      assert.isAtMost(bounded.best.lethal + bounded.best.unexplored, 1 + 1e-9)
      assert.strictEqual(bounded.best.enemyHp, 0, "the explored world ends at 0 HP; unplayed worlds don't count as 6")
      assert.strictEqual(bounded.branches.filter((branch) => branch.outcome === null).length, 2)
      const blind = expectimax(yield* solveTable(small, "expectimax", "exact-lethal", 2))
      assert.isTrue(blind.stats.truncated)
      const hourglass = required(blind.openings.find((opening) => opening.card === "hourglass"))
      assert.closeTo(hourglass.unexplored, 1, 1e-9)
      assert.isNull(hourglass.enemyHp)
      assert.isNull(hourglass.heroHp)
      const full = expectimax(yield* solveTable(small, "expectimax", "exact-lethal"))
      assert.isFalse(full.stats.truncated)
      assert.closeTo(full.best.lethal, 1 / 3, 1e-9)
      assert.strictEqual(full.best.unexplored, 0)

      const table: Table = {
        hero: { energy: 2, maxEnergy: 2 },
        enemy: { hp: 18 },
        hand: ["hourglass", "hourglass", "strike"],
        drawPile: ["strike", "twin-slash", "aegis"],
        relics: [{ id: "venom-chalice", counter: 0 }],
        blindDraw: true,
      }

      for (const maxStates of [2, 3, 4, 5, 6, 8, 12, 25_000]) {
        const report = expectimax(yield* solveTable(table, "expectimax", "exact-lethal", maxStates))
        const label = `maxStates ${maxStates}`

        if (maxStates === 2) {
          assert.isTrue(report.stats.truncated, "two states can't price this table")
        }

        const { best } = report
        assert.isAtMost(best.lethal + best.unexplored, 1 + 1e-9, label)
        assert.isAtMost(best.alive + best.unexplored, 1 + 1e-9, label)
        const played = report.branches.filter((branch) => branch.outcome !== null)
        const cut = report.branches.filter((branch) => branch.outcome === null)
        const mass = played.reduce((sum, branch) => sum + branch.probability, 0)
        assert.closeTo(
          cut.reduce((sum, branch) => sum + branch.probability, 0),
          best.unexplored,
          1e-9,
          label
        )
        assert.closeTo(mass, 1 - best.unexplored, 1e-9, label)
        const lethal = played.filter((branch) => required(branch.outcome).result === "lethal")
        assert.closeTo(
          lethal.reduce((sum, branch) => sum + branch.probability, 0),
          best.lethal,
          1e-9,
          label
        )

        if (mass === 0) {
          assert.isNull(best.enemyHp, label)
          assert.isNull(best.heroHp, label)
          continue
        }

        const expectedHp =
          played.reduce((sum, branch) => sum + branch.probability * required(branch.outcome).enemyHp, 0) / mass

        assert.closeTo(required(best.enemyHp), expectedHp, 1e-9, label)

        const expectedHero =
          played.reduce((sum, branch) => sum + branch.probability * required(branch.outcome).heroHp, 0) / mass

        assert.closeTo(required(best.heroHp), expectedHero, 1e-9, label)
      }
    })
  )

  suite.effect("Frail cuts card Block, not the Aegis Brooch's 6; Artifact negates Catalyst once", () =>
    Effect.gen(function* applyFrailToCardBlock() {
      const table: Table = {
        hero: { frail: 1 },
        enemy: { hp: 40, poison: 3, artifact: 1 },
        hand: ["quick-dagger", "aegis", "catalyst"],
        relics: [{ id: "aegis-brooch", counter: 0 }],
      }

      const [dagger, aegis, catalyst] = yield* playTable(table, ["quick-dagger", "aegis", "catalyst"])
      assert.strictEqual(required(dagger).hero.block, 6, "the Brooch grants its full 6 under Frail")
      assert.strictEqual(required(dagger).hand.find((card) => card.card === "aegis")?.block, 3, "Aegis shows 5 × 0.75")
      assert.strictEqual(required(aegis).hero.block, 9)
      assert.strictEqual(required(catalyst).enemy.artifact, 0)
      assert.strictEqual(required(catalyst).enemy.poison, 3, "Artifact negated the doubling")
      assert.isTrue(required(catalyst).log.some((entry) => entry.text === "Artifact negates Catalyst's Poison"))
      assert.strictEqual(required(catalyst).hero.block, 15, "Catalyst exhausts: the Brooch's 6 again")

      const doubling = yield* playTable({ ...table, enemy: { hp: 40, poison: 3 } }, [
        "quick-dagger",
        "aegis",
        "catalyst",
      ])

      assert.strictEqual(required(doubling[2]).enemy.poison, 6)
    })
  )
})
