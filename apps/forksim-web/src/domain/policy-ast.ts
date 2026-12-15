export const INJECTED_LOOP = "  while (true) {} // injected: never returns"

interface Token {
  readonly text: string
  readonly start: number
  readonly end: number
}

const literalEnd = (source: string, at: number): number => {
  const quote = source.charAt(at)
  let i = at + 1

  while (i < source.length) {
    const c = source.charAt(i)

    if (c === "\\") {
      i += 2
      continue
    }

    if (c === quote) {
      return i + 1
    }

    if (quote !== "`" && c === "\n") {
      return -1
    }

    if (quote === "`" && c === "$" && source[i + 1] === "{") {
      const close = codeEnd(source, i + 2, "}")

      if (close < 0) {
        return -1
      }

      i = close + 1
      continue
    }

    i += 1
  }

  return -1
}

const commentEnd = (source: string, at: number): number => {
  if (source[at + 1] === "/") {
    const newline = source.indexOf("\n", at)

    return newline === -1 ? source.length : newline
  }

  const close = source.indexOf("*/", at + 2)

  return close === -1 ? -1 : close + 2
}

const codeEnd = (source: string, at: number, closing: "}"): number => {
  let depth = 0
  let i = at

  while (i < source.length) {
    const c = source.charAt(i)

    if (c === "/" && (source[i + 1] === "/" || source[i + 1] === "*")) {
      i = commentEnd(source, i)

      if (i < 0) {
        return -1
      }

      continue
    }

    if (c === '"' || c === "'" || c === "`") {
      i = literalEnd(source, i)

      if (i < 0) {
        return -1
      }

      continue
    }

    if (c === "{") {
      depth += 1
    } else if (c === closing) {
      if (depth === 0) {
        return i
      }

      depth -= 1
    }

    i += 1
  }

  return -1
}

const identifierStart = /^[A-Za-z_$]/u

const identifierPart = /[\w$]/u

const tokenize = (source: string): readonly Token[] => {
  const tokens: Token[] = []
  let i = 0

  while (i < source.length) {
    const c = source.charAt(i)

    if (/\s/u.test(c)) {
      i += 1
      continue
    }

    if (c === "/" && (source[i + 1] === "/" || source[i + 1] === "*")) {
      const end = commentEnd(source, i)

      if (end < 0) {
        break
      }

      i = end
      continue
    }

    if (c === '"' || c === "'" || c === "`") {
      const end = literalEnd(source, i)

      if (end < 0) {
        break
      }

      tokens.push({ text: "lit", start: i, end })
      i = end
      continue
    }

    if (identifierStart.test(c)) {
      let end = i + 1

      while (end < source.length && identifierPart.test(source.charAt(end))) {
        end += 1
      }

      tokens.push({ text: source.slice(i, end), start: i, end })
      i = end
      continue
    }

    if (/\d/u.test(c)) {
      let end = i + 1

      while (end < source.length && /[\w.]/u.test(source.charAt(end))) {
        end += 1
      }

      tokens.push({ text: "lit", start: i, end })
      i = end
      continue
    }

    const pair = source.slice(i, i + 2)
    const text = pair === "=>" ? pair : c
    tokens.push({ text, start: i, end: i + text.length })
    i += text.length
  }

  return tokens
}

const opening: ReadonlyMap<string, string> = new Map([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
  ["<", ">"],
])

const skipGroup = (tokens: readonly Token[], at: number): number => {
  const angle = tokens[at]?.text === "<"
  const stack: string[] = []

  for (let i = at; i < tokens.length; i += 1) {
    const text = tokens[i]?.text ?? ""
    const close = opening.get(text)

    if (close !== undefined && (text !== "<" || angle)) {
      stack.push(close)
      continue
    }

    if (text === ")" || text === "]" || text === "}" || (angle && text === ">")) {
      if (stack.pop() !== text) {
        return -1
      }

      if (stack.length === 0) {
        return i + 1
      }
    }
  }

  return -1
}

