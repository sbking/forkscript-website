// Checkout discounts and store credit.
export default function policy(
  cart: Cart,
  params: Params
): Quote {
  // Only this fork's cart changes.
  cart.promoPct += cart.vipTier * 5
  if (cart.surge) cart.promoPct += 10

  const cap = params.maxDiscountPct
  const discountPct = Math.min(
    cart.promoPct, cap
  )
  const gross = cart.listPrice * cart.qty
  const net = gross * (1 - discountPct / 100)

  // Apply all available credit.
  const { creditUsd, fxRate } = cart
  const due = (net - creditUsd) * fxRate
  const invoice = Math.floor(due)
  return { discountPct, creditUsd, invoice }
}

type Quote = {
  discountPct: number
  creditUsd: number
  invoice: number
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
