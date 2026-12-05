import type { CheckAPI } from '../src/types.ts'

export default function outboxRelay(m: CheckAPI) {
  const queue: string[] = []
  const chargedEvents = new Set<string>()
  let charges = 0
  let outboxSent = false

  m.watch(() => ({ outboxSent, queueDepth: queue.length, charges }))

  m.spawn('relay', () => {
    m.step('reads pending outbox row order-17')
    queue.push('order-17')
    m.step('published order-17 to broker')

    m.yield()
    if (m.maybe('relay restarts before marking sent')) {
      m.step('restarts and republishes order-17')
      queue.push('order-17')
    }
    outboxSent = true
    m.step('marks outbox row sent')
  })

  function spawnConsumer(workerId: string) {
    m.spawn(workerId, () => {
      m.waitUntil(() => queue.length > 0)
      const eventId = queue.shift()!
      m.step(`claims ${eventId}`)
      m.yield()

      if (m.maybe(`${workerId} visibility timeout`)) {
        m.step('broker', `${workerId} lease expired; redelivers ${eventId}`)
        queue.push(eventId)
      }

      if (chargedEvents.has(eventId)) {
        m.step('payments', `${workerId} deduplicated ${eventId}`)
        return
      }
      chargedEvents.add(eventId)
      charges++
      m.step('payments', `${workerId} charged ${eventId} (total ${charges})`)
    })
  }

  spawnConsumer('worker1')
  spawnConsumer('worker2')
  m.join()

  m.assert(charges <= 1, `Double charge at payment sink: ${charges} charges for order-17`)
}
