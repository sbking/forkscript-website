import type { AuthCtx } from "#forkrace"

const HTTP_UNAUTHORIZED = 401
let refreshing: Promise<void> | null = null

export default async function fetchWithAuth(
  ctx: AuthCtx,
  path: string,
) {
  const sentToken = ctx.session.accessToken
  let res = await ctx.request(path, sentToken)
  if (res.status === HTTP_UNAUTHORIZED) {
    if (ctx.session.accessToken === sentToken) {
      await refreshOnce()
    }
    res = await ctx.request(path, ctx.session.accessToken)
  }
  ctx.render(path, res)

  function refreshOnce() {
    if (refreshing === null) refreshing = rotateTokens()
    return refreshing
  }

  async function rotateTokens() {
    try {
      const currentToken = ctx.session.refreshToken
      const tokens = await ctx.refreshToken(currentToken)
      ctx.storeTokens(tokens)
    } finally {
      refreshing = null
    }
  }
}
