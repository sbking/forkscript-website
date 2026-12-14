/**
 * @effect-diagnostics asyncFunction:off
 * ForkDeck's guest program: the code that runs inside the ForkScript VM.
 *
 * `playTurn` is one imperative, mutable combat engine. It never clones its state and has no `undoMove()`: it spends
 * energy, splices the hand, hurts the enemy and ticks relics in place. At every decision it calls
 * `Turn.chooseCard(view)`, and whenever a blind draw has more than one candidate it calls `Turn.drawCard(request)` to
 * ask which card comes off the pile. `openTurn` handles `Turn` with `Fx.handler` + `Fx.use(...).run(...)`,
 * and three drivers use that same paused tree:
 *
 * - `driveSession` keeps every paused decision's continuation in a `Map` by node id, so jumping back is a lookup and
 *   playing from an old node resumes its own continuation: branching undo without replay.
 * - `solveOptimal` resumes copies of a continuation for every legal card (multi-shot, copy-on-write worlds), shares
 *   a transposition table across branches with `Fx.shared`, aborts every continuation it finishes with, and
 *   polls `cancelled()` so the host can stop it.
 * - `solveExpectimax` also forks every `drawCard` over each unrevealed card with probability `1/n` and folds the
 *   worlds back into exact probabilities.
 *
 * `scripts/build-guest.ts` strips this file's types (keeping every line where it is) into `deck.guest.bundle.ts`,
 * a string literal the VM runs. No host bundler or minifier touches it. So: only types are imported, entry functions
 * are top-level function declarations, and they reference only their parameters and the VM's globals (`Fx`, `JSON`,
 * `Math`, and the host functions `exchange` and `cancelled`).
 */
import type { Continuation, FxGlobal } from "@forkscript-website/forkscript-runtime"
import type {
  CardId,
  CardRules,
  DrawBranch,
  EnemyState,
  ExpectimaxReport,
  HandCard,
  HeroState,
  LogEntry,
  Objective,
  Opening,
  OptimalReport,
  PuzzleSpec,
  RelicState,
  SolveLine,
  SolveStep,
  TurnOutcome,
  TurnView
} from "../domain/turn.ts"

declare const Fx: FxGlobal
/** Host function: hands the host a reply and waits for its next command (interactive sessions only). */
declare const exchange: (reply: unknown) => Promise<GuestCommand>
/** Host function: whether the host gave up on the solve in progress. */
declare const cancelled: () => boolean

type Mutable<T> = { -readonly [K in keyof T]: T[K] }

interface DrawRequest {
  readonly remaining: number
  readonly cardIds: Array<CardId>
  readonly uids: Array<string>
  readonly view: TurnView
}

/** What a decision or a blind draw pauses with, and the continuation that takes the answer. */
interface Choosing {
  readonly kind: "choose"
  readonly view: TurnView
  readonly k: Continuation<string, Node>
}
interface Drawing {
  readonly kind: "draw"
  readonly view: TurnView
  readonly remaining: number
  readonly cardIds: Array<CardId>
  /** The face-down cards' uids, index for index: two copies of one card are still two physical cards. */
  readonly uids: Array<string>
  readonly k: Continuation<number, Node>
}
interface Ended {
  readonly kind: "ended"
  readonly view: TurnView
  readonly outcome: TurnOutcome
  readonly k?: undefined
}
type Node = Choosing | Drawing | Ended

/** The commands the host sends the interactive driver. */
export type GuestCommand =
  | { readonly op: "step"; readonly id: number; readonly child: number; readonly choice: string }
  | {
    readonly op: "solve"
    readonly id: number
    readonly mode: "optimal" | "expectimax"
    readonly objective: Objective
    readonly maxStates: number
  }
  | { readonly op: "close" }

const Turn = Fx.define<{
  chooseCard(view: TurnView): string
  drawCard(req: DrawRequest): number
}>("Turn")

const WeakDamageMultiplier = 0.75
const VulnerableDamageMultiplier = 1.5
const FrailBlockMultiplier = 0.75
const EndTurnChoice = "end"

const RelicTuning = {
  CounterCadence: 3,
  SingleTriggerCadence: 1,
  AegisBroochBlock: 6,
  AegisBroochDamage: 4,
  VenomChalicePoison: 3,
  DawnSigilDamage: 2,
  ClockworkShurikenStrength: 2,
  BrassPendulumEnergy: 1,
  CatalystPoisonMultiplier: 2,
} as const

type BlockSource = "card" | "relic"

