import { absurd } from "effect/Function"

export type TokenKind =
  | "plain"
  | "type"
  | "keyword"
  | "string"
  | "interp"
  | "comment"
  | "number"
  | "function"
  | "punctuation"
  | "core"
  | "fork"
  | "abort"
  | "rule"
  | "tag"

export interface Token {
  readonly kind: TokenKind
  readonly text: string
}

export type Language = "typescript" | "javascript" | "lexicon" | "bnf" | "regex"

export const tokenClass = (kind: TokenKind): string => `tok-${kind}`

export const hasFork = (tokens: readonly Token[]): boolean => tokens.some((token) => token.kind === "fork")

const KEYWORDS = new Set([
  "break",
  "case",
  "catch",
  "const",
  "continue",
  "default",
  "do",
  "else",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "in",
  "let",
  "new",
  "null",
  "of",
  "return",
  "switch",
  "throw",
  "true",
  "try",
  "typeof",
  "undefined",
  "var",
  "as",
  "interface",
  "extends",
  "type",
  "readonly",
  "declare",
  "satisfies",
  "while",
])

const CORE = new Set(["Fx", "Parse"])

const FORKS = /^(?:Parse\.choose|k\.resume)\b/u

const ABORTS = /^(?:Parse\.fail|k\.abort)\b/u

const IDENT = /^[A-Za-z_$][\w$]*/u

const NUMBER = /^(?:0[xX][\da-fA-F]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)/u

const PUNCTUATION = /^(?:=>|\?\.|\.\.\.|[{}()[\];,.:?=<>!+\-*/%&|^~])/u

const primitiveTypes = new Set(["string", "number", "boolean", "void", "never", "unknown", "object", "bigint"])

const identifierKind = (word: string, after: string): TokenKind => {
  if (word === "choose") {
    return "fork"
  }

  if (word === "fail") {
    return "abort"
  }

  if (KEYWORDS.has(word)) {
    return "keyword"
  }

  if (CORE.has(word)) {
    return "core"
  }

  if (primitiveTypes.has(word) || /^[A-Z]/u.test(word)) {
    return "type"
  }

  return /^\s*\(/u.test(after) ? "function" : "plain"
}

const stringEnd = (line: string, start: number, quote: string): number => {
  let i = start + 1

  while (i < line.length) {
    const c = line.charAt(i)

    if (c === "\\") {
      i += 2
    } else if (c === quote) {
      return i + 1
    } else {
      i += 1
    }
  }

  return line.length
}

const regexEnd = (line: string, start: number): number => {
  let i = start + 1
  let inClass = false

  while (i < line.length) {
    const c = line.charAt(i)

    if (c === "\\") {
      i += 2
    } else if (c === "[" || c === "]") {
      inClass = c === "["
      i += 1
    } else if (c === "/" && !inClass) {
      i += 1

      while (i < line.length && /[a-z]/u.test(line.charAt(i))) {
        i += 1
      }

      return i
    } else {
      i += 1
    }
  }

  return -1
}

const interpolationEnd = (line: string, start: number): number => {
  let i = start
  let depth = 1

  while (i < line.length && depth > 0) {
    const c = line.charAt(i)

    if (c === '"' || c === "'") {
      i = stringEnd(line, i, c)
    } else if (c === "`") {
      i = stringEnd(line, i, "`")
    } else if (c === "{") {
      depth += 1
      i += 1
    } else if (c === "}") {
      depth -= 1

      if (depth === 0) {
        return i
      }

      i += 1
    } else {
      i += 1
    }
  }

  return line.length
}

const scanTemplate = (line: string, start: number, push: (kind: TokenKind, text: string) => void): number => {
  let segStart = start
  let i = start + 1

  while (i < line.length) {
    const c = line.charAt(i)

    if (c === "\\") {
      i = Math.min(line.length, i + 2)
    } else if (c === "`") {
      push("string", line.slice(segStart, i + 1))

      return i + 1
    } else if (c === "$" && line.charAt(i + 1) === "{") {
      push("string", line.slice(segStart, i))
      push("interp", "${")
      const exprStart = i + 2
      const exprEnd = interpolationEnd(line, exprStart)
      scanJavascript(line.slice(exprStart, exprEnd), push)

      if (exprEnd < line.length && line.charAt(exprEnd) === "}") {
        push("interp", "}")
        i = exprEnd + 1
        segStart = i
      } else {
        return line.length
      }
    } else {
      i += 1
    }
  }

  push("string", line.slice(segStart))

  return line.length
}

const startsRegex = (previous: Token | null) =>
  previous === null ||
  previous.kind === "keyword" ||
  (previous.kind === "punctuation" && !/[)\]]$/u.test(previous.text))

