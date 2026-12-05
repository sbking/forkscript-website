/**
 * A focused JavaScript tokenizer for the Code dialog: comments, strings, numbers, keywords, operators/punctuation,
 * property accesses, function calls, and the three calls where ForkScript pauses, captures and resumes the game
 * (`nextMove`, `handler`, `resume`), which the dialog highlights so a reader spots where a turn forks at a glance.
 * Each line is tokenized on its own: the samples it shows have no multi-line strings or comments.
 */

export type TokenKind = "" | "comment" | "string" | "number" | "keyword" | "call" | "fork" | "builtin" | "prop" | "op"

export interface Token {
  readonly kind: TokenKind
  readonly text: string
}

const keywords = new Set([
  "const",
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
const builtins = new Set(["Fx", "Continuation", "JSON", "Math", "Set", "Array"])
const forks = new Set(["nextMove", "handler", "resume"])

const pattern =
  /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|`(?:[^`\\]|\\.)*`?)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)|(===|!==|=>|<=|>=|&&|\|\||\+\+|--|\.\.\.|[{}()[\].,:;?+\-*/%<>=!])/g

/** One line's tokens, whitespace gaps included, so the tokens' texts join back verbatim to the line. */
export const highlightLine = (line: string): ReadonlyArray<Token> => {
  const tokens: Array<Token> = []
  let last = 0
  for (const match of line.matchAll(pattern)) {
    const at = match.index
    if (at > last) tokens.push({ kind: "", text: line.slice(last, at) })
    const [text, comment, string, number, word, op] = match
    const called = word !== undefined && /^\s*\(/.test(line.slice(at + text.length))
    const dotted = at > 0 && line[at - 1] === "."
    const kind: TokenKind =
      comment !== undefined
        ? "comment"
        : string !== undefined
          ? "string"
          : number !== undefined
            ? "number"
            : op !== undefined
              ? "op"
              : word === undefined
                ? ""
                : keywords.has(word)
                  ? "keyword"
                  : forks.has(word) && dotted
                    ? "fork"
                    : builtins.has(word)
                      ? "builtin"
                      : called
                        ? "call"
                        : dotted
                          ? "prop"
                          : ""
    tokens.push({ kind, text })
    last = at + text.length
  }
  if (last < line.length) tokens.push({ kind: "", text: line.slice(last) })
  return tokens
}

/** Whether a tokenized line holds one of ForkScript's pause, capture, or fork operations. */
export const isFocalLine = (tokens: ReadonlyArray<Token>): boolean => tokens.some((token) => token.kind === "fork")

/** Every line of `source`, tokenized. */
export const highlightLines = (source: string): ReadonlyArray<ReadonlyArray<Token>> =>
  source.split("\n").map(highlightLine)