function playTurn(puzzle: PuzzleSpec): Ended {
  const catalog = puzzle.catalog
  const hero: Mutable<HeroState> = { ...puzzle.hero }
  const enemy: Mutable<EnemyState> = { ...puzzle.enemy }
  let uidCounter = 0
  const deal = (card: CardId) => ({ uid: `c${++uidCounter}`, card })
  const hand = puzzle.hand.map(deal)
  const drawPile = puzzle.drawPile.map(deal)
  const discard: Array<CardId> = []
  const exhausted: Array<CardId> = []
  const relics: Array<Mutable<RelicState>> = puzzle.relics.map((relic) => ({
    id: relic.id,
    counter: relic.counter,
    every:
      relic.id === "clockwork-shuriken" || relic.id === "brass-pendulum"
        ? RelicTuning.CounterCadence
        : RelicTuning.SingleTriggerCadence,
    fired: false,
    fires: 0,
  }))
  const played: Array<CardId> = []
  const log: Array<LogEntry> = []
  const startHp = enemy.hp
  let attacksPlayed = 0
  let damageDealt = 0
  let damageTaken = 0
  let poisonTick = 0

  const say = (kind: LogEntry["kind"], text: string) => {
    log.push({ kind, text })
  }
  const rulesOf = (card: CardId): CardRules => {
    const rules = catalog[card]
    if (!rules) throw new Error(`Unknown card ${card}`)
    return rules
  }
  const dawnSigil = relics.find((relic) => relic.id === "dawn-sigil")
  const hitDamage = (rules: CardRules) => {
    let damage = rules.damage + hero.strength * rules.strengthScale
    if (rules.hits === 1 && dawnSigil?.counter === 0) damage += RelicTuning.DawnSigilDamage
    if (hero.weak > 0) damage *= WeakDamageMultiplier
    if (enemy.vulnerable > 0) damage *= VulnerableDamageMultiplier
    return Math.max(0, Math.floor(damage))
  }
  // Frail cuts Block from cards only; a relic's Block is unaffected.
  const blockGain = (amount: number, source: BlockSource) =>
    Math.max(0, Math.floor(source === "card" && hero.frail > 0 ? amount * FrailBlockMultiplier : amount))
  const enemyHit = () =>
    Math.max(0, Math.floor(enemy.weak > 0 ? enemy.intent.damage * WeakDamageMultiplier : enemy.intent.damage))

  function view(phase: TurnView["phase"], outcome: TurnOutcome | null = null): TurnView {
    const handCards: Array<HandCard> = hand.map(({ card, uid }) => {
      const rules = rulesOf(card)
      return {
        uid,
        card,
        playable: phase === "choose" && rules.cost <= hero.energy,
        damage: rules.hits > 0 ? hitDamage(rules) : 0,
        hits: rules.hits,
        block: rules.block > 0 ? blockGain(rules.block, "card") : 0,
      }
    })
    return {
      phase,
      hero: { ...hero },
      enemy: { ...enemy, intent: { damage: enemyHit(), hits: enemy.intent.hits } },
      hand: handCards,
      drawPile: drawPile.map(({ card }) => card),
      discard: discard.slice(),
      exhaust: exhausted.slice(),
      relics: relics.map((relic) => ({ ...relic })),
      played: played.slice(),
      attacksPlayed,
      damageDealt,
      log: log.slice(),
      outcome,
    }
  }

  function hurtEnemy(amount: number, source: string) {
    const absorbed = Math.min(enemy.block, amount)
    enemy.block -= absorbed
    const dealt = Math.min(amount - absorbed, Math.max(enemy.hp, 0))
    enemy.hp -= amount - absorbed
    damageDealt += dealt
    say("damage", `${source} deals ${amount - absorbed}${absorbed > 0 ? ` (${absorbed} blocked)` : ""}`)
  }

  function hurtHero(amount: number, source: string) {
    const absorbed = Math.min(hero.block, amount)
    hero.block -= absorbed
    hero.hp -= amount - absorbed
    damageTaken += amount - absorbed
    say("hurt", `${source} hits you for ${amount - absorbed}${absorbed > 0 ? ` (${absorbed} blocked)` : ""}`)
  }

  const statusLabels = { vulnerable: "Vulnerable", weak: "Weak", poison: "Poison" } as const
  function debuff(status: "vulnerable" | "weak" | "poison", amount: number, source: string) {
    const label = statusLabels[status]
    if (enemy.artifact > 0) {
      enemy.artifact -= 1
      say("debuff", `Artifact negates ${source}'s ${label}`)
      return
    }
    enemy[status] += amount
    say("debuff", `${source} applies ${amount} ${label}`)
  }

  function gainBlock(amount: number, sourceName: string, source: BlockSource) {
    const gained = blockGain(amount, source)
    hero.block += gained
    say("block", `${sourceName} grants ${gained} block`)
  }

  function fire(relic: Mutable<RelicState>) {
    relic.fired = true
    relic.fires += 1
  }

  function exhaust(card: CardId) {
    exhausted.push(card)
    say("exhaust", `${rulesOf(card).name} is exhausted`)
    for (const relic of relics) {
      if (relic.id !== "aegis-brooch") continue
      fire(relic)
      gainBlock(RelicTuning.AegisBroochBlock, "Aegis Brooch", "relic")
      if (enemy.hp > 0) hurtEnemy(RelicTuning.AegisBroochDamage, "Aegis Brooch")
    }
  }

  function drawRequest(): DrawRequest {
    return {
      remaining: drawPile.length,
      cardIds: drawPile.map(({ card }) => card),
      uids: drawPile.map(({ uid }) => uid),
      view: view("draw"),
    }
  }

  function nextDrawIndex(): number {
    if (!puzzle.blindDraw || drawPile.length <= 1) return 0
    return Turn.drawCard(drawRequest())
  }

  function drawCards(count: number) {
    for (let drawn = 0; drawn < count && drawPile.length > 0; drawn++) {
      const [entry] = drawPile.splice(nextDrawIndex(), 1)
      if (!entry) throw new Error("Draw index out of bounds")
      hand.push(entry)
      say("draw", `You draw ${rulesOf(entry.card).name}`)
    }
  }

  function applyRelics(rules: CardRules) {
    for (const relic of relics) {
      if (relic.id === "dawn-sigil" && relic.counter === 0) {
        relic.counter = 1
        if (rules.hits === 1) {
          fire(relic)
          say("relic", "Dawn Sigil adds 2 damage to the opening hit")
        }
      }
      if (relic.id === "venom-chalice" && rules.cost === 0 && enemy.hp > 0) {
        fire(relic)
        debuff("poison", RelicTuning.VenomChalicePoison, "Venom Chalice")
      }
      if (relic.id === "clockwork-shuriken" && rules.type === "Attack") {
        relic.counter += 1
        if (relic.counter >= relic.every) {
          relic.counter = 0
          fire(relic)
          hero.strength += RelicTuning.ClockworkShurikenStrength
          say("relic", `Clockwork Shuriken: third attack, +${RelicTuning.ClockworkShurikenStrength} Strength`)
        }
      }
      if (relic.id === "brass-pendulum") {
        relic.counter += 1
        if (relic.counter >= relic.every) {
          relic.counter = 0
          fire(relic)
          hero.energy += RelicTuning.BrassPendulumEnergy
          say("relic", `Brass Pendulum: third card, +${RelicTuning.BrassPendulumEnergy} energy`)
        }
      }
    }
  }

  function finish(result: TurnOutcome["result"]): Ended {
    // A fallen hero has lost, whatever else the last card did.
    const outcome: TurnOutcome = {
      result: hero.hp <= 0 ? "dead" : result,
      enemyHp: Math.max(enemy.hp, 0),
      overkill: Math.max(-enemy.hp, 0),
      heroHp: Math.max(hero.hp, 0),
      heroBlock: hero.block,
      damageDealt: Math.min(damageDealt, startHp),
      damageTaken,
      plays: played.length,
      poisonTick,
    }
    say(
      "end",
      outcome.result === "lethal"
        ? enemy.hp === 0
          ? `${enemy.name} falls at exactly 0 HP`
          : `${enemy.name} falls (${-enemy.hp} overkill)`
        : outcome.result === "dead"
          ? "You fall"
          : `You survive at ${hero.hp} HP; ${enemy.name} holds ${enemy.hp} HP`
    )
    return { kind: "ended", view: view("ended", outcome), outcome }
  }

  while (true) {
    if (hero.hp <= 0) return finish("dead")
    if (enemy.hp <= 0) return finish("lethal")
    const choice = Turn.chooseCard(view("choose"))
    for (const relic of relics) relic.fired = false
    if (choice === EndTurnChoice) break
    const index = hand.findIndex(({ uid }) => uid === choice)
    const entry = hand[index]
    if (!entry) throw new Error(`No card ${choice} in hand`)
    const rules = rulesOf(entry.card)
    if (rules.cost > hero.energy) throw new Error(`${rules.name} costs more than ${hero.energy} energy`)
    hand.splice(index, 1)
    hero.energy -= rules.cost
    played.push(entry.card)
    say("play", `You play ${rules.name}`)
    if (rules.strength > 0) {
      hero.strength += rules.strength
      say("buff", `${rules.name} grants +${rules.strength} Strength`)
    }
    for (let hit = 0; hit < rules.hits && enemy.hp > 0 && hero.hp > 0; hit++) {
      hurtEnemy(hitDamage(rules), rules.name)
      if (enemy.hp > 0 && enemy.thorns > 0) hurtHero(enemy.thorns, "Thorns")
    }
    if (hero.hp <= 0) {
      // Thorns killed you mid-card: nothing after the hit resolves, not the exhaust and not a relic.
      if (rules.type !== "Power") (rules.exhaust ? exhausted : discard).push(entry.card)
      return finish("dead")
    }
    if (rules.type === "Attack") attacksPlayed += 1
    if (enemy.hp > 0 && rules.vulnerable > 0) debuff("vulnerable", rules.vulnerable, rules.name)
    if (enemy.hp > 0 && rules.weak > 0) debuff("weak", rules.weak, rules.name)
    if (enemy.hp > 0 && rules.poison > 0) debuff("poison", rules.poison, rules.name)
    if (rules.block > 0) gainBlock(rules.block, rules.name, "card")
    if (rules.catalyst && enemy.hp > 0 && enemy.poison > 0) {
      if (enemy.artifact > 0) {
        enemy.artifact -= 1
        say("debuff", `Artifact negates ${rules.name}'s Poison`)
      } else {
        enemy.poison *= RelicTuning.CatalystPoisonMultiplier
        say("debuff", `${rules.name} doubles Poison to ${enemy.poison}`)
      }
    }
    if (rules.draw > 0) drawCards(rules.draw)
    if (rules.exhaust) exhaust(entry.card)
    else if (rules.type !== "Power") discard.push(entry.card)
    applyRelics(rules)
  }

  say("end", "You end your turn")
  if (enemy.poison > 0) {
    poisonTick = enemy.poison
    enemy.hp -= enemy.poison
    damageDealt += Math.min(poisonTick, Math.max(enemy.hp + poisonTick, 0))
    say("poison", `Poison deals ${poisonTick}`)
    enemy.poison -= 1
    if (enemy.hp <= 0) return finish("lethal")
  }
  for (let hit = 0; hit < enemy.intent.hits && hero.hp > 0; hit++) hurtHero(enemyHit(), enemy.name)
  return finish(hero.hp <= 0 ? "dead" : "survived")
}

