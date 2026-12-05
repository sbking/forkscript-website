/**
 * ForkDeck's five puzzles. Each is one turn against one adversary; the unit tests prove every claim made here by
 * running the real guest in the ForkScript VM (`test/DeckVm.test.ts`).
 */
import { Schema } from "effect"

import { CardCatalog } from "./Cards.ts"
import type { CardId, EnemyState, HeroState, PuzzleSpec, RelicSetup } from "./Turn.ts"

export const PuzzleId = Schema.Literals([
  "brass-warden",
  "gilded-sentinel",
  "clockwork-sovereign",
  "thorned-automaton",
  "mirror-oracle",
])
export type PuzzleId = typeof PuzzleId.Type

export interface Puzzle {
  readonly id: PuzzleId
  readonly numeral: string
  /** The short name on the selector strip. */
  readonly title: string
  readonly boss: string
  /** One line on what the puzzle asks. */
  readonly brief: string
  readonly hero: HeroState
  readonly enemy: EnemyState
  readonly hand: ReadonlyArray<CardId>
  /** The draw pile, top first. A blind puzzle hides its order from the player; Expectimax forks it. */
  readonly drawPile: ReadonlyArray<CardId>
  readonly relics: ReadonlyArray<RelicSetup>
  readonly blindDraw: boolean
}

const hero = (fields: Partial<HeroState> = {}): HeroState => ({
  hp: 40,
  maxHp: 40,
  block: 0,
  energy: 3,
  maxEnergy: 3,
  strength: 0,
  weak: 0,
  frail: 0,
  ...fields,
})

const enemy = (name: string, hp: number, fields: Partial<EnemyState> = {}): EnemyState => ({
  name,
  hp,
  maxHp: hp,
  block: 0,
  vulnerable: 0,
  weak: 0,
  poison: 0,
  thorns: 0,
  artifact: 0,
  intent: { damage: 12, hits: 1 },
  ...fields,
})

export const Puzzles: ReadonlyArray<Puzzle> = [
  {
    id: "brass-warden",
    numeral: "I",
    title: "Exact Lethal",
    boss: "The Brass Warden",
    brief: "Strength and Vulnerable before every hit. One card out of order leaves the Warden standing at 3 HP.",
    hero: hero({ hp: 31 }),
    enemy: enemy("The Brass Warden", 36, { intent: { damage: 18, hits: 1 } }),
    hand: ["arc-coil", "strike", "hex", "quick-dagger", "cogwork-fury"],
    drawPile: [],
    relics: [{ id: "venom-chalice", counter: 0 }],
    blindDraw: false,
  },
  {
    id: "gilded-sentinel",
    numeral: "II",
    title: "Vuln Order",
    boss: "The Gilded Sentinel",
    brief: "Its Artifact eats the first debuff. Spend it on something cheap before Bash, or Vulnerable never lands.",
    hero: hero(),
    enemy: enemy("The Gilded Sentinel", 23, { artifact: 1, intent: { damage: 10, hits: 1 } }),
    hand: ["bash", "twin-slash", "strike", "scales", "aegis"],
    drawPile: [],
    relics: [{ id: "venom-chalice", counter: 0 }],
    blindDraw: false,
  },
  {
    id: "clockwork-sovereign",
    numeral: "III",
    title: "Relic Cascade",
    boss: "The Clockwork Sovereign",
    brief: "Two energy, five cards. The third card refunds energy and the third attack grants Strength: save the coil.",
    hero: hero({ energy: 2, maxEnergy: 2 }),
    enemy: enemy("The Clockwork Sovereign", 38, { intent: { damage: 9, hits: 2 } }),
    hand: ["arc-coil", "aegis", "twin-slash", "strike", "quick-dagger"],
    drawPile: [],
    relics: [
      { id: "clockwork-shuriken", counter: 0 },
      { id: "brass-pendulum", counter: 0 },
      { id: "aegis-brooch", counter: 0 },
    ],
    blindDraw: false,
  },
  {
    id: "thorned-automaton",
    numeral: "IV",
    title: "Thorns & Survive",
    boss: "The Thorned Automaton",
    brief:
      "Thorns hits back for 4, and 2×12 ends you. Use Poison, Catalyst, and Brooch Block to take the win untouched.",
    hero: hero({ hp: 18, maxHp: 30, frail: 1 }),
    enemy: enemy("The Thorned Automaton", 20, { maxHp: 44, thorns: 4, intent: { damage: 12, hits: 2 } }),
    hand: ["arc-coil", "twin-slash", "venom-flask", "catalyst", "strike", "aegis"],
    drawPile: [],
    relics: [{ id: "aegis-brooch", counter: 0 }],
    blindDraw: false,
  },
  {
    id: "mirror-oracle",
    numeral: "V",
    title: "Blind Expectimax",
    boss: "The Mirror Oracle",
    brief:
      "Four cards lie face down. Commit now, or draw first and adapt: ForkScript prices every unknown draw in Expectimax.",
    hero: hero(),
    enemy: enemy("The Mirror Oracle", 20, { intent: { damage: 7, hits: 2 } }),
    hand: ["hourglass", "venom-flask", "strike", "twin-slash"],
    drawPile: ["heavy-blade", "hex", "arc-coil", "aegis"],
    relics: [],
    blindDraw: true,
  },
]

export const DefaultPuzzle: Puzzle = Puzzles[0]!

export const findPuzzle = (id: string): Puzzle | undefined => Puzzles.find((puzzle) => puzzle.id === id)

export const puzzleOf = (id: PuzzleId): Puzzle => findPuzzle(id) ?? DefaultPuzzle

export const puzzleIndex = (id: PuzzleId): number => Puzzles.findIndex((puzzle) => puzzle.id === id)

/** The puzzle as the guest plays it: its table, and the rules of every card that can reach the hand. */
export const specOf = (puzzle: Puzzle): PuzzleSpec => {
  const cards = new Set<CardId>([...puzzle.hand, ...puzzle.drawPile])
  return {
    id: puzzle.id,
    hero: puzzle.hero,
    enemy: puzzle.enemy,
    hand: puzzle.hand,
    drawPile: puzzle.drawPile,
    relics: puzzle.relics,
    blindDraw: puzzle.blindDraw,
    catalog: Object.fromEntries([...cards].map((card) => [card, CardCatalog[card]])),
  }
}
