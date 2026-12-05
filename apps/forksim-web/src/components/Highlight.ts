/**
 * A small TypeScript lexer for the policy editor's highlight layer and the engine dialog's code excerpts. It splits
 * source into lines of tokens, so the view renders (and the server prerenders) one row per line, in step with the
 * transparent `textarea` the visitor types into.
 *
 * It tells apart what a reader of a policy looks for: keywords, types, comments, strings, numbers and literals,
 * function and method names, property names, operators and punctuation. A template literal's `${...}` is lexed as
 * code, so an interpolated expression is colored like any other.
 */
import type { Html } from "@effect/ui/html"

/**
 * A token's kind, which the view turns into a `t-<kind>` class. `""` is plain text: identifiers and whitespace.
 *
 * - `k` keyword, `ty` type, `c` comment, `s` string, `n` number or literal (`true`, `null`, …)
 * - `f` a function's name where it is called or declared, `pr` a property name
 * - `o` operator, `p` punctuation
 */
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

const COMMENT = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y
const QUOTED = /'(?:\\.|[^'\\\n])*'?|"(?:\\.|[^"\\\n])*"?/y
// Disjoint character branches keep regex scanning strictly linear (zero backtracking).
const REGEX = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^\/\\\[\n])+\/[a-z]*/y
const NUMBER = /\d[\w.]*/y
const WORD = /[A-Za-z_$][\w$]*/y
const SPACE = /\s+/y
const OPERATOR =
  /===|!==|\*\*=|\.\.\.|\?\?=|&&=|\|\|=|==|!=|<=|>=|=>|&&|\|\||\?\?|\+\+|--|\+=|-=|\*=|\/=|%=|\*\*|[=+\-*/%<>!&|^~?]/y