const typePrefixes = new Set(["|", "&", "keyof", "typeof", "readonly", "unique", "infer", "asserts", "new"])

const skipTypeName = (tokens: readonly Token[], at: number): number => {
  let i = at + 1

  while (tokens[i]?.text === "." && identifierStart.test(tokens[i + 1]?.text ?? "")) {
    i += 2
  }

  return tokens[i]?.text === "<" ? skipGroup(tokens, i) : i
}

const skipTypeAtom = (tokens: readonly Token[], at: number): number => {
  const token = tokens[at]

  if (token === undefined) {
    return -1
  }

  if (token.text === "{" || token.text === "[" || token.text === "(") {
    return skipGroup(tokens, at)
  }

  return identifierStart.test(token.text) ? skipTypeName(tokens, at) : -1
}

const skipType = (tokens: readonly Token[], at: number): number => {
  let i = at

  for (;;) {
    while (i < tokens.length && typePrefixes.has(tokens[i]?.text ?? "")) {
      i += 1
    }

    const start = tokens[i]?.text
    i = skipTypeAtom(tokens, i)

    if (i < 0) {
      return -1
    }

    if (start === "(" && tokens[i]?.text === "=>") {
      return skipType(tokens, i + 1)
    }

    if (tokens[i]?.text === "is") {
      i += 1
      continue
    }

    while (tokens[i]?.text === "[") {
      i = skipGroup(tokens, i)

      if (i < 0) {
        return -1
      }
    }

    if (tokens[i]?.text === "|" || tokens[i]?.text === "&") {
      i += 1
      continue
    }

    return i
  }
}

const bodyAfterFunction = (tokens: readonly Token[], at: number): number => {
  let i = at

  if (tokens[i]?.text === "*") {
    i += 1
  }

  if (identifierStart.test(tokens[i]?.text ?? "")) {
    i += 1
  }

  if (tokens[i]?.text === "<") {
    i = skipGroup(tokens, i)
  }

  if (tokens[i]?.text !== "(") {
    return -1
  }

  i = skipGroup(tokens, i)

  if (tokens[i]?.text === ":") {
    i = skipType(tokens, i + 1)
  }

  const body = tokens[i]

  return body?.text === "{" ? body.start : -1
}

export const policyBodyOpen = (source: string): number => {
  const tokens = tokenize(source)

  for (let at = 0; at + 2 < tokens.length; at += 1) {
    if (tokens[at]?.text !== "export" || tokens[at + 1]?.text !== "default") {
      continue
    }

    const keyword = tokens[at + 2]?.text === "async" ? at + 3 : at + 2

    if (tokens[keyword]?.text === "function") {
      return bodyAfterFunction(tokens, keyword + 1)
    }
  }

  return -1
}

const onlyComment = /^\s*(?:\/\/.*)?$/u

const startsWithLoop = (source: string, open: number): boolean => {
  const newline = source.indexOf("\n", open)

  if (newline === -1) {
    return false
  }

  if (!onlyComment.test(source.slice(open + 1, newline))) {
    return false
  }

  const first = source
    .slice(newline + 1)
    .split("\n")
    .find((line) => line.trim() !== "")

  return first?.trim() === INJECTED_LOOP.trim()
}

export const injectLoop = (source: string): string => {
  const open = policyBodyOpen(source)

  if (open < 0 || startsWithLoop(source, open)) {
    return source
  }

  const newline = source.indexOf("\n", open)
  const lineEnd = newline === -1 ? source.length : newline
  const rest = source.slice(open + 1, lineEnd)

  if (onlyComment.test(rest)) {
    return `${source.slice(0, lineEnd)}\n${INJECTED_LOOP}${source.slice(lineEnd)}`
  }

  return `${source.slice(0, open + 1)}\n${INJECTED_LOOP}\n${source.slice(open + 1)}`
}
