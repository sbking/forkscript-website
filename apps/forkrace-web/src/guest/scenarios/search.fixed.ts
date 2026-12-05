import type { SearchCtx } from "#forkrace"

let latestRequestId = 0

export default async function onQueryChange(
  ctx: SearchCtx,
  query: string,
) {
  const requestId = ++latestRequestId
  ctx.setInput(query)
  const res = await ctx.fetchSearch(query)
  const items = await ctx.readJson(res)
  if (requestId !== latestRequestId) {
    return ctx.dropStale(query)
  }
  ctx.setResults(query, items)
}
