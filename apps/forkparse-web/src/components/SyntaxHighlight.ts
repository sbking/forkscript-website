/**
 * A small deterministic highlighter for the code the page shows: the engine's JavaScript, and the three texts the
 * Live Grammar editor holds (a lexicon, a BNF grammar, a regular expression).
 *
 * It splits each line into tokens whose `kind` names a colour role. It never changes the text, so the tokens of a
 * line always join back to exactly that line. That matters for the editor, where the highlighted layer sits under a
 * transparent textarea and must line up with it character for character.
 *
 * Two roles carry meaning beyond syntax: `fork` (cobalt) marks where the parser splits into branches (`choose`,
 * `Parse.choose`, `k.resume`, a grammar's `|`, a regex quantifier) and `abort` (crimson) marks where a branch dies
 * (`fail`, `Parse.fail`, `k.abort`).
 */

export type TokenKind =
  | "plain"
  | "keyword"
  | "string"
  | "interp"
  | "comment"
  | "number"
  | "function"
  | "punctuation"
  | "core"
  | "fork"
  | "abort"
  | "rule"
  | "tag"

export interface Token {
  readonly kind: TokenKind
  readonly text: string
}

export type Language = "javascript" | "lexicon" | "bnf" | "regex"

/** The CSS class each role is drawn with. */
export const tokenClass = (kind: TokenKind): string => `tok-${kind}`

/** Whether a highlighted line holds a fork: such lines get the cobalt accent. */
export const hasFork = (tokens: ReadonlyArray<Token>): boolean => tokens.some((token) => token.kind === "fork")

// ---------------------------------------------------------------------------------------------------------------
// JavaScript
// ---------------------------------------------------------------------------------------------------------------

const KEYWORDS = new Set([
  "break",
  "case",
  "catch",
  "const",
  "continue",
  "default",
  "do",
  "else",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "in",
  "let",
  "new",
  "null",
  "of",
  "return",
  "switch",
  "throw",
  "true",
  "try",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
])

/** The engine's own machinery: the effect, the handler and the shared cells. */
const CORE = new Set(["Fx", "Parse"])

const FORKS = /^(?:Parse\.choose|k\.resume)\b/
const ABORTS = /^(?:Parse\.fail|k\.abort)\b/
const IDENT = /^[A-Za-z_$][\w$]*/
const NUMBER = /^(?:0[xX][\da-fA-F]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)/
const PUNCTUATION = /^(?:=>|\?\.|\.\.\.|[{}()[\];,.:?=<>!+\-*/%&|^~])/

/** Where the string that opens at `start` with `quote` closes (exclusive), or the line's end. */
const stringEnd = (line: string, start: number, quote: string): number => {
  let i = start + 1
  while (i < line.length) {
    const c = line.charAt(i)
    if (c === "\\") i += 2
    else if (c === quote) return i + 1
    else i++
  }
  return line.length
}

/** Where a regex literal that opens at `start` closes, flags included, or -1 when it isn't one. */
const regexEnd = (line: string, start: number): number => {
  let i = start + 1
  let inClass = false
  while (i < line.length) {
    const c = line.charAt(i)
    if (c === "\\") i += 2
    else if (c === "[" || c === "]") {
      inClass = c === "["
      i++
    } else if (c === "/" && !inClass) {
      i++
      while (i < line.length && /[a-z]/.test(line.charAt(i))) i++
      return i
    } else i++
  }
  return -1
}

/** Finds the matching `}` of a `${...}` template interpolation starting at `start` (right after `${`), or `line.length`. */
const interpolationEnd = (line: string, start: number): number => {
  let i = start
  let depth = 1
  while (i < line.length && depth > 0) {
    const c = line.charAt(i)
    if (c === '"' || c === "'") {
      i = stringEnd(line, i, c)
    } else if (c === "`") {
      i = stringEnd(line, i, "`")
    } else if (c === "{") {
      depth++
      i++
    } else if (c === "}") {
      depth--
      if (depth === 0) return i
      i++
    } else {
      i++
    }
  }
  return line.length
}

/** Scans a template literal starting at `start`, highlighting `${...}` expressions with JavaScript tokens. */
const scanTemplate = (line: string, start: number, push: (kind: TokenKind, text: string) => void): number => {
  let segStart = start
  let i = start + 1
  while (i < line.length) {
    const c = line.charAt(i)
    if (c === "\\") {
      i = Math.min(line.length, i + 2)
    } else if (c === "`") {
      push("string", line.slice(segStart, i + 1))
      return i + 1
    } else if (c === "$" && line.charAt(i + 1) === "{") {
      push("string", line.slice(segStart, i))
      push("interp", "${")
      const exprStart = i + 2
      const exprEnd = interpolationEnd(line, exprStart)
      scanJavascript(line.slice(exprStart, exprEnd), push)
      if (exprEnd < line.length && line.charAt(exprEnd) === "}") {
        push("interp", "}")
        i = exprEnd + 1
        segStart = i
      } else {
        return line.length
      }
    } else {
      i++
    }
  }
  push("string", line.slice(segStart))
  return line.length
}

