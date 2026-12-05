/**
 * A small, deterministic TypeScript and JavaScript tokenizer for every code surface on the page: the model panel, the
 * Edit Model editor's highlighted backdrop, and the engine source in How it works.
 *
 * It reads the whole source once, so a block comment or a template literal that runs across lines stays one kind,
 * then hands back one token list per line. The probabilistic calls (`p.flip`, `p.categorical`, `p.uniformInt`,
 * `p.observe`, `p.factor`) are their own kind, so the places where the model branches or weighs evidence stand out.
 */

export type TokenKind = "plain" | "keyword" | "prob" | "string" | "number" | "comment" | "type"

export interface Token {
  readonly kind: TokenKind
  readonly text: string
}

/** The `p.*` calls a model makes: each one is a point where a solver branches, samples or weighs a path. */
export const probCalls: ReadonlyArray<string> = ["categorical", "uniformInt", "flip", "observe", "factor"]

/** Continuation methods highlighted in engine handler excerpts (`k.resume`, `k.abort`, `k.clone`). */
const continuationCalls: ReadonlyArray<string> = ["resume", "abort", "clone"]

/** ForkScript handler-wiring calls highlighted in engine excerpts (`Fx.handler`, `Fx.use`). */
const handlerCalls = new Map<string, ReadonlyArray<string>>([
  ["Fx", ["define", "handler", "collector", "intercept", "shared", "use"]],
])

const keywords = new Set([
  "as",
  "async",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "default",
  "delete",
  "do",
  "else",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "from",
  "function",
  "if",
  "import",
  "in",
  "instanceof",
  "interface",
  "let",
  "new",
  "null",
  "of",
  "return",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "type",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
  "yield",
])

/** Built-in objects and type names that read as types even when they aren't capitalized. */
const builtinTypes = new Set(["number", "string", "boolean", "unknown", "never", "any", "object", "symbol", "bigint"])

/** A capitalized word with a lowercase letter after it (`Prob`, `Math`, `Array`): a type or a built-in object. */
const isTypeName = (word: string): boolean =>
  builtinTypes.has(word) || /^[A-Z][A-Za-z0-9_$]*[a-z][A-Za-z0-9_$]*$/.test(word)

const isIdentStart = (c: string): boolean => /[A-Za-z_$]/.test(c)
const isIdent = (c: string): boolean => /[A-Za-z0-9_$]/.test(c)
const isDigit = (c: string): boolean => c >= "0" && c <= "9"

