import type { Html } from "@effect/ui/html"

const Keywords = new Set([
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

const tokenPattern = /(\/\/.*$)|("(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)|(\s+)|(.)/g

type Token = {
  readonly kind: "indent" | "comment" | "string" | "number" | "keyword" | "type" | "plain"
  readonly text: string
}

/**
 * Splits one line of TypeScript into the few kinds the margin colours. Plain text for anything it doesn't know. The
 * line's leading whitespace is its own `indent` token, so a narrow margin can tighten indentation without touching
 * the spaces inside the line (the comment columns).
 */
export const tokenize = (line: string): ReadonlyArray<Token> => {
  const tokens: Array<Token> = []
  for (const match of line.matchAll(tokenPattern)) {
    const [text, comment, string, number, word, space] = match
    const kind =
      space !== undefined && match.index === 0
        ? "indent"
        : comment !== undefined
          ? "comment"
          : string !== undefined
            ? "string"
            : number !== undefined
              ? "number"
              : word !== undefined && Keywords.has(word)
                ? "keyword"
                : word !== undefined && /^[A-Z]/.test(word)
                  ? "type"
                  : "plain"
    const last = tokens[tokens.length - 1]
    if (kind === "plain" && last !== undefined && last.kind === "plain") {
      tokens[tokens.length - 1] = { kind, text: last.text + text }
    } else {
      tokens.push({ kind, text })
    }
  }
  return tokens
}

/** One line of code, coloured. */
export const CodeLine = <M>(h: Html.H<M>, line: string) => h.code.class("code-text").children(CodeTokens(h, line))

/** One line's coloured tokens, unwrapped: for a caller that lays the lines out itself (the editor's highlight). */
export const CodeTokens = <M>(h: Html.H<M>, line: string) =>
  line === ""
    ? " "
    : tokenize(line).map((token, index) =>
        token.kind === "plain" ? token.text : h.span.key(String(index)).class(`tok-${token.kind}`).children(token.text)
      )
