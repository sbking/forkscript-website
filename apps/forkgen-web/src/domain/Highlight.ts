/**
 * A small JavaScript/ForkScript tokenizer for the code panel's highlighted backdrop: line and block comments, strings
 * and template literals (with highlighted `${...}` interpolations), numbers, keywords, standard constructors/globals,
 * ForkScript effect/handler primitives (`Fx.define`, `Fx.handler`, `Fx.shared`, `Fx.use`),
 * fork points (`g.choose`, `g.sample`, `Search.choose`, `k.resume`), and rewind/abort points (`g.fail`, `g.unsat`,
 * `Search.fail`, `k.abort`).
 */

export type TokenKind = "" | "comment" | "string" | "number" | "keyword" | "effect" | "fork" | "fail" | "builtin" | "fn"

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
  "try",
  "catch",
  "finally",
  "do",
  "switch",
  "case",
  "default",
  "as",
])

// Constructors and runtime namespaces only — never local parameters like `g`, `config`, or `request`.
const builtins = new Set(["Math", "Array", "String", "Number", "Boolean", "Object", "JSON", "Fx", "Search"])

const pattern =
  /(\/\*[\s\S]*?\*\/|\/\*[^\n]*)|(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)|(`(?:[^`\\]|\\.)*`?)|(\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?\b)|(\bFx\.(?:define|handler|shared|use)\b)|(\b(?:(?:gen|g)\.(?:choose|sample)|Search\.choose|k\.resume)\b)|(\b(?:(?:gen|g)\.(?:fail|unsat)|Search\.fail|k\.abort)\b)|([A-Za-z_$][\w$]*)/g

const pushTemplate = (text: string, out: Array<Token>) => {
  let i = 0
  let chunkStart = 0
  while (i < text.length) {
    if (text[i] === "\\" && i + 1 < text.length) {
      i += 2
      continue
    }
    if (text[i] === "$" && text[i + 1] === "{") {
      let depth = 1
      let j = i + 2
      while (j < text.length && depth > 0) {
        if (text[j] === "{") depth++
        else if (text[j] === "}") depth--
        j++
      }
      if (depth === 0) {
        if (i > chunkStart) out.push({ kind: "string", text: text.slice(chunkStart, i) })
        out.push({ kind: "keyword", text: "${" })
        const inner = text.slice(i + 2, j - 1)
        if (inner.length > 0) {
          for (const tok of tokenizeLine(inner, false).tokens) out.push(tok)
        }
        out.push({ kind: "keyword", text: "}" })
        i = j
        chunkStart = j
        continue
      }
    }
    i++
  }
  if (chunkStart < text.length) out.push({ kind: "string", text: text.slice(chunkStart) })
}

const tokenizeLine = (
  line: string,
  inBlockComment: boolean
): { readonly tokens: ReadonlyArray<Token>; readonly inBlockComment: boolean } => {
  const tokens: Array<Token> = []
  let start = 0
  let block = inBlockComment

  if (block) {
    const close = line.indexOf("*/")
    if (close < 0) {
      return {
        tokens: line.length === 0 ? [] : [{ kind: "comment", text: line }],
        inBlockComment: true,
      }
    }
    tokens.push({ kind: "comment", text: line.slice(0, close + 2) })
    start = close + 2
    block = false
  }

  let last = start
  let previous: string | null = null
  const slice = start === 0 ? line : line.slice(start)

  for (const match of slice.matchAll(pattern)) {
    const at = start + match.index
    if (at > last) tokens.push({ kind: "", text: line.slice(last, at) })
    const [text, blockComment, lineComment, string, template, number, effectCall, fork, fail, word] = match
    if (blockComment !== undefined) {
      tokens.push({ kind: "comment", text })
      if (!text.endsWith("*/")) block = true
      previous = null
      last = at + text.length
      continue
    }
    if (template !== undefined) {
      pushTemplate(template, tokens)
      previous = null
      last = at + text.length
      continue
    }
    const declared = previous === "function" && /^\s+$/.test(line.slice(last, at))
    const kind: TokenKind =
      lineComment !== undefined
        ? "comment"
        : string !== undefined
          ? "string"
          : number !== undefined
            ? "number"
            : effectCall !== undefined
              ? "effect"
              : fork !== undefined
                ? "fork"
                : fail !== undefined
                  ? "fail"
                  : word !== undefined && declared
                    ? "fn"
                    : word !== undefined && keywords.has(word)
                      ? "keyword"
                      : word !== undefined && builtins.has(word)
                        ? "builtin"
                        : ""
    tokens.push({ kind, text })
    previous = word ?? null
    last = at + text.length
  }

  if (last < line.length) tokens.push({ kind: "", text: line.slice(last) })
  return { tokens, inBlockComment: block }
}

/** One line's tokens (single-line helper). */
export const highlightLine = (line: string): ReadonlyArray<Token> => tokenizeLine(line, false).tokens

/** Every line of `source`, tokenized with multi-line block comment state preserved across lines. */
export const highlightLines = (source: string): ReadonlyArray<ReadonlyArray<Token>> => {
  const out: Array<ReadonlyArray<Token>> = []
  let inBlockComment = false
  for (const line of source.split("\n")) {
    const next = tokenizeLine(line, inBlockComment)
    out.push(next.tokens)
    inBlockComment = next.inBlockComment
  }
  return out
}
