import type { Html } from "@effect/ui/html"

export type TokenKind = "kw" | "str" | "num" | "type" | "fn" | "cmt" | "op" | "plain"

export interface Token {
  readonly kind: TokenKind
  readonly text: string
}

const keywords: ReadonlySet<string> = new Set([
  "as",
  "break",
  "case",
  "const",
  "continue",
  "default",
  "else",
  "export",
  "false",
  "for",
  "from",
  "function",
  "if",
  "import",
  "in",
  "interface",
  "keyof",
  "let",
  "new",
  "null",
  "of",
  "readonly",
  "return",
  "switch",
  "this",
  "throw",
  "true",
  "type",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
  "yield",
])

const builtinTypes: ReadonlySet<string> = new Set(["string", "number", "boolean", "unknown", "never", "any"])

interface Segment {
  readonly tokens: Token[]
  readonly end: number
}

const identifierKind = (word: string, after: string, previous: string): TokenKind => {
  if (previous !== "." && keywords.has(word)) {
    return "kw"
  }

  if (previous === "function" || /^\s*(?:<[\w\s,|.[\]"]*>)?\(/u.test(after)) {
    return "fn"
  }

  return /^[A-Z]/u.test(word) || builtinTypes.has(word) ? "type" : "plain"
}

const literal = (line: string, start: number, quote: string) => {
  let end = start + 1

  while (end < line.length && line[end] !== quote) {
    end += line[end] === "\\" ? 2 : 1
  }

  return line.slice(start, end + 1)
}

const nextToken = (line: string, at: number, previous: string): Token => {
  const part = line.slice(at)
  const char = line.charAt(at)

  if (part.startsWith("//")) {
    return { kind: "cmt", text: part }
  }

  if (char === '"' || char === "'") {
    return { kind: "str", text: literal(line, at, char) }
  }

  const word = /^[a-zA-Z_$][\w$]*/u.exec(part)?.[0]

  if (word !== undefined) {
    return { text: word, kind: identifierKind(word, part.slice(word.length), previous) }
  }

  const digits = /^\d+(?:\.\d+)?/u.exec(part)?.[0]

  if (digits !== undefined) {
    return { kind: "num", text: digits }
  }

  const plain = /^[\t ]+|^[(){}[\],;.]/u.exec(part)?.[0]

  if (plain !== undefined) {
    return { kind: "plain", text: plain }
  }

  return { kind: "op", text: char }
}

const scanTemplate = (
  line: string,
  start: number,
  read: (input: string, position: number, hole: boolean) => Segment
): Segment => {
  const tokens: Token[] = []
  let anchor = start
  let i = start + 1

  while (i < line.length) {
    if (line[i] === "\\") {
      i += 2
      continue
    }

    if (line[i] === "`") {
      tokens.push({ kind: "str", text: line.slice(anchor, i + 1) })

      return { tokens, end: i + 1 }
    }

    if (line[i] === "$" && line[i + 1] === "{") {
      if (i > anchor) {
        tokens.push({ kind: "str", text: line.slice(anchor, i) })
      }

      tokens.push({ kind: "op", text: line.slice(i, i + 2) })
      const hole = read(line, i + 2, true)
      tokens.push(...hole.tokens)
      i = hole.end

      if (i < line.length) {
        tokens.push({ kind: "op", text: "}" })
        i += 1
      }

      anchor = i
      continue
    }

    i += 1
  }

  if (anchor < line.length) {
    tokens.push({ kind: "str", text: line.slice(anchor) })
  }

  return { tokens, end: line.length }
}

const scan = (line: string, start: number, hole: boolean): Segment => {
  const tokens: Token[] = []
  let previous = ""
  let depth = 0
  let i = start

  while (i < line.length) {
    if (hole && depth === 0 && line[i] === "}") {
      break
    }

    if (line[i] === "`") {
      const template = scanTemplate(line, i, scan)
      tokens.push(...template.tokens)
      i = template.end
      previous = "str"
      continue
    }

    const token = nextToken(line, i, previous)

    if (token.text === "{") {
      depth += 1
    }

    if (token.text === "}") {
      depth -= 1
    }

    if (token.text.trim() !== "") {
      previous = token.text
    }

    tokens.push(token)
    i += token.text.length
  }

  return { tokens, end: i }
}

export const tokenize = (line: string): readonly Token[] => scan(line, 0, false).tokens

export type LineAccent = "perform" | "mutate" | null

export const lineAccent = (line: string): LineAccent => {
  if (/\bTurn\.(?:chooseCard|drawCard)\(/u.test(line)) {
    return "perform"
  }

  if (/^\s*function /u.test(line)) {
    return null
  }

  return /-=|\+=|\.splice\(|\.push\(| \*= |hurtEnemy\(|hurtHero\(/u.test(line) ? "mutate" : null
}

export const CodeText = <M>(h: Html.H<M>, line: string) =>
  h.span
    .class("code-text")
    .children(tokenize(line).map((token) => h.span.class(`tk-${token.kind}`).children(token.text)))

export interface NumberedLine {
  readonly no: number
  readonly text: string
}

export const dedent = (lines: readonly NumberedLine[]): readonly NumberedLine[] => {
  const indents = lines.flatMap(({ text }) => (text.trim() === "" ? [] : [text.length - text.trimStart().length]))
  const indent = indents.length === 0 ? 0 : Math.min(...indents)

  return indent === 0 ? lines : lines.map((line) => ({ no: line.no, text: line.text.slice(indent) }))
}

export const CodeLine = <M>(
  h: Html.H<M>,
  options: { readonly key: string; readonly no: number; readonly text: string; readonly gap?: boolean }
) =>
  h.span
    .key(options.key)
    .class("code-line", lineAccent(options.text) ?? false, options.gap === true && "gap")
    .children(
      h.span.class("code-no").attr("aria-hidden", "true").children(String(options.no)),
      CodeText(h, options.text)
    )
