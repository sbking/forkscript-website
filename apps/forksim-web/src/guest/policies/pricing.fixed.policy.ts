// Checkout pricing: discount and invoice.
const VIP_TIER_BONUS_PCT = 5
const SURGE_PROMO_BONUS_PCT = 10
const PERCENT_SCALE = 100
const MAX_COST_SHARE = 0.85
const FLOOR_BUFFER_USD = 0.01
const CENTS_PER_UNIT = 100

export default function policy(cart: Cart, params: Params) {
  // Mutating cart is isolated to this fork.
  cart.promoPct += cart.vipTier * VIP_TIER_BONUS_PCT
  if (cart.surge) cart.promoPct += SURGE_PROMO_BONUS_PCT
  const { promoPct, fxRate } = cart
  const discountPct = Math.min(promoPct, params.maxDiscountPct)
  const grossUsd = cart.listPrice * cart.qty
  const netUsd = grossUsd * (1 - discountPct / PERCENT_SCALE)
  // Never sell below a 15% gross margin, plus a one-cent buffer.
  const totalCostUsd = cart.unitCost * cart.qty
  const marginFloorUsd = totalCostUsd / MAX_COST_SHARE + FLOOR_BUFFER_USD
  const owedUsd = Math.max(netUsd, marginFloorUsd)
  // Store credit covers at most what is owed.
  const creditUsd = Math.min(cart.creditUsd, owedUsd)
  const dueLocal = (owedUsd - creditUsd) * fxRate
  // Round up to the cent in local currency.
  const invoice = Math.ceil(dueLocal * CENTS_PER_UNIT) / CENTS_PER_UNIT
  return { discountPct, creditUsd, invoice }
}

type Cart = {
  listPrice: number
  unitCost: number
  qty: number
  vipTier: number
  promoPct: number
  surge: boolean
  creditUsd: number
  fxRate: number
}
type Params = { maxDiscountPct: number }
