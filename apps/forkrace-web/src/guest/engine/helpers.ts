import type { Method } from "./types.ts"

export const HTTP_OK = 200
export const HTTP_UNAUTHORIZED = 401
export const HTTP_NOT_FOUND = 404

/**
 * The PR line of the innermost PR frame in a VM `stack` (`at f (<program>:LINE:COL)` lines, innermost first), as
 * the VM numbers it; `null` when no frame is the PR's. Only frame lines count, and only below the error's own
 * header (`headers`, e.g. `Error: message`).
 */
export function prLineIn(
  stack: unknown,
  prLines: number,
  lineOffset: number,
  headers: ReadonlyArray<string> = [],
): number | null {
  if (typeof stack !== "string") return null
  let body = stack
  for (const header of headers) {
    if (header !== "" && body.startsWith(header)) {
      body = body.slice(header.length)
      break
    }
  }
  const frames = body.split("\n")
  for (const frame of frames) {
    if (!/^\s*at\b/.test(frame)) continue
    const match = /<program>:(\d+):\d+/.exec(frame)
    if (match === null) continue
    const line = Number(match[1]) - lineOffset
    if (line >= 1 && line <= prLines) return line
  }
  return null
}

/**
 * A lane's `ctx`: each getter as a property, and every method unbound (`line` null) and line-bound through
 * `__at(line)`, which is how the compiled PR calls it.
 */
export function makeContext(
  getters: Readonly<Record<string, () => unknown>>,
  methods: Readonly<Record<string, Method>>,
): object {
  const ctx: Record<string, unknown> = {}
  const origByName: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  const names = Object.keys(methods)
  for (const name of Object.keys(getters)) {
    const getter = getters[name]
    if (getter !== undefined) {
      Object.defineProperty(ctx, name, { get: getter, enumerable: true })
    }
  }
  for (const name of names) {
    const fn = (...args: ReadonlyArray<unknown>) => methods[name]!(null, args)
    ctx[name] = fn
    origByName[name] = fn
  }
  ctx["__at"] = function (this: Record<string, unknown>, line: number) {
    const receiver = this
    const bound: Record<string, unknown> = {}
    for (const name of names) {
      Object.defineProperty(bound, name, {
        enumerable: true,
        configurable: true,
        get: () => {
          const current = receiver[name]
          return current === origByName[name]
            ? (...args: ReadonlyArray<unknown>) => methods[name]!(line, args)
            : typeof current === "function"
              ? (...args: Array<unknown>) => (current as (...a: Array<unknown>) => unknown).apply(receiver, args)
              : current
        },
      })
    }
    return bound
  }
  return ctx
}

/** `value[key]` when `value` is an object, else `undefined`: how the worlds read what the PR passes them. */
export function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? (value as Readonly<Record<string, unknown>>)[key] : undefined
}

export function num(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback
}

export function str(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback
}

export function money(dollars: number): string {
  return "$" + dollars.toFixed(2)
}

export function quote(text: string): string {
  return "“" + text + "”"
}

export function sameList(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}
