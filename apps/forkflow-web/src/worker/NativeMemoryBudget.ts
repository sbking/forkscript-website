/**
 * A native-memory budget for the `?save=` preview process (`ssr-preview.worker.ts`), installed once the request is
 * read and before the guest VM runs.
 *
 * The process's V8 heap is capped by `--max-old-space-size`, but `ArrayBuffer` backing stores live outside that heap:
 * a hostile continuation could allocate them until the host's memory, not the process's heap, runs out. So every host
 * constructor, factory and copy that allocates a backing store, and that the ForkScript VM (its `bytes` and `buffer`
 * modules) can reach, is charged before it allocates:
 *
 * - `ArrayBuffer`: `new`, and the prototype's `slice`, `transfer` and `transferToFixedLength`; `SharedArrayBuffer`:
 *   `new` and the prototype's `slice`;
 * - every typed array constructor (`Int8Array` through `BigUint64Array`, `Float16Array` where there is one): `new`
 *   (with a length, or a copy of a typed array, array or iterable, at its element size; a view on an `ArrayBuffer` is
 *   free, its memory already charged), `from` and `of`; and `Uint8Array.fromBase64` and `fromHex`;
 * - every typed array's (`Buffer`'s included) copying methods: `slice`, `map`, `filter`, `toReversed`, `toSorted` and
 *   `with`;
 * - `Buffer`: `alloc`, `allocUnsafe`, `allocUnsafeSlow`, `from`, `of`, `concat` and `copyBytesFrom`, each of which
 *   (but `from` over an `ArrayBuffer`, a view) allocates a buffer of its own, unpooled: Node would otherwise cut a
 *   small one from its shared pool, and refill that pool with a whole `Buffer.poolSize` (8 KiB) slab behind the
 *   charge's back;
 * - `TextEncoder.prototype.encode`.
 *
 * What is charged is what is allocated, because the guest is asked once. A guest value that could answer differently
 * the second time (a length's `valueOf`, an options object's `maxByteLength`, an iterable, an array-like's `length`
 * and items, a string's `toString`) is read once, the charge is computed from what it answered, and the native call is
 * given those plain numbers, or a fresh buffer of exactly the charged size filled from the budget's own copy of the
 * items (`from` over an array-like fills it from each item as it reads it, in the specification's order): never the
 * guest's value again. A typed array's or buffer's own size is read through the intrinsic getters,
 * which no own property or subclass can answer for. A copy that isn't the length it was charged at (a source that
 * shrank) can't happen, and a `Buffer` this module allocates is zeroed before anything is copied into it, so it never
 * hands out uninitialized memory either.
 *
 * One definition of live native memory serves every check: `process.memoryUsage().external`, which counts each
 * backing store once (`arrayBuffers` is the part of `external` they make up, so the two are never added) along with
 * the process's other external memory. A charge passes only while both the bytes charged so far and the live total
 * stay within the budget with the new bytes added; otherwise the allocation never happens and a
 * `NativeMemoryLimitError` is thrown in its place, so the live total never crosses the budget through a charged path.
 * A copy read from a guest source item by item is admitted the same way before the first item and again after each
 * one (the live total measured again whenever guest code between two reads has been charged for something), so a
 * source that never ends, or whose getters take the headroom, is stopped before the copy could cross the budget.
 *
 * What is charged in advance is every backing store a guest can make. Memory the runtime takes for itself outside
 * `arrayBuffers` (Node's own lazily loaded modules and handles, measured in `ssr-preview.worker.ts`) has no allocator
 * to guard: it is counted in the live total, which each charge measures, and each time the VM yields a slice
 * (`setImmediate`) the live total is checked as well, which catches native memory from any path not listed above.
 *
 * A charge is an upper bound: `filter` is charged its receiver's whole size, `transfer` its new length although the old
 * buffer is freed, `encode` three bytes per UTF-16 code unit. Over-charging can only refuse early, never let more in.
 *
 * The guest can catch a thrown error, so the first breach is kept: from then on every charge, a free view's included,
 * fails at once, and the next slice yield hands the breach to `onBreach` instead of resuming the VM. The process then
 * has nothing left to do but report.
 */

/** A native allocation the budget refused: it was never made. */
export class NativeMemoryLimitError extends Error {
  override readonly name = "NativeMemoryLimitError"
  /** What the refused allocation asked for (0 when a slice check found the live total already over). */
  readonly requested: number
  /** The process's charged or live native bytes when it was refused, whichever was over. */
  readonly used: number
  readonly maxNativeBytes: number
  constructor(requested: number, used: number, maxNativeBytes: number) {
    super(
      requested > 0
        ? `The save preview asked for ${requested} more native bytes with ${used} in use; its budget is ${maxNativeBytes}`
        : `The save preview held ${used} native bytes; its budget is ${maxNativeBytes}`
    )
    this.requested = requested
    this.used = used
    this.maxNativeBytes = maxNativeBytes
  }
}

