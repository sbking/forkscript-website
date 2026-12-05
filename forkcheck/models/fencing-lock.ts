import type { CheckAPI } from '../src/types.ts'

export default function fencingLock(m: CheckAPI) {
  let leaseHolder: 'A' | 'B' | null = null
  let nextToken = 0
  let storageFence = 0
  const writes: number[] = []

  m.watch(() => ({ leaseHolder, storageFence, writes }))

  function writeToStorage(actor: string, token: number) {
    m.step('storage', `${actor} submits write`, { token })

    // Bug: storage ignores its fence instead of rejecting token < storageFence
    const accepted = true
    if (accepted) {
      storageFence = token
      writes.push(token)
    }

    m.assert(
      writes.every((t, i) => i === 0 || t >= writes[i - 1]),
      `Storage accepted stale token ${token} after fence ${writes[writes.length - 2]}`,
    )
  }

  m.spawn('writerA', () => {
    leaseHolder = 'A'
    const myToken = ++nextToken
    m.step(`acquires lease (token ${myToken})`)

    if (m.maybe('A pauses for GC')) {
      m.yield('pauses for GC')
    }

    writeToStorage('A', myToken)
  })

  m.spawn('lease', () => {
    m.waitUntil(() => leaseHolder === 'A')
    if (!m.maybe('lease expires')) return

    leaseHolder = null
    m.step('expires A’s lease')
    m.yield()

    leaseHolder = 'B'
    const bToken = ++nextToken
    m.step('writerB', `acquires lease (token ${bToken})`)
    writeToStorage('B', bToken)
  })
}
