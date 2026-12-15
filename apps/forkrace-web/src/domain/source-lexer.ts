type Brace = "block" | "expression" | "object" | "class" | "classExpression" | "template"

type Kind = "word" | "literal" | "operator" | "templateStart" | "templateMiddle" | "templateEnd"

type Close = "header" | "parens" | "ternary" | Brace

export interface SourceToken {
  readonly kind: Kind
  readonly text: string
  readonly start: number
  readonly end: number
  readonly line: number
  readonly enclosing: Brace
  readonly closed?: Close | undefined
}

const expressionWords = new Set([
  "return",
  "await",
  "yield",
  "throw",
  "typeof",
  "void",
  "delete",
  "in",
  "instanceof",
  "of",
  "new",
  "case",
])

const regexpWords = new Set([...expressionWords, "else", "do"])

const restricted = new Set(["return", "yield", "throw"])

const headers = new Set(["if", "while", "for", "with"])

const expressionSigns = new Set([
  "(",
  "[",
  ",",
  "?",
  "!",
  "~",
  "=",
  "+",
  "-",
  "*",
  "/",
  "%",
  "&",
  "|",
  "^",
  "<",
  ">",
  "&&",
  "||",
  "??",
  "==",
  "===",
  "!=",
  "!==",
  "<=",
  ">=",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "**",
  "**=",
  "&&=",
  "||=",
  "??=",
  "...",
])

const regexpSigns = new Set([...expressionSigns, "{", ";", ":", "=>"])

const punctuation = [
  "===",
  "!==",
  "...",
  ">>>",
  "**=",
  "&&=",
  "||=",
  "??=",
  "?.",
  "=>",
  "&&",
  "||",
  "??",
  "==",
  "!=",
  "<=",
  ">=",
  "++",
  "--",
  "**",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
]

const matchAt = (pattern: RegExp, code: string, position: number) => {
  pattern.lastIndex = position

  return pattern.exec(code)?.[0]
}

const quoteEnd = (code: string, start: number, delimiter: string) => {
  let at = start + 1
  let inClass = false

  while (at < code.length) {
    const char = code[at]

    if (char === "\\") {
      at += 2
      continue
    }

    if (delimiter === "/") {
      if (char === "[") {
        inClass = true
      }

      if (char === "]") {
        inClass = false
      }

      if (char === "\n") {
        break
      }
    }

    at += 1

    if (!inClass && char === delimiter) {
      break
    }
  }

  if (delimiter === "/") {
    while (/[a-z]/iu.test(code[at] ?? "")) {
      at += 1
    }
  }

  return at
}

const templateEnd = (code: string, start: number) => {
  let at = start + 1

  while (at < code.length) {
    const char = code[at]

    if (char === "`") {
      return at + 1
    }

    if (char === "$" && code[at + 1] === "{") {
      return at + 2
    }

    at += char === "\\" ? 2 : 1
  }

  return at
}

const isTemplateExpression = (previous: SourceToken) =>
  previous.kind === "templateStart" || previous.kind === "templateMiddle"

const isKeyword = (tokens: readonly SourceToken[], words: ReadonlySet<string>, offset = 1) => {
  const token = tokens.at(-offset)
  const before = tokens.at(-offset - 1)

  return token?.kind === "word" && words.has(token.text) && before?.text !== "." && before?.text !== "?."
}

const startsRegexp = (tokens: readonly SourceToken[]) => {
  const previous = tokens.at(-1)

  if (previous === undefined || isTemplateExpression(previous)) {
    return true
  }

  if (previous.text === ")") {
    return previous.closed === "header"
  }

  if (previous.text === "}") {
    return previous.closed === "block" || previous.closed === "class"
  }

  return regexpSigns.has(previous.text) || isKeyword(tokens, regexpWords)
}

const afterExpressionStart = (tokens: readonly SourceToken[], brace: Brace, line: number, offset = 1) => {
  const previous = tokens.at(-offset)

  if (previous === undefined) {
    return false
  }

  if (isTemplateExpression(previous) || expressionSigns.has(previous.text)) {
    return true
  }

  if (previous.text === ":") {
    return brace === "object" || previous.closed === "ternary"
  }

  return isKeyword(tokens, expressionWords, offset) && !(restricted.has(previous.text) && previous.line < line)
}

const templateKind = (continuation: boolean, open: boolean): Kind => {
  if (open) {
    return continuation ? "templateMiddle" : "templateStart"
  }

  return continuation ? "templateEnd" : "literal"
}

