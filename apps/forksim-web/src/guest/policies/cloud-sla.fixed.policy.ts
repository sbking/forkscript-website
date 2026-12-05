// SLA credits: what each cohort gets back.
const PERCENT_SCALE = 100
const MINUTES_PER_HOUR = 60
const CENTS_PER_DOLLAR = 100
const UNSCALED_FACTOR = 1

export default function policy(outage: Outage, params: Params) {
  const creditRate = params.creditMultiplier / PERCENT_SCALE
  const rawCredits = outage.cohorts.map((cohort) => {
    const downtimeHours = cohort.downtimeMin / MINUTES_PER_HOUR
    return cohort.spendUsd * downtimeHours * creditRate
  })
  let totalCredit = 0
  for (const credit of rawCredits) {
    totalCredit += credit
  }
  // Over budget: scale every credit by one factor so equal impact gets equal pay.
  const budgetCap = outage.budgetCapUsd
  const scale = totalCredit > budgetCap ? budgetCap / totalCredit : UNSCALED_FACTOR
  const floorToCents = (usd: number) => Math.floor(usd * CENTS_PER_DOLLAR) / CENTS_PER_DOLLAR
  return rawCredits.map((credit) => floorToCents(credit * scale))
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
