// Checkout pricing: discount and invoice.
const VIP_TIER_BONUS_PCT = 5
const SURGE_PROMO_BONUS_PCT = 10
const PERCENT_SCALE = 100

export default function policy(cart: Cart, params: Params) {
  // Mutating cart is isolated to this fork.
  cart.promoPct += cart.vipTier * VIP_TIER_BONUS_PCT
  if (cart.surge) cart.promoPct += SURGE_PROMO_BONUS_PCT
  const { promoPct, fxRate, creditUsd } = cart
  const discountPct = Math.min(promoPct, params.maxDiscountPct)
  const grossUsd = cart.listPrice * cart.qty
  const netUsd = grossUsd * (1 - discountPct / PERCENT_SCALE)
  // Store credit comes off whatever is left.
  const dueUsd = netUsd - creditUsd
  // Whole currency units, rounded down.
  const invoice = Math.floor(dueUsd * fxRate)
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