const scanJavascript = (line: string, push: (kind: TokenKind, text: string) => void, start = 0): boolean => {
  let previous: Token | null = null
  let i = start

  while (i < line.length) {
    const rest = line.slice(i)
    const c = line.charAt(i)
    const space = /^\s+/u.exec(rest)

    if (space !== null) {
      push("plain", space[0])
      i += space[0].length
      continue
    }

    if (rest.startsWith("//")) {
      push("comment", rest)
      break
    }

    if (rest.startsWith("/*")) {
      const close = line.indexOf("*/", i + 2)

      if (close === -1) {
        push("comment", rest)

        return true
      }

      push("comment", line.slice(i, close + 2))
      i = close + 2
      continue
    }

    if (c === '"' || c === "'") {
      const end = stringEnd(line, i, c)
      push("string", line.slice(i, end))
      previous = { kind: "string", text: "" }
      i = end
      continue
    }

    if (c === "`") {
      i = scanTemplate(line, i, push)
      previous = { kind: "string", text: "" }
      continue
    }

    if (c === "/") {
      const regexAllowed = startsRegex(previous)
      const end = regexAllowed ? regexEnd(line, i) : -1

      if (end > 0) {
        push("string", line.slice(i, end))
        previous = { kind: "string", text: "" }
        i = end
        continue
      }
    }

    const fork = FORKS.exec(rest)

    if (fork !== null) {
      push("fork", fork[0])
      previous = { kind: "fork", text: fork[0] }
      i += fork[0].length
      continue
    }

    const abort = ABORTS.exec(rest)

    if (abort !== null) {
      push("abort", abort[0])
      previous = { kind: "abort", text: abort[0] }
      i += abort[0].length
      continue
    }

    const ident = IDENT.exec(rest)

    if (ident !== null) {
      const [word] = ident
      const after = line.slice(i + word.length)
      const kind = identifierKind(word, after)
      push(kind, word)
      previous = { kind, text: word }
      i += word.length
      continue
    }

    const number = NUMBER.exec(rest)

    if (number !== null) {
      push("number", number[0])
      previous = { kind: "number", text: number[0] }
      i += number[0].length
      continue
    }

    const punctuation = PUNCTUATION.exec(rest)
    const text = punctuation === null ? c : punctuation[0]
    push("punctuation", text)
    previous = { kind: "punctuation", text }
    i += text.length
  }

  return false
}

const javascriptLine = (line: string, inComment: boolean) => {
  const tokens: Token[] = []

  const push = (kind: TokenKind, text: string) => {
    const last = tokens.at(-1)

    if (last !== undefined && last.kind === kind) {
      tokens[tokens.length - 1] = { kind, text: last.text + text }
    } else if (text !== "") {
      tokens.push({ kind, text })
    }
  }

  let start = 0

  if (inComment) {
    const close = line.indexOf("*/")

    if (close === -1) {
      return { tokens: [{ kind: "comment" as const, text: line }], inComment: true }
    }

    push("comment", line.slice(0, close + 2))
    start = close + 2
  }

  const staysInComment = scanJavascript(line, push, start)

  return { tokens, inComment: staysInComment }
}

