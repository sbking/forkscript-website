import { Function as Fn, Predicate } from "effect"

import {
  asBuffer,
  constructView,
  countOf,
  filled,
  intrinsic,
  invalidArgType,
  isIndex,
  isList,
  isMethod,
  isSource,
  iteratorMethodOf,
  nativeMethod,
  nativePrototype,
  outOfRange,
  sizeOf,
  sourceOf,
  toLength,
  toNumber,
  typedArrayConstructor,
  typedArrayNames,
  writeItem,
} from "./native-values.ts"
import type { NativeArgument, NativeHost, NativeMethod, NativeSource } from "./native-values.ts"

const { types } = process.getBuiltinModule("node:util")

const toText: (input: NativeArgument) => string = String

export class NativeMemoryLimitError extends Error {
  override readonly name = "NativeMemoryLimitError"

  readonly requested: number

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
  readonly breach: () => NativeMemoryLimitError | undefined

  readonly allocated: () => number

  readonly uninstall: () => void
}

export const liveNativeBytes = (): number => process.memoryUsage().external

const sliceCount = (length: number, start: number, end: number | undefined): number => {
  const clamp = (value: number) => {
    const relative = Number.isNaN(value) ? 0 : Math.trunc(value)

    return relative < 0 ? Math.max(length + relative, 0) : Math.min(relative, length)
  }

  return Math.max(0, (end === undefined ? length : clamp(end)) - clamp(start))
}

const elementBytes = (constructor: NativeArgument) =>
  isMethod(constructor) &&
  Predicate.hasProperty(constructor, "BYTES_PER_ELEMENT") &&
  Predicate.isNumber(constructor.BYTES_PER_ELEMENT)
    ? constructor.BYTES_PER_ELEMENT
    : 1

const oneByte = () => 1

const iteratedItems = (
  source: NativeArgument,
  method: NativeMethod,
  elementSize: number,
  check: (bytes: number) => void
) => {
  const iterator = method.call(source)

  if (!isSource(iterator)) {
    throw new TypeError("The source's iterator is not an object")
  }

  const { next } = iterator

  if (!isMethod(next)) {
    throw new TypeError("The source's iterator has no next method")
  }

  const items: NativeArgument[] = []

  for (;;) {
    const result = next.call(iterator)

    if (!isSource(result)) {
      throw new TypeError("The source's iterator returned a result that is not an object")
    }

    if (Predicate.isTruthy(result.done)) {
      return items
    }

    check((items.length + 1) * elementSize)
    items.push(result.value)
  }
}

const viewPrototype = nativePrototype(Uint8Array.prototype)

const viewKindOf = intrinsic(viewPrototype, Symbol.toStringTag, Predicate.isString)

const viewLength = intrinsic(viewPrototype, "length", Predicate.isNumber)

const viewLengthOf = (view: NativeArgument) => viewLength(view) ?? 0

const viewByteLength = intrinsic(viewPrototype, "byteLength", Predicate.isNumber)

const viewByteLengthOf = (view: NativeArgument) => viewByteLength(view) ?? 0

const viewByteOffset = intrinsic(viewPrototype, "byteOffset", Predicate.isNumber)

const viewBufferOf = intrinsic(viewPrototype, "buffer", types.isAnyArrayBuffer)

const backingStore = (view: NodeJS.TypedArray) => {
  const store = viewBufferOf(view)

  if (store === undefined) {
    throw new TypeError("Expected a typed array backing store")
  }

  return store
}

const setElements = nativeMethod(viewPrototype, "set")

const fillElements = nativeMethod(viewPrototype, "fill")

const arrayBufferByteLengthOf = intrinsic(ArrayBuffer.prototype, "byteLength", Predicate.isNumber)

const resizableOf = intrinsic(ArrayBuffer.prototype, "resizable", Predicate.isBoolean)

const maxByteLengthOf = intrinsic(ArrayBuffer.prototype, "maxByteLength", Predicate.isNumber)

