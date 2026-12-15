import { raceEngineSource } from "../guest/race.guest.bundle.ts"
import { scanSource } from "./source-lexer.ts"
import type { SourceToken } from "./source-lexer.ts"

export const ctxMethods: readonly string[] = [
  "validateCart",
  "chargeCard",
  "confirmOrder",
  "ignoreClick",
  "setInput",
  "fetchSearch",
  "readJson",
  "setResults",
  "dropStale",
  "setOptimisticQty",
  "patchCart",
  "decodeReply",
  "setSyncedQty",
  "request",
  "refreshToken",
  "storeTokens",
  "render",
]

export const MAX_BRANCHES = 512

const engineLines = raceEngineSource.split("\n").length

export const prLineOf = (programLine: number, prLines: number): number | null => {
  const line = programLine - engineLines - 1

  return line >= 1 && line <= prLines ? line : null
}

type Tokens = readonly SourceToken[]

interface Insertion {
  readonly start: number
  readonly end?: number
  readonly text: string
  readonly order: number
}

const openers = new Set(["(", "[", "{"])

const closers = new Set([")", "]", "}"])

const unary = new Set(["+", "-", "!", "~", "++", "--", "typeof", "void", "delete", "await", "new"])

const skipBefore = new Set([".", "?.", "for", "function", "class", "const", "let", "var", "get", "set", "static"])

const skipAfter = new Set([":", ",", "}", ")", "]", ";", "=", "+=", "-=", "*=", "/=", "%=", "**=", "??=", "||=", "&&="])

const methodPrefixes = new Set(["{", ",", ";", "}", "async", "static", "*", "get", "set"])

const groupsOf = (tokens: Tokens) => {
  const groups = new Map<number, number>()
  const stack: number[] = []

  for (const [index, token] of tokens.entries()) {
    if (token.kind === "templateStart" || openers.has(token.text)) {
      stack.push(index)
    } else if (token.kind === "templateEnd" || closers.has(token.text)) {
      const open = stack.pop()

      if (open !== undefined) {
        groups.set(open, index)
        groups.set(index, open)
      }
    }
  }

  return groups
}

type Groups = ReadonlyMap<number, number>

const receiverStart = (tokens: Tokens, groups: Groups, end: number) => {
  let cursor = end

  while (cursor >= 0) {
    cursor = groups.get(cursor) ?? cursor
    const previous = tokens[cursor - 1]?.text

    if (previous !== "." && previous !== "?.") {
      break
    }

    cursor -= 2
  }

  return tokens[cursor]?.start
}

const bodyEnd = (tokens: Tokens, groups: Groups, start: number) => {
  let cursor = start

  while (cursor < tokens.length && tokens[cursor]?.text !== "{") {
    cursor = (groups.get(cursor) ?? cursor) + 1
  }

  return groups.get(cursor) ?? cursor
}

const primaryEnd = (tokens: Tokens, groups: Groups, start: number) => {
  let cursor = start

  while (unary.has(tokens[cursor]?.text ?? "")) {
    cursor += 1
  }

  const token = tokens[cursor]

  if (token === undefined) {
    return -1
  }

  if (
    token.text === "function" ||
    token.text === "class" ||
    (token.text === "async" && tokens[cursor + 1]?.text === "function")
  ) {
    return bodyEnd(tokens, groups, cursor)
  }

  if (token.kind === "literal" || token.kind === "word") {
    return cursor
  }

  return groups.get(cursor) ?? -1
}

const suffixEnd = (tokens: Tokens, groups: Groups, cursor: number) => {
  const next = tokens[cursor + 1]

  if (next === undefined) {
    return cursor
  }

  if (next.text === "." || next.text === "?.") {
    return groups.get(cursor + 2) ?? cursor + 2
  }

  if (next.text === "(" || next.text === "[" || next.kind === "templateStart") {
    return groups.get(cursor + 1) ?? cursor
  }

  if (next.text.startsWith("`") || ((next.text === "++" || next.text === "--") && next.line === tokens[cursor]?.line)) {
    return cursor + 1
  }

  return cursor
}

const awaitedEnd = (tokens: Tokens, groups: Groups, start: number) => {
  let cursor = primaryEnd(tokens, groups, start)

  while (cursor >= start) {
    const next = suffixEnd(tokens, groups, cursor)

    if (next === cursor) {
      return tokens[cursor]?.end ?? null
    }

    cursor = next
  }

  return null
}

