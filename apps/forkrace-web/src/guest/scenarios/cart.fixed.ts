import type { CartCtx } from "#forkrace"

let latestVersion = 0

export default async function updateQuantity(
  ctx: CartCtx,
  delta: number,
) {
  const version = ++latestVersion
  const nextQty = ctx.ui.qty + delta
  ctx.setOptimisticQty(nextQty)
  const res = await ctx.patchCart(nextQty)
  const reply = await ctx.decodeReply(res)
  if (version !== latestVersion) {
    return ctx.dropStale(reply.qty)
  }
  ctx.setSyncedQty(reply.qty)
}
