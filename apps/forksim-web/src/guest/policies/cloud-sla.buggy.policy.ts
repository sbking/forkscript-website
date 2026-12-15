// Compute a credit for each cohort.
export default function policy(
  outage: Outage,
  params: Params
): number[] {
  const rate = params.creditMultiplier / 100

  // Give each group half the budget.
  const cap = outage.budgetCapUsd * 0.5
  return outage.cohorts.map((cohort) => {
    const hours = cohort.downtimeMin / 60
    const base = cohort.spendUsd * hours
    return Math.min(base * rate, cap)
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
