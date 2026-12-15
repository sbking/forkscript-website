import type { Html } from "@effect/ui/html"

const Keywords = new Set([
  "type",
  "readonly",
  "as",
  "string",
  "number",
  "boolean",
  "async",
  "await",
  "break",
  "catch",
  "const",
  "continue",
  "else",
  "finally",
  "for",
  "function",
  "if",
  "let",
  "new",
  "of",
  "return",
  "try",
  "while",
  "true",
  "false",
  "null",
])

const tokenPattern =
  /(?<comment>\/\/.*$)|(?<quoted>"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)|(?<numeric>\b\d+(?:\.\d+)?\b)|(?<word>[A-Za-z_$][\w$]*)|(?<space>\s+)|./gu

interface Token {
  readonly kind: "indent" | "comment" | "string" | "number" | "keyword" | "type" | "plain"
  readonly text: string
  readonly offset: number
}

export const tokenize = (line: string): readonly Token[] => {
  const tokens: Token[] = []

  for (const match of line.matchAll(tokenPattern)) {
    const [text] = match
    const { comment, quoted, numeric, word, space } = match.groups ?? {}
    let kind: Token["kind"] = "plain"

    if (space !== undefined && match.index === 0) {
      kind = "indent"
    } else if (comment !== undefined) {
      kind = "comment"
    } else if (quoted !== undefined) {
      kind = "string"
    } else if (numeric !== undefined) {
      kind = "number"
    } else if (word !== undefined && Keywords.has(word)) {
      kind = "keyword"
    } else if (word !== undefined && /^[A-Z]/u.test(word)) {
      kind = "type"
    }

    const last = tokens.at(-1)

    if (kind === "plain" && last !== undefined && last.kind === "plain") {
      tokens[tokens.length - 1] = { kind, text: last.text + text, offset: last.offset }
    } else {
      tokens.push({ kind, text, offset: match.index })
    }
  }

  return tokens
}

export const CodeLine = <M>(h: Html.H<M>, line: string) => h.code.class("code-text").children(CodeTokens(h, line))

export const CodeTokens = <M>(h: Html.H<M>, line: string) =>
  line === ""
    ? " "
    : tokenize(line).map((token) =>
        token.kind === "plain"
          ? token.text
          : h.span.key(String(token.offset)).class(`tok-${token.kind}`).children(token.text)
      )
