/**
 * A small TypeScript lexer for the model editor's highlight layer. It splits source into lines of tokens so the view
 * can render (and the server can prerender) one `div` per line.
 *
 * It tells apart what a reader of a model looks for: keywords, strings, numbers and literals, types, the model API
 * (`m.step`, `m.maybe`, …), function names, property keys and accesses, operators and punctuation. A template
 * literal's `${...}` is lexed as code, so an interpolated expression is colored like any other, between its own
 * `${` and `}` marks.
 */

/**
 * A token's kind, which the view turns into a `t-<kind>` class. `""` is plain text: identifiers and whitespace.
 *
 * - `c` comment, `s` string, `n` number, `l` literal (`true`, `null`, …), `k` keyword, `ty` type
 * - `api` the model API (`m` and its methods), `f` a function's name where it is called or declared
 * - `pr` a property: an object key, or a name after `.` that isn't called
 * - `o` operator, `p` punctuation, `ti` a template literal's `${` and `}`
 */
export type TokenKind = "" | "c" | "s" | "n" | "k" | "l" | "ty" | "api" | "f" | "p" | "o" | "pr" | "ti"

export interface Token {
  readonly kind: TokenKind
  readonly text: string
}

const KEYWORDS: ReadonlySet<string> = new Set(
  (
    "import export default from const let var function return if else for while do break continue switch case new " +
    "typeof instanceof in of as type interface async await void delete throw try catch finally class extends this yield"
  ).split(" ")
)
const LITERALS: ReadonlySet<string> = new Set(["true", "false", "null", "undefined"])
const TYPES: ReadonlySet<string> = new Set([
  "string",
  "number",
  "boolean",
  "any",
  "unknown",
  "never",
  "object",
  "bigint",
])
const API_RECEIVERS: ReadonlySet<string> = new Set(["check", "model", "m", "api"])
const API: ReadonlySet<string> = new Set([
  "spawn",
  "join",
  "yield",
  "waitUntil",
  "locals",
  "step",
  "choose",
  "maybe",
  "exploreAsync",
  "assert",
  "assume",
  "watch",
])

const COMMENT = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y
const QUOTED = /'(?:\\.|[^'\\\n])*'?|"(?:\\.|[^"\\\n])*"?/y
const NUMBER = /\d[\w.]*/y
const WORD = /[A-Za-z_$][\w$]*/y
const SPACE = /\s+/y
const OPERATOR =
  /===|!==|\*\*=|\.\.\.|\?\?=|&&=|\|\|=|==|!=|<=|>=|=>|&&|\|\||\?\?|\+\+|--|\+=|-=|\*=|\/=|%=|\*\*|[=+\-*/%<>!&|^~?]/y
const TEMPLATE_TEXT = /(?:\\[\s\S]|\$(?!\{)|[^`\\$])+/y

/** The first character after `at` that isn't whitespace, or `""` at the end. */
const nextChar = (source: string, at: number): string => /^\s*(.)/.exec(source.slice(at, at + 64))?.[1] ?? ""

/** Whether a generic type argument list and call follow `at`, as in `Fx.define<{ ... }>("Search")`. */
const isGenericCall = (source: string, at: number): boolean => /^\s*<[^<>]+>\s*\(/.test(source.slice(at, at + 64))

/** The word after a `.` that follows `at`, as in `m.step`. */
const memberAfter = (source: string, at: number): string =>
  /^\s*\.\s*([A-Za-z_$][\w$]*)/.exec(source.slice(at, at + 64))?.[1] ?? ""

const match = (pattern: RegExp, source: string, at: number): string | null => {
  pattern.lastIndex = at
  return pattern.exec(source)?.[0] ?? null
}

/** Tokenizes source into lines; a token that spans lines (a comment or template string) is split across them. */
export const highlightLines = (source: string): ReadonlyArray<ReadonlyArray<Token>> => {
  const lines: Array<Array<Token>> = [[]]
  const emit = (kind: TokenKind, text: string) => {
    text.split("\n").forEach((part, index) => {
      if (index > 0) lines.push([])
      const current = lines[lines.length - 1]
      if (part !== "" && current !== undefined) current.push({ kind, text: part })
    })
  }
  // The open brackets, innermost last; `$` is a template literal's `${`, whose `}` resumes the template.
  const brackets: Array<string> = []
  let previous = ""
  let beforePrevious = ""
  let at = 0
  const push = (kind: TokenKind, text: string) => {
    emit(kind, text)
    at += text.length
    beforePrevious = previous
    previous = text
  }

  /** Reads a template literal's text from `at` up to its end or its next `${`. */
  const templateText = () => {
    const text = match(TEMPLATE_TEXT, source, at)
    if (text !== null) {
      emit("s", text)
      at += text.length
    }
    if (source.startsWith("${", at)) {
      emit("ti", "${")
      at += 2
      brackets.push("$")
      previous = "${"
    } else if (source[at] === "`") {
      emit("s", "`")
      at += 1
      previous = "`"
    }
  }

  const wordKind = (word: string): TokenKind => {
    const next = nextChar(source, at + word.length)
    if (previous === "." && API_RECEIVERS.has(beforePrevious) && API.has(word)) return "api"
    if (API_RECEIVERS.has(word) && previous !== "." && API.has(memberAfter(source, at + word.length))) {
      return "api"
    }
    if (word === "defineModel" && previous !== ".") return "api"
    if (previous !== "." && KEYWORDS.has(word)) return "k"
    if (LITERALS.has(word)) return "l"
    if (TYPES.has(word) && previous !== ".") return "ty"
    if (/^[A-Z]/.test(word)) return "ty"
    if (next === "(" || (next === "<" && isGenericCall(source, at + word.length))) return "f"
    if (previous === "." || previous === "?.") return "pr"
    // A key in an object literal or type: `{ token: 1 }`, and the shorthand `{ token }`.
    if (brackets[brackets.length - 1] === "{" && (previous === "{" || previous === ",")) {
      if (next === ":" || next === "," || next === "}" || next === "?") return "pr"
    }
    return ""
  }

  while (at < source.length) {
    const space = match(SPACE, source, at)
    if (space !== null) {
      emit("", space)
      at += space.length
      continue
    }
    const comment = match(COMMENT, source, at)
    if (comment !== null) {
      emit("c", comment)
      at += comment.length
      continue
    }
    const char = source[at]
    if (char === undefined) break
    if (char === "`") {
      emit("s", "`")
      at += 1
      templateText()
      continue
    }
    const quoted = match(QUOTED, source, at)
    if (quoted !== null) {
      push("s", quoted)
      continue
    }
    const number = match(NUMBER, source, at)
    if (number !== null) {
      push("n", number)
      continue
    }
    const word = match(WORD, source, at)
    if (word !== null) {
      push(wordKind(word), word)
      continue
    }
    if (char === "}" && brackets[brackets.length - 1] === "$") {
      brackets.pop()
      emit("ti", "}")
      at += 1
      templateText()
      continue
    }
    if (char === "{" || char === "(" || char === "[") {
      brackets.push(char)
      push("p", char)
      continue
    }
    if (char === "}" || char === ")" || char === "]") {
      brackets.pop()
      push("p", char)
      continue
    }
    if (source.startsWith("?.", at) && !/\d/.test(source[at + 2] ?? "")) {
      push("p", "?.")
      continue
    }
    const operator = match(OPERATOR, source, at)
    if (operator !== null) {
      push("o", operator)
      continue
    }
    push("p", char)
  }
  return lines
}
