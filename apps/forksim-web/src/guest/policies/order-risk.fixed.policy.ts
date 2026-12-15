// Size a position against its stop.
export default function policy(
  order: Order,
  params: Params
): Position {
  const stopPct = params.stopLossPct
  const riskPct = order.signal * 2

  // Allow for gaps beyond the stop.
  const move = stopPct + order.gapRisk
  const leverage = Math.min(3, riskPct / move)
  return {
    leverage,
    stopPct,
    trailing: true,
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