/** Tokenizes a JavaScript line (or `${...}` expression) outside an active block comment. Returns whether a block comment remains open. */
const scanJavascript = (line: string, push: (kind: TokenKind, text: string) => void, start = 0): boolean => {
  /** The last significant token, for telling a regex literal from a division. */
  let previous: Token | null = null
  let i = start
  while (i < line.length) {
    const rest = line.slice(i)
    const c = line.charAt(i)
    const space = /^\s+/.exec(rest)
    if (space !== null) {
      push("plain", space[0])
      i += space[0].length
      continue
    }
    if (rest.startsWith("//")) {
      push("comment", rest)
      break
    }
    if (rest.startsWith("/*")) {
      const close = line.indexOf("*/", i + 2)
      if (close < 0) {
        push("comment", rest)
        return true
      }
      push("comment", line.slice(i, close + 2))
      i = close + 2
      continue
    }
    if (c === '"' || c === "'") {
      const end = stringEnd(line, i, c)
      push("string", line.slice(i, end))
      previous = { kind: "string", text: "" }
      i = end
      continue
    }
    if (c === "`") {
      i = scanTemplate(line, i, push)
      previous = { kind: "string", text: "" }
      continue
    }
    if (c === "/") {
      const regexAllowed =
        previous === null ||
        previous.kind === "keyword" ||
        (previous.kind === "punctuation" && !/[)\]]$/.test(previous.text))
      const end = regexAllowed ? regexEnd(line, i) : -1
      if (end > 0) {
        push("string", line.slice(i, end))
        previous = { kind: "string", text: "" }
        i = end
        continue
      }
    }
    const fork = FORKS.exec(rest)
    if (fork !== null) {
      push("fork", fork[0])
      previous = { kind: "fork", text: fork[0] }
      i += fork[0].length
      continue
    }
    const abort = ABORTS.exec(rest)
    if (abort !== null) {
      push("abort", abort[0])
      previous = { kind: "abort", text: abort[0] }
      i += abort[0].length
      continue
    }
    const ident = IDENT.exec(rest)
    if (ident !== null) {
      const word = ident[0]
      const after = line.slice(i + word.length)
      const kind: TokenKind =
        word === "choose"
          ? "fork"
          : word === "fail"
            ? "abort"
            : KEYWORDS.has(word)
              ? "keyword"
              : CORE.has(word)
                ? "core"
                : /^\s*\(/.test(after)
                  ? "function"
                  : "plain"
      push(kind, word)
      previous = { kind, text: word }
      i += word.length
      continue
    }
    const number = NUMBER.exec(rest)
    if (number !== null) {
      push("number", number[0])
      previous = { kind: "number", text: number[0] }
      i += number[0].length
      continue
    }
    const punctuation = PUNCTUATION.exec(rest)
    const text = punctuation === null ? c : punctuation[0]
    push("punctuation", text)
    previous = { kind: "punctuation", text }
    i += text.length
  }
  return false
}

/** Tokens of one JavaScript line, given whether it starts inside a block comment. Returns that state for the next line. */
const javascriptLine = (line: string, inComment: boolean): { tokens: Array<Token>; inComment: boolean } => {
  const tokens: Array<Token> = []
  const push = (kind: TokenKind, text: string) => {
    const last = tokens[tokens.length - 1]
    if (last !== undefined && last.kind === kind) tokens[tokens.length - 1] = { kind, text: last.text + text }
    else if (text !== "") tokens.push({ kind, text })
  }
  let start = 0
  if (inComment) {
    const close = line.indexOf("*/")
    if (close < 0) return { tokens: [{ kind: "comment", text: line }], inComment: true }
    push("comment", line.slice(0, close + 2))
    start = close + 2
  }
  const staysInComment = scanJavascript(line, push, start)
  return { tokens, inComment: staysInComment }
}

// ---------------------------------------------------------------------------------------------------------------
// The editor's languages
// ---------------------------------------------------------------------------------------------------------------

