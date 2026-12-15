export type TokenKind = "kw" | "await" | "str" | "com" | "num" | "ctx" | "call" | "fn" | "type" | "plain"

export interface Token {
  readonly kind: TokenKind
  readonly text: string
  readonly start: number
}

const keywords = new Set([
  "import",
  "type",
  "from",
  "export",
  "default",
  "async",
  "function",
  "const",
  "let",
  "var",
  "if",
  "else",
  "return",
  "try",
  "catch",
  "finally",
  "null",
  "true",
  "false",
  "new",
  "throw",
  "for",
  "of",
  "while",
  "void",
])

const tokenPattern =
  /(?<comment>\/\/.*$)|(?<string>"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(?<number>\b\d+(?:\.\d+)?\b)|(?<word>[A-Za-z_$][\w$]*)|\s+|./gu

const wordKind = (word: string, after: string, previous: string): TokenKind => {
  if (word === "await") {
    return "await"
  }

  if (keywords.has(word)) {
    return "kw"
  }

  if (word === "ctx") {
    return "ctx"
  }

  if (/^\s*\(/u.test(after)) {
    return previous === "." ? "call" : "fn"
  }

  return /^[A-Z]/u.test(word) ? "type" : "plain"
}

const classify = (match: RegExpExecArray, line: string, previous: string): TokenKind => {
  const { groups } = match

  if (groups?.comment !== undefined) {
    return "com"
  }

  if (groups?.string !== undefined) {
    return "str"
  }

  if (groups?.number !== undefined) {
    return "num"
  }

  if (groups?.word !== undefined) {
    return wordKind(groups.word, line.slice(match.index + groups.word.length), previous)
  }

  return "plain"
}

export const tokenize = (line: string): readonly Token[] => {
  const tokens: Token[] = []
  let previous = ""

  for (const match of line.matchAll(tokenPattern)) {
    const [text] = match
    const kind = classify(match, line, previous)
    const last = tokens.at(-1)

    if (last?.kind === "plain" && kind === "plain") {
      tokens[tokens.length - 1] = { ...last, text: last.text + text }
    } else {
      tokens.push({ kind, text, start: match.index })
    }

    if (text.trim() !== "") {
      previous = text
    }
  }

  return tokens
}
