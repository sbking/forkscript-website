import type { CheckoutCtx } from "#forkrace"

export default async function submitOrder(
  ctx: CheckoutCtx,
  clickId: number,
) {
  const cart = await ctx.validateCart(clickId)
  if (ctx.ui.orderConfirmed) return
  const receipt = await ctx.chargeCard(clickId, cart.total)
  ctx.confirmOrder(clickId, receipt)
}
