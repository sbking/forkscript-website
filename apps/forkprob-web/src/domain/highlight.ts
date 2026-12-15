import { Option, Array as Arr } from "effect"

export type TokenKind = "plain" | "keyword" | "prob" | "string" | "number" | "comment" | "type"

export interface Token {
  readonly kind: TokenKind
  readonly text: string
}

export const probCalls: readonly string[] = ["categorical", "uniformInt", "flip", "observe", "factor"]

const continuationCalls = new Set(["resume", "abort", "clone"])

const handlerCalls = new Map<string, readonly string[]>([
  ["Fx", ["define", "handler", "collector", "intercept", "shared", "use"]],
])

const keywords = new Set([
  "as",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "default",
  "delete",
  "do",
  "else",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "from",
  "function",
  "if",
  "import",
  "in",
  "instanceof",
  "interface",
  "let",
  "new",
  "null",
  "of",
  "return",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "type",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
  "yield",
])

const builtinTypes = new Set(["number", "string", "boolean", "unknown", "never", "any", "object", "symbol", "bigint"])

const isTypeName = (word: string): boolean =>
  builtinTypes.has(word) || /^[A-Z][A-Za-z0-9_$]*[a-z][A-Za-z0-9_$]*$/u.test(word)

const classify = (text: string, member: boolean): TokenKind => {
  if (text.startsWith("//") || text.startsWith("/*")) {
    return "comment"
  }

  if (/^["'`]/u.test(text)) {
    return "string"
  }

  if (/^(?:[0-9]|\.[0-9])/u.test(text)) {
    return "number"
  }

  if (!member && keywords.has(text)) {
    return "keyword"
  }

  return isTypeName(text) ? "type" : "plain"
}

const methodOf = (name: string, method: string, member: boolean) => {
  if (name === "k") {
    return continuationCalls.has(method)
  }

  if (member) {
    return false
  }

  if (name === "p" || name === "prob") {
    return probCalls.includes(method)
  }

  return handlerCalls.get(name)?.includes(method) ?? false
}

export const tokenize = (source: string): readonly Token[] => {
  const tokens: Token[] = []

  const lexemes =
    /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?|`(?:\\[\s\S]|[^`\\])*`?|0[xX][0-9a-fA-F_]+|(?:[0-9][0-9_]*(?:\.[0-9][0-9_]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?|[A-Za-z_$][\w$]*|\s+|[\s\S]/gu

  const call = /\.(?<name>[\w$]+)/uy
  let end = 0

  for (const match of source.matchAll(lexemes)) {
    const i = match.index

    if (i < end) {
      continue
    }

    const [word] = match
    const member = source[i - 1] === "." && source[i - 2] !== "."
    call.lastIndex = i + word.length
    const method = call.exec(source)?.groups?.name

    if (method !== undefined && methodOf(word, method, member)) {
      end = call.lastIndex
      tokens.push({ kind: "prob", text: source.slice(i, end) })
      continue
    }

    const kind = classify(word, member)
    const previous = tokens.at(-1)

    if (kind === "plain" && previous?.kind === "plain") {
      tokens[tokens.length - 1] = { kind, text: previous.text + word }
    } else {
      tokens.push({ kind, text: word })
    }
  }

  return tokens
}

export const highlightLines = (source: string): readonly (readonly Token[])[] => {
  const lines: Token[][] = [[]]

  for (const token of tokenize(source)) {
    const parts = token.text.split("\n")

    for (const [index, part] of parts.entries()) {
      if (index > 0) {
        lines.push([])
      }

      if (part !== "") {
        Option.getOrThrow(Option.fromNullishOr(lines.at(-1))).push({ kind: token.kind, text: part })
      }
    }
  }

  return lines
}

export interface SourceExcerpt {
  readonly start: number
  readonly lines: readonly string[]
}

export const functionExcerpt = (source: string, opening: string): SourceExcerpt | null => {
  const lines = source.split("\n")
  const start = lines.findIndex((line) => line.trimStart().startsWith(opening))

  if (start === -1) {
    return null
  }

  const indent = /^\s*/u.exec(Arr.getUnsafe(lines, start))?.[0] ?? ""
  const end = lines.findIndex((line, index) => index > start && line === `${indent}}`)

  if (end === -1) {
    return null
  }

  return { start: start + 1, lines: lines.slice(start, end + 1) }
}

export const modelExcerpt = (source: string, opening: string): SourceExcerpt => {
  const found = functionExcerpt(source, opening) ?? functionExcerpt(source, "export function model(")

  if (found !== null) {
    return found
  }

  const lines = source.split("\n")
  let first = 0
  let inImport = false

  for (let i = 0; i < lines.length; i += 1) {
    const line = Arr.getUnsafe(lines, i).trim()

    if (inImport) {
      if (/from\s+["'][^"']+["']/u.test(line) || line.endsWith(";")) {
        inImport = false
      }

      first = i + 1
      continue
    }

    if (line.startsWith("import ")) {
      inImport = !/from\s+["'][^"']+["']/u.test(line) && !/^import\s+["']/u.test(line)
      first = i + 1
      continue
    }

    if (line === "") {
      if (i === first) {
        first = i + 1
      }

      continue
    }

    break
  }

  const rest = lines.slice(first)

  return rest.length === 0 ? { start: 1, lines } : { start: first + 1, lines: rest }
}
