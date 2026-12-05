import type { CheckAPI } from '../src/types.ts'

export default function cacheStampede(m: CheckAPI) {
  type Entry = { value: string; version: number }
  const store = {
    db: { value: 'v1', version: 1 } as Entry,
    cache: null as Entry | null,
    minCacheVersion: 0,
  }

  m.watch(() => ({
    dbVersion: store.db.version,
    cacheVersion: store.cache?.version ?? null,
  }))

  m.spawn('reader', () => {
    if (store.cache) return
    m.step('cache miss → queries DB')

    // Reader loads v1 from DB and holds it on its stack across `m.yield()`
    const loaded = { ...store.db }
    m.yield(`loaded ${loaded.value} from DB`)

    if (loaded.version < store.minCacheVersion) {
      m.step('cache', `rejects stale ${loaded.value} (min v${store.minCacheVersion})`)
      return
    }
    store.cache = loaded
    m.step('cache', `populated with ${loaded.value}`)
  })

  m.spawn('writer', () => {
    m.yield()
    store.db = { value: 'v2', version: 2 }
    m.step('updated DB to v2')

    m.yield()
    store.cache = null
    store.minCacheVersion = Math.max(store.minCacheVersion, store.db.version)
    m.step('cache', 'invalidated by writer')
  })

  m.join()

  m.assert(
    store.cache === null || store.cache.version === store.db.version,
    `Cache poisoned: serves stale ${store.cache?.value} while DB is at ${store.db.value}`,
  )
}
