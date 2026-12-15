import type { Prob, TrueSkillInput } from "#forkprob"

export function model(
  prob: Prob, input: TrueSkillInput
) {
  const prior = tierPrior(input.tiers)
  const tiers = prior.map((_, i) => i + FIRST_TIER)
  const skills: Record<string, number> = {}

  for (const player of input.players) {
    skills[player] = prob.categorical(
      prior, tiers, player
    )
  }

  for (const match of input.matches) {
    const winner = input.players[match.winner]
    const loser = input.players[match.loser]
    if (!winner || !loser) continue
    const winnerSkill = skills[winner]
    const loserSkill = skills[loser]
    if (winnerSkill == null) continue
    if (loserSkill == null) continue

    // A larger skill gap makes both a win and
    // a decisive margin more likely.
    const gap = winnerSkill - loserSkill
    const win = logistic(WIN_GAP_SLOPE * gap)
    const decisive = logistic(
      MARGIN_GAP_SLOPE * gap - MARGIN_GAP_OFFSET
    )
    const margin = match.decisive
      ? decisive
      : 1 - decisive
    prob.factor(
      Math.log(win * margin),
      `${winner} beat ${loser}`
    )
  }

  return skills
}

const FIRST_TIER = 1
const WIN_GAP_SLOPE = 0.9
const MARGIN_GAP_SLOPE = 1.1
const MARGIN_GAP_OFFSET = 0.6

// A binomial prior favors the middle tiers.
function tierPrior(tierCount: number) {
  let weight = 1
  const weights = [weight]
  for (let i = 1; i < tierCount; i++) {
    weight = (weight * (tierCount - i)) / i
    weights.push(weight)
  }
  return weights
}

const logistic = (logit: number) =>
  1 / (1 + Math.exp(-logit))