const TEMPLATE_TEXT = /(?:\\[\s\S]|\$(?!\{)|[^`\\$])+/y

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

/** Skips whitespace and comments from `at`, returning the index of the next code character. */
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

/** The first punctuator or character after trivia at `at` (`?:` kept together), or `""` at the end. */
const nextToken = (source: string, at: number): { readonly token: string; readonly end: number } => {
  const i = skipTrivia(source, at)
  if (i >= source.length) return { token: "", end: i }
  if (source.startsWith("?:", i)) return { token: "?:", end: i + 2 }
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

/** Tokenizes source into lines; a token that spans lines (a comment or a template string) is split across them. */
export const highlightLines = (source: string): ReadonlyArray<ReadonlyArray<Token>> => {
  let currentLine: Array<Token> = []
  const lines: Array<Array<Token>> = [currentLine]
  const emit = (kind: TokenKind, text: string) => {
    text.split("\n").forEach((part, index) => {
      if (index > 0) {
        currentLine = []
        lines.push(currentLine)
      }
      if (part !== "") currentLine.push({ kind, text: part })
    })
  }
  // Open delimiters, innermost last:
  // `{` = object/type literal, `B{` = statement block, `S{` = switch block,
  // `S(` = switch header, `F(` = function parameter list, `$` = template `${`.
  const brackets: Array<string> = []
  let previous = ""
  let previousKind: TokenKind = ""
  let afterNewline = false
  let sawSwitch = false
  let nextBraceIsSwitch = false
  let sawFunction = false
  // Tracks a function return-type annotation (`function f(): ReturnType {`) so its body `{` opens a block without
  // consuming nested type literals (`Array<{ price: number }>`, `number | { a: number }`) or ternary `):`.
  let returnTypeDepth: number | null = null
  let returnTypeReady = false
  let returnTypeAngles = 0
  let at = 0
  const push = (kind: TokenKind, text: string) => {
    emit(kind, text)
    at += text.length
    previous = text
    previousKind = kind
    afterNewline = false
    if (text !== "switch") sawSwitch = false
    if (text !== ")" && text !== "{") nextBraceIsSwitch = false
    if (sawFunction && (text === "{" || text === ";" || text === "," || text === "=")) sawFunction = false
    if (returnTypeDepth !== null && brackets.length === returnTypeDepth) {
      if (text === "<") {
        returnTypeAngles++
        returnTypeReady = false
      } else if (text === ">" && returnTypeAngles > 0) {
        returnTypeAngles--
        if (returnTypeAngles === 0) returnTypeReady = true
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
  }

  /** Reads a template literal's text from `at` up to its end or its next `${`. */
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
    )
      return true
    const top = brackets[brackets.length - 1]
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
    if (next !== ":" && next !== "?:") return false
    if (brackets[brackets.length - 1] !== "{") return false
    // Statement labels (`outer: for (...)`) are never object/type properties.
    if (next === ":") {
      const afterColon = match(WORD, source, skipTrivia(source, nextEnd))
      if (afterColon !== null && LABEL_TARGETS.has(afterColon)) return false
    }
    if (previous === "{" || previous === "," || previous === ";" || previous === "readonly") return true
    // Type members separated by newlines without semicolons (`type Cart = { listPrice: number \n unitCost: number }`).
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
    if (!afterDot && isPropertyKey(next, nextEnd)) return "pr"
    if (!afterDot && KEYWORDS.has(word)) return "k"
    if (LITERALS.has(word)) return "n"
    if (!afterDot && TYPES.has(word)) return "ty"
    if (/^[A-Z]/.test(word)) return "ty"
    if (next === "(") return "f"
    if (afterDot) return "pr"
    return ""
  }

  while (at < source.length) {
    const space = match(SPACE, source, at)
    if (space !== null) {
      emit("", space)
      at += space.length
      if (space.includes("\n")) afterNewline = true
      continue
    }
    const comment = match(COMMENT, source, at)
    if (comment !== null) {
      emit("c", comment)
      at += comment.length
      continue
    }
    const char = source.charAt(at)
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
    if (char === "/" && canStartRegex(previous, previousKind)) {
      const regex = match(REGEX, source, at)
      if (regex !== null) {
        push("s", regex)
        continue
      }
    }
    const number = match(NUMBER, source, at)
    if (number !== null) {
      push("n", number)
      continue
    }
    const word = match(WORD, source, at)
    if (word !== null) {
      const kind = wordKind(word)
      push(kind, word)
      if (kind === "k" && word === "switch") sawSwitch = true
      if (kind === "k" && word === "function") sawFunction = true
      continue
    }
    if (char === "}" && brackets[brackets.length - 1] === "$") {
      brackets.pop()
      emit("p", "}")
      at += 1
      templateText()
      continue
    }
    if (char === "{") {
      const block = nextBraceIsSwitch ? "S{" : isBlockOpening() ? "B{" : "{"
      if (block === "B{" && returnTypeDepth !== null && brackets.length === returnTypeDepth && returnTypeAngles === 0) {
        returnTypeDepth = null
        returnTypeReady = false
      }
      brackets.push(block)
      nextBraceIsSwitch = false
      push("p", "{")
      continue
    }
    if (char === "(") {
      brackets.push(sawSwitch ? "S(" : sawFunction ? "F(" : "(")
      sawSwitch = false
      sawFunction = false
      push("p", "(")
      continue
    }
    if (char === "[") {
      brackets.push("[")
      push("p", "[")
      continue
    }
    if (char === "}" || char === ")" || char === "]") {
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
      continue
    }
    if (source.startsWith("?.", at) && !/\d/.test(source.charAt(at + 2))) {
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

const cache = new Map<string, ReadonlyArray<ReadonlyArray<Token>>>()
const CACHE_SIZE = 24

/**
 * `highlightLines`, remembering its recent answers: a re-render that didn't change the source (a badge, a run
 * landing) doesn't lex it again, and the four domains' editors each keep their own entry.
 */
export const highlightCached = (source: string): ReadonlyArray<ReadonlyArray<Token>> => {
  const hit = cache.get(source)
  if (hit !== undefined) return hit
  const lines = highlightLines(source)
  if (cache.size >= CACHE_SIZE) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
  cache.set(source, lines)
  return lines
}

const TokenSpan = <M>(h: Html.H<M>, token: Token) =>
  token.kind === "" ? token.text : h.span.class(`t-${token.kind}`).children(token.text)

/** Source as highlighted rows, one per line; an empty line keeps its height with a zero-width space. */
export const HighlightedRows = <M>(h: Html.H<M>, source: string, errorLine: number | null) =>
  highlightCached(source).map((tokens, index) =>
    h.div
      .class("code-row", index + 1 === errorLine && "is-error")
      .children(tokens.length === 0 ? "\u200b" : tokens.map((token) => TokenSpan(h, token)))
  )
