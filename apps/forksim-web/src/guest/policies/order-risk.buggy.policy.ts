// Size a position against its stop.
export default function policy(
  order: Order,
  params: Params
): Position {
  const stopPct = params.stopLossPct
  const riskPct = order.signal * 2

  // A fixed stop assumes no price gaps.
  const leverage = riskPct / stopPct
  return {
    leverage,
    stopPct,
    trailing: false,
  }
}

type Position = {
  leverage: number
  stopPct: number
  trailing: boolean
}

type Order = {
  symbol: string
  signal: number
  gapRisk: number
  bars: Array<number>
}
type Params = { stopLossPct: number }
