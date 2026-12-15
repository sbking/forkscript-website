export type TokenKind = "" | "comment" | "string" | "number" | "keyword" | "call" | "fork" | "builtin" | "prop" | "op"

export interface Token {
  readonly kind: TokenKind
  readonly text: string
}

const keywords = new Set([
  "const",
  "interface",
  "type",
  "as",
  "readonly",
  "let",
  "var",
  "function",
  "return",
  "if",
  "else",
  "for",
  "while",
  "of",
  "in",
  "new",
  "true",
  "false",
  "null",
  "undefined",
  "break",
  "continue",
  "typeof",
  "throw",
  "do",
])

const builtins = new Set(["Fx", "Continuation", "JSON", "Math", "Set", "Array", "number", "boolean", "string", "void"])

const forks = new Set(["nextMove", "handler", "resume"])

const pattern =
  /\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\]|\\.)*`?|\b\d+(?:\.\d+)?\b|[A-Za-z_$][\w$]*|===|!==|=>|<=|>=|&&|\|\||\+\+|--|\.\.\.|[{}()[\].,:;?+\-*/%<>=!]/gu

const kindOf = (text: string, line: string, at: number): TokenKind => {
  if (text.startsWith("//")) {
    return "comment"
  }

  if (/^["'`]/u.test(text)) {
    return "string"
  }

  if (/^\d/u.test(text)) {
    return "number"
  }

  if (!/^[A-Za-z_$]/u.test(text)) {
    return "op"
  }

  if (keywords.has(text)) {
    return "keyword"
  }

  const dotted = line[at - 1] === "."

  if (forks.has(text) && dotted) {
    return "fork"
  }

  if (builtins.has(text)) {
    return "builtin"
  }

  if (/^\s*\(/u.test(line.slice(at + text.length))) {
    return "call"
  }

  return dotted ? "prop" : ""
}

export const highlightLine = (line: string): readonly Token[] => {
  const tokens: Token[] = []
  let last = 0

  for (const match of line.matchAll(pattern)) {
    const at = match.index

    if (at > last) {
      tokens.push({ kind: "", text: line.slice(last, at) })
    }

    const [text] = match
    tokens.push({ kind: kindOf(text, line, at), text })
    last = at + text.length
  }

  if (last < line.length) {
    tokens.push({ kind: "", text: line.slice(last) })
  }

  return tokens
}

export const isFocalLine = (tokens: readonly Token[]): boolean =>
  tokens.some((token) => token.kind === "fork" && token.text !== "handler")

export const highlightLines = (source: string): readonly (readonly Token[])[] => source.split("\n").map(highlightLine)
