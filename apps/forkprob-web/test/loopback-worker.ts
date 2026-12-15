import type {
  PageWireMessage,
  WorkerWireMessage,
  WorkerEndpointPort,
  WorkerPort,
  WorkerPortEvent,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Deferred, Effect, Predicate } from "effect"

type Listener = (event: WorkerPortEvent) => void

type Channel = Parameters<WorkerPort["addEventListener"]>[0]

export class LoopbackWorker implements WorkerPort {
  readonly posted: PageWireMessage[] = []
  readonly held: WorkerWireMessage[] = []
  readonly completed = Deferred.makeUnsafe<boolean>()
  hold = false
  terminated = false
  private readonly page = new Map<Channel, Set<Listener>>()
  private readonly inside = new Set<Listener>()

  listeners() {
    let total = this.inside.size

    for (const listeners of this.page.values()) {
      total += listeners.size
    }

    return total
  }

  private deliver(data: WorkerWireMessage) {
    for (const listener of this.page.get("message") ?? []) {
      listener({ type: "message", data })
    }
  }

  readonly scope: WorkerEndpointPort = {
    postMessage: (message) => {
      const data = structuredClone(message)

      if (this.hold) {
        this.held.push(data)

        if (Predicate.isTagged(data, "Success")) {
          Deferred.doneUnsafe(this.completed, Effect.succeed(true))
        }

        return
      }

      queueMicrotask(() => {
        this.deliver(data)
      })
    },
    addEventListener: (_type, listener) => {
      this.inside.add(listener)
    },
    removeEventListener: (_type, listener) => {
      this.inside.delete(listener)
    },
  }

  postMessage(message: PageWireMessage) {
    const data = structuredClone(message)
    this.posted.push(data)
    queueMicrotask(() => {
      for (const listener of this.inside) {
        listener({ type: "message", data })
      }
    })
  }

  addEventListener(type: Channel, listener: Listener) {
    const listeners = this.page.get(type) ?? new Set<Listener>()
    listeners.add(listener)
    this.page.set(type, listeners)
  }

  removeEventListener(type: Channel, listener: Listener) {
    this.page.get(type)?.delete(listener)
  }

  terminate() {
    this.terminated = true
  }

  flushReversed() {
    this.hold = false

    for (const message of this.held.splice(0).toReversed()) {
      this.deliver(message)
    }
  }
}
