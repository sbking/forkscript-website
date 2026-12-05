type ImmediateTask = (...args: unknown[]) => void

type Macrotask = () => void

export type SetImmediate = (task: ImmediateTask, ...args: unknown[]) => void

export interface YieldRealm {
  setImmediate?: SetImmediate | undefined
}

interface UnrefablePort {
  readonly unref: () => void
}

const isUnrefable = (port: MessagePort): port is MessagePort & UnrefablePort => "unref" in port

const makeMacrotaskQueue = (): ((task: Macrotask) => void) => {
  const channel = new MessageChannel()
  const queued: Macrotask[] = []

  channel.port1.addEventListener("message", () => {
    queued.shift()?.()
  })
  channel.port1.start()

  if (isUnrefable(channel.port1)) {
    channel.port1.unref()
  }

  return (task) => {
    queued.push(task)
    channel.port2.postMessage(null)
  }
}

export const installBrowserYieldShim = (realm: YieldRealm = globalThis): boolean => {
  if (realm.setImmediate !== undefined) {
    return false
  }

  const enqueue = makeMacrotaskQueue()

  const setImmediate: SetImmediate = (task, ...args) => {
    enqueue(() => {
      task(...args)
    })
  }

  Object.defineProperty(realm, "setImmediate", { value: setImmediate, configurable: true, writable: true })

  return true
}
