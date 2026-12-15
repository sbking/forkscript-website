import { Predicate } from "effect"

import { atIndex } from "#domain/at-index"

import { entryFunction, functionAt, isOpening, isClosing, matchClose, tokenizeJs } from "./story-tokens.ts"
import type { Token } from "./story-tokens.ts"

const escapes = new Map([
  ["n", "\n"],
  ["r", "\r"],
  ["t", "\t"],
])

const decodeStringLiteral = (raw: string): string | null => {
  if (raw.length < 2) {
    return null
  }

  const [quote] = raw

  if (quote === '"') {
    try {
      const parsed: unknown = JSON.parse(raw)

      return Predicate.isString(parsed) ? parsed : null
    } catch {
      return null
    }
  }

  if (quote === "`" && raw.includes("${")) {
    return null
  }

  if (quote === "'" || quote === "`") {
    const inner = raw.slice(1, -1)
    let out = ""

    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner.charAt(i)

      if (ch === "\\" && i + 1 < inner.length) {
        i += 1
        const next = inner.charAt(i)
        out += escapes.get(next) ?? next
      } else {
        out += ch
      }
    }

    return out
  }

  return null
}

const expressionOperators = (tokens: readonly Token[]) => {
  let depth = 0
  let conditionalDepth = 0
  let question = -1
  let colon = -1
  let cast = -1
  const plus: number[] = []

  for (const [index, token] of tokens.entries()) {
    const { text } = token

    if (isOpening(text)) {
      depth += 1
    } else if (isClosing(text)) {
      depth -= 1
    } else if (depth === 0) {
      if (text === "?") {
        if (conditionalDepth === 0) {
          question = index
        }

        conditionalDepth += 1
      } else if (text === ":" && conditionalDepth > 0) {
        conditionalDepth -= 1

        if (conditionalDepth === 0) {
          colon = index
          break
        }
      } else if (text === "+") {
        plus.push(index)
      } else if (cast === -1 && (text === "as" || text === "satisfies")) {
        cast = index
      }
    }
  }

  return { question, colon, cast, plus }
}

type Constants = ReadonlyMap<string, readonly string[]>

const concatenate = (tokens: readonly Token[], plus: readonly number[], constants: Constants): readonly string[] => {
  let combined = ""
  let start = 0

  for (const end of [...plus, tokens.length]) {
    const values = staticStrings(tokens.slice(start, end), constants)
    const [value] = values

    if (value === undefined || values.length !== 1) {
      return []
    }

    combined += value
    start = end + 1
  }

  return combined.trim() === "" ? [] : [combined]
}

const staticStrings = (tokens: readonly Token[], constants: Constants): readonly string[] => {
  const [first] = tokens

  if (first === undefined) {
    return []
  }

  if (tokens.at(-1)?.text === "!") {
    return staticStrings(tokens.slice(0, -1), constants)
  }

  if (first.text === "(" && matchClose(tokens, 0, "(", ")") === tokens.length - 1) {
    return staticStrings(tokens.slice(1, -1), constants)
  }

  if (tokens.length === 1) {
    if (first.kind === "ident") {
      return constants.get(first.text) ?? []
    }

    const decoded = first.kind === "string" ? decodeStringLiteral(first.text) : null

    return decoded !== null && decoded.trim() !== "" ? [decoded] : []
  }

  const { question, colon, cast, plus } = expressionOperators(tokens)

  if (question >= 0 && colon > question) {
    return [
      ...staticStrings(tokens.slice(question + 1, colon), constants),
      ...staticStrings(tokens.slice(colon + 1), constants),
    ]
  }

  if (cast > 0) {
    return staticStrings(tokens.slice(0, cast), constants)
  }

  return plus.length > 0 ? concatenate(tokens, plus, constants) : []
}

const constAssignment = (tokens: readonly Token[], start: number, limit: number): number => {
  if (tokens[start]?.text !== ":") {
    return start
  }

  let depth = 0

  for (let i = start + 1; i < limit; i += 1) {
    const { text } = atIndex(tokens, i)

    if (isOpening(text) || text === "<") {
      depth += 1
    } else if (isClosing(text) || text === ">") {
      depth -= 1
    } else if (depth === 0 && (text === "=" || text === ";")) {
      return i
    }
  }

  return limit
}

const expressionEnd = (
  source: string,
  tokens: readonly Token[],
  start: number,
  limit: number,
  declaration: boolean
) => {
  let depth = 0

  for (let i = start; i < limit; i += 1) {
    const token = atIndex(tokens, i)
    const { text } = token

    if (depth === 0) {
      if (text === ";" || text === "}" || (declaration && text === ",")) {
        return i
      }

      const prev = atIndex(tokens, i - 1)

      if (
        i > start &&
        source.slice(prev.end, token.start).includes("\n") &&
        !["?", ":", "+", "(", "["].includes(prev.text) &&
        !["?", ":", "+", "as", "satisfies"].includes(text)
      ) {
        return i
      }
    }

    if (isOpening(text)) {
      depth += 1
    } else if (isClosing(text)) {
      depth -= 1
    }
  }

  return limit
}

const nestedEnd = (tokens: readonly Token[], index: number) => {
  const token = atIndex(tokens, index)

  if (token.text === "function") {
    return functionAt(tokens, index)?.bodyClose ?? -1
  }

  return token.text === "=>" && tokens[index + 1]?.text === "{" ? matchClose(tokens, index + 1, "{", "}") : -1
}

const collectConstants = (
  source: string,
  tokens: readonly Token[],
  start: number,
  limit: number,
  constants: Map<string, readonly string[]>
) => {
  for (let i = start; i < limit; i += 1) {
    const end = nestedEnd(tokens, i)

    if (end > i) {
      i = end
      continue
    }

    const next = tokens[i + 1]

    if (tokens[i]?.text !== "const" || next?.kind !== "ident") {
      continue
    }

    const assignment = constAssignment(tokens, i + 2, limit)

    if (assignment >= limit || tokens[assignment]?.text !== "=") {
      continue
    }

    const from = assignment + 1
    const to = expressionEnd(source, tokens, from, limit, true)
    const values = staticStrings(tokens.slice(from, to), constants)

    if (values.length > 0) {
      constants.set(next.text, values)
    }
  }
}

export const declaredEndingsOf = (source: string, entryName = "glassLedger"): readonly string[] => {
  const tokens = tokenizeJs(source)
  const entry = entryFunction(tokens, entryName)

  if (entry === null) {
    return []
  }

  const { bodyOpen, bodyClose } = entry
  const constants = new Map<string, readonly string[]>()
  collectConstants(source, tokens, 0, bodyOpen, constants)
  collectConstants(source, tokens, bodyOpen + 1, bodyClose, constants)
  const found = new Set<string>()

  for (let i = bodyOpen + 1; i < bodyClose; i += 1) {
    const end = nestedEnd(tokens, i)

    if (end > i) {
      i = end
      continue
    }

    if (tokens[i]?.text !== "return" || tokens[i - 1]?.text === ".") {
      continue
    }

    const from = i + 1
    const to = expressionEnd(source, tokens, from, bodyClose, false)

    for (const ending of staticStrings(tokens.slice(from, to), constants)) {
      found.add(ending)
    }

    i = to - 1
  }

  return [...found]
}
