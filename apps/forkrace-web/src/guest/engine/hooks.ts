import type { Recorder } from "./types.ts"

let awaitHookKey = "__forkraceConsume"

export function __forkraceSetHookKey(key: string): void {
  awaitHookKey = key
}

export function attachAwaitHook(target: object, fn: () => void): void {
  Object.defineProperty(target, awaitHookKey, {
    enumerable: false,
    configurable: false,
    value: fn,
  })
}

/**
 * Wraps a call's object result with per-field getters that record the call's response on first observation.
 */
export function observed<T extends object>(rec: Recorder, lane: number, call: number, value: T): T {
  const source = value as unknown as Readonly<Record<string, unknown>>
  const result: Record<string, unknown> = {}
  for (const key of Object.keys(source)) {
    const held = source[key]
    Object.defineProperty(result, key, {
      enumerable: true,
      configurable: true,
      get: () => {
        rec.consume(lane, call)
        return held
      },
      set: (next: unknown) => {
        Object.defineProperty(result, key, { value: next, writable: true, enumerable: true, configurable: true })
      },
    })
  }
  attachAwaitHook(result, () => rec.consume(lane, call))
  return result as unknown as T
}

/**
 * Wraps a promise's `.then`, `.catch`, and `.finally` so any callback sees the call's response recorded before
 * running, without adding an extra microtask or extra VM branches.
 */
export function trackedPromise<T>(rec: Recorder, lane: number, call: number, base: Promise<T>): Promise<T> {
  const origThen = base.then.bind(base)
  const origFinally = base.finally.bind(base)
  Object.defineProperty(base, "then", {
    enumerable: false,
    configurable: true,
    value: (onFulfilled?: ((value: T) => unknown) | null, onRejected?: ((reason: unknown) => unknown) | null) =>
      origThen(
        typeof onFulfilled === "function"
          ? (value: T) => {
              rec.consume(lane, call)
              return onFulfilled(value)
            }
          : (value: T) => {
              rec.consume(lane, call)
              return value
            },
        onRejected,
      ),
  })
  Object.defineProperty(base, "catch", {
    enumerable: false,
    configurable: true,
    value: (onRejected?: ((reason: unknown) => unknown) | null) =>
      origThen((value: T) => {
        rec.consume(lane, call)
        return value
      }, onRejected),
  })
  Object.defineProperty(base, "finally", {
    enumerable: false,
    configurable: true,
    value: (onFinally?: (() => unknown) | null) =>
      origFinally(() => {
        rec.consume(lane, call)
        return typeof onFinally === "function" ? onFinally() : undefined
      }),
  })
  return base
}

/** Invokes own data-descriptor consume hook on `target` if present, without ever triggering user getters. */
function runConsumeHook(target: unknown): boolean {
  if (typeof target !== "object" || target === null) return false
  const desc = Object.getOwnPropertyDescriptor(target, awaitHookKey)
  if (desc !== undefined && "value" in desc && typeof desc.value === "function") {
    ;(desc.value as () => void)()
    return true
  }
  return false
}

/** Called immediately after any instrumented `await` resumes; inspects own data descriptors only so user getters never fire. */
export function __forkraceAwait<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    if (!runConsumeHook(value) && Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const elDesc = Object.getOwnPropertyDescriptor(value, i)
        if (elDesc === undefined || !("value" in elDesc)) continue
        const item: unknown = elDesc.value
        if (typeof item === "object" && item !== null && !runConsumeHook(item)) {
          const stDesc = Object.getOwnPropertyDescriptor(item, "status")
          const valDesc = Object.getOwnPropertyDescriptor(item, "value")
          if (
            stDesc !== undefined &&
            "value" in stDesc &&
            stDesc.value === "fulfilled" &&
            valDesc !== undefined &&
            "value" in valDesc
          ) {
            runConsumeHook(valDesc.value)
          }
        }
      }
    }
  }
  return value
}

/** Safely binds a call-site line hook when `recv` carries the context's own `__at` helper, or returns `recv` untouched. */
export function __forkraceAt(recv: unknown, line: number): unknown {
  if (recv !== null && recv !== undefined && (typeof recv === "object" || typeof recv === "function")) {
    const desc = Object.getOwnPropertyDescriptor(recv, "__at")
    if (desc !== undefined && "value" in desc && typeof desc.value === "function") {
      return (desc.value as (l: number) => unknown).call(recv, line)
    }
  }
  return recv
}

