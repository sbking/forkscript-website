import type { Html } from "@effect/ui/html"

export type TokenKind = "" | "k" | "ty" | "c" | "s" | "n" | "f" | "pr" | "o" | "p"

export interface Token {
  readonly kind: TokenKind
  readonly text: string
}

const KEYWORDS: ReadonlySet<string> = new Set(
  (
    "import export default from const let var function return if else for while do break continue switch case new " +
    "typeof instanceof in of as satisfies type interface async await void delete throw try catch finally class " +
    "extends super static this yield keyof readonly"
  ).split(" ")
)

const LITERALS: ReadonlySet<string> = new Set(["true", "false", "null", "undefined", "NaN", "Infinity"])

const TYPES: ReadonlySet<string> = new Set([
  "string",
  "number",
  "boolean",
  "symbol",
  "any",
  "unknown",
  "never",
  "object",
  "bigint",
])

const COMMENT = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/uy

const QUOTED = /'(?:\\.|[^'\\\n])*'?|"(?:\\.|[^"\\\n])*"?/uy

const REGEX = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\/[a-z]*/uy

const NUMBER = /\d[\w.]*/uy

const WORD = /[A-Za-z_$][\w$]*/uy

const SPACE = /\s+/uy

const OPERATOR =
  /[=]==|!==|\*\*=|\.\.\.|\?\?=|&&=|\|\|=|==|!=|<=|>=|=>|&&|\|\||\?\?|\+\+|--|\+=|-=|\*=|\/=|%=|\*\*|[=+\-*/%<>!&|^~?]/uy

