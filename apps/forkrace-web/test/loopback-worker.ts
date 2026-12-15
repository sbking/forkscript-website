import type {
  WorkerPort,
  WorkerEndpointPort,
  WorkerPortEvent,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Deferred, Effect, Predicate, Schema } from "effect"

type Listener = (event: WorkerPortEvent) => void

type Channel = Parameters<WorkerPort["addEventListener"]>[0]

const Ready = Schema.TaggedStruct("Ready", {})

export class LoopbackWorker implements WorkerPort {
  posted = 0
  readonly attached = Deferred.makeUnsafe<boolean>()
  readonly ready = Deferred.makeUnsafe<boolean>()
  readonly ended = Deferred.makeUnsafe<boolean>()
  private readonly page = new Map<Channel, Set<Listener>>()
  private readonly inside = new Set<Listener>()
  private readonly options: { readonly crashOnCall?: boolean }

  constructor(options: { readonly crashOnCall?: boolean } = {}) {
    this.options = options
  }

  private deliver(type: Channel, data?: WorkerPortEvent["data"]) {
    for (const listener of this.page.get(type) ?? []) {
      listener({ type, data })
    }

    if (Predicate.isTagged(data, "Ready")) {
      Deferred.doneUnsafe(this.ready, Effect.succeed(true))
    }

    if (type === "error") {
      Deferred.doneUnsafe(this.ended, Effect.succeed(true))
    }
  }

  crash(): void {
    queueMicrotask(() => {
      this.deliver("error")
    })
  }

  readyThenCrash(): void {
    this.deliver("message", Ready.make({}))
    this.deliver("error")
  }

  readonly scope: WorkerEndpointPort = {
    postMessage: (message) => {
      const copy = structuredClone(message)
      queueMicrotask(() => {
        this.deliver("message", copy)
      })
    },
    addEventListener: (_type, listener) => {
      this.inside.add(listener)
    },
    removeEventListener: (_type, listener) => {
      this.inside.delete(listener)
    },
  }

  postMessage(message: Parameters<WorkerPort["postMessage"]>[0]): void {
    this.posted += 1

    if (this.options.crashOnCall === true && Predicate.isTagged(message, "Call")) {
      this.crash()

      return
    }

    const data = structuredClone(message)
    queueMicrotask(() => {
      for (const listener of this.inside) {
        listener({ type: "message", data })
      }
    })
  }

  terminate(): void {
    this.inside.clear()
    this.page.clear()
  }

  addEventListener(type: Channel, listener: Listener): void {
    const listeners = this.page.get(type) ?? new Set<Listener>()
    listeners.add(listener)
    this.page.set(type, listeners)

    if (type === "message") {
      Deferred.doneUnsafe(this.attached, Effect.succeed(true))
    }
  }

  removeEventListener(type: Channel, listener: Listener): void {
    this.page.get(type)?.delete(listener)
  }
}
