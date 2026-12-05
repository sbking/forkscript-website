import type { SearchCtx } from "#forkrace"

export default async function onQueryChange(
  ctx: SearchCtx,
  query: string,
) {
  ctx.setInput(query)
  const res = await ctx.fetchSearch(query)
  const items = await ctx.readJson(res)
  ctx.setResults(query, items)
}