const TEMPLATE_TEXT = /(?:\\[\s\S]|\$(?!\{)|[^`\\$])+/uy

const REGEX_PREV_KEYWORDS: ReadonlySet<string> = new Set([
  "return",
  "case",
  "throw",
  "in",
  "of",
  "typeof",
  "void",
  "delete",
  "new",
  "yield",
  "await",
  "else",
])

const LABEL_TARGETS: ReadonlySet<string> = new Set([
  "for",
  "while",
  "do",
  "switch",
  "if",
  "try",
  "with",
  "const",
  "let",
  "var",
  "return",
  "throw",
  "break",
  "continue",
  "debugger",
])

const match = (pattern: RegExp, source: string, at: number): string | null => {
  pattern.lastIndex = at

  return pattern.exec(source)?.[0] ?? null
}

const skipTrivia = (source: string, at: number): number => {
  let i = at

  while (i < source.length) {
    const space = match(SPACE, source, i)

    if (space !== null) {
      i += space.length
      continue
    }

    const comment = match(COMMENT, source, i)

    if (comment !== null) {
      i += comment.length
      continue
    }

    break
  }

  return i
}

const nextToken = (source: string, at: number) => {
  const i = skipTrivia(source, at)

  if (i >= source.length) {
    return { token: "", end: i }
  }

  if (source.startsWith("?:", i)) {
    return { token: "?:", end: i + 2 }
  }

  return { token: source.charAt(i), end: i + 1 }
}

const canStartRegex = (previous: string, previousKind: TokenKind): boolean =>
  previous === "" ||
  (previousKind === "o" && previous !== "++" && previous !== "--") ||
  previous === "(" ||
  previous === "[" ||
  previous === "{" ||
  previous === "${" ||
  previous === "," ||
  previous === ";" ||
  previous === ":" ||
  REGEX_PREV_KEYWORDS.has(previous)

export const highlightLines = (source: string): readonly (readonly Token[])[] => {
  let currentLine: Token[] = []
  const lines: Token[][] = [currentLine]

  const emit = (kind: TokenKind, text: string) => {
    for (const [index, part] of text.split("\n").entries()) {
      if (index > 0) {
        currentLine = []
        lines.push(currentLine)
      }

      if (part !== "") {
        currentLine.push({ kind, text: part })
      }
    }
  }

  const brackets: string[] = []
  let previous = ""
  let previousKind: TokenKind = ""
  let afterNewline = false
  let sawSwitch = false
  let nextBraceIsSwitch = false
  let sawFunction = false
  let returnTypeDepth: number | null = null
  let returnTypeReady = false
  let returnTypeAngles = 0
  let at = 0

  const trackReturnType = (text: string) => {
    if (returnTypeDepth === null || brackets.length !== returnTypeDepth) {
      return
    }

    if (text === "<") {
      returnTypeAngles += 1
      returnTypeReady = false
    } else if (text === ">" && returnTypeAngles > 0) {
      returnTypeAngles -= 1
      returnTypeReady = returnTypeAngles === 0
    } else if (returnTypeAngles === 0) {
      if (text === "=>" || text === ";" || text === "," || text === "=") {
        returnTypeDepth = null
        returnTypeReady = false
      } else if (text === ":" || text === "|" || text === "&") {
        returnTypeReady = false
      } else if (text !== "{") {
        returnTypeReady = true
      }
    }
  }

  const push = (kind: TokenKind, text: string) => {
    emit(kind, text)
    at += text.length
    previous = text
    previousKind = kind
    afterNewline = false

    if (text !== "switch") {
      sawSwitch = false
    }

    if (text !== ")" && text !== "{") {
      nextBraceIsSwitch = false
    }

    if (sawFunction && (text === "{" || text === ";" || text === "," || text === "=")) {
      sawFunction = false
    }

    trackReturnType(text)
  }

  const templateText = () => {
    const text = match(TEMPLATE_TEXT, source, at)

    if (text !== null) {
      emit("s", text)
      at += text.length
    }

    if (source.startsWith("${", at)) {
      emit("p", "${")
      at += 2
      brackets.push("$")
      previous = "${"
      previousKind = "p"
      afterNewline = false
    } else if (source.charAt(at) === "`") {
      emit("s", "`")
      at += 1
      previous = "`"
      previousKind = "s"
      afterNewline = false
    }
  }

  const isBlockOpening = (): boolean => {
    if (returnTypeDepth !== null && brackets.length === returnTypeDepth && returnTypeAngles === 0 && returnTypeReady) {
      return true
    }

    if (
      previous === ")" ||
      previous === "=>" ||
      previous === "else" ||
      previous === "try" ||
      previous === "finally" ||
      previous === "do" ||
      previous === "}"
    ) {
      return true
    }

    const top = brackets.at(-1)

    if (
      (top === "B{" || top === "S{") &&
      previousKind !== "o" &&
      (previous === "{" || previous === ";" || afterNewline)
    ) {
      return true
    }

    return false
  }

  const isPropertyKey = (next: string, nextEnd: number): boolean => {
    if (next !== ":" && next !== "?:") {
      return false
    }

    if (brackets.at(-1) !== "{") {
      return false
    }

    if (next === ":") {
      const afterColon = match(WORD, source, skipTrivia(source, nextEnd))

      if (afterColon !== null && LABEL_TARGETS.has(afterColon)) {
        return false
      }
    }

    if (previous === "{" || previous === "," || previous === ";" || previous === "readonly") {
      return true
    }

    return (
      afterNewline &&
      previousKind !== "o" &&
      previous !== "case" &&
      previous !== "const" &&
      previous !== "let" &&
      previous !== "var"
    )
  }

  const wordKind = (word: string): TokenKind => {
    const { end: nextEnd, token: next } = nextToken(source, at + word.length)
    const afterDot = previous === "." || previous === "?."

    if (!afterDot && isPropertyKey(next, nextEnd)) {
      return "pr"
    }

    if (!afterDot && KEYWORDS.has(word)) {
      return "k"
    }

    if (LITERALS.has(word)) {
      return "n"
    }

    if (!afterDot && TYPES.has(word)) {
      return "ty"
    }

    if (/^[A-Z]/u.test(word)) {
      return "ty"
    }

    if (next === "(") {
      return "f"
    }

    if (afterDot) {
      return "pr"
    }

    return ""
  }

  const scanTrivia = () => {
    const space = match(SPACE, source, at)

    if (space !== null) {
      emit("", space)
      at += space.length

      if (space.includes("\n")) {
        afterNewline = true
      }

      return true
    }

    const comment = match(COMMENT, source, at)

    if (comment !== null) {
      emit("c", comment)
      at += comment.length

      return true
    }

    return false
  }

  const scanLiteralOrWord = (char: string) => {
    if (char === "`") {
      emit("s", "`")
      at += 1
      templateText()

      return true
    }

    const quoted = match(QUOTED, source, at)

    if (quoted !== null) {
      push("s", quoted)

      return true
    }

    if (char === "/" && canStartRegex(previous, previousKind)) {
      const regex = match(REGEX, source, at)

      if (regex !== null) {
        push("s", regex)

        return true
      }
    }

    const number = match(NUMBER, source, at)

    if (number !== null) {
      push("n", number)

      return true
    }

    const word = match(WORD, source, at)

    if (word !== null) {
      const kind = wordKind(word)
      push(kind, word)

      if (kind === "k" && word === "switch") {
        sawSwitch = true
      }

      if (kind === "k" && word === "function") {
        sawFunction = true
      }

      return true
    }

    return false
  }

  const ordinaryBrace = () => (isBlockOpening() ? "B{" : "{")

  const ordinaryParen = () => (sawFunction ? "F(" : "(")

  const closeBracket = (char: string) => {
    const popped = brackets.pop()
    push("p", char)

    if (char === ")" && popped === "S(") {
      nextBraceIsSwitch = true
    } else if (char === ")" && popped === "F(" && nextToken(source, at).token === ":") {
      returnTypeDepth = brackets.length
      returnTypeReady = false
      returnTypeAngles = 0
    } else if (returnTypeDepth !== null && brackets.length === returnTypeDepth && returnTypeAngles === 0) {
      returnTypeReady = true
    }
  }

  const scanBracket = (char: string) => {
    if (char === "}" && brackets.at(-1) === "$") {
      brackets.pop()
      emit("p", "}")
      at += 1
      templateText()

      return true
    }

    if (char === "{") {
      const block = nextBraceIsSwitch ? "S{" : ordinaryBrace()

      if (block === "B{" && returnTypeDepth !== null && brackets.length === returnTypeDepth && returnTypeAngles === 0) {
        returnTypeDepth = null
        returnTypeReady = false
      }

      brackets.push(block)
      nextBraceIsSwitch = false
      push("p", "{")

      return true
    }

    if (char === "(") {
      brackets.push(sawSwitch ? "S(" : ordinaryParen())
      sawSwitch = false
      sawFunction = false
      push("p", "(")

      return true
    }

    if (char === "[") {
      brackets.push("[")
      push("p", "[")

      return true
    }

    if (char === "}" || char === ")" || char === "]") {
      closeBracket(char)

      return true
    }

    return false
  }

  while (at < source.length) {
    const char = source.charAt(at)

    if (scanTrivia() || scanLiteralOrWord(char) || scanBracket(char)) {
      continue
    }

    if (source.startsWith("?.", at) && !/\d/u.test(source.charAt(at + 2))) {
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

const TokenSpan = <M>(h: Html.H<M>, token: Token) =>
  token.kind === "" ? token.text : h.span.class(`t-${token.kind}`).children(token.text)

export const HighlightedRows = <M>(h: Html.H<M>, source: string, errorLine: number | null) =>
  highlightLines(source).map((tokens, index) =>
    h.div
      .class("code-row", index + 1 === errorLine && "is-error")
      .children(tokens.length === 0 ? "\u200B" : tokens.map((token) => TokenSpan(h, token)))
  )