const wrapContext = (tokens: Tokens, groups: Groups, index: number, hook: string, edits: Insertion[]) => {
  const access = tokens[index]
  const line = tokens[index + 3]
  const close = tokens[index + 4]

  if (
    access === undefined ||
    tokens[index + 1]?.text !== "__at" ||
    tokens[index + 2]?.text !== "(" ||
    line === undefined ||
    !/^\d+$/u.test(line.text) ||
    close?.text !== ")"
  ) {
    return
  }

  const start = receiverStart(tokens, groups, index - 1)

  if (start === undefined) {
    return
  }

  const next = tokens[index + 5]
  const optional = access.text === "?." && next?.text === "."
  edits.push(
    { start, text: `${hook}.c(`, order: 2 },
    {
      start: access.start,
      end: optional ? next.end : close.end,
      text: `, ${line.text})${optional ? "?." : ""}`,
      order: 0,
    }
  )
}

const wrapIterator = (tokens: Tokens, groups: Groups, index: number, hook: string, edits: Insertion[]) => {
  const end = groups.get(index + 1)

  if (end === undefined) {
    return
  }

  const close = tokens[end]
  let cursor = index + 2

  while (cursor < end) {
    const next = tokens[cursor + 1]

    if (tokens[cursor]?.text === "of" && next !== undefined && close !== undefined) {
      edits.push({ start: next.start, text: `${hook}.i(`, order: 1 }, { start: close.start, text: ")", order: 0 })

      return
    }

    cursor = (groups.get(cursor) ?? cursor) + 1
  }
}

const isMethod = (tokens: Tokens, groups: Groups, index: number) => {
  const brace = tokens[index]?.enclosing
  const closing = groups.get(index + 1)

  return (
    (brace === "object" || brace === "class" || brace === "classExpression") &&
    methodPrefixes.has(tokens[index - 1]?.text ?? "") &&
    tokens[index + 1]?.text === "(" &&
    closing !== undefined &&
    tokens[closing + 1]?.text === "{"
  )
}

export const wrapAwaits = (code: string, hookId: string) => {
  const tokens = scanSource(code)
  const groups = groupsOf(tokens)
  const edits: Insertion[] = []

  for (const [index, token] of tokens.entries()) {
    if (token.text === "." || token.text === "?.") {
      wrapContext(tokens, groups, index, hookId, edits)
      continue
    }

    if (token.text !== "await") {
      continue
    }

    const preceding = tokens[index - 1]?.text ?? ""
    const next = tokens[index + 1]?.text

    if (preceding === "for" && next === "(") {
      wrapIterator(tokens, groups, index, hookId, edits)
      continue
    }

    if (next === undefined || skipBefore.has(preceding) || skipAfter.has(next) || isMethod(tokens, groups, index)) {
      continue
    }

    const end = awaitedEnd(tokens, groups, index + 1)

    if (end !== null) {
      edits.push({ start: token.start, text: `${hookId}.a(`, order: 1 }, { start: end, text: ")", order: 0 })
    }
  }

  let output = ""
  let position = 0

  for (const edit of edits.toSorted((a, b) => a.start - b.start || a.order - b.order)) {
    output += code.slice(position, edit.start) + edit.text
    position = edit.end ?? edit.start
  }

  return output + code.slice(position)
}

const privateName = (base: string, source: string, factory: string) => {
  let name = base

  while (source.includes(name) || factory.includes(name)) {
    name += "_"
  }

  return name
}

export const prepareProgram = (source: string, factory: string, nonce: string) => {
  const hookId = privateName(`__forkraceRt_${nonce}`, source, factory)
  const hookKey = privateName(`__forkrace_k_${nonce}`, source, factory)
  const wrapped = wrapAwaits(factory, hookId)
  const setup = `__forkraceSetHookKey(${JSON.stringify(hookKey)}); ${hookId}.a = __forkraceAwait; ${hookId}.c = __forkraceAt; ${hookId}.i = __forkraceForAwait;`
  const program = `${raceEngineSource}\n${setup} const __forkraceFactory = (${wrapped});\nreturn runRace(__forkraceFactory, request)`

  return { program, hookId, hookKey, lineOffset: engineLines + 1 }
}