function openTurn(puzzle: PuzzleSpec): Node {
  const handler = Fx.handler(Turn, {
    return: (ended: Ended): Node => ended,
    chooseCard: (view, k): Node => ({ kind: "choose", view, k }),
    drawCard: (request, k): Node => ({
      kind: "draw",
      view: request.view,
      remaining: request.remaining,
      cardIds: request.cardIds,
      uids: request.uids,
      k,
    }),
  })
  return Fx.use(handler).run(playTurn, puzzle)
}

const CancelPollInterval = 64
const TopLinesKept = 3
const ScoreEpsilon = 1e-9
const UnexploredScoreFloor = -1e9

/**
 * The best lines through the rest of a turn: every legal card resumed in its own copy-on-write world, depth first.
 * A blind draw is taken from the top of the pile (`assumedDraws`); Expectimax forks it instead.
 */
function solveOptimal(root: Node, objective: Objective, maxStates: number): Omit<OptimalReport, "stats"> & {
  readonly stats: Omit<OptimalReport["stats"], "durationMs">
} {
  const memo = Fx.shared(new Map<string, SolveLine>())
  const starts: Array<{ step: SolveStep; line: SolveLine | undefined; worldsForked: number }> = []
  const stats = {
    statesExplored: 0,
    worldsForked: 0,
    transpositionHits: 0,
    deadEndsPruned: 0,
    truncated: false
  }
  const best: Array<SolveLine & { readonly signature: string }> = []
  let stopped = false
  let assumedDraws = false

  // A hero at 0 HP has lost: never lethal, never surviving.
  function rank(outcome: TurnOutcome): Array<number> {
    const alive = outcome.result === "dead" || outcome.heroHp <= 0 ? 0 : 1
    const lethal = alive === 1 && outcome.result === "lethal" ? 1 : 0
    // Damage counts only once you live through it: a surviving line always outranks a fatal one.
    if (objective === "max-damage") return [alive, outcome.damageDealt, outcome.heroHp, -outcome.plays]
    if (objective === "max-survival") {
      return [alive, outcome.heroHp, outcome.heroBlock, lethal, -outcome.enemyHp, -outcome.plays]
    }
    return [lethal, alive, -outcome.enemyHp, -outcome.overkill, outcome.heroHp, -outcome.plays]
  }
  function beats(left: Array<number>, right: Array<number>): boolean {
    for (let index = 0; index < left.length; index++) {
      const leftScore = left[index] ?? 0
      const rightScore = right[index] ?? 0
      if (leftScore !== rightScore) return leftScore > rightScore
    }
    return false
  }
  /** Whether `left` is the better line: the full objective rank (overkill included), then the shorter line. */
  function better(left: SolveLine, right: SolveLine): boolean {
    const leftRank = rank(left.outcome)
    const rightRank = rank(right.outcome)
    return beats(leftRank, rightRank) || (!beats(rightRank, leftRank) && left.steps.length < right.steps.length)
  }
  // Lines that reach the same outcome with the same cards are one line; the best ordering of them represents it.
  function record(steps: Array<SolveStep>, outcome: TurnOutcome) {
    const cards: Array<CardId> = []
    for (const step of steps) {
      if (step.kind === "play" && step.card !== null) cards.push(step.card)
    }
    cards.sort()
    const signature = JSON.stringify([cards, outcome.result, outcome.enemyHp, outcome.heroHp, outcome.heroBlock])
    const line = { steps, outcome, signature }
    const existing = best.findIndex((entry) => entry.signature === signature)
    if (existing >= 0) {
      const prior = best[existing]
      if (prior !== undefined && !better(line, prior)) return
      best[existing] = line
    } else {
      best.push(line)
    }
    best.sort((left, right) => (better(left, right) ? -1 : better(right, left) ? 1 : 0))
    if (best.length > TopLinesKept) best.pop()
  }
  function fingerprint(view: TurnView): string {
    const { enemy, hero } = view
    return JSON.stringify([
      hero.hp, hero.block, hero.energy, hero.strength, hero.weak, hero.frail,
      enemy.hp, enemy.block, enemy.vulnerable, enemy.weak, enemy.poison, enemy.artifact,
      view.hand.map((card) => card.uid).sort(), view.drawPile,
      view.relics.map((relic) => relic.counter), view.played.length, view.attacksPlayed
    ])
  }
  // Every non-root node this search reached is its to abort, exactly once, in `finally`: a throw anywhere below
  // still releases every continuation on the way out.
  function explore(node: Node, steps: Array<SolveStep>, isRoot: boolean): SolveLine | undefined {
    if (node.kind === "ended") {
      if (node.outcome.result === "dead") stats.deadEndsPruned++
      record(steps, node.outcome)
      return { steps: [], outcome: node.outcome }
    }
    try {
      if (stopped) return undefined
      if (node.kind === "draw") {
        assumedDraws = true
        stats.worldsForked++
        const topUid = node.uids[0]
        const topCard = node.cardIds[0]
        if (topUid === undefined || topCard === undefined) return undefined
        const drawn: SolveStep = { kind: "draw", choice: topUid, card: topCard }
        const child = explore(node.k.resume(0), steps.concat(drawn), false)
        return child && { steps: [drawn, ...child.steps], outcome: child.outcome }
      }
      const key = fingerprint(node.view)
      const known = memo.value.get(key)
      if (known !== undefined) {
        stats.transpositionHits++
        record(steps.concat(known.steps), known.outcome)
        return known
      }
      stats.statesExplored++
      if (stats.statesExplored > maxStates || (stats.statesExplored % CancelPollInterval === 0 && cancelled())) {
        stats.truncated = true
        stopped = true
        return undefined
      }
      let winner: SolveLine | undefined
      const options: Array<SolveStep> = []
      for (const card of node.view.hand) {
        if (card.playable) options.push({ kind: "play", choice: card.uid, card: card.card })
      }
      options.push({ kind: "end", choice: EndTurnChoice, card: null })
      for (const step of options) {
        const before = stats.worldsForked
        let line: SolveLine | undefined
        if (!stopped && step.choice !== null) {
          stats.worldsForked++
          const child = explore(node.k.resume(step.choice), steps.concat(step), false)
          if (child !== undefined) {
            line = { steps: [step, ...child.steps], outcome: child.outcome }
            if (winner === undefined || better(line, winner)) winner = line
          }
        }
        if (isRoot) starts.push({ step, line, worldsForked: stats.worldsForked - before })
      }
      if (!stopped && winner !== undefined) memo.value.set(key, winner)
      return winner
    } finally {
      if (!isRoot) node.k.abort()
    }
  }

  explore(root, [], true)
  starts.sort((left, right) => {
    if (left.line === undefined) return right.line === undefined ? 0 : 1
    if (right.line === undefined) return -1
    return better(left.line, right.line) ? -1 : better(right.line, left.line) ? 1 : 0
  })
  const openings: Array<Opening> = starts.map(({ step, line, worldsForked }) => {
    const outcome = line?.outcome
    const alive = outcome !== undefined && outcome.result !== "dead" && outcome.heroHp > 0
    return {
      choice: step.choice ?? EndTurnChoice,
      card: step.card,
      worldsForked,
      lethal: alive && outcome?.result === "lethal" ? 1 : 0,
      alive: alive ? 1 : 0,
      unexplored: outcome === undefined ? 1 : 0,
      enemyHp: outcome?.enemyHp ?? null,
      heroHp: outcome?.heroHp ?? null,
      damage: outcome?.damageDealt ?? null,
      overkill: outcome?.overkill ?? null,
      branches: line === undefined ? [] : [{ draws: [], probability: 1, steps: line.steps, outcome: line.outcome }],
    }
  })
  return {
    mode: "optimal",
    objective,
    assumedDraws,
    openings,
    lines: best.map(({ outcome, steps }) => ({ steps, outcome })),
    stats
  }
}

