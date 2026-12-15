// Compute a credit for each cohort.
export default function policy(
  outage: Outage,
  params: Params
): number[] {
  const rate = params.creditMultiplier / 100

  const credits = outage.cohorts.map((c) => {
    const hours = c.downtimeMin / 60
    return c.spendUsd * hours * rate
  })
  let total = 0
  for (const credit of credits) {
    total += credit
  }

  // Scale all groups by the same factor.
  const cap = outage.budgetCapUsd
  const scale = total > cap ? cap / total : 1
  return credits.map((credit) => {
    const due = credit * scale
    return Math.floor(due * 100) / 100
  })
}

type Cohort = {
  name: string
  spendUsd: number
  downtimeMin: number
}
type Outage = {
  region: string
  budgetCapUsd: number
  cohorts: Array<Cohort>
}
type Params = { creditMultiplier: number }
