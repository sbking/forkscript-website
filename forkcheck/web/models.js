// Generated from forkcheck/models/*.ts. Regenerate with python3 web/sync-models.py.

export const MODELS = [
  {
    "id": "fencing-lock",
    "name": "Fencing Lock",
    "blurb": "A lease holder pauses for GC while its lease expires and another writer takes over. Does storage reject the stale token?",
    "variants": {
      "buggy": {
        "file": "models/fencing-lock.ts",
        "summary": "Storage accepts any token without checking its fence.",
        "source": "import type { CheckAPI } from '../src/types.ts'\n\nexport default function fencingLock(m: CheckAPI) {\n  let leaseHolder: 'A' | 'B' | null = null\n  let nextToken = 0\n  let storageFence = 0\n  const writes: number[] = []\n\n  m.watch(() => ({ leaseHolder, storageFence, writes }))\n\n  function writeToStorage(actor: string, token: number) {\n    m.step('storage', `${actor} submits write`, { token })\n\n    // Bug: storage ignores its fence instead of rejecting token < storageFence\n    const accepted = true\n    if (accepted) {\n      storageFence = token\n      writes.push(token)\n    }\n\n    m.assert(\n      writes.every((t, i) => i === 0 || t >= writes[i - 1]),\n      `Storage accepted stale token ${token} after fence ${writes[writes.length - 2]}`,\n    )\n  }\n\n  m.spawn('writerA', () => {\n    leaseHolder = 'A'\n    const myToken = ++nextToken\n    m.step(`acquires lease (token ${myToken})`)\n\n    if (m.maybe('A pauses for GC')) {\n      m.yield('pauses for GC')\n    }\n\n    writeToStorage('A', myToken)\n  })\n\n  m.spawn('lease', () => {\n    m.waitUntil(() => leaseHolder === 'A')\n    if (!m.maybe('lease expires')) return\n\n    leaseHolder = null\n    m.step('expires A’s lease')\n    m.yield()\n\n    leaseHolder = 'B'\n    const bToken = ++nextToken\n    m.step('writerB', `acquires lease (token ${bToken})`)\n    writeToStorage('B', bToken)\n  })\n}\n"
      },
      "fixed": {
        "file": "models/fencing-lock-fixed.ts",
        "summary": "Storage rejects any token older than its highest accepted fence.",
        "source": "import type { CheckAPI } from '../src/types.ts'\n\nexport default function fencingLock(m: CheckAPI) {\n  let leaseHolder: 'A' | 'B' | null = null\n  let nextToken = 0\n  let storageFence = 0\n  const writes: number[] = []\n\n  m.watch(() => ({ leaseHolder, storageFence, writes }))\n\n  function writeToStorage(actor: string, token: number) {\n    m.step('storage', `${actor} submits write`, { token })\n\n    const accepted = token >= storageFence\n    if (accepted) {\n      storageFence = token\n      writes.push(token)\n    }\n\n    m.assert(\n      writes.every((t, i) => i === 0 || t >= writes[i - 1]),\n      `Storage accepted stale token ${token} after fence ${writes[writes.length - 2]}`,\n    )\n  }\n\n  m.spawn('writerA', () => {\n    leaseHolder = 'A'\n    const myToken = ++nextToken\n    m.step(`acquires lease (token ${myToken})`)\n\n    if (m.maybe('A pauses for GC')) {\n      m.yield('pauses for GC')\n    }\n\n    writeToStorage('A', myToken)\n  })\n\n  m.spawn('lease', () => {\n    m.waitUntil(() => leaseHolder === 'A')\n    if (!m.maybe('lease expires')) return\n\n    leaseHolder = null\n    m.step('expires A’s lease')\n    m.yield()\n\n    leaseHolder = 'B'\n    const bToken = ++nextToken\n    m.step('writerB', `acquires lease (token ${bToken})`)\n    writeToStorage('B', bToken)\n  })\n}\n"
      }
    }
  },
  {
    "id": "token-refresh",
    "name": "Token Refresh Stampede",
    "blurb": "Two concurrent API calls hit 401 on a single-use OAuth refresh token server. Reusing a rotated token revokes the session.",
    "variants": {
      "buggy": {
        "file": "models/token-refresh.ts",
        "summary": "Both requests independently send the same refresh token.",
        "source": "import type { CheckAPI } from '../src/types.ts'\n\nexport default function tokenRefresh(m: CheckAPI) {\n  // OAuth server uses single-use refresh tokens: reusing an old token revokes the session.\n  let serverValidToken = 'rt-1'\n  let sessionRevoked = false\n  let nextId = 1\n\n  let clientToken = 'rt-1'\n  let refreshInFlight = false\n\n  m.watch(() => ({ clientToken, serverValidToken, sessionRevoked }))\n\n  function refreshOnServer(actor: string, presented: string): string {\n    m.yield(`sends ${presented} to auth server`)\n\n    if (presented !== serverValidToken) {\n      sessionRevoked = true\n      m.step('auth', `REUSE DETECTED (${presented} != ${serverValidToken}) → revokes session!`)\n      return 'revoked'\n    }\n\n    const rotated = `rt-${++nextId}`\n    serverValidToken = rotated\n    m.step('auth', `rotates ${presented} → ${rotated} for ${actor}`)\n    return rotated\n  }\n\n  function spawnApiCall(actor: string) {\n    m.spawn(actor, () => {\n      m.step('receives 401 Unauthorized')\n\n      // Bug: each caller refreshes independently instead of waiting for an in-flight refresh\n      const presented = clientToken\n      const fresh = refreshOnServer(actor, presented)\n      clientToken = fresh\n      m.step(`stores ${fresh}`)\n    })\n  }\n\n  spawnApiCall('reqA')\n  spawnApiCall('reqB')\n  m.join()\n\n  m.assert(!sessionRevoked, 'Single-use refresh token reused; user session was revoked')\n  m.assert(\n    clientToken === serverValidToken,\n    `Client token ${clientToken} out of sync with server ${serverValidToken}`,\n  )\n}\n"
      },
      "fixed": {
        "file": "models/token-refresh-fixed.ts",
        "summary": "Concurrent callers join the single in-flight refresh.",
        "source": "import type { CheckAPI } from '../src/types.ts'\n\nexport default function tokenRefresh(m: CheckAPI) {\n  // OAuth server uses single-use refresh tokens: reusing an old token revokes the session.\n  let serverValidToken = 'rt-1'\n  let sessionRevoked = false\n  let nextId = 1\n\n  let clientToken = 'rt-1'\n  let refreshInFlight = false\n\n  m.watch(() => ({ clientToken, serverValidToken, sessionRevoked }))\n\n  function refreshOnServer(actor: string, presented: string): string {\n    m.yield(`sends ${presented} to auth server`)\n\n    if (presented !== serverValidToken) {\n      sessionRevoked = true\n      m.step('auth', `REUSE DETECTED (${presented} != ${serverValidToken}) → revokes session!`)\n      return 'revoked'\n    }\n\n    const rotated = `rt-${++nextId}`\n    serverValidToken = rotated\n    m.step('auth', `rotates ${presented} → ${rotated} for ${actor}`)\n    return rotated\n  }\n\n  function spawnApiCall(actor: string) {\n    m.spawn(actor, () => {\n      m.step('receives 401 Unauthorized')\n\n      if (refreshInFlight) {\n        m.step('joins in-flight refresh')\n        m.waitUntil(() => !refreshInFlight)\n        m.step(`reuses rotated token ${clientToken}`)\n        return\n      }\n\n      refreshInFlight = true\n      const presented = clientToken\n      const fresh = refreshOnServer(actor, presented)\n      clientToken = fresh\n      refreshInFlight = false\n      m.step(`stores ${fresh}`)\n    })\n  }\n\n  spawnApiCall('reqA')\n  spawnApiCall('reqB')\n  m.join()\n\n  m.assert(!sessionRevoked, 'Single-use refresh token reused; user session was revoked')\n  m.assert(\n    clientToken === serverValidToken,\n    `Client token ${clientToken} out of sync with server ${serverValidToken}`,\n  )\n}\n"
      }
    }
  },
  {
    "id": "optimistic-ui",
    "name": "Optimistic UI Race",
    "blurb": "A user types \"fork\" then \"forkscript\". Variable network latency lets the older response arrive after the newer one.",
    "variants": {
      "buggy": {
        "file": "models/optimistic-ui.ts",
        "summary": "Every response overwrites the displayed results unconditionally.",
        "source": "import type { CheckAPI } from '../src/types.ts'\n\nexport default function optimisticUi(m: CheckAPI) {\n  let inputQuery = ''\n  let displayedFor = ''\n  let latestRequestId = 0\n\n  m.watch(() => ({ inputQuery, displayedFor }))\n\n  function startSearch(actor: string, query: string) {\n    inputQuery = query\n    const requestId = ++latestRequestId\n    m.step('user', `types \"${query}\"`)\n\n    m.spawn(actor, () => {\n      m.yield(`fetch(\"${query}\") in flight`)\n      if (m.maybe(`\"${query}\" delayed on network`)) {\n        m.yield(`\"${query}\" delayed`)\n      }\n\n      // Bug: overwrites UI even if a newer request has already started\n      displayedFor = query\n      m.step('ui', `renders results for \"${query}\"`, { requestId })\n    })\n  }\n\n  startSearch('req1', 'fork')\n  startSearch('req2', 'forkscript')\n\n  m.join()\n\n  m.assert(\n    displayedFor === inputQuery,\n    `Stale UI: showing \"${displayedFor}\" results for input \"${inputQuery}\"`,\n  )\n}\n"
      },
      "fixed": {
        "file": "models/optimistic-ui-fixed.ts",
        "summary": "Responses check that their requestId is still the latest.",
        "source": "import type { CheckAPI } from '../src/types.ts'\n\nexport default function optimisticUi(m: CheckAPI) {\n  let inputQuery = ''\n  let displayedFor = ''\n  let latestRequestId = 0\n\n  m.watch(() => ({ inputQuery, displayedFor }))\n\n  function startSearch(actor: string, query: string) {\n    inputQuery = query\n    const requestId = ++latestRequestId\n    m.step('user', `types \"${query}\"`)\n\n    m.spawn(actor, () => {\n      m.yield(`fetch(\"${query}\") in flight`)\n      if (m.maybe(`\"${query}\" delayed on network`)) {\n        m.yield(`\"${query}\" delayed`)\n      }\n\n      if (requestId !== latestRequestId) {\n        m.step('ui', `ignores stale response for \"${query}\"`, { requestId })\n        return\n      }\n      displayedFor = query\n      m.step('ui', `renders results for \"${query}\"`, { requestId })\n    })\n  }\n\n  startSearch('req1', 'fork')\n  startSearch('req2', 'forkscript')\n\n  m.join()\n\n  m.assert(\n    displayedFor === inputQuery,\n    `Stale UI: showing \"${displayedFor}\" results for input \"${inputQuery}\"`,\n  )\n}\n"
      }
    }
  },
  {
    "id": "cache-stampede",
    "name": "Cache Invalidation Race",
    "blurb": "A reader loads v1 from the DB and yields; a writer updates the DB to v2 and invalidates the cache before the reader populates it.",
    "variants": {
      "buggy": {
        "file": "models/cache-stampede.ts",
        "summary": "Reader writes stale v1 into the cache after invalidation.",
        "source": "import type { CheckAPI } from '../src/types.ts'\n\nexport default function cacheStampede(m: CheckAPI) {\n  type Entry = { value: string; version: number }\n  const store = {\n    db: { value: 'v1', version: 1 } as Entry,\n    cache: null as Entry | null,\n    minCacheVersion: 0,\n  }\n\n  m.watch(() => ({\n    dbVersion: store.db.version,\n    cacheVersion: store.cache?.version ?? null,\n  }))\n\n  m.spawn('reader', () => {\n    if (store.cache) return\n    m.step('cache miss → queries DB')\n\n    // Reader loads v1 from DB and holds it on its stack across `m.yield()`\n    const loaded = { ...store.db }\n    m.yield(`loaded ${loaded.value} from DB`)\n\n    // Bug: populates cache unconditionally after writer already invalidated it!\n    store.cache = loaded\n    m.step('cache', `populated with ${loaded.value}`)\n  })\n\n  m.spawn('writer', () => {\n    m.yield()\n    store.db = { value: 'v2', version: 2 }\n    m.step('updated DB to v2')\n\n    m.yield()\n    store.cache = null\n    store.minCacheVersion = Math.max(store.minCacheVersion, store.db.version)\n    m.step('cache', 'invalidated by writer')\n  })\n\n  m.join()\n\n  m.assert(\n    store.cache === null || store.cache.version === store.db.version,\n    `Cache poisoned: serves stale ${store.cache?.value} while DB is at ${store.db.value}`,\n  )\n}\n"
      },
      "fixed": {
        "file": "models/cache-stampede-fixed.ts",
        "summary": "Cache rejects writes older than the invalidation watermark.",
        "source": "import type { CheckAPI } from '../src/types.ts'\n\nexport default function cacheStampede(m: CheckAPI) {\n  type Entry = { value: string; version: number }\n  const store = {\n    db: { value: 'v1', version: 1 } as Entry,\n    cache: null as Entry | null,\n    minCacheVersion: 0,\n  }\n\n  m.watch(() => ({\n    dbVersion: store.db.version,\n    cacheVersion: store.cache?.version ?? null,\n  }))\n\n  m.spawn('reader', () => {\n    if (store.cache) return\n    m.step('cache miss → queries DB')\n\n    // Reader loads v1 from DB and holds it on its stack across `m.yield()`\n    const loaded = { ...store.db }\n    m.yield(`loaded ${loaded.value} from DB`)\n\n    if (loaded.version < store.minCacheVersion) {\n      m.step('cache', `rejects stale ${loaded.value} (min v${store.minCacheVersion})`)\n      return\n    }\n    store.cache = loaded\n    m.step('cache', `populated with ${loaded.value}`)\n  })\n\n  m.spawn('writer', () => {\n    m.yield()\n    store.db = { value: 'v2', version: 2 }\n    m.step('updated DB to v2')\n\n    m.yield()\n    store.cache = null\n    store.minCacheVersion = Math.max(store.minCacheVersion, store.db.version)\n    m.step('cache', 'invalidated by writer')\n  })\n\n  m.join()\n\n  m.assert(\n    store.cache === null || store.cache.version === store.db.version,\n    `Cache poisoned: serves stale ${store.cache?.value} while DB is at ${store.db.value}`,\n  )\n}\n"
      }
    }
  },
  {
    "id": "webhook-saga",
    "name": "Webhook Saga",
    "blurb": "At-least-once payment and refund webhooks race a fulfillment worker that can crash before acknowledging a shipment.",
    "variants": {
      "buggy": {
        "file": "models/webhook-saga.ts",
        "summary": "Handlers ship after cancel and issue duplicate refunds/shipments.",
        "source": "import type { CheckAPI } from '../src/types.ts'\n\nexport default function webhookSaga(m: CheckAPI) {\n  const order = {\n    paid: false,\n    cancelled: false,\n    shipments: 0,\n    refunds: 0,\n  }\n  const seenKeys = new Set<string>()\n  let shippedAfterCancel = false\n\n  m.watch(() => ({ ...order, shippedAfterCancel }))\n\n  function fulfillOrder() {\n    for (let attempt = 1; attempt <= 2; attempt++) {\n      m.yield(`dispatching shipment (attempt ${attempt})`)\n\n      // Bug: doesn't check cancellation or an idempotency key before shipping\n      order.shipments++\n      if (order.cancelled) shippedAfterCancel = true\n      m.step('warehouse', `shipped order (total ${order.shipments})`)\n\n      if (attempt === 1 && m.maybe('worker crashes before ack')) {\n        m.step('fulfillment', 'crashed before ack; job will retry')\n        continue\n      }\n      return\n    }\n  }\n\n  m.spawn('payment', () => {\n    m.yield('payment.captured arrives')\n    order.paid = true\n    fulfillOrder()\n  })\n\n  function spawnRefund(delivery: number) {\n    m.spawn(`refund#${delivery}`, () => {\n      m.yield(`refund.requested #${delivery} arrives`)\n      order.cancelled = true\n\n      // Bug: duplicate webhook delivery issues a second refund\n      if (order.paid) {\n        order.refunds++\n        m.step('billing', `issued refund #${order.refunds}`)\n      }\n    })\n  }\n\n  spawnRefund(1)\n  if (m.maybe('duplicate refund webhook')) {\n    spawnRefund(2)\n  }\n\n  m.join()\n\n  m.assert(order.refunds <= 1, `Duplicate refund issued (${order.refunds})`)\n  m.assert(order.shipments <= 1, `Duplicate shipment dispatched (${order.shipments})`)\n  m.assert(!shippedAfterCancel, 'Order was shipped after cancellation')\n}\n"
      },
      "fixed": {
        "file": "models/webhook-saga-fixed.ts",
        "summary": "Idempotency keys and cancellation checks guard every side effect.",
        "source": "import type { CheckAPI } from '../src/types.ts'\n\nexport default function webhookSaga(m: CheckAPI) {\n  const order = {\n    paid: false,\n    cancelled: false,\n    shipments: 0,\n    refunds: 0,\n  }\n  const seenKeys = new Set<string>()\n  let shippedAfterCancel = false\n\n  m.watch(() => ({ ...order, shippedAfterCancel }))\n\n  function fulfillOrder() {\n    for (let attempt = 1; attempt <= 2; attempt++) {\n      m.yield(`dispatching shipment (attempt ${attempt})`)\n\n      if (order.cancelled) {\n        m.step('fulfillment', 'aborts shipment because order was cancelled')\n        return\n      }\n      if (!seenKeys.has('ship')) {\n        seenKeys.add('ship')\n        order.shipments++\n        m.step('warehouse', `shipped order (total ${order.shipments})`)\n      } else {\n        m.step('warehouse', 'deduplicated retry via idempotency key')\n      }\n\n      if (attempt === 1 && m.maybe('worker crashes before ack')) {\n        m.step('fulfillment', 'crashed before ack; job will retry')\n        continue\n      }\n      return\n    }\n  }\n\n  m.spawn('payment', () => {\n    m.yield('payment.captured arrives')\n    order.paid = true\n    if (order.cancelled && !seenKeys.has('refund')) {\n      seenKeys.add('refund')\n      order.refunds++\n      m.step('billing', 'issued refund after late payment webhook')\n      return\n    }\n    fulfillOrder()\n  })\n\n  function spawnRefund(delivery: number) {\n    m.spawn(`refund#${delivery}`, () => {\n      m.yield(`refund.requested #${delivery} arrives`)\n      order.cancelled = true\n\n      if (order.paid && !seenKeys.has('refund')) {\n        seenKeys.add('refund')\n        order.refunds++\n        m.step('billing', `issued refund #${order.refunds}`)\n      }\n    })\n  }\n\n  spawnRefund(1)\n  if (m.maybe('duplicate refund webhook')) {\n    spawnRefund(2)\n  }\n\n  m.join()\n\n  m.assert(order.refunds <= 1, `Duplicate refund issued (${order.refunds})`)\n  m.assert(order.shipments <= 1, `Duplicate shipment dispatched (${order.shipments})`)\n  m.assert(!shippedAfterCancel, 'Order was shipped after cancellation')\n}\n"
      }
    }
  },
  {
    "id": "outbox-relay",
    "name": "Transactional Outbox",
    "blurb": "An outbox relay can restart before marking sent, and consumer visibility timeouts can redeliver the same order event.",
    "variants": {
      "buggy": {
        "file": "models/outbox-relay.ts",
        "summary": "Payment sink charges every delivery without deduplicating.",
        "source": "import type { CheckAPI } from '../src/types.ts'\n\nexport default function outboxRelay(m: CheckAPI) {\n  const queue: string[] = []\n  const chargedEvents = new Set<string>()\n  let charges = 0\n  let outboxSent = false\n\n  m.watch(() => ({ outboxSent, queueDepth: queue.length, charges }))\n\n  m.spawn('relay', () => {\n    m.step('reads pending outbox row order-17')\n    queue.push('order-17')\n    m.step('published order-17 to broker')\n\n    m.yield()\n    if (m.maybe('relay restarts before marking sent')) {\n      m.step('restarts and republishes order-17')\n      queue.push('order-17')\n    }\n    outboxSent = true\n    m.step('marks outbox row sent')\n  })\n\n  function spawnConsumer(workerId: string) {\n    m.spawn(workerId, () => {\n      m.waitUntil(() => queue.length > 0)\n      const eventId = queue.shift()!\n      m.step(`claims ${eventId}`)\n      m.yield()\n\n      if (m.maybe(`${workerId} visibility timeout`)) {\n        m.step('broker', `${workerId} lease expired; redelivers ${eventId}`)\n        queue.push(eventId)\n      }\n\n      // Bug: payment sink charges every delivery without checking eventId\n      charges++\n      m.step('payments', `${workerId} charged ${eventId} (total ${charges})`)\n    })\n  }\n\n  spawnConsumer('worker1')\n  spawnConsumer('worker2')\n  m.join()\n\n  m.assert(charges <= 1, `Double charge at payment sink: ${charges} charges for order-17`)\n}\n"
      },
      "fixed": {
        "file": "models/outbox-relay-fixed.ts",
        "summary": "Payment sink deduplicates charges atomically by eventId.",
        "source": "import type { CheckAPI } from '../src/types.ts'\n\nexport default function outboxRelay(m: CheckAPI) {\n  const queue: string[] = []\n  const chargedEvents = new Set<string>()\n  let charges = 0\n  let outboxSent = false\n\n  m.watch(() => ({ outboxSent, queueDepth: queue.length, charges }))\n\n  m.spawn('relay', () => {\n    m.step('reads pending outbox row order-17')\n    queue.push('order-17')\n    m.step('published order-17 to broker')\n\n    m.yield()\n    if (m.maybe('relay restarts before marking sent')) {\n      m.step('restarts and republishes order-17')\n      queue.push('order-17')\n    }\n    outboxSent = true\n    m.step('marks outbox row sent')\n  })\n\n  function spawnConsumer(workerId: string) {\n    m.spawn(workerId, () => {\n      m.waitUntil(() => queue.length > 0)\n      const eventId = queue.shift()!\n      m.step(`claims ${eventId}`)\n      m.yield()\n\n      if (m.maybe(`${workerId} visibility timeout`)) {\n        m.step('broker', `${workerId} lease expired; redelivers ${eventId}`)\n        queue.push(eventId)\n      }\n\n      if (chargedEvents.has(eventId)) {\n        m.step('payments', `${workerId} deduplicated ${eventId}`)\n        return\n      }\n      chargedEvents.add(eventId)\n      charges++\n      m.step('payments', `${workerId} charged ${eventId} (total ${charges})`)\n    })\n  }\n\n  spawnConsumer('worker1')\n  spawnConsumer('worker2')\n  m.join()\n\n  m.assert(charges <= 1, `Double charge at payment sink: ${charges} charges for order-17`)\n}\n"
      }
    }
  },
  {
    "id": "child-cancel",
    "name": "Child Task Cancellation",
    "blurb": "A parent cancels a running worker and spawns a replacement scope while the old worker’s completion is still in flight.",
    "variants": {
      "buggy": {
        "file": "models/child-cancel.ts",
        "summary": "Stale child completion reactivates or overwrites the parent scope.",
        "source": "import type { CheckAPI } from '../src/types.ts'\n\nexport default function childCancel(m: CheckAPI) {\n  let scopeState: 'active' | 'cancelled' = 'active'\n  let generation = 1\n  let committedGeneration: number | null = null\n\n  m.watch(() => ({ scopeState, generation, committedGeneration }))\n\n  function spawnChild(name: string, myGen: number) {\n    m.spawn(name, () => {\n      m.step(`started in gen ${myGen}`)\n      m.yield(`computing result for gen ${myGen}`)\n\n      // Bug: child commits even if parent already cancelled or moved to a new generation\n      committedGeneration = myGen\n      scopeState = 'active'\n      m.step(`committed result for gen ${myGen}`)\n    })\n  }\n\n  spawnChild('workerA', 1)\n\n  m.spawn('parent', () => {\n    m.yield()\n    if (!m.maybe('parent cancels scope')) return\n\n    scopeState = 'cancelled'\n    generation++\n    m.step(`cancelled scope (now gen ${generation})`)\n\n    if (m.maybe('parent spawns replacement scope')) {\n      m.yield()\n      scopeState = 'active'\n      generation++\n      m.step(`spawned replacement scope gen ${generation}`)\n      spawnChild('workerB', generation)\n    }\n  })\n\n  m.join()\n\n  m.assert(\n    !(scopeState === 'active' && generation % 2 === 0),\n    'Stale child completion reactivated a cancelled scope',\n  )\n  m.assert(\n    committedGeneration === null || committedGeneration === generation,\n    `Stale child from gen ${committedGeneration} overwrote gen ${generation}`,\n  )\n}\n"
      },
      "fixed": {
        "file": "models/child-cancel-fixed.ts",
        "summary": "Completions verify both active phase and generation match.",
        "source": "import type { CheckAPI } from '../src/types.ts'\n\nexport default function childCancel(m: CheckAPI) {\n  let scopeState: 'active' | 'cancelled' = 'active'\n  let generation = 1\n  let committedGeneration: number | null = null\n\n  m.watch(() => ({ scopeState, generation, committedGeneration }))\n\n  function spawnChild(name: string, myGen: number) {\n    m.spawn(name, () => {\n      m.step(`started in gen ${myGen}`)\n      m.yield(`computing result for gen ${myGen}`)\n\n      if (scopeState !== 'active' || myGen !== generation) {\n        m.step(`drops stale completion from gen ${myGen}`)\n        return\n      }\n      committedGeneration = myGen\n      m.step(`committed result for gen ${myGen}`)\n    })\n  }\n\n  spawnChild('workerA', 1)\n\n  m.spawn('parent', () => {\n    m.yield()\n    if (!m.maybe('parent cancels scope')) return\n\n    scopeState = 'cancelled'\n    generation++\n    committedGeneration = null\n    m.step(`cancelled scope (now gen ${generation})`)\n\n    if (m.maybe('parent spawns replacement scope')) {\n      m.yield()\n      scopeState = 'active'\n      generation++\n      m.step(`spawned replacement scope gen ${generation}`)\n      spawnChild('workerB', generation)\n    }\n  })\n\n  m.join()\n\n  m.assert(\n    !(scopeState === 'active' && generation % 2 === 0),\n    'Stale child completion reactivated a cancelled scope',\n  )\n  m.assert(\n    committedGeneration === null || committedGeneration === generation,\n    `Stale child from gen ${committedGeneration} overwrote gen ${generation}`,\n  )\n}\n"
      }
    }
  },
  {
    "id": "bank-transfer",
    "name": "Async Bank Transfer",
    "blurb": "Real async/await read-modify-write race: transfer() reads checking, awaits, and writes back while deposit() adds +20.",
    "variants": {
      "buggy": {
        "file": "models/bank-transfer.ts",
        "summary": "transfer() and deposit() interleave across await.",
        "source": "import type { CheckAPI } from '../src/types.ts'\n\nexport default function bankTransfer(m: CheckAPI) {\n  m.exploreAsync(\n    async () => {\n      const accounts = { checking: 100, savings: 0 }\n\n      async function transfer() {\n        const before = accounts.checking\n        await Promise.resolve()\n        accounts.checking = before - 30\n        accounts.savings += 30\n      }\n\n      async function deposit() {\n        await Promise.resolve()\n        accounts.checking += 20\n      }\n\n      // Bug: transfer and deposit interleave across `await`\n      await Promise.all([transfer(), deposit()])\n      return accounts\n    },\n    accounts => {\n      const total = accounts.checking + accounts.savings\n      return total === 120\n        ? null\n        : `Lost deposit: total balance is ${total} (expected 120)`\n    },\n  )\n}\n"
      },
      "fixed": {
        "file": "models/bank-transfer-fixed.ts",
        "summary": "Operations serialize through a promise chain.",
        "source": "import type { CheckAPI } from '../src/types.ts'\n\nexport default function bankTransfer(m: CheckAPI) {\n  m.exploreAsync(\n    async () => {\n      const accounts = { checking: 100, savings: 0 }\n\n      let lock = Promise.resolve()\n      function serialize(work: () => Promise<void>) {\n        lock = lock.then(work)\n        return lock\n      }\n\n      async function transfer() {\n        const before = accounts.checking\n        await Promise.resolve()\n        accounts.checking = before - 30\n        accounts.savings += 30\n      }\n\n      async function deposit() {\n        await Promise.resolve()\n        accounts.checking += 20\n      }\n\n      await Promise.all([serialize(transfer), serialize(deposit)])\n      return accounts\n    },\n    accounts => {\n      const total = accounts.checking + accounts.savings\n      return total === 120\n        ? null\n        : `Lost deposit: total balance is ${total} (expected 120)`\n    },\n  )\n}\n"
      }
    }
  }
]