/** Wraps Promise combinators (`all`, `allSettled`, `race`, `any`) so chained callbacks observe responses first. */
function hookPromiseCombinators(): void {
  const names = ["all", "allSettled", "race", "any"] as const
  for (let idx = 0; idx < names.length; idx++) {
    const name = names[idx]!
    const orig = (Promise as unknown as Record<string, unknown>)[name]
    if (typeof orig !== "function") continue
    const origFn = orig as (this: unknown, iterable: unknown) => Promise<unknown>
    Object.defineProperty(Promise, name, {
      enumerable: false,
      configurable: true,
      writable: true,
      value: function (this: unknown, iterable: unknown) {
        const p = origFn.call(this, iterable)
        const origThen = p.then.bind(p)
        Object.defineProperty(p, "then", {
          enumerable: false,
          configurable: true,
          value: (onFulfilled?: ((v: unknown) => unknown) | null, onRejected?: ((e: unknown) => unknown) | null) =>
            origThen(
              typeof onFulfilled === "function"
                ? (v: unknown) => {
                    __forkraceAwait(v)
                    return onFulfilled(v)
                  }
                : (v: unknown) => {
                    __forkraceAwait(v)
                    return v
                  },
              onRejected,
            ),
        })
        Object.defineProperty(p, "catch", {
          enumerable: false,
          configurable: true,
          value: (onRejected?: ((e: unknown) => unknown) | null) =>
            origThen((v: unknown) => {
              __forkraceAwait(v)
              return v
            }, onRejected),
        })
        Object.defineProperty(p, "finally", {
          enumerable: false,
          configurable: true,
          value: (onFinally?: (() => unknown) | null) =>
            origThen(
              (v: unknown) => {
                __forkraceAwait(v)
                return typeof onFinally === "function" ? Promise.resolve(onFinally()).then(() => v) : v
              },
              (e: unknown) =>
                typeof onFinally === "function"
                  ? Promise.resolve(onFinally()).then(() => {
                      throw e
                    })
                  : Promise.reject(e),
            ),
        })
        return p
      },
    })
  }
}
hookPromiseCombinators()

/** Wraps the iterable of a `for await (... of iterable)` loop so each yielded value consumes its response before the loop body runs. */
export function __forkraceForAwait(src: unknown): unknown {
  if (src === null || src === undefined) return src
  const obj = src as Record<PropertyKey, unknown>
  const hasAsync = typeof obj[Symbol.asyncIterator] === "function"
  const hasSync = typeof obj[Symbol.iterator] === "function"
  if (!hasAsync && !hasSync) return src
  return {
    [Symbol.asyncIterator]() {
      if (hasAsync) {
        const asyncIt = (
          obj[Symbol.asyncIterator] as () => {
            next(): Promise<{ value: unknown; done?: boolean }>
            return?: (v?: unknown) => Promise<{ value: unknown; done?: boolean }>
          }
        )()
        return {
          next() {
            return Promise.resolve(asyncIt.next()).then((step) => {
              if (step !== null && typeof step === "object" && !step.done) __forkraceAwait(step.value)
              return step
            })
          },
          return(value?: unknown) {
            return typeof asyncIt.return === "function"
              ? asyncIt.return(value)
              : Promise.resolve({ value, done: true })
          },
        }
      }
      const syncIt = (
        obj[Symbol.iterator] as () => {
          next(): { value: unknown; done?: boolean }
          return?: (v?: unknown) => { value: unknown; done?: boolean }
        }
      )()
      return {
        next() {
          const step = syncIt.next()
          return Promise.resolve(step.value).then((value) => {
            if (!step.done) __forkraceAwait(value)
            return { value, done: Boolean(step.done) }
          })
        },
        return(value?: unknown) {
          if (typeof syncIt.return === "function") {
            const step = syncIt.return(value)
            if (step !== null && typeof step === "object") {
              return Promise.resolve(step.value).then((resolved) => ({ value: resolved, done: Boolean(step.done) }))
            }
          }
          return Promise.resolve({ value, done: true })
        },
      }
    },
  }
}

/**
 * A call's result, delivered by a promise that settles in a microtask of its own, never in the synchronous run that
 * started the call.
 */
export function settling<T>(rec: Recorder, lane: number, call: number, value: T): Promise<T> {
  return trackedPromise(
    rec,
    lane,
    call,
    Promise.resolve().then(() => {
      rec.settle(call)
      return value
    }),
  )
}
