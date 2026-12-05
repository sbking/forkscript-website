/**
 * The cards and relics on ForkDeck's table: the rules the guest resolves (`CardCatalog`), and the words and numbers the
 * table prints on them. Card text reads the numbers the VM reported for the card in hand, so a buffed Strike says what
 * it will really deal.
 */
import type { CardId, CardRules, CardType, HandCard, RelicId } from "./Turn.ts"

const rules = (
  id: CardId,
  name: string,
  type: CardType,
  cost: number,
  fields: Partial<Omit<CardRules, "id" | "name" | "type" | "cost">> = {}
): CardRules => ({
  id,
  name,
  type,
  cost,
  damage: 0,
  hits: 0,
  strengthScale: 1,
  block: 0,
  strength: 0,
  vulnerable: 0,
  weak: 0,
  poison: 0,
  catalyst: false,
  draw: 0,
  exhaust: false,
  ...fields,
})

/** Every card's rules, by id: what the guest's `playTurn` resolves. */
export const CardCatalog: { readonly [K in CardId]: CardRules } = {
  strike: rules("strike", "Strike", "Attack", 1, { damage: 6, hits: 1 }),
  "twin-slash": rules("twin-slash", "Twin Slash", "Attack", 1, { damage: 4, hits: 2 }),
  bash: rules("bash", "Bash", "Attack", 2, { damage: 8, hits: 1, vulnerable: 2 }),
  "heavy-blade": rules("heavy-blade", "Heavy Blade", "Attack", 2, { damage: 12, hits: 1, strengthScale: 3 }),
  "arc-coil": rules("arc-coil", "Arc Coil", "Attack", 1, { damage: 2, hits: 4 }),
  "quick-dagger": rules("quick-dagger", "Quick Dagger", "Attack", 0, { damage: 4, hits: 1, exhaust: true }),
  aegis: rules("aegis", "Aegis", "Skill", 1, { block: 5 }),
  "venom-flask": rules("venom-flask", "Venom Flask", "Skill", 1, { poison: 5 }),
  catalyst: rules("catalyst", "Catalyst", "Skill", 1, { catalyst: true, exhaust: true }),
  scales: rules("scales", "Tip the Scales", "Skill", 0, { weak: 1 }),
  hourglass: rules("hourglass", "Hourglass", "Skill", 0, { draw: 1, exhaust: true }),
  "cogwork-fury": rules("cogwork-fury", "Cogwork Fury", "Power", 1, { strength: 2 }),
  hex: rules("hex", "Hex", "Skill", 1, { vulnerable: 2 }),
}

export const cardRules = (card: CardId): CardRules => CardCatalog[card]

export const cardName = (card: CardId): string => CardCatalog[card].name

/** A run of card text: plain words, or a number the table's state raised or lowered. */
export interface TextRun {
  readonly text: string
  readonly tone: "plain" | "up" | "down"
}

const plain = (text: string): TextRun => ({ text, tone: "plain" })
const number = (value: number, base: number): TextRun => ({
  text: String(value),
  tone: value > base ? "up" : value < base ? "down" : "plain",
})

/**
 * A card's rules text. Damage and Block read the numbers the VM computed for the card in hand (`live`), with
 * Strength, Weak, Vulnerable and Frail applied; without them, the printed base numbers.
 */
export const cardText = (card: CardId, live?: HandCard): ReadonlyArray<TextRun> => {
  const r = CardCatalog[card]
  const damage = number(live?.damage ?? r.damage, r.damage)
  const block = number(live?.block ?? r.block, r.block)
  switch (card) {
    case "strike":
      return [plain("Deal "), damage, plain(" damage.")]
    case "twin-slash":
      return [plain("Deal "), damage, plain(" damage twice.")]
    case "bash":
      return [plain("Deal "), damage, plain(" damage. Apply 2 Vulnerable.")]
    case "heavy-blade":
      return [plain("Deal "), damage, plain(" damage. Strength counts 3×.")]
    case "arc-coil":
      return [plain("Deal "), damage, plain(" damage 4 times.")]
    case "quick-dagger":
      return [plain("Deal "), damage, plain(" damage. Exhaust.")]
    case "aegis":
      return [plain("Gain "), block, plain(" Block.")]
    case "venom-flask":
      return [plain("Apply 5 Poison.")]
    case "catalyst":
      return [plain("Double the enemy's Poison. Exhaust.")]
    case "scales":
      return [plain("Apply 1 Weak.")]
    case "hourglass":
      return [plain("Draw 1 card. Exhaust.")]
    case "cogwork-fury":
      return [plain("Gain 2 Strength.")]
    case "hex":
      return [plain("Apply 2 Vulnerable.")]
  }
}

export interface RelicInfo {
  readonly name: string
  readonly text: string
  /** The rule in a few symbols, shown beside the relic's name. */
  readonly short: string
  /** How many cards (or attacks) its counter counts to, or 0 for a relic with no counter. */
  readonly every: number
}

export const RelicCatalog: { readonly [K in RelicId]: RelicInfo } = {
  "clockwork-shuriken": {
    name: "Clockwork Shuriken",
    text: "Every 3rd Attack you play grants +2 Strength.",
    short: "3rd Attack → +2 Str",
    every: 3,
  },
  "brass-pendulum": {
    name: "Brass Pendulum",
    text: "Every 3rd card you play grants +1 Energy.",
    short: "3rd card → +1 Energy",
    every: 3,
  },
  "venom-chalice": {
    name: "Venom Chalice",
    text: "Whenever you play a 0-cost card, apply 3 Poison.",
    short: "0-cost → 3 Poison",
    every: 0,
  },
  "aegis-brooch": {
    name: "Aegis Brooch",
    text: "Whenever a card is Exhausted, gain 6 Block and deal 4 damage.",
    short: "Exhaust → 6 Block, 4 dmg",
    every: 0,
  },
}

/** What each status does, for its tooltip. */
export const StatusText = {
  vulnerable: "Vulnerable: takes 50% more attack damage (rounded down).",
  weak: "Weak: deals 25% less attack damage (rounded down).",
  poison: "Poison: loses that much HP at the end of your turn, ignoring Block, then Poison drops by 1.",
  thorns: "Thorns: each Attack hit the enemy survives deals this much back to you. Your Block absorbs it first.",
  artifact: "Artifact: negates the next debuff applied, then wears off.",
  strength: "Strength: adds to every Attack hit (Heavy Blade counts it 3×).",
  frail: "Frail: Block from cards is 25% lower (rounded down).",
} as const
export type StatusKey = keyof typeof StatusText