/**
 * Expectimax over the rest of a turn: decisions take the best child, and every blind draw forks one world per
 * unrevealed card, each with probability `1/n`. Values are memoised in an `Fx.shared` table, at decisions only.
 *
 * A decision's memo key names the live uids in hand and the uids drawn since the solve began, so a reused plan
 * always plays cards that exist in the world reusing it. A draw is never memoised: it pauses mid-card, with the rest
 * of that card (its exhaust, a relic's trigger) still on the continuation's stack, invisible to any key.
 */
function solveExpectimax(root: Node, objective: Objective, maxStates: number): Omit<ExpectimaxReport, "stats"> & {
  readonly stats: Omit<ExpectimaxReport["stats"], "durationMs">
} {
  /**
   * `lethal`, `alive` and `unexplored` are probabilities over every world. The four expectations are over the
   * explored worlds only (the `1 - unexplored` the budget let play out): a cut world's HP is where it stood mid-turn,
   * not where the turn ends, so it never enters an expectation. With nothing explored they are placeholders.
   */
  interface Value {
    readonly lethal: number
    readonly alive: number
    readonly enemyHp: number
    readonly heroHp: number
    readonly damage: number
    readonly overkill: number
    /** The probability of worlds the state budget cut before they were played out. */
    readonly unexplored: number
  }
  interface World {
    readonly card: CardId
    /** The face-down card's uid: two copies of one card are two worlds, each replayable on its own. */
    readonly uid: string
    readonly probability: number
    readonly next: Plan
  }
  type Plan =
    | { readonly kind: "leaf"; readonly outcome: TurnOutcome }
    | { readonly kind: "cut" }
    | { readonly kind: "play"; readonly choice: string; readonly card: CardId | null; readonly next: Plan }
    | { readonly kind: "chance"; readonly worlds: Array<World> }
  interface Solved {
    readonly value: Value
    readonly plan: Plan
  }
  const memo = Fx.shared(new Map<string, Solved>())
  const stats = {
    statesExplored: 0,
    worldsForked: 0,
    transpositionHits: 0,
    deadEndsPruned: 0,
    truncated: false
  }
  let stopped = false

  /** Whether any of a value's worlds were played out, so its expectations mean something. */
  const explored = (value: Value) => value.unexplored < 1 - ScoreEpsilon
  function score(value: Value): Array<number> {
    // An expectation over no explored world ranks below every real one (`UnexploredScoreFloor` is below any HP or damage).
    const known = explored(value)
    const enemyHp = known ? -value.enemyHp : UnexploredScoreFloor
    const heroHp = known ? value.heroHp : UnexploredScoreFloor
    // Damage counts only once you live through it: survival comes first, then damage.
    if (objective === "max-damage") return [value.alive, known ? value.damage : UnexploredScoreFloor, heroHp]
    if (objective === "max-survival") return [value.alive, heroHp, value.lethal, enemyHp]
    return [value.lethal, value.alive, enemyHp, known ? -value.overkill : UnexploredScoreFloor, heroHp]
  }
  function beats(left: Value, right: Value): boolean {
    const leftScores = score(left)
    const rightScores = score(right)
    for (let index = 0; index < leftScores.length; index++) {
      const leftScore = leftScores[index] ?? 0
      const rightScore = rightScores[index] ?? 0
      if (Math.abs(leftScore - rightScore) > ScoreEpsilon) return leftScore > rightScore
    }
    return false
  }
  function leaf(outcome: TurnOutcome): Solved {
    // A hero at 0 HP has lost: never lethal, never surviving.
    const alive = outcome.result === "dead" || outcome.heroHp <= 0 ? 0 : 1
    if (alive === 0) stats.deadEndsPruned++
    return {
      value: {
        lethal: alive === 1 && outcome.result === "lethal" ? 1 : 0,
        alive,
        enemyHp: outcome.enemyHp,
        heroHp: outcome.heroHp,
        damage: outcome.damageDealt,
        overkill: outcome.overkill,
        unexplored: 0
      },
      plan: { kind: "leaf", outcome }
    }
  }
  /** A world the budget cut: proved neither lethal nor survivable, wholly unexplored, and no expected HP at all. */
  function cut(): Solved {
    return {
      value: { lethal: 0, alive: 0, enemyHp: 0, heroHp: 0, damage: 0, overkill: 0, unexplored: 1 },
      plan: { kind: "cut" }
    }
  }
  function fingerprint(view: TurnView, drawn: ReadonlyArray<string>): string {
    const { enemy, hero } = view
    return JSON.stringify([
      hero.hp, hero.block, hero.energy, hero.strength, hero.weak, hero.frail,
      enemy.hp, enemy.block, enemy.vulnerable, enemy.weak, enemy.poison, enemy.artifact,
      view.hand.map((card) => card.uid).sort(), drawn, view.drawPile.slice().sort(),
      view.relics.map((relic) => relic.counter), view.played.length, view.attacksPlayed
    ])
  }
  /** The uids drawn since the solve began, after a move from `from` to `to`. */
  function drawnAfter(drawn: ReadonlyArray<string>, from: TurnView, to: Node): ReadonlyArray<string> {
    const held = new Set(from.hand.map((card) => card.uid))
    const fresh = to.view.hand.filter((card) => !held.has(card.uid)).map((card) => card.uid)
    return fresh.length === 0 ? drawn : drawn.concat(fresh).sort()
  }
  const zero: Value = { lethal: 0, alive: 0, enemyHp: 0, heroHp: 0, damage: 0, overkill: 0, unexplored: 0 }

  // Every non-root node this search reached is its to abort, exactly once, in `finally`: a throw anywhere below
  // still releases every continuation on the way out.
  function solve(node: Node, drawn: ReadonlyArray<string>, isRoot: boolean): Solved {
    if (node.kind === "ended") return leaf(node.outcome)
    try {
      const key = node.kind === "choose" ? fingerprint(node.view, drawn) : undefined
      const known = key === undefined ? undefined : memo.value.get(key)
      if (known !== undefined && !isRoot) {
        stats.transpositionHits++
        return known
      }
      stats.statesExplored++
      if (stopped || stats.statesExplored > maxStates || (stats.statesExplored % CancelPollInterval === 0 && cancelled())) {
        stats.truncated = true
        stopped = true
        return cut()
      }
      let solved: Solved
      if (node.kind === "draw") {
        const worlds: Array<World> = []
        const total = { lethal: 0, alive: 0, enemyHp: 0, heroHp: 0, damage: 0, overkill: 0, unexplored: 0 }
        // The explored probability mass the expectations are weighted over.
        let mass = 0
        const probability = 1 / node.remaining
        for (let index = 0; index < node.remaining; index++) {
          const cardId = node.cardIds[index]
          const uid = node.uids[index]
          if (cardId === undefined || uid === undefined) continue
          stats.worldsForked++
          const next = node.k.resume(index)
          const child = solve(next, drawnAfter(drawn, node.view, next), false)
          worlds.push({ card: cardId, uid, probability, next: child.plan })
          total.lethal += child.value.lethal * probability
          total.alive += child.value.alive * probability
          total.unexplored += child.value.unexplored * probability
          const weight = probability * (1 - child.value.unexplored)
          if (weight <= 0) continue
          mass += weight
          total.enemyHp += child.value.enemyHp * weight
          total.heroHp += child.value.heroHp * weight
          total.damage += child.value.damage * weight
          total.overkill += child.value.overkill * weight
        }
        if (mass > 0) {
          total.enemyHp /= mass
          total.heroHp /= mass
          total.damage /= mass
          total.overkill /= mass
        }
        solved = { value: total, plan: { kind: "chance", worlds } }
      } else {
        let chosen: Solved | undefined
        for (const option of choicesOf(node.view)) {
          stats.worldsForked++
          const next = node.k.resume(option.choice)
          const child = solve(next, drawnAfter(drawn, node.view, next), false)
          const candidate: Solved = {
            value: child.value,
            plan: { kind: "play", choice: option.choice, card: option.card, next: child.plan },
          }
          if (chosen === undefined || beats(candidate.value, chosen.value)) chosen = candidate
        }
        solved = chosen ?? cut()
      }
      // A value the budget cut short is a bound, not an answer: it never enters the table.
      if (key !== undefined && solved.value.unexplored === 0) memo.value.set(key, solved)
      return solved
    } finally {
      if (!isRoot) node.k.abort()
    }
  }

  /** An opening as the report states it: with nothing explored, no expected HP or damage is claimed at all. */
  function opening(choice: string, card: CardId | null, value: Value, worldsForked: number, branches: Array<DrawBranch>): Opening {
    const known = explored(value)
    return {
      choice,
      card,
      worldsForked,
      branches,
      lethal: value.lethal,
      alive: value.alive,
      unexplored: value.unexplored,
      enemyHp: known ? value.enemyHp : null,
      heroHp: known ? value.heroHp : null,
      damage: known ? value.damage : null,
      overkill: known ? value.overkill : null
    }
  }
  function choicesOf(view: TurnView): Array<{ readonly choice: string; readonly card: CardId | null }> {
    const options: Array<{ readonly choice: string; readonly card: CardId | null }> = view.hand
      .filter((card) => card.playable)
      .map((card) => ({ choice: card.uid, card: card.card }))
    options.push({ choice: EndTurnChoice, card: null })
    return options
  }

  // The root's alternatives, each solved fully, so the folio can compare openings.
  const openings: Array<{ choice: string; card: CardId | null; value: Value; plan: Plan; worldsForked: number }> = []
  let rootPlan: Plan = { kind: "cut" }
  let rootValue: Value = zero
  const prefix: Array<SolveStep> = []
  if (root.kind === "ended") {
    const solved = leaf(root.outcome)
    rootPlan = solved.plan
    rootValue = solved.value
  } else if (root.kind === "draw") {
    const solved = solve(root, [], true)
    rootPlan = solved.plan
    rootValue = solved.value
  } else {
    stats.statesExplored++
    let bestSolved: Solved | undefined
    for (const option of choicesOf(root.view)) {
      const before = stats.worldsForked
      stats.worldsForked++
      const next = root.k.resume(option.choice)
      const child = solve(next, drawnAfter([], root.view, next), false)
      const card = option.card
      const candidate: Solved = { value: child.value, plan: { kind: "play", choice: option.choice, card, next: child.plan } }
      openings.push({ choice: option.choice, card, value: child.value, plan: candidate.plan, worldsForked: stats.worldsForked - before })
      if (bestSolved === undefined || beats(candidate.value, bestSolved.value)) bestSolved = candidate
    }
    if (bestSolved !== undefined) {
      rootPlan = bestSolved.plan
      rootValue = bestSolved.value
    }
  }
  openings.sort((left, right) => (beats(left.value, right.value) ? -1 : beats(right.value, left.value) ? 1 : 0))

  function walk(plan: Plan, steps: Array<SolveStep>, draws: Array<CardId>, probability: number, branches: Array<DrawBranch>) {
    if (plan.kind === "leaf" || plan.kind === "cut") {
      branches.push({ draws, probability, steps, outcome: plan.kind === "leaf" ? plan.outcome : null })
      return
    }
    if (plan.kind === "play") {
      walk(plan.next, steps.concat({ kind: plan.card === null ? "end" : "play", choice: plan.choice, card: plan.card }), draws, probability, branches)
      return
    }
    for (const world of plan.worlds) {
      const drawStep: SolveStep = { kind: "draw", choice: world.uid, card: world.card }
      walk(world.next, steps.concat(drawStep), draws.concat(world.card), probability * world.probability, branches)
    }
  }
  const priced = openings.map(({ choice, card, value, plan, worldsForked }) => {
    const worlds: Array<DrawBranch> = []
    walk(plan, [], [], 1, worlds)
    return opening(choice, card, value, worldsForked, worlds)
  })
  const branches: Array<DrawBranch> = []
  walk(rootPlan, [], [], 1, branches)
  let cursor: Plan = rootPlan
  while (cursor.kind === "play") {
    prefix.push({ kind: cursor.card === null ? "end" : "play", choice: cursor.choice, card: cursor.card })
    cursor = cursor.next
  }

  return {
    mode: "expectimax",
    objective,
    best: priced[0] ?? opening(EndTurnChoice, null, rootValue, stats.worldsForked, branches),
    openings: priced,
    prefix,
    branches,
    stats,
  }
}

