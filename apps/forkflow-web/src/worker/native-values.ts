import { Predicate } from "effect"

const { types } = process.getBuiltinModule("node:util")

export type NativeArgument =
  | string
  | boolean
  | number
  | bigint
  | symbol
  | undefined
  | null
  | NativeSource
  | NativeArgument[]
  | ArrayBufferLike
  | NodeJS.TypedArray
  | NativeMethod
  | BufferConstructor
  | TypedArrayConstructor

export interface NativeSource {
  readonly [index: number]: NativeArgument
  readonly [Symbol.iterator]?: NativeArgument
  readonly [Symbol.toPrimitive]?: NativeArgument
  readonly length?: NativeArgument
  readonly maxByteLength?: NativeArgument
  readonly valueOf?: NativeArgument
  readonly value?: NativeArgument
  readonly done?: NativeArgument
  readonly next?: NativeArgument
  readonly buffer?: NativeArgument
  readonly type?: NativeArgument
  readonly data?: NativeArgument
}

export type NativeMethod = (this: NativeArgument, ...args: NativeArgument[]) => NativeArgument

export type NativeHost =
  | NativeSource
  | typeof globalThis
  | ArrayBufferLike
  | NodeJS.TypedArray
  | Uint8ArrayConstructor
  | BufferConstructor
  | TextEncoder

export const isSource: Predicate.Refinement<unknown, NativeSource> = (value): value is NativeSource =>
  Predicate.isObjectKeyword(value)

export const isMethod: Predicate.Refinement<unknown, NativeMethod> = (value): value is NativeMethod =>
  Predicate.isFunction(value)

export const sourceOf = (value: NativeArgument) => {
  if (isSource(value)) {
    return value
  }

  const boxed = new Object(value)

  if (!isSource(boxed)) {
    throw new TypeError("Expected an array-like input")
  }

  return boxed
}

export const nativeMethod = (host: NativeHost, key: PropertyKey) => {
  const method: unknown = Object.getOwnPropertyDescriptor(host, key)?.value

  if (!isMethod(method)) {
    throw new TypeError(`Missing native method ${String(key)}`)
  }

  return method
}

export const toNumber = (value: NativeArgument): number => {
  if (Predicate.isBigInt(value) || Predicate.isSymbol(value)) {
    throw new TypeError("Cannot convert a BigInt or Symbol to a number")
  }

  if (value === undefined) {
    return Number.NaN
  }

  return value === null ? 0 : +value
}

export const countOf = (value: number) => (Number.isNaN(value) ? 0 : Math.max(0, Math.trunc(value)))

export const toLength = (value: NativeArgument) => Math.min(countOf(toNumber(value)), Number.MAX_SAFE_INTEGER)

export const sizeOf = (value: NativeArgument) => (Predicate.isNumber(value) ? countOf(value) : 0)

const primitiveKind = (value: string | number | symbol | bigint | boolean) => {
  if (Predicate.isString(value)) {
    return "string"
  }

  if (Predicate.isNumber(value)) {
    return "number"
  }

  if (Predicate.isSymbol(value)) {
    return "symbol"
  }

  return Predicate.isBoolean(value) ? "boolean" : "bigint"
}

const received = (value: NativeArgument): string => {
  if (value === undefined || value === null) {
    return `Received ${value}`
  }

  if (isMethod(value)) {
    return "Received function"
  }

  if (Predicate.isObjectKeyword(value)) {
    return Array.isArray(value) ? "Received an instance of Array" : "Received an object"
  }

  const short = Predicate.isString(value) && value.length > 25 ? `${value.slice(0, 25)}...` : String(value)
  const text = Predicate.isString(value) ? `'${short}'` : short

  return `Received type ${primitiveKind(value)} (${text})`
}

export const invalidArgType = (name: string, expected: string, value: NativeArgument) =>
  Object.assign(new TypeError(`The "${name}" argument must be ${expected}. ${received(value)}`), {
    code: "ERR_INVALID_ARG_TYPE",
  })

export const outOfRange = (name: string, range: string, value: NativeArgument) =>
  Object.assign(new RangeError(`The value of "${name}" is out of range. It must be ${range}. ${received(value)}`), {
    code: "ERR_OUT_OF_RANGE",
  })

export const intrinsic = <A>(
  prototype: NativeHost | undefined,
  key: PropertyKey,
  accepts: Predicate.Refinement<unknown, A>
) => {
  const descriptor = prototype === undefined ? undefined : Object.getOwnPropertyDescriptor(prototype, key)

  return (value: NativeArgument): A | undefined => {
    if (descriptor?.get === undefined || !isSource(value)) {
      return undefined
    }

    try {
      const result: unknown = descriptor.get.call(value)

      return accepts(result) ? result : undefined
    } catch {
      return undefined
    }
  }
}

export const iteratorMethodOf = (source: NativeSource) => {
  const method = source[Symbol.iterator] ?? undefined

  if (method !== undefined && !isMethod(method)) {
    throw new TypeError("The source's Symbol.iterator is not a function")
  }

  return method
}

export const writeItem = (target: NodeJS.TypedArray, index: number, value: NativeArgument) => {
  if (!Reflect.set(target, index, value)) {
    throw new TypeError("Cannot write the native array element")
  }
}

export const filled = <T extends NodeJS.TypedArray>(
  out: T,
  items: readonly NativeArgument[],
  mapFn?: NativeMethod,
  thisArg?: NativeArgument
): T => {
  for (const [index, item] of items.entries()) {
    writeItem(out, index, mapFn === undefined ? item : mapFn.call(thisArg, item, index))
  }

  return out
}

export const isList = (value: NativeArgument): value is NativeArgument[] => Array.isArray(value)

export const isIndex = (value: NativeArgument) => Predicate.isNumber(value) && Number.isSafeInteger(value) && value >= 0

export const nativePrototype = (source: NativeHost) => {
  const value: unknown = Object.getPrototypeOf(source)

  if (!isSource(value)) {
    throw new TypeError("Missing native prototype")
  }

  return value
}

export const asBuffer = (value: NativeArgument) => {
  if (!Buffer.isBuffer(value)) {
    throw new TypeError("Expected a native Buffer")
  }

  return value
}

export const typedArrayNames = [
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

interface TypedArrayConstructor {
  new (length: number): NodeJS.TypedArray
  readonly BYTES_PER_ELEMENT: number
  readonly from: (items: ArrayLike<number | bigint>) => NodeJS.TypedArray
  readonly of: (...items: (number | bigint)[]) => NodeJS.TypedArray
}

const isTypedArrayConstructor = (value: unknown): value is TypedArrayConstructor =>
  Predicate.isFunction(value) &&
  Predicate.hasProperty(value, "BYTES_PER_ELEMENT") &&
  Predicate.isNumber(value.BYTES_PER_ELEMENT)

export const typedArrayConstructor = (name: (typeof typedArrayNames)[number]) => {
  const value: unknown = Object.getOwnPropertyDescriptor(globalThis, name)?.value

  return isTypedArrayConstructor(value) ? value : undefined
}

export const constructView = (
  constructor: TypedArrayConstructor | NativeMethod,
  args: NativeArgument[],
  target = constructor
) => {
  const view: unknown = Reflect.construct(constructor, args, target)

  if (!types.isTypedArray(view)) {
    throw new TypeError("Expected a typed array")
  }

  return view
}