export interface NativeMemoryBudget {
  /** The first refused allocation, once there is one. */
  readonly breach: () => NativeMemoryLimitError | undefined
  /** Bytes charged so far. */
  readonly allocated: () => number
  /** Puts every patched global back: the process's own reply must not be charged. Idempotent. */
  readonly uninstall: () => void
}

/**
 * The process's live native memory, as every check of the budget measures it: `process.memoryUsage().external`, which
 * already includes every `ArrayBuffer`'s backing store (`arrayBuffers`), each counted once.
 */
export const liveNativeBytes = (): number => process.memoryUsage().external

const isObject = (value: unknown): value is object =>
  (typeof value === "object" && value !== null) || typeof value === "function"

/**
 * `ToNumber`, as a native call converts a numeric argument: an object's `valueOf` (or `toString`) runs here, once, and a
 * BigInt or a Symbol throws as it would there. The number is what the native call is given in its place, so its own
 * conversion runs no guest code and can't come out differently.
 */
const toNumber = (value: unknown): number => +(value as number)

/** What a converted index or length counts: whole, never negative (the native call refuses those), `Infinity` if huge. */
const countOf = (number: number): number => (Number.isNaN(number) ? 0 : Math.max(0, Math.trunc(number)))

/** `ToLength`: an array-like's `length`, converted once. */
const toLength = (value: unknown): number => Math.min(countOf(toNumber(value)), Number.MAX_SAFE_INTEGER)

/** A size Node accepts only as a number: anything else it refuses before allocating, so it is charged nothing. */
const sizeOf = (value: unknown): number => (typeof value === "number" ? countOf(value) : 0)

/** `start`..`end` (converted already) of a `slice` over `length` items, normalized as `slice` normalizes them. */
const sliceCount = (length: number, start: number, end: number | undefined): number => {
  const clamp = (value: number) => {
    const relative = Number.isNaN(value) ? 0 : Math.trunc(value)
    return relative < 0 ? Math.max(length + relative, 0) : Math.min(relative, length)
  }
  return Math.max(0, (end === undefined ? length : clamp(end)) - clamp(start))
}

/** How Node's argument errors describe what they were given, without asking an object anything. */
const received = (value: unknown): string => {
  if (value === undefined || value === null) return `Received ${value}`
  if (typeof value === "function") return "Received function"
  if (typeof value === "object") return Array.isArray(value) ? "Received an instance of Array" : "Received an object"
  const text = typeof value === "string" ? `'${value.length > 25 ? `${value.slice(0, 25)}...` : value}'` : String(value)
  return `Received type ${typeof value} (${text})`
}
/** Node's `ERR_INVALID_ARG_TYPE`. */
const invalidArgType = (name: string, expected: string, value: unknown) =>
  Object.assign(new TypeError(`The "${name}" argument must be ${expected}. ${received(value)}`), {
    code: "ERR_INVALID_ARG_TYPE",
  })
/** Node's `ERR_OUT_OF_RANGE`. */
const outOfRange = (name: string, range: string, value: unknown) =>
  Object.assign(new RangeError(`The value of "${name}" is out of range. It must be ${range}. ${received(value)}`), {
    code: "ERR_OUT_OF_RANGE",
  })

/** Every typed array constructor the budget charges, by its global name; those this runtime lacks are skipped. */
const TypedArrayNames = [
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
  "Float16Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
] as const

/**
 * Installs the budget on this process's globals. `onBreach` runs, at most once, at the first slice yield after a
 * breach; it is expected to report and exit.
 */