/**
 * Settles blind draws on the way to the next decision, from the top of the pile, as the table deals them. Each draw's
 * continuation is aborted in `finally`, so a throw while resuming it still releases it.
 */
function settleDraws(node: Node): Node {
  let current = node
  while (current.kind === "draw") {
    const draw: Drawing = current
    try {
      current = draw.k.resume(0)
    } finally {
      draw.k.abort()
    }
  }
  return current
}

/** One-shot: the puzzle's first decision and the solve from it, for the server render and the tests. */
function solvePuzzle(
  puzzle: PuzzleSpec,
  mode: "optimal" | "expectimax",
  objective: Objective,
  maxStates: number
) {
  const root = settleDraws(openTurn(puzzle))
  // The root's continuation is this call's to release, even if the solve throws.
  try {
    const report = mode === "expectimax"
      ? solveExpectimax(root, objective, maxStates)
      : solveOptimal(root, objective, maxStates)
    return { root: root.view, report }
  } finally {
    if (root.kind !== "ended") root.k.abort()
  }
}

/**
 * The interactive driver: every node of the turn's timeline keeps its own paused continuation, by id. A step resumes
 * the node it names, wherever it is in the tree; a jump back is the host picking an older id. Nothing is replayed.
 */
async function driveSession(puzzle: PuzzleSpec): Promise<null> {
  const root = settleDraws(openTurn(puzzle))
  const nodes = new Map<number, Node>([[0, root]])
  let reply: unknown = { view: root.view }
  while (true) {
    const command = await exchange(reply)
    if (command.op === "close") {
      for (const node of nodes.values()) if (node.kind !== "ended") node.k.abort()
      return null
    }
    const node = nodes.get(command.id)
    try {
      if (node === undefined) reply = { error: "Unknown timeline node" }
      else if (command.op === "solve") {
        reply = command.mode === "expectimax"
          ? solveExpectimax(node, command.objective, command.maxStates)
          : solveOptimal(node, command.objective, command.maxStates)
      } else if (node.kind !== "choose") reply = { error: "That turn has ended" }
      else if (
        command.choice !== EndTurnChoice && !node.view.hand.some((card) => card.uid === command.choice && card.playable)
      ) reply = { error: "That card can't be played now" }
      else {
        const before = node.view.drawPile.length
        const child = settleDraws(node.k.resume(command.choice))
        nodes.set(command.child, child)
        reply = { view: child.view, drew: before - child.view.drawPile.length }
      }
    } catch (error) {
      reply = { error: String(error) }
    }
  }
}

/** The entry functions, by the names the programs in `deck.guest.bundle.ts` call them. */
export interface GuestEntries {
  readonly playTurn: typeof playTurn
  readonly openTurn: typeof openTurn
  readonly solveOptimal: typeof solveOptimal
  readonly solveExpectimax: typeof solveExpectimax
  readonly settleDraws: typeof settleDraws
  readonly solvePuzzle: typeof solvePuzzle
  readonly driveSession: typeof driveSession
}
