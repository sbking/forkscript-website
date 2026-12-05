import type { CheckAPI } from '../src/types.ts'

export default function optimisticUi(m: CheckAPI) {
  let inputQuery = ''
  let displayedFor = ''
  let latestRequestId = 0

  m.watch(() => ({ inputQuery, displayedFor }))

  function startSearch(actor: string, query: string) {
    inputQuery = query
    const requestId = ++latestRequestId
    m.step('user', `types "${query}"`)

    m.spawn(actor, () => {
      m.yield(`fetch("${query}") in flight`)
      if (m.maybe(`"${query}" delayed on network`)) {
        m.yield(`"${query}" delayed`)
      }

      if (requestId !== latestRequestId) {
        m.step('ui', `ignores stale response for "${query}"`, { requestId })
        return
      }
      displayedFor = query
      m.step('ui', `renders results for "${query}"`, { requestId })
    })
  }

  startSearch('req1', 'fork')
  startSearch('req2', 'forkscript')

  m.join()

  m.assert(
    displayedFor === inputQuery,
    `Stale UI: showing "${displayedFor}" results for input "${inputQuery}"`,
  )
}
