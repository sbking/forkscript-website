import type { BayesInput, MedicalInput, MontyInput, Prob } from "#forkprob"

export function model(prob: Prob, input: BayesInput) {
  return input.kind === "medical" ? medical(prob, input) : monty(prob, input)
}

function medical(prob: Prob, input: MedicalInput) {
  const isSick = prob.flip(input.prevalence, "sick")
  for (let trial = 1; trial <= input.positives; trial++) {
    // A sick patient tests positive at the test's sensitivity;
    // a healthy patient tests positive at its false-positive rate.
    const positiveRate = isSick ? input.sensitivity : input.falsePositive
    const isPositive = prob.flip(positiveRate, `test ${trial}`)
    prob.observe(isPositive, `test ${trial} positive`)
  }
  return isSick ? OUTCOME_SICK : OUTCOME_HEALTHY
}

function monty(prob: Prob, input: MontyInput) {
  const doors = Array.from({ length: input.doors }, (_, door) => door)
  const carDoor = prob.uniformInt(0, input.doors - 1, "car")

  // The host opens a goat door you didn't pick, favoring the lowest-numbered
  // one by `hostBias`. When only one goat door remains, there is no choice.
  const goatDoors = doors.filter((door) => door !== input.pick && door !== carDoor)
  const remainingWeight = (1 - input.hostBias) / (goatDoors.length - 1)
  const weights =
    goatDoors.length === 1
      ? [CERTAIN_WEIGHT]
      : goatDoors.map((_, index) => (index === 0 ? input.hostBias : remainingWeight))

  const openedDoor = prob.categorical(weights, goatDoors, "host opens")
  prob.observe(openedDoor === input.opened, `host opened ${input.opened + 1}`)
  return `Door ${carDoor + 1}`
}

const CERTAIN_WEIGHT = 1
const OUTCOME_SICK = "Sick"
const OUTCOME_HEALTHY = "Healthy"
