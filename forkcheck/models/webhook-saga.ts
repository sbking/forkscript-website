import type { CheckAPI } from '../src/types.ts'

export default function webhookSaga(m: CheckAPI) {
  const order = {
    paid: false,
    cancelled: false,
    shipments: 0,
    refunds: 0,
  }
  const seenKeys = new Set<string>()
  let shippedAfterCancel = false

  m.watch(() => ({ ...order, shippedAfterCancel }))

  function fulfillOrder() {
    for (let attempt = 1; attempt <= 2; attempt++) {
      m.yield(`dispatching shipment (attempt ${attempt})`)

      // Bug: doesn't check cancellation or an idempotency key before shipping
      order.shipments++
      if (order.cancelled) shippedAfterCancel = true
      m.step('warehouse', `shipped order (total ${order.shipments})`)

      if (attempt === 1 && m.maybe('worker crashes before ack')) {
        m.step('fulfillment', 'crashed before ack; job will retry')
        continue
      }
      return
    }
  }

  m.spawn('payment', () => {
    m.yield('payment.captured arrives')
    order.paid = true
    fulfillOrder()
  })

  function spawnRefund(delivery: number) {
    m.spawn(`refund#${delivery}`, () => {
      m.yield(`refund.requested #${delivery} arrives`)
      order.cancelled = true

      // Bug: duplicate webhook delivery issues a second refund
      if (order.paid) {
        order.refunds++
        m.step('billing', `issued refund #${order.refunds}`)
      }
    })
  }

  spawnRefund(1)
  if (m.maybe('duplicate refund webhook')) {
    spawnRefund(2)
  }

  m.join()

  m.assert(order.refunds <= 1, `Duplicate refund issued (${order.refunds})`)
  m.assert(order.shipments <= 1, `Duplicate shipment dispatched (${order.shipments})`)
  m.assert(!shippedAfterCancel, 'Order was shipped after cancellation')
}