/** Every token of `source`, in order. Concatenated, their texts are `source` exactly. */
export const tokenize = (source: string): ReadonlyArray<Token> => {
  const tokens: Array<Token> = []
  const push = (kind: TokenKind, text: string) => {
    if (text === "") return
    const last = tokens[tokens.length - 1]
    // Adjacent plain text merges, so the token count stays small and the output stable.
    if (last !== undefined && last.kind === kind && kind === "plain")
      tokens[tokens.length - 1] = { kind, text: last.text + text }
    else tokens.push({ kind, text })
  }
  const n = source.length
  let i = 0
  while (i < n) {
    const c = source[i]!
    const next = source[i + 1]
    if (c === "/" && next === "/") {
      const end = source.indexOf("\n", i)
      const stop = end < 0 ? n : end
      push("comment", source.slice(i, stop))
      i = stop
      continue
    }
    if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2)
      const stop = end < 0 ? n : end + 2
      push("comment", source.slice(i, stop))
      i = stop
      continue
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1
      while (j < n) {
        const d = source[j]!
        if (d === "\\") {
          j += 2
          continue
        }
        if (d === c) {
          j += 1
          break
        }
        // A quoted string never runs past its line; a template literal may.
        if (d === "\n" && c !== "`") break
        j += 1
      }
      push("string", source.slice(i, Math.min(j, n)))
      i = Math.min(j, n)
      continue
    }
    if (isDigit(c) || (c === "." && next !== undefined && isDigit(next) && !isIdent(source[i - 1] ?? " "))) {
      if (i > 0 && isIdent(source[i - 1]!)) {
        push("plain", c)
        i += 1
        continue
      }
      let j = i
      if (c === "0" && (next === "x" || next === "X")) {
        j += 2
        while (j < n && /[0-9a-fA-F_]/.test(source[j]!)) j += 1
      } else {
        while (j < n && /[0-9_]/.test(source[j]!)) j += 1
        if (source[j] === "." && isDigit(source[j + 1] ?? "")) {
          j += 1
          while (j < n && /[0-9_]/.test(source[j]!)) j += 1
        }
        if ((source[j] === "e" || source[j] === "E") && /[-+0-9]/.test(source[j + 1] ?? "")) {
          j += 2
          while (j < n && isDigit(source[j]!)) j += 1
        }
      }
      push("number", source.slice(i, j))
      i = j
      continue
    }
    if (isIdentStart(c)) {
      let j = i + 1
      while (j < n && isIdent(source[j]!)) j += 1
      const word = source.slice(i, j)
      const member = source[i - 1] === "." && source[i - 2] !== "."
      // `p.flip` / `prob.flip` and their siblings, but not `top.flip` or `p.flipper`.
      if ((word === "p" || word === "prob") && source[j] === "." && !member) {
        let k = j + 1
        while (k < n && isIdent(source[k]!)) k += 1
        const call = source.slice(j + 1, k)
        if (probCalls.includes(call)) {
          push("prob", source.slice(i, k))
          i = k
          continue
        }
      }
      // `k.resume`, `k.abort`, `k.clone` (including `stop.k.clone`).
      if (word === "k" && source[j] === ".") {
        let k = j + 1
        while (k < n && isIdent(source[k]!)) k += 1
        const call = source.slice(j + 1, k)
        if (continuationCalls.includes(call)) {
          push("prob", source.slice(i, k))
          i = k
          continue
        }
      }
      // `Fx.define`, `Fx.handler`, `Fx.shared`, `Fx.use`.
      const methods = !member && source[j] === "." ? handlerCalls.get(word) : undefined
      if (methods !== undefined) {
        let k = j + 1
        while (k < n && isIdent(source[k]!)) k += 1
        const call = source.slice(j + 1, k)
        if (methods.includes(call)) {
          push("prob", source.slice(i, k))
          i = k
          continue
        }
      }
      push(!member && keywords.has(word) ? "keyword" : isTypeName(word) ? "type" : "plain", word)
      i = j
      continue
    }
    push("plain", c)
    i += 1
  }
  return tokens
}

/**
 * `source` as lines of tokens, split at each newline: a multi-line comment or template literal becomes one token per
 * line, all of its kind. An empty line is an empty list.
 */
export const highlightLines = (source: string): ReadonlyArray<ReadonlyArray<Token>> => {
  const lines: Array<Array<Token>> = [[]]
  for (const token of tokenize(source)) {
    const parts = token.text.split("\n")
    parts.forEach((part, index) => {
      if (index > 0) lines.push([])
      if (part !== "") lines[lines.length - 1]!.push({ kind: token.kind, text: part })
    })
  }
  return lines
}

/** One contiguous run of a source's lines: the first one's 1-based number, and the lines. */
export interface SourceExcerpt {
  readonly start: number
  readonly lines: ReadonlyArray<string>
}

/**
 * The function declared by the first line starting with `opening`, through its closing `}` on a line of its own at
 * the same indentation, or `null` when the source has no such function.
 */
export const functionExcerpt = (source: string, opening: string): SourceExcerpt | null => {
  const lines = source.split("\n")
  const start = lines.findIndex((line) => line.trimStart().startsWith(opening))
  if (start < 0) return null
  const indent = /^\s*/.exec(lines[start]!)?.[0] ?? ""
  const end = lines.findIndex((line, index) => index > start && line === `${indent}}`)
  if (end < 0) return null
  return { start: start + 1, lines: lines.slice(start, end + 1) }
}

/**
 * The code worth reading in a model's source: the function `opening` names, or, when an edit renamed or removed it,
 * everything after the leading imports and blank lines. Line numbers stay the file's.
 */
export const modelExcerpt = (source: string, opening: string): SourceExcerpt => {
  const found = functionExcerpt(source, opening) ?? functionExcerpt(source, "export function model(")
  if (found !== null) return found
  const lines = source.split("\n")
  let first = 0
  let inImport = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim()
    if (inImport) {
      if (/from\s+["'][^"']+["']/.test(line) || line.endsWith(";")) inImport = false
      first = i + 1
      continue
    }
    if (line.startsWith("import ")) {
      inImport = !/from\s+["'][^"']+["']/.test(line) && !/^import\s+["']/.test(line)
      first = i + 1
      continue
    }
    if (line === "") {
      if (i === first) first = i + 1
      continue
    }
    break
  }
  const rest = lines.slice(first)
  return rest.length === 0 ? { start: 1, lines } : { start: first + 1, lines: rest }
}
