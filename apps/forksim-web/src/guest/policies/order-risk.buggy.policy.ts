// Order risk: size a position, set a stop.
const BASE_RISK_BUDGET_PCT = 2

export default function policy(order: Order, params: Params) {
  const stopPct = params.stopLossPct
  // Risk up to 2% of equity, sized only against the stop.
  const riskBudgetPct = order.signal * BASE_RISK_BUDGET_PCT
  const leverage = riskBudgetPct / stopPct
  return {
    leverage,
    stopPct,
    // Measured from the entry price only.
    trailing: false,
  }
}

type Order = {
  symbol: string
  signal: number
  gapRisk: number
  bars: Array<number>
}
type Params = { stopLossPct: number }
