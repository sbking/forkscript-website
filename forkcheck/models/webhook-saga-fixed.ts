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

      if (order.cancelled) {
        m.step('fulfillment', 'aborts shipment because order was cancelled')
        return
      }
      if (!seenKeys.has('ship')) {
        seenKeys.add('ship')
        order.shipments++
        m.step('warehouse', `shipped order (total ${order.shipments})`)
      } else {
        m.step('warehouse', 'deduplicated retry via idempotency key')
      }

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
    if (order.cancelled && !seenKeys.has('refund')) {
      seenKeys.add('refund')
      order.refunds++
      m.step('billing', 'issued refund after late payment webhook')
      return
    }
    fulfillOrder()
  })

  function spawnRefund(delivery: number) {
    m.spawn(`refund#${delivery}`, () => {
      m.yield(`refund.requested #${delivery} arrives`)
      order.cancelled = true

      if (order.paid && !seenKeys.has('refund')) {
        seenKeys.add('refund')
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