export const installNativeMemoryBudget = (
  maxNativeBytes: number,
  onBreach: (error: NativeMemoryLimitError) => void
): NativeMemoryBudget => {
  let allocated = 0
  let breach: NativeMemoryLimitError | undefined
  let installed = true
  let reported = false

  const refuse = (error: NativeMemoryLimitError): never => {
    breach ??= error
    throw breach
  }
  /** Throws, as `charge` would, unless `bytes` more fit with `live` bytes in use; charges nothing. */
  const admit = (bytes: number, live: number): void => {
    if (breach !== undefined) throw breach
    if (bytes === 0) return
    if (allocated + bytes > maxNativeBytes) refuse(new NativeMemoryLimitError(bytes, allocated, maxNativeBytes))
    if (live + bytes > maxNativeBytes) refuse(new NativeMemoryLimitError(bytes, live, maxNativeBytes))
  }
  /** Charges `bytes` before they are allocated, or throws. */
  const charge = (bytes: number): void => {
    if (!installed) return
    if (breach !== undefined) throw breach
    if (bytes === 0) return
    admit(bytes, liveNativeBytes())
    allocated += bytes
  }

  const restores: Array<() => void> = []
  /** Replaces `owner[key]`, keeping its property attributes, until `uninstall`. */
  const patch = <O extends object, K extends keyof O & string>(owner: O, key: K, replacement: O[K]) => {
    const descriptor = Object.getOwnPropertyDescriptor(owner, key)
    if (descriptor === undefined) return
    Object.defineProperty(owner, key, { ...descriptor, value: replacement })
    restores.push(() => Object.defineProperty(owner, key, descriptor))
  }
  type Method = (this: unknown, ...args: Array<unknown>) => unknown
  /** Replaces the method `owner[key]`, when there is one, with what `wrapper` makes of it, under the same name. */
  const wrap = (owner: object, key: string, wrapper: (original: Method) => Method) => {
    const original: unknown = Reflect.get(owner, key)
    if (typeof original !== "function") return
    const replacement = wrapper(original as Method)
    const named = {
      [key](this: unknown, ...args: Array<unknown>): unknown {
        return Reflect.apply(replacement, this, args)
      },
    }[key]!
    patch(owner as Record<string, unknown>, key, named)
  }
  /** Wraps the method `owner[key]` so `bytesOf(this, args)` is charged before it runs. */
  const guard = (owner: object, key: string, bytesOf: (self: unknown, args: ReadonlyArray<unknown>) => number) =>
    wrap(
      owner,
      key,
      (original) =>
        function (this: unknown, ...args: Array<unknown>) {
          charge(bytesOf(this, args))
          return Reflect.apply(original, this, args)
        }
    )
  /** Replaces `owner[key]`, when it has one, with `implementation` (charged), under the same name. */
  const replace = (owner: object, key: string, implementation: Method) => wrap(owner, key, () => implementation)

  const OriginalArrayBuffer = globalThis.ArrayBuffer
  const OriginalUint8Array = globalThis.Uint8Array
  const OriginalSharedArrayBuffer = globalThis.SharedArrayBuffer
  const arrayBufferPrototype = OriginalArrayBuffer.prototype
  const typedArrayConstructor: object = Object.getPrototypeOf(OriginalUint8Array)
  const typedArrayPrototype: object = Object.getPrototypeOf(OriginalUint8Array.prototype)
  // The intrinsics the budget copies and zeroes with, taken now: whatever later replaces them is never called.
  const setElements = OriginalUint8Array.prototype.set
  const fillElements = OriginalUint8Array.prototype.fill

  /**
   * The intrinsic getter `prototype[key]`, called on `value`: an answer no own property or subclass can give in its
   * place, or `undefined` when `value` isn't what the getter is for.
   */
  const intrinsic = <A>(prototype: object | undefined, key: PropertyKey) => {
    const get = prototype === undefined ? undefined : Object.getOwnPropertyDescriptor(prototype, key)?.get
    return (value: unknown): A | undefined => {
      if (get === undefined || !isObject(value)) return undefined
      try {
        return Reflect.apply(get, value, []) as A
      } catch {
        return undefined
      }
    }
  }
  const arrayBufferByteLengthOf = intrinsic<number>(arrayBufferPrototype, "byteLength")
  const resizableOf = intrinsic<boolean>(arrayBufferPrototype, "resizable")
  const maxByteLengthOf = intrinsic<number>(arrayBufferPrototype, "maxByteLength")
  const sharedByteLengthOf = intrinsic<number>(OriginalSharedArrayBuffer?.prototype, "byteLength")
  /** An `ArrayBuffer` or `SharedArrayBuffer`, by its own internal slots: what a view is made on. */
  const isBufferSource = (value: unknown) =>
    arrayBufferByteLengthOf(value) !== undefined || sharedByteLengthOf(value) !== undefined
  /** A typed array's kind (`"Uint8Array"`, …), or `undefined` for anything else. */
  const viewKindOf = intrinsic<string>(typedArrayPrototype, Symbol.toStringTag)
  const viewLength = intrinsic<number>(typedArrayPrototype, "length")
  const viewLengthOf = (view: unknown) => viewLength(view) ?? 0
  const viewByteLength = intrinsic<number>(typedArrayPrototype, "byteLength")
  const viewByteLengthOf = (view: unknown) => viewByteLength(view) ?? 0
  const viewByteOffset = intrinsic<number>(typedArrayPrototype, "byteOffset")
  const viewBufferOf = intrinsic<ArrayBufferLike>(typedArrayPrototype, "buffer")

  /**
   * A check of the budget repeated as guest code runs between reads (a getter, an iterator's `next`): `admit(bytes)`
   * throws unless `bytes` more still fit. The ledger is checked every time; the live total is measured again whenever
   * the ledger has moved since it was last measured, since guest code can only take headroom through a charged
   * allocation (anything else is caught at the next slice). So one that allocates, or is refused, stops the read at the
   * next item, and an item that allocates nothing costs no measurement.
   */
  const headroom = () => {
    let measuredAt = allocated
    let live = installed ? liveNativeBytes() : 0
    return (bytes: number) => {
      if (!installed) return
      if (allocated !== measuredAt) {
        measuredAt = allocated
        live = liveNativeBytes()
      }
      admit(bytes, live)
    }
  }
  /**
   * `length` items of an array-like `source`, read once each into an array of the budget's own. The copy they make,
   * `length` (read once already) at `elementSize` bytes an item, is admitted before the first item is read and again
   * after each one, before the next.
   */
  const arrayLikeItems = (source: object, length: number, elementSize: number, receiver: unknown = source) => {
    const bytes = length * elementSize
    const check = headroom()
    const items: Array<unknown> = []
    for (let index = 0; index < length; index++) {
      check(bytes)
      items.push(Reflect.get(source, index, receiver))
    }
    check(bytes)
    return items
  }
  /** `source`'s `Symbol.iterator` method, read once as `GetMethod` reads it, or `undefined` for an array-like. */
  const iteratorMethodOf = (source: unknown): ((this: unknown) => unknown) | undefined => {
    const method: unknown = Reflect.get(Object(source), Symbol.iterator, source)
    if (method === undefined || method === null) return undefined
    if (typeof method !== "function") throw new TypeError("The source's Symbol.iterator is not a function")
    return method as (this: unknown) => unknown
  }
  /**
   * Every item `method` iterates `source` to, read once into an array of the budget's own. Each is admitted at
   * `elementSize` bytes before it is kept, so a source that never ends is refused before it could be copied past the
   * budget.
   */
  const iteratedItems = (source: unknown, method: (this: unknown) => unknown, elementSize: number) => {
    const iterator: unknown = Reflect.apply(method, source, [])
    if (!isObject(iterator)) throw new TypeError("The source's iterator is not an object")
    const next: unknown = Reflect.get(iterator, "next")
    if (typeof next !== "function") throw new TypeError("The source's iterator has no next method")
    const check = headroom()
    const items: Array<unknown> = []
    for (;;) {
      const result: unknown = Reflect.apply(next, iterator, [])
      if (!isObject(result)) throw new TypeError("The source's iterator returned a result that is not an object")
      if (Reflect.get(result, "done")) return items
      check((items.length + 1) * elementSize)
      items.push(Reflect.get(result, "value"))
    }
  }
  /**
   * Every item of `source` (an iterable's, or else an array-like's), read once into an array of the budget's own, as
   * a typed array constructor reads them; what is then allocated is sized by what was read, and `source` is never
   * asked again.
   */
  const snapshot = (source: unknown, elementSize: number): Array<unknown> => {
    const method = iteratorMethodOf(source)
    if (method !== undefined) return iteratedItems(source, method, elementSize)
    const object: object = Object(source)
    return arrayLikeItems(object, toLength(Reflect.get(object, "length", source)), elementSize, source)
  }
  /** `items`, in order, written into `out`, each through `mapFn` when there is one (as `from` maps them). */
  const filled = <T extends object>(
    out: T,
    items: ReadonlyArray<unknown>,
    mapFn?: (...args: Array<unknown>) => unknown,
    thisArg?: unknown
  ): T => {
    const target = out as Record<number, unknown>
    for (let index = 0; index < items.length; index++) {
      target[index] = mapFn === undefined ? items[index] : Reflect.apply(mapFn, thisArg, [items[index], index])
    }
    return out
  }

  // `ArrayBuffer` and `SharedArrayBuffer`: a length, or a `maxByteLength` when resizable (growable), which it may grow
  // to; each converted once, and the converted numbers constructed with.
  const chargedBuffer = <C extends new (...args: Array<never>) => object>(): ProxyHandler<C> => ({
    construct(target, args, newTarget) {
      const length = toNumber(args[0])
      const options: unknown = args[1]
      const max: unknown = isObject(options) ? Reflect.get(options, "maxByteLength") : undefined
      const maxLength = max === undefined ? undefined : toNumber(max)
      charge(Math.max(countOf(length), maxLength === undefined ? 0 : countOf(maxLength)))
      return Reflect.construct(
        target,
        maxLength === undefined ? [length] : [length, { maxByteLength: maxLength }],
        newTarget
      )
    },
  })
  /**
   * A `slice(start, end)` charged its count: its arguments converted once and the numbers passed on, its receiver's
   * length (by `lengthOf`, an intrinsic) read after them, as the native method then reads it with no guest code between.
   */
  const chargedSlice =
    (lengthOf: (self: unknown) => number | undefined, elementSizeOf: (self: unknown) => number) =>
    (original: Method): Method =>
      function (this: unknown, start: unknown, end: unknown) {
        const first = toNumber(start)
        const last = end === undefined ? undefined : toNumber(end)
        const length = lengthOf(this)
        charge(length === undefined ? 0 : sliceCount(length, first, last) * elementSizeOf(this))
        return Reflect.apply(original, this, [first, last])
      }
  const oneByte = () => 1
  patch(globalThis, "ArrayBuffer", new Proxy(OriginalArrayBuffer, chargedBuffer()))
  if (OriginalSharedArrayBuffer !== undefined) {
    patch(globalThis, "SharedArrayBuffer", new Proxy(OriginalSharedArrayBuffer, chargedBuffer()))
    wrap(OriginalSharedArrayBuffer.prototype, "slice", chargedSlice(sharedByteLengthOf, oneByte))
  }
  wrap(arrayBufferPrototype, "slice", chargedSlice(arrayBufferByteLengthOf, oneByte))
  // `transfer` keeps a resizable buffer resizable, up to its `maxByteLength`; `transferToFixedLength` never does. Its
  // new length is converted once, before the buffer's own sizes are read.
  const chargedTransfer =
    (keepsResizable: boolean) =>
    (original: Method): Method =>
      function (this: unknown, newLength: unknown) {
        const length = newLength === undefined ? undefined : toNumber(newLength)
        const current = arrayBufferByteLengthOf(this)
        const max = keepsResizable && resizableOf(this) === true ? (maxByteLengthOf(this) ?? 0) : 0
        charge(current === undefined ? 0 : Math.max(length === undefined ? current : countOf(length), max))
        return Reflect.apply(original, this, length === undefined ? [] : [length])
      }
  wrap(arrayBufferPrototype, "transfer", chargedTransfer(true))
  wrap(arrayBufferPrototype, "transferToFixedLength", chargedTransfer(false))

  // Every typed array constructor, at its element size: a length, converted once; a view on a buffer (free), its
  // offset and length converted once; a typed array's copy, at its intrinsic length; or anything else's items, read
  // once into the budget's own array, which the new typed array is then filled from.
  const originalOf = new Map<unknown, unknown>()
  const elementSizes = new Map<string, number>()
  for (const name of TypedArrayNames) {
    const Original: unknown = Reflect.get(globalThis, name)
    if (typeof Original !== "function") continue
    const elementSize = Number(Reflect.get(Original, "BYTES_PER_ELEMENT"))
    elementSizes.set(name, elementSize)
    const Charged = new Proxy(Original, {
      construct(target, args, newTarget) {
        const source: unknown = args[0]
        if (!isObject(source)) {
          const length = toNumber(source)
          charge(countOf(length) * elementSize)
          return Reflect.construct(target, [length], newTarget)
        }
        if (isBufferSource(source)) {
          const offset = toNumber(args[1])
          const length = args[2] === undefined ? undefined : toNumber(args[2])
          charge(0)
          return Reflect.construct(
            target,
            length === undefined ? [source, offset] : [source, offset, length],
            newTarget
          )
        }
        if (viewKindOf(source) !== undefined) {
          const length = viewLengthOf(source)
          charge(length * elementSize)
          const out: object = Reflect.construct(target, [length], newTarget)
          Reflect.apply(setElements, out, [source])
          return out
        }
        const items = snapshot(source, elementSize)
        charge(items.length * elementSize)
        return filled(Reflect.construct(target, [items.length], newTarget) as object, items)
      },
    })
    originalOf.set(Charged, Original)
    patch(globalThis as unknown as Record<string, unknown>, name, Charged)
  }
  guard(OriginalUint8Array, "fromBase64", (_, [text]) =>
    typeof text === "string" ? Math.ceil((text.length * 3) / 4) : 0
  )
  guard(OriginalUint8Array, "fromHex", (_, [text]) => (typeof text === "string" ? Math.ceil(text.length / 2) : 0))

  // `from` and `of` are `%TypedArray%`'s, and construct through their receiver. Called on a patched constructor, that
  // would be its charged constructor again: they are charged here, once, and construct the original.
  const constructorOf = (self: unknown) => (originalOf.has(self) ? originalOf.get(self) : self)
  const elementBytes = (constructor: unknown) =>
    typeof constructor === "function" && "BYTES_PER_ELEMENT" in constructor ? Number(constructor.BYTES_PER_ELEMENT) : 1
  wrap(
    typedArrayConstructor,
    "of",
    (original) =>
      function (this: unknown, ...items: Array<unknown>) {
        const constructor = constructorOf(this)
        charge(items.length * elementBytes(constructor))
        return Reflect.apply(original, constructor, items)
      }
  )
  // `from`, in the specification's order (`TypedArrayFrom`). An iterable's items are read to the end into the budget's
  // own array, then the new typed array is allocated at their count and filled, each item mapped as it is written. An
  // array-like's `length` is read once and charged, the typed array allocated at it, and then each index in turn is
  // read, mapped and written, so a `mapFn` that changes a later item is seen when that item is read, as natively.
  replace(typedArrayConstructor, "from", function (this: unknown, source: unknown, mapFn: unknown, thisArg: unknown) {
    const constructor = constructorOf(this)
    if (typeof constructor !== "function") throw new TypeError("%TypedArray%.from needs a typed array constructor")
    if (mapFn !== undefined && typeof mapFn !== "function")
      throw new TypeError("%TypedArray%.from's mapFn is not a function")
    if (source === undefined || source === null) throw new TypeError(`Cannot convert ${source} to object`)
    const map = mapFn as ((...args: Array<unknown>) => unknown) | undefined
    const elementSize = elementBytes(constructor)
    /**
     * The new typed array, `length` charged before it is made. A subclass's constructor can return anything: `from`
     * writes only into a typed array long enough.
     */
    const allocate = (length: number): Record<number, unknown> => {
      charge(length * elementSize)
      const out: unknown = Reflect.construct(constructor, [length])
      if (viewKindOf(out) === undefined || viewLengthOf(out) < length) {
        throw new TypeError("%TypedArray%.from's constructor made no typed array long enough")
      }
      return out as Record<number, unknown>
    }
    const method = iteratorMethodOf(source)
    if (method !== undefined) {
      const items = iteratedItems(source, method, elementSize)
      return filled(allocate(items.length), items, map, thisArg)
    }
    const arrayLike: object = Object(source)
    const length = toLength(Reflect.get(arrayLike, "length"))
    const out = allocate(length)
    for (let index = 0; index < length; index++) {
      // Guest code runs between writes (a getter, `mapFn`): once the budget is breached, the copy goes no further.
      if (installed && breach !== undefined) throw breach
      const value: unknown = Reflect.get(arrayLike, index)
      out[index] = map === undefined ? value : Reflect.apply(map, thisArg, [value, index])
    }
    return out
  })

  // Every typed array's copying methods, `Buffer`'s included, are `%TypedArray%.prototype`'s. `slice` copies a range;
  // the rest a whole receiver (`filter` at most), whatever species or index they are given. Sizes are the intrinsic
  // getters', which an own `length` or `byteLength` can't stand in for.
  wrap(
    typedArrayPrototype,
    "slice",
    chargedSlice(viewLength, (self) => elementSizes.get(viewKindOf(self) ?? "") ?? 0)
  )
  for (const key of ["filter", "map", "toReversed", "toSorted", "with"]) {
    guard(typedArrayPrototype, key, (self) => viewByteLengthOf(self))
  }

  // `Buffer`'s allocators. Each is charged, then allocates a buffer of its own with `allocUnsafeSlow`, which never
  // touches Node's shared pool, and fills it as Node would have: the live total grows by the bytes charged and no more,
  // where a pooled allocation could have refilled the pool with a whole `Buffer.poolSize` slab past the budget. Every
  // buffer one of them copies into is zeroed first. `from` and `copyBytesFrom` leave what Node refuses (a bad size,
  // offset, length, encoding or item) to Node, which refuses it before it allocates; `concat` refuses for itself.
  // `Buffer.byteLength` is left alone: it measures, it doesn't allocate.
  const OriginalBuffer = globalThis.Buffer
  const originalFrom = OriginalBuffer.from
  const originalCopyBytesFrom = OriginalBuffer.copyBytesFrom
  const originalAllocUnsafeSlow = OriginalBuffer.allocUnsafeSlow as (size: unknown, alignment?: unknown) => Buffer
  /** A whole number Node accepts as an offset or length: what its `validateInteger(value, name, 0)` lets through. */
  const isIndex = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0

  /**
   * `bytes`, charged, in a new unpooled buffer. `size` and `alignment` are passed on as given, for Node to validate;
   * an aligned buffer's backing store is `size` plus its alignment (8 bytes at least), which is charged too.
   */
  const unpooled = (bytes: number, size: unknown = bytes, alignment?: unknown): Buffer => {
    charge(alignment === undefined ? bytes : bytes + Math.max(sizeOf(alignment), 8))
    return alignment === undefined ? originalAllocUnsafeSlow(size) : originalAllocUnsafeSlow(size, alignment)
  }
  /** `unpooled`, every byte zeroed by the intrinsic `fill` before anything is copied in. */
  const zeroed = (bytes: number, size: unknown = bytes): Buffer => {
    const out = unpooled(bytes, size)
    Reflect.apply(fillElements, out, [0])
    return out
  }
  /** Node's `fromString`, unpooled. */
  const fromString = (text: string, encoding: unknown): Buffer => {
    const name = typeof encoding === "string" && encoding.length > 0 ? encoding : "utf8"
    if (!OriginalBuffer.isEncoding(name)) return originalFrom(text, name as BufferEncoding)
    const bytes = OriginalBuffer.byteLength(text, name)
    const out = zeroed(bytes)
    // Base64 and hex can measure more than they decode to: Node keeps just what was written, as a view.
    const written = out.write(text, 0, bytes, name)
    return written === bytes ? out : originalFrom(out.buffer, out.byteOffset, written)
  }
  /** Node's `fromArrayLike`, unpooled: `length` (read once already) items, each read once and converted as a `Uint8Array` converts it. */
  const fromArrayLike = (source: object, length: number): Buffer => {
    const items = arrayLikeItems(source, Math.min(countOf(length), Number.MAX_SAFE_INTEGER), 1)
    return filled(zeroed(items.length), items)
  }
  /** A typed array's copy, element by element as Node's `fromArrayLike` converts them, at its intrinsic length. */
  const fromView = (view: object): Buffer => {
    const out = zeroed(viewLengthOf(view))
    Reflect.apply(setElements, out, [view])
    return out
  }
  /** Node's `Buffer.from`, in Node's order, unpooled. */
  const from = (value: unknown, encodingOrOffset: unknown, length: unknown): Buffer => {
    if (typeof value === "string") return fromString(value, encodingOrOffset)
    if (typeof value !== "object" || value === null) {
      return Reflect.apply(originalFrom, OriginalBuffer, [value, encodingOrOffset, length]) as Buffer
    }
    // Over an ArrayBuffer, a Buffer is a view on memory already charged.
    if (isBufferSource(value)) {
      charge(0)
      return Reflect.apply(originalFrom, OriginalBuffer, [value, encodingOrOffset, length]) as Buffer
    }
    const valueOf: unknown = Reflect.get(value, "valueOf")
    const primitive: unknown = valueOf ? Reflect.apply(valueOf as () => unknown, value, []) : valueOf
    if (primitive != null && primitive !== value && (typeof primitive === "string" || typeof primitive === "object")) {
      return from(primitive, encodingOrOffset, length)
    }
    // A typed array, by its brand, is copied at its intrinsic length: its own `length` (a getter is guest code, and may
    // throw or lie) is never asked.
    if (viewKindOf(value) !== undefined) return fromView(value)
    const count: unknown = Reflect.get(value, "length")
    if (count !== undefined || isBufferSource(Reflect.get(value, "buffer"))) {
      if (typeof count !== "number") return unpooled(0)
      return fromArrayLike(value, count)
    }
    if (Reflect.get(value, "type") === "Buffer") {
      const data: unknown = Reflect.get(value, "data")
      if (Array.isArray(data)) {
        const dataLength: unknown = Reflect.get(data, "length")
        return fromArrayLike(data, typeof dataLength === "number" ? dataLength : 0)
      }
    }
    const toPrimitive: unknown = Reflect.get(value, Symbol.toPrimitive)
    if (typeof toPrimitive === "function") {
      const text: unknown = Reflect.apply(toPrimitive, value, ["string"])
      if (typeof text === "string") return fromString(text, encodingOrOffset)
    }
    // Nothing Node copies from. Its refusal, for an inert stand-in: `value` isn't asked again, and can't answer
    // differently the second time.
    return Reflect.apply(originalFrom, OriginalBuffer, [Object.create(null)]) as Buffer
  }
  replace(OriginalBuffer, "from", function (this: unknown, value: unknown, encodingOrOffset: unknown, length: unknown) {
    return from(value, encodingOrOffset, length)
  })
  replace(OriginalBuffer, "alloc", function (this: unknown, size: unknown, fill: unknown, encoding: unknown) {
    const out = zeroed(sizeOf(size), size)
    return fill !== undefined && fill !== 0 && out.length > 0
      ? out.fill(fill as string, 0, out.length, encoding as BufferEncoding)
      : out
  })
  for (const key of ["allocUnsafe", "allocUnsafeSlow"]) {
    replace(OriginalBuffer, key, function (this: unknown, size: unknown, alignment: unknown) {
      return unpooled(sizeOf(size), size, alignment)
    })
  }
  replace(OriginalBuffer, "of", function (this: unknown, ...items: Array<unknown>) {
    return filled(zeroed(items.length), items)
  })
  // Node's `concat`, refusing for itself what Node refuses, in Node's order: never Node's own, which allocates (pooled)
  // before it checks its items. `list` is read once (its length, then each item, each checked as it is read), and the
  // buffer is sized and filled from the budget's own array of the items.
  replace(OriginalBuffer, "concat", function (this: unknown, list: unknown, totalLength: unknown) {
    charge(0)
    if (!Array.isArray(list)) throw invalidArgType("list", "an instance of Array", list)
    const count = toLength(Reflect.get(list, "length"))
    if (count === 0) return unpooled(0)
    if (totalLength !== undefined) {
      if (typeof totalLength !== "number") throw invalidArgType("length", "of type number", totalLength)
      if (!Number.isInteger(totalLength)) throw outOfRange("length", "an integer", totalLength)
      if (totalLength < 0 || totalLength > Number.MAX_SAFE_INTEGER) {
        throw outOfRange("length", `>= 0 && <= ${Number.MAX_SAFE_INTEGER}`, totalLength)
      }
    }
    const live = liveNativeBytes()
    const chunks: Array<Uint8Array> = []
    let sum = 0
    for (let index = 0; index < count; index++) {
      const item: unknown = Reflect.get(list, index)
      if (viewKindOf(item) !== "Uint8Array") {
        throw invalidArgType(`list[${index}]`, "an instance of Buffer or Uint8Array", item)
      }
      chunks.push(item as Uint8Array)
      // A list that never ends is refused before its copy could cross the budget.
      sum += viewByteLengthOf(item)
      if (installed && totalLength === undefined) admit(sum, live)
    }
    // Sized now, from the intrinsic lengths, once no guest code is left to run before the copy.
    let length = 0
    if (typeof totalLength === "number") length = totalLength
    else for (let index = 0; index < chunks.length; index++) length += viewByteLengthOf(chunks[index])
    const out = zeroed(length)
    let position = 0
    for (let index = 0; index < chunks.length && position < length; index++) {
      const chunk = chunks[index]
      const bytes = Math.min(viewByteLengthOf(chunk), length - position)
      if (bytes > 0) {
        const source = new OriginalUint8Array(viewBufferOf(chunk)!, viewByteOffset(chunk) ?? 0, bytes)
        Reflect.apply(setElements, out, [source, position])
      }
      position += bytes
    }
    return out
  })
  replace(OriginalBuffer, "copyBytesFrom", function (this: unknown, view: unknown, offset: unknown, length: unknown) {
    const viewLength = viewKindOf(view) === undefined ? undefined : viewLengthOf(view)
    if (
      viewLength === undefined ||
      (offset !== undefined && !isIndex(offset)) ||
      (length !== undefined && !isIndex(length))
    ) {
      // Node refuses each of these before it allocates (or answers an empty `Buffer.alloc(0)`, which is this one's).
      charge(0)
      return Reflect.apply(originalCopyBytesFrom, OriginalBuffer, [view, offset, length])
    }
    const start = typeof offset === "number" ? offset : 0
    const end = typeof length === "number" ? Math.min(start + length, viewLength) : viewLength
    if (start >= viewLength || end <= start) return unpooled(0)
    const elementSize = viewByteLengthOf(view) / viewLength
    const bytes = (end - start) * elementSize
    const out = zeroed(bytes)
    const source = new OriginalUint8Array(viewBufferOf(view)!, (viewByteOffset(view) ?? 0) + start * elementSize, bytes)
    Reflect.apply(setElements, out, [source])
    return out
  })

  // UTF-8 is at most three bytes per UTF-16 code unit. The input is converted to its string once, here: the string
  // charged for is the string encoded.
  wrap(
    globalThis.TextEncoder.prototype,
    "encode",
    (original) =>
      function (this: unknown, input: unknown) {
        const text = input === undefined ? "" : `${input as string}`
        charge(text.length * 3)
        return Reflect.apply(original, this, [text])
      }
  )

  // Each slice the VM yields: the live total, whatever allocated it; and a breach the guest caught ends the run here.
  const originalSetImmediate = globalThis.setImmediate
  const checkedSetImmediate = Object.assign(
    function setImmediate<A extends Array<unknown>>(callback: (...args: A) => void, ...args: A) {
      if (installed && breach === undefined) {
        const live = liveNativeBytes()
        if (live > maxNativeBytes) breach = new NativeMemoryLimitError(0, live, maxNativeBytes)
      }
      if (installed && breach !== undefined) {
        if (!reported) {
          reported = true
          onBreach(breach)
        }
        // The VM's slice never resumes: the process is reporting its breach and exiting.
        return originalSetImmediate(() => {})
      }
      return originalSetImmediate(callback, ...args)
    },
    { __promisify__: originalSetImmediate.__promisify__ }
  )
  patch(globalThis, "setImmediate", checkedSetImmediate as unknown as typeof globalThis.setImmediate)

  return {
    breach: () => breach,
    allocated: () => allocated,
    uninstall: () => {
      if (!installed) return
      installed = false
      for (const restore of restores.reverse()) restore()
    },
  }
}