/** `word: TAG | TAG   # comment`: the word, its tags, and every `|` a fork. */
const lexiconLine = (line: string): Array<Token> => {
  const hash = line.indexOf("#")
  const body = hash < 0 ? line : line.slice(0, hash)
  const comment = hash < 0 ? "" : line.slice(hash)
  const tokens: Array<Token> = []
  const colon = body.indexOf(":")
  if (colon < 0) {
    if (body !== "") tokens.push({ kind: "plain", text: body })
  } else {
    tokens.push({ kind: "rule", text: body.slice(0, colon) })
    tokens.push({ kind: "punctuation", text: ":" })
    for (const part of body.slice(colon + 1).split(/(\|)/)) {
      if (part === "|") tokens.push({ kind: "fork", text: part })
      else if (part !== "") {
        const [, lead = "", tag = "", trail = ""] = /^(\s*)(.*?)(\s*)$/.exec(part) ?? []
        if (lead !== "") tokens.push({ kind: "plain", text: lead })
        if (tag !== "") tokens.push({ kind: "tag", text: tag })
        if (trail !== "") tokens.push({ kind: "plain", text: trail })
      }
    }
  }
  if (comment !== "") tokens.push({ kind: "comment", text: comment })
  return tokens
}

/** The rule names a grammar defines: what its left-hand sides are. */
const ruleNames = (lines: ReadonlyArray<string>): ReadonlySet<string> =>
  new Set(
    lines.flatMap((line) => {
      const match = /^\s*([A-Za-z_][\w']*)\s*(?:->|::=|→)/.exec(line)
      return match?.[1] === undefined ? [] : [match[1]]
    })
  )

/** `LHS -> a b | 'c'   # comment`: rules bold, quoted terminals as strings, token classes as numbers, `|` a fork. */
const bnfLine = (line: string, rules: ReadonlySet<string>): Array<Token> => {
  const tokens: Array<Token> = []
  let i = 0
  while (i < line.length) {
    const rest = line.slice(i)
    const c = line.charAt(i)
    const space = /^\s+/.exec(rest)
    if (space !== null) {
      tokens.push({ kind: "plain", text: space[0] })
      i += space[0].length
      continue
    }
    const quoteOpens = (c === "'" || c === '"') && (i === 0 || /[\s|>=→]/.test(line.charAt(i - 1)))
    const close = quoteOpens ? line.indexOf(c, i + 1) : -1
    if (close > i + 1) {
      tokens.push({ kind: "string", text: line.slice(i, close + 1) })
      i = close + 1
      continue
    }
    if (c === "#") {
      tokens.push({ kind: "comment", text: rest })
      break
    }
    const arrow = /^(?:->|::=|→)/.exec(rest)
    if (arrow !== null) {
      tokens.push({ kind: "punctuation", text: arrow[0] })
      i += arrow[0].length
      continue
    }
    if (c === "|") {
      tokens.push({ kind: "fork", text: c })
      i++
      continue
    }
    const word = /^[^\s|#]+/.exec(rest)?.[0] ?? c
    const kind: TokenKind = rules.has(word) ? "rule" : word === "num" || word === "id" ? "number" : "string"
    tokens.push({ kind, text: word })
    i += word.length
  }
  return tokens
}

/** A pattern: quantifiers and `|` fork, groups and anchors are structure, escapes are literal characters. */
const regexLine = (line: string): Array<Token> => {
  const tokens: Array<Token> = []
  let i = 0
  while (i < line.length) {
    const c = line.charAt(i)
    if (c === "\\") {
      // An escape is one literal character; a lone trailing backslash (an escape half typed) is drawn as typed.
      const escape = line.slice(i, i + 2)
      tokens.push({ kind: "string", text: escape })
      i += escape.length
    } else if ("*+?|".includes(c)) {
      tokens.push({ kind: "fork", text: c })
      i++
    } else if (c === "(" || c === ")") {
      tokens.push({ kind: "punctuation", text: c })
      i++
    } else if (c === "^" || c === "$" || c === ".") {
      tokens.push({ kind: "keyword", text: c })
      i++
    } else {
      const run = /^[^\\*+?|()^$.]+/.exec(line.slice(i))?.[0] ?? c
      tokens.push({ kind: "plain", text: run })
      i += run.length
    }
  }
  return tokens
}

// ---------------------------------------------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------------------------------------------

/** Every line of `lines` as tokens. The tokens of each line join back to exactly that line. */
export const highlightLines = (
  language: Language,
  lines: ReadonlyArray<string>
): ReadonlyArray<ReadonlyArray<Token>> => {
  switch (language) {
    case "javascript": {
      let inComment = false
      return lines.map((line) => {
        const result = javascriptLine(line, inComment)
        inComment = result.inComment
        return result.tokens
      })
    }
    case "lexicon":
      return lines.map(lexiconLine)
    case "bnf": {
      const rules = ruleNames(lines)
      return lines.map((line) => bnfLine(line, rules))
    }
    case "regex":
      return lines.map(regexLine)
  }
}
