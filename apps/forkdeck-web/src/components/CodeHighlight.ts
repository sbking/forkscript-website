/**
 * A small TypeScript highlighter for the engine's source: one line in, typed tokens out, so every code block on the
 * table (the proof card, the folio's excerpt and the rules dialog) colors `playTurn` the same way. It knows only what
 * `playTurn` is written in: keywords, strings and template literals (with their `${…}` holes), numbers, line comments,
 * capitalized types, and the names of called functions.
 */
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

const isIdentStart = (char: string) => /[A-Za-z_$]/.test(char)
const isIdentPart = (char: string) => /[A-Za-z0-9_$]/.test(char)
const isDigit = (char: string) => char >= "0" && char <= "9"

/** Whether the identifier ending before `index` is called: `name(`, or a generic call `name<T>(`. */
const isCall = (line: string, index: number): boolean => {
  let at = index
  while (line[at] === " ") at++
  if (line[at] === "(") return true
  if (line[at] !== "<") return false
  const close = line.indexOf(">", at)
  return close > at && /^[\w\s,|.[\]"]*$/.test(line.slice(at + 1, close)) && line[close + 1] === "("
}

interface Scan {
  readonly tokens: Array<Token>
  readonly end: number
}

/**
 * Scans `line` from `start`. Inside a template literal's `${…}` hole (`inHole`), it stops at the brace that closes
 * the hole, which it leaves for the caller.
 */
const scan = (line: string, start: number, inHole: boolean): Scan => {
  const tokens: Array<Token> = []
  const push = (kind: TokenKind, text: string) => {
    const last = tokens[tokens.length - 1]
    if (last !== undefined && last.kind === kind && (kind === "plain" || kind === "op")) {
      tokens[tokens.length - 1] = { kind, text: last.text + text }
    } else {
      tokens.push({ kind, text })
    }
  }
  let depth = 0
  let previous = ""
  let index = start
  while (index < line.length) {
    const char = line[index]!
    if (inHole && char === "}" && depth === 0) return { tokens, end: index }
    if (char === "/" && line[index + 1] === "/") {
      push("cmt", line.slice(index))
      return { tokens, end: line.length }
    }
    if (char === `"` || char === "'") {
      let at = index + 1
      while (at < line.length && line[at] !== char) at += line[at] === "\\" ? 2 : 1
      push("str", line.slice(index, Math.min(at + 1, line.length)))
      index = at + 1
      previous = "str"
      continue
    }
    if (char === "`") {
      const template = scanTemplate(line, index)
      for (const token of template.tokens) push(token.kind, token.text)
      index = template.end
      previous = "str"
      continue
    }
    if (isDigit(char) && !isIdentPart(line[index - 1] ?? "")) {
      let at = index + 1
      while (at < line.length && (isDigit(line[at]!) || (line[at] === "." && isDigit(line[at + 1] ?? "")))) at++
      push("num", line.slice(index, at))
      index = at
      previous = "num"
      continue
    }
    if (isIdentStart(char)) {
      let at = index + 1
      while (at < line.length && isIdentPart(line[at]!)) at++
      const word = line.slice(index, at)
      const afterDot = previous === "."
      const kind: TokenKind =
        !afterDot && keywords.has(word)
          ? "kw"
          : isCall(line, at)
            ? "fn"
            : /^[A-Z]/.test(word) || builtinTypes.has(word)
              ? "type"
              : previous === "function"
                ? "fn"
                : "plain"
      push(kind, word)
      index = at
      previous = word
      continue
    }
    if (char === " " || char === "\t") {
      push("plain", char)
      index++
      continue
    }
    if (char === "{") depth++
    if (char === "}") depth--
    push(/[(){}[\],;.]/.test(char) ? "plain" : "op", char)
    previous = char
    index++
  }
  return { tokens, end: index }
}

/** A template literal from its opening backtick: its text as a string, each `${…}` hole scanned as code. */
const scanTemplate = (line: string, start: number): Scan => {
  const tokens: Array<Token> = []
  let text = "`"
  let index = start + 1
  while (index < line.length) {
    const char = line[index]!
    if (char === "\\") {
      text += line.slice(index, index + 2)
      index += 2
      continue
    }
    if (char === "`") {
      tokens.push({ kind: "str", text: `${text}\`` })
      return { tokens, end: index + 1 }
    }
    if (char === "$" && line[index + 1] === "{") {
      tokens.push({ kind: "str", text })
      tokens.push({ kind: "op", text: "${" })
      const hole = scan(line, index + 2, true)
      tokens.push(...hole.tokens)
      if (hole.end < line.length) tokens.push({ kind: "op", text: "}" })
      text = ""
      index = hole.end + 1
      continue
    }
    text += char
    index++
  }
  if (text !== "") tokens.push({ kind: "str", text })
  return { tokens, end: index }
}

/** One source line as tokens; joined, their text is exactly the line. */
export const tokenize = (line: string): ReadonlyArray<Token> =>
  scan(line, 0, false).tokens.filter((token) => token.text !== "")

/** How a line of `playTurn` reads on the page: where it pauses for ForkScript, or where it mutates state in place. */
export type LineAccent = "perform" | "mutate" | null

export const lineAccent = (line: string): LineAccent =>
  /\bTurn\.(chooseCard|drawCard)\(/.test(line)
    ? "perform"
    : /(-=|\+=|\.splice\(|\.push\(| \*= |hurtEnemy\(|hurtHero\()/.test(line) && !/^\s*function /.test(line)
      ? "mutate"
      : null

/**
 * A line's highlighted text: one span per token, each colored by its kind. A blank line renders no text at all, so the
 * block's text is the source character for character; its height comes from the stylesheet.
 */
export const CodeText = <M>(h: Html.H<M>, line: string) =>
  h.span
    .class("code-text")
    .children(tokenize(line).map((token) => h.span.class(`tk-${token.kind}`).children(token.text)))

/** A source line on the page, with its real line number. */
export interface NumberedLine {
  readonly no: number
  readonly text: string
}

/**
 * The lines with the indentation they all share taken off (blank lines don't count), so an excerpt from deep inside a
 * function starts at the left edge of a narrow column. Line numbers stay those of the source.
 */
export const dedent = (lines: ReadonlyArray<NumberedLine>): ReadonlyArray<NumberedLine> => {
  const indents = lines.filter((line) => line.text.trim() !== "").map((line) => line.text.match(/^[ \t]*/)![0].length)
  const indent = indents.length === 0 ? 0 : Math.min(...indents)
  return indent === 0 ? lines : lines.map((line) => ({ no: line.no, text: line.text.slice(indent) }))
}

/** A numbered line of code; the number is decoration, out of the selection and the accessibility tree. */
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
