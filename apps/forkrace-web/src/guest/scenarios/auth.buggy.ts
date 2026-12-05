import type { AuthCtx } from "#forkrace"

const HTTP_UNAUTHORIZED = 401

export default async function fetchWithAuth(
  ctx: AuthCtx,
  path: string,
) {
  let res = await ctx.request(path, ctx.session.accessToken)
  if (res.status === HTTP_UNAUTHORIZED) {
    const currentToken = ctx.session.refreshToken
    const tokens = await ctx.refreshToken(currentToken)
    ctx.storeTokens(tokens)
    res = await ctx.request(path, tokens.accessToken)
  }
  ctx.render(path, res)
}