const sharedByteLengthOf = intrinsic(globalThis.SharedArrayBuffer?.prototype, "byteLength", Predicate.isNumber)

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

  const admit = (bytes: number, live: number): void => {
    if (breach !== undefined) {
      throw breach
    }

    if (bytes === 0) {
      return
    }

    if (allocated + bytes > maxNativeBytes) {
      refuse(new NativeMemoryLimitError(bytes, allocated, maxNativeBytes))
    }

    if (live + bytes > maxNativeBytes) {
      refuse(new NativeMemoryLimitError(bytes, live, maxNativeBytes))
    }
  }

  const charge = (bytes: number): void => {
    if (!installed) {
      return
    }

    if (breach !== undefined) {
      throw breach
    }

    if (bytes === 0) {
      return
    }

    admit(bytes, liveNativeBytes())
    allocated += bytes
  }

  const restores: (() => void)[] = []

  const patch = (owner: NativeHost, key: string, replacement: PropertyDescriptor) => {
    const descriptor = Object.getOwnPropertyDescriptor(owner, key)

    if (descriptor === undefined) {
      return
    }

    Object.defineProperty(owner, key, { ...descriptor, ...replacement })
    restores.push(() => {
      Object.defineProperty(owner, key, descriptor)
    })
  }

  const wrap = (owner: NativeHost, key: string, wrapper: (original: NativeMethod) => NativeMethod) => {
    const original: unknown = Object.getOwnPropertyDescriptor(owner, key)?.value

    if (!isMethod(original)) {
      return
    }

    const replacement = wrapper(original)

    const named = new Proxy(original, {
      apply(_target, self: NativeArgument, args: NativeArgument[]) {
        return replacement.apply(self, args)
      },
    })

    patch(owner, key, { value: named })
  }

  const guard = (
    owner: NativeHost,
    key: string,
    bytesOf: (self: NativeArgument, args: readonly NativeArgument[]) => number
  ) => {
    wrap(
      owner,
      key,
      (original) =>
        function guardAllocation(this: NativeArgument, ...args: NativeArgument[]) {
          charge(bytesOf(this, args))

          return original.apply(this, args)
        }
    )
  }

  const replace = (owner: NativeHost, key: string, implementation: NativeMethod) => {
    wrap(owner, key, () => implementation)
  }

  const OriginalArrayBuffer = globalThis.ArrayBuffer
  const OriginalUint8Array = globalThis.Uint8Array
  const OriginalSharedArrayBuffer = globalThis.SharedArrayBuffer
  const arrayBufferPrototype = OriginalArrayBuffer.prototype
  const typedArrayBase = nativePrototype(OriginalUint8Array)

  const headroom = () => {
    let measuredAt = allocated
    let live = installed ? liveNativeBytes() : 0

    return (bytes: number) => {
      if (!installed) {
        return
      }

      if (allocated !== measuredAt) {
        measuredAt = allocated
        live = liveNativeBytes()
      }

      admit(bytes, live)
    }
  }

  const arrayLikeItems = (source: NativeSource, length: number, elementSize: number) => {
    const bytes = length * elementSize
    const check = headroom()
    const items: NativeArgument[] = []

    for (let index = 0; index < length; index += 1) {
      check(bytes)
      items.push(source[index])
    }

    check(bytes)

    return items
  }

  const snapshot = (source: NativeSource, elementSize: number) => {
    const method = iteratorMethodOf(source)

    return method === undefined
      ? arrayLikeItems(source, toLength(source.length), elementSize)
      : iteratedItems(source, method, elementSize, headroom())
  }

  const chargedBuffer: ProxyHandler<ArrayBufferConstructor | SharedArrayBufferConstructor> = {
    construct(target, args: NativeArgument[], newTarget) {
      const length = toNumber(args[0])
      const [, options] = args
      const max = isSource(options) ? options.maxByteLength : undefined
      const maxLength = max === undefined ? undefined : toNumber(max)
      charge(Math.max(countOf(length), maxLength === undefined ? 0 : countOf(maxLength)))

      const buffer: unknown = Reflect.construct(
        target,
        maxLength === undefined ? [length] : [length, { maxByteLength: maxLength }],
        newTarget
      )

      if (!types.isAnyArrayBuffer(buffer)) {
        throw new TypeError("Expected a native array buffer")
      }

      return buffer
    },
  }

  const chargedSlice =
    (lengthOf: (self: NativeArgument) => number | undefined, elementSizeOf: (self: NativeArgument) => number) =>
    (original: NativeMethod): NativeMethod =>
      function slice(this: NativeArgument, start: NativeArgument, end: NativeArgument) {
        const first = toNumber(start)
        const last = end === undefined ? undefined : toNumber(end)
        const length = lengthOf(this)
        charge(length === undefined ? 0 : sliceCount(length, first, last) * elementSizeOf(this))

        return original.call(this, first, last)
      }

  patch(globalThis, "ArrayBuffer", { value: new Proxy(OriginalArrayBuffer, chargedBuffer) })

  if (OriginalSharedArrayBuffer !== undefined) {
    patch(globalThis, "SharedArrayBuffer", { value: new Proxy(OriginalSharedArrayBuffer, chargedBuffer) })
    wrap(OriginalSharedArrayBuffer.prototype, "slice", chargedSlice(sharedByteLengthOf, oneByte))
  }

  wrap(arrayBufferPrototype, "slice", chargedSlice(arrayBufferByteLengthOf, oneByte))

  const chargedTransfer =
    (keepsResizable: boolean) =>
    (original: NativeMethod): NativeMethod =>
      function transfer(this: NativeArgument, newLength: NativeArgument) {
        const length = newLength === undefined ? undefined : toNumber(newLength)
        const current = arrayBufferByteLengthOf(this)
        const max = keepsResizable && resizableOf(this) === true ? (maxByteLengthOf(this) ?? 0) : 0
        const requested = length === undefined ? (current ?? 0) : countOf(length)
        charge(current === undefined ? 0 : Math.max(requested, max))

        return original.apply(this, length === undefined ? [] : [length])
      }

  wrap(arrayBufferPrototype, "transfer", chargedTransfer(true))
  wrap(arrayBufferPrototype, "transferToFixedLength", chargedTransfer(false))

  const originalOf = new Map<NativeArgument, NativeArgument>()
  const elementSizes = new Map<string, number>()

  for (const name of typedArrayNames) {
    const Original = typedArrayConstructor(name)

    if (Original === undefined) {
      continue
    }

    const elementSize = Original.BYTES_PER_ELEMENT
    elementSizes.set(name, elementSize)

    const Charged = new Proxy(Original, {
      construct(target, args: NativeArgument[], newTarget) {
        if (!isMethod(newTarget)) {
          throw new TypeError("Expected a typed array constructor")
        }

        const [source] = args

        if (!isSource(source)) {
          const length = toNumber(source)
          charge(countOf(length) * elementSize)

          return constructView(target, [length], newTarget)
        }

        if (types.isAnyArrayBuffer(source)) {
          const offset = toNumber(args[1])
          const length = args[2] === undefined ? undefined : toNumber(args[2])
          charge(0)

          return constructView(target, length === undefined ? [source, offset] : [source, offset, length], newTarget)
        }

        if (types.isTypedArray(source)) {
          const length = viewLengthOf(source)
          charge(length * elementSize)
          const out = constructView(target, [length], newTarget)
          setElements.call(out, source)

          return out
        }

        const items = snapshot(source, elementSize)
        charge(items.length * elementSize)

        return filled(constructView(target, [items.length], newTarget), items)
      },
    })

    originalOf.set(Charged, Original)
    patch(globalThis, name, { value: Charged })
  }

  guard(OriginalUint8Array, "fromBase64", (_, [text]) =>
    Predicate.isString(text) ? Math.ceil((text.length * 3) / 4) : 0
  )
  guard(OriginalUint8Array, "fromHex", (_, [text]) => (Predicate.isString(text) ? Math.ceil(text.length / 2) : 0))

  const constructorOf = (self: NativeArgument) => originalOf.get(self) ?? self

  wrap(
    typedArrayBase,
    "of",
    (original) =>
      function of(this: NativeArgument, ...items: NativeArgument[]) {
        const constructor = constructorOf(this)
        charge(items.length * elementBytes(constructor))

        return original.apply(constructor, items)
      }
  )

  replace(
    typedArrayBase,
    "from",
    function fromItems(this: NativeArgument, source: NativeArgument, mapFn: NativeArgument, thisArg: NativeArgument) {
      const constructor = constructorOf(this)

      if (!isMethod(constructor)) {
        throw new TypeError("%TypedArray%.from needs a typed array constructor")
      }

      if (mapFn !== undefined && !isMethod(mapFn)) {
        throw new TypeError("%TypedArray%.from's mapFn is not a function")
      }

      if (source === undefined || source === null) {
        throw new TypeError(`Cannot convert ${source} to object`)
      }

      const elementSize = elementBytes(constructor)

      const allocate = (length: number) => {
        charge(length * elementSize)
        const out = constructView(constructor, [length])

        if (viewLengthOf(out) < length) {
          throw new TypeError("%TypedArray%.from's constructor made no typed array long enough")
        }

        return out
      }

      const arrayLike = sourceOf(source)
      const method = iteratorMethodOf(arrayLike)

      if (method !== undefined) {
        const items = iteratedItems(source, method, elementSize, headroom())

        return filled(allocate(items.length), items, mapFn, thisArg)
      }

      const length = toLength(arrayLike.length)
      const out = allocate(length)

      for (let index = 0; index < length; index += 1) {
        if (installed && breach !== undefined) {
          throw breach
        }

        const value = arrayLike[index]
        writeItem(out, index, mapFn === undefined ? value : mapFn.call(thisArg, value, index))
      }

      return out
    }
  )

  wrap(
    viewPrototype,
    "slice",
    chargedSlice(viewLength, (self) => elementSizes.get(viewKindOf(self) ?? "") ?? 0)
  )

  for (const key of ["filter", "map", "toReversed", "toSorted", "with"]) {
    guard(viewPrototype, key, (self) => viewByteLengthOf(self))
  }

  const OriginalBuffer = globalThis.Buffer
  const originalFrom = nativeMethod(OriginalBuffer, "from").bind(OriginalBuffer)
  const originalCopyBytesFrom = nativeMethod(OriginalBuffer, "copyBytesFrom").bind(OriginalBuffer)
  const originalAllocUnsafeSlow = nativeMethod(OriginalBuffer, "allocUnsafeSlow").bind(OriginalBuffer)

  const unpooled = (bytes: number, size: NativeArgument = bytes, alignment?: NativeArgument): Buffer => {
    charge(alignment === undefined ? bytes : bytes + Math.max(sizeOf(alignment), 8))

    return asBuffer(alignment === undefined ? originalAllocUnsafeSlow(size) : originalAllocUnsafeSlow(size, alignment))
  }

  const zeroed = (bytes: number, size: NativeArgument = bytes) => {
    const out = unpooled(bytes, size)
    fillElements.call(out, 0)

    return out
  }

  const fromString = (text: string, encoding: NativeArgument) => {
    const name = Predicate.isString(encoding) && encoding.length > 0 ? encoding : "utf-8"

    if (!OriginalBuffer.isEncoding(name)) {
      return asBuffer(originalFrom(text, name))
    }

    const bytes = OriginalBuffer.byteLength(text, name)
    const out = zeroed(bytes)
    const written = out.write(text, 0, bytes, name)

    return written === bytes ? out : asBuffer(originalFrom(out.buffer, out.byteOffset, written))
  }

  const fromArrayLike = (source: NativeSource, length: number) => {
    const items = arrayLikeItems(source, Math.min(countOf(length), Number.MAX_SAFE_INTEGER), 1)

    return filled(zeroed(items.length), items)
  }

  const from = (value: NativeArgument, encodingOrOffset: NativeArgument, length: NativeArgument): Buffer => {
    if (Predicate.isString(value)) {
      return fromString(value, encodingOrOffset)
    }

    if (!isSource(value) || isMethod(value)) {
      return asBuffer(originalFrom(value, encodingOrOffset, length))
    }

    if (types.isAnyArrayBuffer(value)) {
      charge(0)

      return asBuffer(originalFrom(value, encodingOrOffset, length))
    }

    const { valueOf } = value

    if (isMethod(valueOf)) {
      const primitive = valueOf.call(value)

      if (primitive !== value && (Predicate.isString(primitive) || isSource(primitive))) {
        return from(primitive, encodingOrOffset, length)
      }
    }

    if (types.isTypedArray(value)) {
      const out = zeroed(viewLengthOf(value))
      setElements.call(out, value)

      return out
    }

    const { length: count } = value

    if (count !== undefined || types.isAnyArrayBuffer(value.buffer)) {
      return Predicate.isNumber(count) ? fromArrayLike(value, count) : unpooled(0)
    }

    if (value.type === "Buffer") {
      const { data } = value

      if (isSource(data) && Array.isArray(data)) {
        return fromArrayLike(data, sizeOf(data.length))
      }
    }

    const toPrimitive = value[Symbol.toPrimitive]

    if (isMethod(toPrimitive)) {
      const text = toPrimitive.call(value, "string")

      if (Predicate.isString(text)) {
        return fromString(text, encodingOrOffset)
      }
    }

    throw invalidArgType(
      "first",
      "of type string or an instance of Buffer, ArrayBuffer, or Array or an Array-like Object",
      value
    )
  }

  replace(OriginalBuffer, "from", from)
  replace(OriginalBuffer, "alloc", (size, fill, encoding) => {
    const out = zeroed(sizeOf(size), size)

    return fill !== undefined && fill !== 0 && out.length > 0
      ? asBuffer(nativeMethod(nativePrototype(out), "fill").call(out, fill, 0, out.length, encoding))
      : out
  })

  for (const key of ["allocUnsafe", "allocUnsafeSlow"]) {
    replace(OriginalBuffer, key, (size, alignment) => unpooled(sizeOf(size), size, alignment))
  }

  replace(OriginalBuffer, "of", (...items) => filled(zeroed(items.length), items))

  replace(OriginalBuffer, "concat", (list, totalLength) => {
    charge(0)

    if (!isList(list)) {
      throw invalidArgType("list", "an instance of Array", list)
    }

    const count = toLength(list.length)

    if (count === 0) {
      return unpooled(0)
    }

    if (totalLength !== undefined) {
      if (!Predicate.isNumber(totalLength)) {
        throw invalidArgType("length", "of type number", totalLength)
      }

      if (!Number.isInteger(totalLength)) {
        throw outOfRange("length", "an integer", totalLength)
      }

      if (totalLength < 0 || totalLength > Number.MAX_SAFE_INTEGER) {
        throw outOfRange("length", `>= 0 && <= ${Number.MAX_SAFE_INTEGER}`, totalLength)
      }
    }

    const live = liveNativeBytes()
    const chunks: Uint8Array[] = []
    let sum = 0

    for (let index = 0; index < count; index += 1) {
      const item: NativeArgument = list[index]

      if (!types.isUint8Array(item)) {
        throw invalidArgType(`list[${index}]`, "an instance of Buffer or Uint8Array", item)
      }

      chunks.push(item)
      sum += viewByteLengthOf(item)

      if (installed && totalLength === undefined) {
        admit(sum, live)
      }
    }

    let length = totalLength ?? 0

    if (totalLength === undefined) {
      for (const chunk of chunks) {
        length += viewByteLengthOf(chunk)
      }
    }

    const out = zeroed(length)
    let position = 0

    for (const chunk of chunks) {
      if (position >= length) {
        break
      }

      const bytes = Math.min(viewByteLengthOf(chunk), length - position)

      if (bytes > 0) {
        const source = new OriginalUint8Array(backingStore(chunk), viewByteOffset(chunk) ?? 0, bytes)
        setElements.call(out, source, position)
      }

      position += bytes
    }

    return out
  })

  replace(OriginalBuffer, "copyBytesFrom", (view, offset, length) => {
    if (
      !types.isTypedArray(view) ||
      (offset !== undefined && !isIndex(offset)) ||
      (length !== undefined && !isIndex(length))
    ) {
      charge(0)

      return originalCopyBytesFrom(view, offset, length)
    }

    const count = viewLengthOf(view)
    const start = Predicate.isNumber(offset) ? offset : 0
    const end = Predicate.isNumber(length) ? Math.min(start + length, count) : count

    if (start >= count || end <= start) {
      return unpooled(0)
    }

    const elementSize = viewByteLengthOf(view) / count
    const bytes = (end - start) * elementSize
    const out = zeroed(bytes)
    const source = new OriginalUint8Array(backingStore(view), (viewByteOffset(view) ?? 0) + start * elementSize, bytes)

    setElements.call(out, source)

    return out
  })

  wrap(
    globalThis.TextEncoder.prototype,
    "encode",
    (original) =>
      function encode(this: NativeArgument, input: NativeArgument) {
        if (Predicate.isSymbol(input)) {
          throw new TypeError("Cannot convert a Symbol value to a string")
        }

        const text = input === undefined ? "" : toText(input)
        charge(text.length * 3)

        return original.call(this, text)
      }
  )

  const originalSetImmediate = globalThis.setImmediate

  const checkedSetImmediate = Object.assign(
    <A extends unknown[]>(continuation: (...args: A) => void, ...args: A) => {
      if (installed && breach === undefined) {
        const live = liveNativeBytes()

        if (live > maxNativeBytes) {
          breach = new NativeMemoryLimitError(0, live, maxNativeBytes)
        }
      }

      if (installed && breach !== undefined) {
        if (!reported) {
          reported = true
          onBreach(breach)
        }

        return originalSetImmediate(Fn.constVoid)
      }

      return originalSetImmediate(continuation, ...args)
    },
    { __promisify__: originalSetImmediate.__promisify__ }
  )

  patch(globalThis, "setImmediate", { value: checkedSetImmediate })

  return {
    breach: () => breach,
    allocated: () => allocated,
    uninstall: () => {
      if (!installed) {
        return
      }

      installed = false

      for (const restore of restores.toReversed()) {
        restore()
      }
    },
  }
}
