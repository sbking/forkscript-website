import type {
  BayesInput, MedicalInput, MontyInput, Prob
} from "#forkprob"

export function model(prob: Prob, input: BayesInput) {
  return input.kind === "medical"
    ? medical(prob, input)
    : monty(prob, input)
}

function medical(prob: Prob, input: MedicalInput) {
  const isSick = prob.flip(input.prevalence, "sick")
  // A positive result is a true positive if sick
  // and a false positive otherwise.
  const rate = isSick
    ? input.sensitivity
    : input.falsePositive

  const tests = input.positives
  for (let trial = 1; trial <= tests; trial++) {
    const label = `test ${trial}`
    const positive = prob.flip(rate, label)
    prob.observe(positive, `${label} positive`)
  }
  return isSick ? OUTCOME_SICK : OUTCOME_HEALTHY
}

function monty(prob: Prob, input: MontyInput) {
  const { doors, pick, hostBias, opened } = input
  const car = prob.uniformInt(0, doors - 1, "car")

  // The host can only reveal an unpicked goat.
  const goats = Array.from(
    { length: doors }, (_, door) => door
  ).filter(door => door !== pick && door !== car)

  // With a choice, the host gives the lowest
  // door weight hostBias and splits the rest.
  const weights = goats.map((_, index) => {
    if (goats.length === 1) return CERTAIN_WEIGHT
    if (index === 0) return hostBias
    return (1 - hostBias) / (goats.length - 1)
  })

  const reveal = prob.categorical(
    weights, goats, "host opens"
  )
  prob.observe(
    reveal === opened, `host opened ${opened + 1}`
  )
  return `Door ${car + 1}`
}

const CERTAIN_WEIGHT = 1
const OUTCOME_SICK = "Sick"
const OUTCOME_HEALTHY = "Healthy"
