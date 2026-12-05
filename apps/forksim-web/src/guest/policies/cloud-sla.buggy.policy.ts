// SLA credits: what each cohort gets back.
const PERCENT_SCALE = 100
const MINUTES_PER_HOUR = 60
const PER_COHORT_BUDGET_SHARE = 0.5

export default function policy(outage: Outage, params: Params) {
  const creditRate = params.creditMultiplier / PERCENT_SCALE
  const cohortCap = outage.budgetCapUsd * PER_COHORT_BUDGET_SHARE
  return outage.cohorts.map((cohort) => {
    const downtimeHours = cohort.downtimeMin / MINUTES_PER_HOUR
    const rawCredit = cohort.spendUsd * downtimeHours * creditRate
    // Clip each cohort independently to half the budget.
    return Math.min(rawCredit, cohortCap)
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
