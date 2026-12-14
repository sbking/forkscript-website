import { Schema } from "effect"

import { CardCatalog } from "./cards.ts"
import type { CardId, EnemyState, HeroState, PuzzleSpec, RelicSetup } from "./turn.ts"

export const PuzzleIdSchema = Schema.Literals([
  "brass-warden",
  "gilded-sentinel",
  "clockwork-sovereign",
  "thorned-automaton",
  "mirror-oracle",
])

export type PuzzleId = typeof PuzzleIdSchema.Type

export interface Puzzle {
  readonly id: PuzzleId
  readonly numeral: string

  readonly title: string
  readonly boss: string

  readonly brief: string
  readonly hero: HeroState
  readonly enemy: EnemyState
  readonly hand: readonly CardId[]

  readonly drawPile: readonly CardId[]
  readonly relics: readonly RelicSetup[]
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

export const Puzzles: readonly [Puzzle, ...Puzzle[]] = [
  {
    id: "brass-warden",
    numeral: "I",
    title: "Exact Lethal",
    boss: "The Brass Warden",
    brief:
      "Stack Strength and Vulnerable before your multi-hit attacks. Open with Quick Dagger instead and the Warden survives at 3 HP.",
    hero: hero({ hp: 31 }),
    enemy: enemy("The Brass Warden", 36, { intent: { damage: 18, hits: 1 } }),
    hand: ["arc-coil", "strike", "hex", "quick-dagger", "cogwork-fury"],
    drawPile: [],
    relics: [
      { id: "venom-chalice", counter: 0 },
      { id: "dawn-sigil", counter: 0 },
    ],
    blindDraw: false,
  },
  {
    id: "gilded-sentinel",
    numeral: "II",
    title: "Vuln Order",
    boss: "The Gilded Sentinel",
    brief: "Artifact absorbs the first debuff you apply. Strip it cheaply before Bash so Vulnerable actually lands.",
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
    brief:
      "Two energy and five cards. The third card refunds energy and the third attack grants Strength — hold Arc Coil for the finish.",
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
      "Every attack hit triggers 4 Thorns, and 2×12 incoming damage is fatal. Combine Poison, Catalyst, and Aegis Brooch to win untouched.",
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
      "Four cards rest face down in the draw pile. ForkScript splits every blind draw into weighted worlds to calculate exact lethal odds.",
    hero: hero(),
    enemy: enemy("The Mirror Oracle", 20, { intent: { damage: 7, hits: 2 } }),
    hand: ["hourglass", "venom-flask", "strike", "twin-slash"],
    drawPile: ["heavy-blade", "hex", "arc-coil", "aegis"],
    relics: [],
    blindDraw: true,
  },
]

export const DefaultPuzzle: Puzzle = Puzzles[0]

export const findPuzzle = (id: string): Puzzle | undefined => Puzzles.find((puzzle) => puzzle.id === id)

export const puzzleOf = (id: PuzzleId): Puzzle => findPuzzle(id) ?? DefaultPuzzle

export const puzzleIndex = (id: PuzzleId): number => Puzzles.findIndex((puzzle) => puzzle.id === id)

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
