export type TokenKind = "" | "c" | "s" | "n" | "k" | "l" | "ty" | "api" | "f" | "p" | "o" | "pr" | "ti"

export interface Token {
  readonly kind: TokenKind
  readonly text: string
  readonly offset: number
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

const COMMENT = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/uy

const QUOTED = /'(?:\\.|[^'\\\n])*'?|"(?:\\.|[^"\\\n])*"?/uy

const NUMBER = /\d[\w.]*/uy

const WORD = /[A-Za-z_$][\w$]*/uy

const SPACE = /\s+/uy

const OPERATOR =
  /[=]==|!==|\*\*=|\.\.\.|\?\?=|&&=|\|\|=|==|!=|<=|>=|=>|&&|\|\||\?\?|\+\+|--|\+=|-=|\*=|\/=|%=|\*\*|[=+\-*/%<>!&|^~?]/uy

const TEMPLATE_TEXT = /(?:\\[\s\S]|\$(?!\{)|[^`\\$])+/uy

const nextChar = (source: string, at: number): string => /^\s*(?<next>.)/u.exec(source.slice(at, at + 64))?.[1] ?? ""

const isGenericCall = (source: string, at: number): boolean => /^\s*<[^<>]+>\s*\(/u.test(source.slice(at, at + 64))

const memberAfter = (source: string, at: number): string =>
  /^\s*\.\s*(?<member>[A-Za-z_$][\w$]*)/u.exec(source.slice(at, at + 64))?.[1] ?? ""

const match = (pattern: RegExp, source: string, at: number): string | null => {
  pattern.lastIndex = at

  return pattern.exec(source)?.[0] ?? null
}

export const highlightLines = (source: string): readonly (readonly Token[])[] => {
  const lines: Token[][] = [[]]

  let cursor = 0

  const emit = (kind: TokenKind, text: string) => {
    for (const [index, part] of text.split("\n").entries()) {
      if (index > 0) {
        lines.push([])
      }

      const current = lines.at(-1)

      if (part !== "" && current !== undefined) {
        current.push({ kind, text: part, offset: cursor })
        cursor += part.length
      }
    }
  }

  const brackets: string[] = []
  let previous = ""
  let beforePrevious = ""
  let at = 0

  const push = (kind: TokenKind, text: string) => {
    emit(kind, text)
    at += text.length
    beforePrevious = previous
    previous = text
  }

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

    const receiver = API_RECEIVERS.has(word) && API.has(memberAfter(source, at + word.length))

    if ((previous === "." && API_RECEIVERS.has(beforePrevious) && API.has(word)) || (previous !== "." && receiver)) {
      return "api"
    }

    if (previous !== "." && KEYWORDS.has(word)) {
      return "k"
    }

    if (LITERALS.has(word)) {
      return "l"
    }

    if ((TYPES.has(word) && previous !== ".") || /^[A-Z]/u.test(word)) {
      return "ty"
    }

    if (next === "(" || (next === "<" && isGenericCall(source, at + word.length))) {
      return "f"
    }

    const field = brackets.at(-1) === "{" && ["{", ","].includes(previous) && [":", ",", "}", "?"].includes(next)

    return field || [".", "?."].includes(previous) ? "pr" : ""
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

    if (char === undefined) {
      break
    }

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

    if (char === "}" && brackets.at(-1) === "$") {
      brackets.pop()
      emit("ti", "}")
      at += 1
      templateText()
      continue
    }

    if ("{([".includes(char)) {
      brackets.push(char)
      push("p", char)
      continue
    }

    if ("})]".includes(char)) {
      brackets.pop()
      push("p", char)
      continue
    }

    if (source.startsWith("?.", at) && !/\d/u.test(source[at + 2] ?? "")) {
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