const lexiconLine = (line: string): Token[] => {
  const hash = line.indexOf("#")
  const body = hash === -1 ? line : line.slice(0, hash)
  const comment = hash === -1 ? "" : line.slice(hash)
  const tokens: Token[] = []
  const colon = body.indexOf(":")

  if (colon === -1) {
    if (body !== "") {
      tokens.push({ kind: "plain", text: body })
    }
  } else {
    tokens.push({ kind: "rule", text: body.slice(0, colon) }, { kind: "punctuation", text: ":" })

    for (const part of body.slice(colon + 1).split(/(?<fork>\|)/u)) {
      if (part === "|") {
        tokens.push({ kind: "fork", text: part })
      } else if (part !== "") {
        const [, lead = "", tag = "", trail = ""] = /^(?<before>\s*)(?<name>.*?)(?<after>\s*)$/u.exec(part) ?? []

        if (lead !== "") {
          tokens.push({ kind: "plain", text: lead })
        }

        if (tag !== "") {
          tokens.push({ kind: "tag", text: tag })
        }

        if (trail !== "") {
          tokens.push({ kind: "plain", text: trail })
        }
      }
    }
  }

  if (comment !== "") {
    tokens.push({ kind: "comment", text: comment })
  }

  return tokens
}

const ruleNames = (lines: readonly string[]): ReadonlySet<string> =>
  new Set(
    lines.flatMap((line) => {
      const match = /^\s*(?<name>[A-Za-z_][\w']*)\s*(?:->|::=|→)/u.exec(line)

      return match?.[1] === undefined ? [] : [match[1]]
    })
  )

const bnfLine = (line: string, rules: ReadonlySet<string>): Token[] => {
  const tokens: Token[] = []
  let i = 0

  while (i < line.length) {
    const rest = line.slice(i)
    const c = line.charAt(i)
    const space = /^\s+/u.exec(rest)

    if (space !== null) {
      tokens.push({ kind: "plain", text: space[0] })
      i += space[0].length
      continue
    }

    const quoteOpens = (c === "'" || c === '"') && (i === 0 || /[\s|>=→]/u.test(line.charAt(i - 1)))
    const close = quoteOpens ? line.indexOf(c, i + 1) : -1

    if (close > i + 1) {
      tokens.push({ kind: "string", text: line.slice(i, close + 1) })
      i = close + 1
      continue
    }

    if (c === "#") {
      tokens.push({ kind: "comment", text: rest })
      break
    }

    const arrow = /^(?:->|::=|→)/u.exec(rest)

    if (arrow !== null) {
      tokens.push({ kind: "punctuation", text: arrow[0] })
      i += arrow[0].length
      continue
    }

    if (c === "|") {
      tokens.push({ kind: "fork", text: c })
      i += 1
      continue
    }

    const word = /^[^\s|#]+/u.exec(rest)?.[0] ?? c
    const literal = word === "num" || word === "id" ? "number" : "string"
    const kind: TokenKind = rules.has(word) ? "rule" : literal
    tokens.push({ kind, text: word })
    i += word.length
  }

  return tokens
}

const regexLine = (line: string): Token[] => {
  const tokens: Token[] = []
  let i = 0

  while (i < line.length) {
    const c = line.charAt(i)

    if (c === "\\") {
      const escape = line.slice(i, i + 2)
      tokens.push({ kind: "string", text: escape })
      i += escape.length
    } else if ("*+?|".includes(c)) {
      tokens.push({ kind: "fork", text: c })
      i += 1
    } else if (c === "(" || c === ")") {
      tokens.push({ kind: "punctuation", text: c })
      i += 1
    } else if (c === "^" || c === "$" || c === ".") {
      tokens.push({ kind: "keyword", text: c })
      i += 1
    } else {
      const run = /^[^\\*+?|()^$.]+/u.exec(line.slice(i))?.[0] ?? c
      tokens.push({ kind: "plain", text: run })
      i += run.length
    }
  }

  return tokens
}

export const highlightLines = (language: Language, lines: readonly string[]): readonly (readonly Token[])[] => {
  switch (language) {
    case "typescript":
    case "javascript": {
      let inComment = false

      return lines.map((line) => {
        const result = javascriptLine(line, inComment)

        ;({ inComment } = result)

        return result.tokens
      })
    }

    case "lexicon": {
      return lines.map(lexiconLine)
    }

    case "bnf": {
      const rules = ruleNames(lines)

      return lines.map((line) => bnfLine(line, rules))
    }

    case "regex": {
      return lines.map(regexLine)
    }

    default: {
      return absurd<never>(language)
    }
  }
}
