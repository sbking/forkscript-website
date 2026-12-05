/**
 * @effect-diagnostics asyncFunction:off globalDate:off
 * Freezes the VM's intrinsics before a story runs a line, so a story can't keep state in them.
 *
 * The prover resumes each choice from a fresh copy of its passage (see `story.handler.guest.ts`), and a copy carries
 * the story's own variables. It can't carry a write to a VM intrinsic such as `Math.flag = true`: every copy in a VM
 * shares that VM's intrinsics, so one branch's write would steer its siblings, and an ending only a fresh start
 * reaches could be reported unreachable. Frozen, they hold no such state. The VM runs in strict mode, so a story that
 * tries such a write gets a `TypeError` on the line that tried it, on every branch and in every session alike.
 *
 * This VM has no `globalThis`, so the walk starts from what a story can name or make: every global ForkScript binds
 * (`globals.ts` in ForkScript's runtime: the constructors and namespaces, `crypto`, `Fx`, `URL`, `Buffer` where
 * the host has one, the coercions and codecs, every Error type), the modules `require` hands out (each one object per
 * VM, so as shared as a global), the host functions the program was given (`exchange`, `cancelled`), and one of each
 * value the language makes with syntax (`{}`, `[]`, functions, generators, iterators...), whose prototypes reach the
 * intrinsics even when a story declares a function of the same name as one. From there it follows every own property
 * (getters and setters included) and every prototype, and freezes each object it meets. `Fx`, `Math`, `Date` and
 * `crypto` are frozen too, so the unit and the handler install their watches (`Fx.shared`, `watchHostInputs`)
 * before calling this.
 *
 * Fails closed: a story that shadows a name this walk needs (`Set`, `Map`) stops the walk, and the story with it.
 */
function hardenIntrinsics(): number {
  const ObjectCtor = ({}).constructor as ObjectConstructor
  const freeze = ObjectCtor.freeze
  const isFrozen = ObjectCtor.isFrozen
  const names = ObjectCtor.getOwnPropertyNames
  const symbols = ObjectCtor.getOwnPropertySymbols
  const describe = ObjectCtor.getOwnPropertyDescriptor
  const protoOf = ObjectCtor.getPrototypeOf
  const seen = new Set<unknown>()
  // A Map used as a stack, not an array: this VM's `Array.prototype.push` reads a native prototype's accessors (such
  // as `FxOp.prototype.name`) and throws when handed one.
  const stack = new Map<number, object>()
  let depth = 0
  const push = (value: unknown): void => {
    if ((typeof value === "object" && value !== null) || typeof value === "function") stack.set(depth++, value)
  }
  const sample = (make: () => unknown): void => {
    try {
      push(make())
    } catch {
      // A form this VM doesn't support has no intrinsics to freeze.
    }
  }
  sample(() => ({}))
  sample(() => [])
  sample(() => ObjectCtor(""))
  sample(() => ObjectCtor(0))
  sample(() => ObjectCtor(true))
  sample(() => ObjectCtor(0n))
  sample(() => function() {})
  sample(() => () => 0)
  sample(() => function*() {})
  sample(() => (function*() {})())
  sample(() => async function() {})
  sample(() => async function*() {})
  sample(() => (async function*() {})())
  sample(() => [][Symbol.iterator]())
  sample(() => ""[Symbol.iterator]())
  sample(() => "a".matchAll(/a/g))
  sample(() => new Map().entries())
  sample(() => new Set().values())
  sample(() => ([].values() as unknown as { map(f: (x: never) => unknown): unknown }).map((x) => x))
  sample(() => /a/)
  sample(() => Promise.resolve())
  sample(() => new Uint8Array(0))
  sample(() => new ArrayBuffer(0))
  sample(() => new TextEncoder())
  sample(() => new TextDecoder())
  sample(() => new Error("sample"))
  sample(() => new WeakMap())
  sample(() => new WeakSet())
  sample(() => new Date(0))
  sample(() => new URL("https://forkstory.invalid/"))
  sample(() => new URLSearchParams(""))
  sample(() => new Headers())
  sample(() => ObjectCtor(Symbol("sample")))
  sample(() => Fx.op("sample"))
  const roots: ReadonlyArray<unknown> = [
    Object,
    Function,
    Array,
    String,
    Number,
    Boolean,
    Symbol,
    BigInt,
    Math,
    JSON,
    Date,
    RegExp,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Promise,
    Error,
    TypeError,
    RangeError,
    SyntaxError,
    ReferenceError,
    EvalError,
    URIError,
    AggregateError,
    ArrayBuffer,
    Uint8Array,
    Iterator,
    console,
    Fx,
    Continuation,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    encodeURIComponent,
    decodeURIComponent,
    encodeURI,
    decodeURI,
    structuredClone,
    TextEncoder,
    TextDecoder,
    crypto,
    URL,
    URLSearchParams,
    Headers,
    atob,
    btoa,
    require,
    // Built on the host's Buffer, so bound only where the host has one (Node, not a browser's worker).
    typeof Buffer === "undefined" ? undefined : Buffer,
    // The host functions this program was given, which a story's continuation can name as well as the handler can.
    typeof exchange === "undefined" ? undefined : exchange,
    typeof cancelled === "undefined" ? undefined : cancelled
  ]
  for (const root of roots) push(root)
  // `require` hands out one object per module and VM: `url`, `util` and `buffer` are objects of their own, made on
  // first use and shared from then on, as a global is. (Other modules are globals, or aren't there.)
  sample(() => require("url"))
  sample(() => require("util"))
  sample(() => require("buffer"))
  let frozen = 0
  while (depth > 0) {
    depth -= 1
    const value = stack.get(depth)!
    stack.delete(depth)
    if (seen.has(value)) continue
    seen.add(value)
    const keys: Array<string | symbol> = [...names(value), ...symbols(value)]
    for (const key of keys) {
      // Some native accessors throw when read off their own prototype; their getter and setter are still followed.
      try {
        const field = describe(value, key)
        if (field === undefined) continue
        if ("value" in field) push(field.value)
        else {
          push(field.get)
          push(field.set)
        }
      } catch {
        // Nothing more to follow from this property.
      }
    }
    push(protoOf(value))
    if (!isFrozen(value)) {
      freeze(value)
      frozen += 1
    }
  }
  return frozen
}

