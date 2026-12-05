// Order risk: size a position, set a stop.
const BASE_RISK_BUDGET_PCT = 2
const MAX_LEVERAGE = 3

export default function policy(order: Order, params: Params) {
  const stopPct = params.stopLossPct
  // A gap can jump the stop: size for stop plus gap risk.
  const worstCaseMovePct = stopPct + order.gapRisk
  const riskBudgetPct = order.signal * BASE_RISK_BUDGET_PCT
  const targetLeverage = riskBudgetPct / worstCaseMovePct
  const leverage = Math.min(MAX_LEVERAGE, targetLeverage)
  return {
    leverage,
    stopPct,
    // The stop trails the high-water mark.
    trailing: true,
  }
}

type Order = {
  symbol: string
  signal: number
  gapRisk: number
  bars: Array<number>
}
type Params = { stopLossPct: number }