const skipSpace = (code: string, at: number) => {
  if (code.startsWith("//", at)) {
    const end = code.indexOf("\n", at + 2)

    return end === -1 ? code.length : end
  }

  if (code.startsWith("/*", at)) {
    const end = code.indexOf("*/", at + 2)

    return end === -1 ? code.length : end + 2
  }

  let next = at

  while (/\s/u.test(code[next] ?? "")) {
    next += 1
  }

  return next
}

export const scanSource = (code: string) => {
  const tokens: SourceToken[] = []
  const braces: Brace[] = []
  const parens: ("header" | "parens")[] = []
  const classes: { readonly depth: number; readonly expression: boolean }[] = []
  const functions: number[] = []
  const branches: number[] = []
  let ternaries = 0
  let position = 0
  let line = 1

  const current = () => braces.at(-1) ?? "block"

  const advance = (end: number) => {
    const text = code.slice(position, end)
    line += text.split("\n").length - 1
    position = end

    return text
  }

  const push = (kind: Kind, end: number, closed?: Close) => {
    const start = position
    const text = advance(end)
    tokens.push({ kind, text, start, end, line, enclosing: current(), closed })
  }

  const expressionBefore = (offset: number) =>
    tokens.at(-offset)?.text === "=>" || afterExpressionStart(tokens, current(), line, offset)

  const openBrace = (): Brace => {
    if (classes.at(-1)?.depth === parens.length) {
      return classes.pop()?.expression === true ? "classExpression" : "class"
    }

    if (functions.at(-1) === parens.length) {
      functions.pop()

      return "expression"
    }

    return afterExpressionStart(tokens, current(), line) ? "object" : "block"
  }

  const readWord = (word: string) => {
    const previous = tokens.at(-1)

    if (previous?.text !== "." && previous?.text !== "?.") {
      if (word === "class") {
        classes.push({ depth: parens.length, expression: expressionBefore(1) })
      }

      if (word === "function" && expressionBefore(previous?.text === "async" && previous.line === line ? 2 : 1)) {
        functions.push(parens.length)
      }
    }

    push("word", position + word.length)
  }

  const readTemplate = (continuation: boolean) => {
    const end = templateEnd(code, position)
    const open = code[end - 1] === "{"
    push(templateKind(continuation, open), end)

    if (open) {
      braces.push("template")
    }
  }

  const readOperator = (sign: string) => {
    let closed: Close | undefined

    if (sign === "(" || sign === "[" || sign === "{") {
      branches.push(ternaries)
      ternaries = 0

      if (sign === "(") {
        parens.push(isKeyword(tokens, headers) ? "header" : "parens")
      }

      if (sign === "{") {
        braces.push(openBrace())
      }
    }

    if (sign === ")" || sign === "]" || sign === "}") {
      if (sign === ")") {
        closed = parens.pop()
      }

      if (sign === "}") {
        closed = braces.pop()
      }

      if (closed === "template") {
        readTemplate(true)

        return
      }

      ternaries = branches.pop() ?? 0
    }

    if (sign === "?") {
      ternaries += 1
    }

    if (sign === ":" && ternaries > 0) {
      ternaries -= 1
      closed = "ternary"
    }

    push("operator", position + sign.length, closed)
  }

  const words =
    /(?:[\p{ID_Start}$_]|\\u(?:[\da-f]{4}|\{[\da-f]+\}))(?:[\p{ID_Continue}$\u200C\u200D]|\\u(?:[\da-f]{4}|\{[\da-f]+\}))*/iuy

  const numbers = /(?:0[xob][\da-f_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:e[+-]?[\d_]+)?)n?/iuy

  while (position < code.length) {
    const next = skipSpace(code, position)

    if (next !== position) {
      advance(next)
      continue
    }

    const char = code[position] ?? ""
    const word = matchAt(words, code, position)

    if (word !== undefined) {
      readWord(word)
      continue
    }

    const number = matchAt(numbers, code, position)

    if (number !== undefined) {
      push("literal", position + number.length)
    } else if (char === "`") {
      readTemplate(false)
    } else if (char === "'" || char === '"' || (char === "/" && startsRegexp(tokens))) {
      push("literal", quoteEnd(code, position, char))
    } else {
      const pos = position
      readOperator(punctuation.find((sign) => code.startsWith(sign, pos)) ?? char)
    }
  }

  return tokens
}
