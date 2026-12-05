import type { CartCtx } from "#forkrace"

export default async function updateQuantity(
  ctx: CartCtx,
  delta: number,
) {
  const nextQty = ctx.ui.qty + delta
  ctx.setOptimisticQty(nextQty)
  const res = await ctx.patchCart(nextQty)
  const reply = await ctx.decodeReply(res)
  ctx.setSyncedQty(reply.qty)
}
