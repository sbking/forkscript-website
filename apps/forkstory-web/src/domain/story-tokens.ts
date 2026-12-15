import { atIndex } from "#domain/at-index"

export interface Token {
  readonly kind: "ident" | "punct" | "string" | "other"
  readonly text: string
  readonly start: number
  readonly end: number
}

const RegexFollows = new Set([
  "(",
  "[",
  "{",
  ",",
  ";",
  ":",
  "?",
  "=",
  "!",
  "&",
  "|",
  "^",
  "~",
  "+",
  "-",
  "*",
  "%",
  "<",
  ">",
  "=>",
  "return",
  "case",
  "throw",
  "typeof",
  "void",
  "delete",
  "in",
  "of",
  "new",
  "else",
])

const isIdentStart = (ch: string): boolean => /[A-Za-z_$]/u.test(ch)

const isIdentPart = (ch: string): boolean => /[A-Za-z0-9_$]/u.test(ch)

export const lineNumberAt = (source: string, offset: number): number => {
  let line = 1

  for (let i = 0; i < offset && i < source.length; i += 1) {
    if (source[i] === "\n") {
      line += 1
    }
  }

  return line
}

export const tokenizeJs = (source: string): readonly Token[] => {
  const tokens: Token[] = []
  const n = source.length
  let i = 0

  const skipQuoted = (quote: string): void => {
    i += 1

    while (i < n) {
      const ch = source.charAt(i)

      if (ch === "\\") {
        i += 2
        continue
      }

      if (ch === quote) {
        i += 1

        return
      }

      i += 1
    }
  }

  const skipComment = (): boolean => {
    if (source.startsWith("//", i)) {
      const end = source.indexOf("\n", i + 2)
      i = end === -1 ? n : end

      return true
    }

    if (source.startsWith("/*", i)) {
      const end = source.indexOf("*/", i + 2)
      i = end === -1 ? n : end + 2

      return true
    }

    return false
  }

  const skipInterpolation = (): void => {
    i += 2
    let depth = 1

    while (i < n && depth > 0) {
      const c = source.charAt(i)

      if (c === "'" || c === '"') {
        skipQuoted(c)
      } else if (c === "`") {
        skipTemplate()
      } else if (!skipComment()) {
        if (c === "{") {
          depth += 1
        } else if (c === "}") {
          depth -= 1
        }

        i += 1
      }
    }
  }

  const skipTemplate = (): void => {
    i += 1

    while (i < n) {
      const ch = source.charAt(i)

      if (ch === "\\") {
        i += 2
        continue
      }

      if (ch === "`") {
        i += 1

        return
      }

      if (ch === "$" && source[i + 1] === "{") {
        skipInterpolation()
        continue
      }

      i += 1
    }
  }

  const skipRegex = (): void => {
    i += 1
    let inClass = false

    while (i < n) {
      const ch = source.charAt(i)

      if (ch === "\\") {
        i += 2
        continue
      }

      if (ch === "[") {
        inClass = true
      } else if (ch === "]") {
        inClass = false
      } else if (ch === "/" && !inClass) {
        i += 1

        while (i < n && /[a-z]/iu.test(source.charAt(i))) {
          i += 1
        }

        return
      } else if (ch === "\n") {
        return
      }

      i += 1
    }
  }

  const nextKind = (ch: string): Token["kind"] => {
    if (ch === "'" || ch === '"') {
      skipQuoted(ch)

      return "string"
    }

    if (ch === "`") {
      skipTemplate()

      return "string"
    }

    const prev = tokens.at(-1)

    if (ch === "/" && (prev === undefined || RegexFollows.has(prev.text))) {
      skipRegex()

      return "other"
    }

    if (isIdentStart(ch)) {
      do {
        i += 1
      } while (i < n && isIdentPart(source.charAt(i)))

      return "ident"
    }

    if (/[0-9]/u.test(ch)) {
      do {
        i += 1
      } while (i < n && /[0-9a-zA-Z_.]/u.test(source.charAt(i)))

      return "other"
    }

    if (source.startsWith("...", i)) {
      i += 3
    } else if (source.startsWith("=>", i)) {
      i += 2
    } else {
      i += 1
    }

    return "punct"
  }

  while (i < n) {
    const ch = source.charAt(i)

    if (/\s/u.test(ch)) {
      i += 1
    } else if (!skipComment()) {
      const start = i
      const kind = nextKind(ch)
      tokens.push({ kind, text: source.slice(start, i), start, end: i })
    }
  }

  return tokens
}

export const matchClose = (tokens: readonly Token[], open: number, openCh: string, closeCh: string): number => {
  let depth = 0

  for (let i = open; i < tokens.length; i += 1) {
    const t = atIndex(tokens, i)

    if (t.kind === "punct") {
      if (t.text === openCh) {
        depth += 1
      } else if (t.text === closeCh) {
        depth -= 1

        if (depth === 0) {
          return i
        }
      }
    }
  }

  return -1
}

export const isOpening = (text: string) => text === "(" || text === "[" || text === "{"

export const isClosing = (text: string) => text === ")" || text === "]" || text === "}"

export const functionAt = (tokens: readonly Token[], index: number) => {
  if (index < 0 || tokens[index]?.text !== "function") {
    return null
  }

  const name = tokens[index + 1]?.text
  const paramOpen = name === "(" ? index + 1 : index + 2

  if (tokens[paramOpen]?.text !== "(") {
    return null
  }

  const paramClose = matchClose(tokens, paramOpen, "(", ")")

  if (paramClose === -1) {
    return null
  }

  let bodyOpen = paramClose + 1

  if (tokens[bodyOpen]?.text === ":") {
    bodyOpen += 1

    while (bodyOpen < tokens.length && tokens[bodyOpen]?.text !== "{" && tokens[bodyOpen]?.text !== ";") {
      bodyOpen += 1
    }
  }

  if (tokens[bodyOpen]?.text !== "{") {
    return null
  }

  const bodyClose = matchClose(tokens, bodyOpen, "{", "}")

  return bodyClose === -1 ? null : { name, paramOpen, paramClose, bodyOpen, bodyClose }
}

export const entryFunction = (tokens: readonly Token[], name: string) =>
  functionAt(
    tokens,
    tokens.findIndex((token, index) => token.text === "function" && tokens[index + 1]?.text === name)
  )
