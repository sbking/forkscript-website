import type { CheckAPI } from '../src/types.ts'

export default function tokenRefresh(m: CheckAPI) {
  // OAuth server uses single-use refresh tokens: reusing an old token revokes the session.
  let serverValidToken = 'rt-1'
  let sessionRevoked = false
  let nextId = 1

  let clientToken = 'rt-1'
  let refreshInFlight = false

  m.watch(() => ({ clientToken, serverValidToken, sessionRevoked }))

  function refreshOnServer(actor: string, presented: string): string {
    m.yield(`sends ${presented} to auth server`)

    if (presented !== serverValidToken) {
      sessionRevoked = true
      m.step('auth', `REUSE DETECTED (${presented} != ${serverValidToken}) → revokes session!`)
      return 'revoked'
    }

    const rotated = `rt-${++nextId}`
    serverValidToken = rotated
    m.step('auth', `rotates ${presented} → ${rotated} for ${actor}`)
    return rotated
  }

  function spawnApiCall(actor: string) {
    m.spawn(actor, () => {
      m.step('receives 401 Unauthorized')

      if (refreshInFlight) {
        m.step('joins in-flight refresh')
        m.waitUntil(() => !refreshInFlight)
        m.step(`reuses rotated token ${clientToken}`)
        return
      }

      refreshInFlight = true
      const presented = clientToken
      const fresh = refreshOnServer(actor, presented)
      clientToken = fresh
      refreshInFlight = false
      m.step(`stores ${fresh}`)
    })
  }

  spawnApiCall('reqA')
  spawnApiCall('reqB')
  m.join()

  m.assert(!sessionRevoked, 'Single-use refresh token reused; user session was revoked')
  m.assert(
    clientToken === serverValidToken,
    `Client token ${clientToken} out of sync with server ${serverValidToken}`,
  )
}