/**
 * Watches the VM's host inputs from here on: the clock (`Date.now`, and the `Date` constructor itself as a date's
 * `constructor` hands it out) and randomness (`Math.random`, `crypto.randomUUID`, `crypto.getRandomValues`). Each
 * becomes a getter that hands out the same value and remembers it was read, as `Fx.shared` is watched: a story
 * that holds one may call it later, on any branch. Returns whether anything has read one since.
 *
 * A story that reads one can't be proved: a walk and a fresh start (a reader's session, a witness replay) read
 * different values, so an ending the walk missed may still be reached. `new Date()` and `Date()` read the clock
 * without a property a guest could watch, so a story never names the VM's `Date`: its `Date` is `watchedDate()`'s,
 * and the real one is reached only through these watches.
 */
function watchHostInputs(): () => boolean {
  const ObjectCtor = ({}).constructor as ObjectConstructor
  let read = false
  const watch = (owner: object, key: string): void => {
    const original: unknown = (owner as Record<string, unknown>)[key]
    ObjectCtor.defineProperty(owner, key, {
      configurable: true,
      enumerable: false,
      get() {
        read = true
        return original
      }
    })
  }
  watch(Math, "random")
  watch(Date, "now")
  watch(Date.prototype, "constructor")
  watch(crypto, "randomUUID")
  watch(crypto, "getRandomValues")
  return () => read
}

/**
 * The `Date` a story names in place of the VM's own: a frozen class whose `new Date()` with no arguments, and whose
 * `Date.now`, read the clock through the watched `Date.now` (see `watchHostInputs`), so whichever VM runs the story
 * notes it, while `new Date(...)` with arguments, `Date.UTC` and `Date.parse` read none. Every date it makes is the
 * VM's own.
 *
 * A class, because only a class can be constructed in this VM (it has no `new.target` and no `Reflect.construct`),
 * and a class can't be called: `Date()` without `new` is a `TypeError` on its line, in every branch and every session
 * alike, so it can't make a walk and a fresh start differ. So is `Date.prototype`, a frozen object of its own:
 * `x instanceof Date` is `false` for every date, wherever it runs. Call it once a VM watches its host inputs: it
 * reaches the real `Date` by its name, here, outside the story's scope.
 */
function watchedDate(): DateConstructor {
  const ObjectCtor = ({}).constructor as ObjectConstructor
  class WatchedDate {
    constructor(...parts: Array<number | string | Date>) {
      if (parts.length === 0) {
        // Read through the watch, so the VM running this notes the clock, then made by the VM's own `Date`.
        const now = Date.now
        return new Date(now())
      }
      return new (Date as unknown as new(...parts: Array<number | string | Date>) => Date)(...parts)
    }
    static get now(): () => number {
      return Date.now
    }
  }
  const watched = WatchedDate as unknown as Record<string, unknown>
  ObjectCtor.defineProperty(watched, "name", { value: "Date" })
  ObjectCtor.defineProperty(watched, "UTC", { value: Date.UTC })
  ObjectCtor.defineProperty(watched, "parse", { value: Date.parse })
  // Nothing of its own a story could write to and a sibling branch read.
  ObjectCtor.freeze(ObjectCtor.getOwnPropertyDescriptor(watched, "now")!.get)
  ObjectCtor.freeze(WatchedDate.prototype)
  ObjectCtor.freeze(watched)
  return WatchedDate as unknown as DateConstructor
}

declare const Fx: FxGlobal
/** The VM's other namespaces and helpers, frozen with the rest. */
declare const Continuation: object
/** ES2025's `Iterator`, which the host's TypeScript lib may not declare. */
declare const Iterator: object
/** Host functions of the handler's programs (`story.handler.guest.ts`); the story's unit has neither. */
declare const exchange: object | undefined
declare const cancelled: object | undefined

import type { FxGlobal } from "@forkscript-website/forkscript-runtime"

/** The entry functions, by the names the programs in the bundle call them (the host never imports them). */
export interface HardenEntries {
  readonly hardenIntrinsics: typeof hardenIntrinsics
  readonly watchHostInputs: typeof watchHostInputs
  readonly watchedDate: typeof watchedDate
}
