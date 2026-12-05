import type { CheckoutCtx } from "#forkrace"

let inFlight = false

export default async function submitOrder(
  ctx: CheckoutCtx,
  clickId: number,
) {
  if (inFlight || ctx.ui.orderConfirmed) {
    return ctx.ignoreClick(clickId)
  }
  inFlight = true
  try {
    const cart = await ctx.validateCart(clickId)
    const receipt = await ctx.chargeCard(clickId, cart.total)
    ctx.confirmOrder(clickId, receipt)
  } finally {
    inFlight = false
  }
}
