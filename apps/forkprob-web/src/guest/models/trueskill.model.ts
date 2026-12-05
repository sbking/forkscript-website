import type { Prob, TrueSkillInput } from "#forkprob"

export function model(prob: Prob, input: TrueSkillInput) {
  const prior = tierPrior(input.tiers)
  const tiers = prior.map((_, index) => index + FIRST_TIER)
  const skillByPlayer: Record<string, number> = {}

  for (const playerName of input.players) {
    skillByPlayer[playerName] = prob.categorical(prior, tiers, playerName)
  }

  for (const match of input.matches) {
    const winnerName = input.players[match.winner]
    const loserName = input.players[match.loser]
    const winnerSkill = winnerName ? skillByPlayer[winnerName] : null
    const loserSkill = loserName ? skillByPlayer[loserName] : null
    if (winnerSkill == null || loserSkill == null) continue

    const skillGap = winnerSkill - loserSkill
    // The stronger player usually wins; a decisive margin grows likelier with the gap.
    const winProb = logistic(WIN_GAP_SLOPE * skillGap)
    const decisiveProb = logistic(MARGIN_GAP_SLOPE * skillGap - MARGIN_GAP_OFFSET)
    const marginProb = match.decisive ? decisiveProb : 1 - decisiveProb
    prob.factor(Math.log(winProb * marginProb), `${winnerName} beat ${loserName}`)
  }

  return skillByPlayer
}

const FIRST_TIER = 1
const WIN_GAP_SLOPE = 0.9
const MARGIN_GAP_SLOPE = 1.1
const MARGIN_GAP_OFFSET = 0.6

// A binomial-shaped prior over skill tiers 1..tiers, centered on the middle tier.
function tierPrior(tierCount: number) {
  let weight = 1
  const weights = [weight]
  for (let tierIndex = 1; tierIndex < tierCount; tierIndex++) {
    weight = (weight * (tierCount - tierIndex)) / tierIndex
    weights.push(weight)
  }
  return weights
}

const logistic = (logit: number) => 1 / (1 + Math.exp(-logit))
