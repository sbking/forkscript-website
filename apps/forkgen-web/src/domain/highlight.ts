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

const builtins = new Set(["Math", "Array", "String", "Number", "Boolean", "Object", "JSON", "Fx", "Search"])

const pattern =
  /(?<block>\/\*[\s\S]*?\*\/|\/\*[^\n]*)|(?<line>\/\/[^\n]*)|(?<quoted>"(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)|(?<template>`(?:[^`\\]|\\.)*`?)|(?<number>\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?\b)|(?<api>\bFx\.(?:define|handler|shared|use)\b)|(?<fork>\b(?:(?:gen|g)\.(?:choose|sample)|Search\.choose|k\.resume)\b)|(?<fail>\b(?:(?:gen|g)\.(?:fail|unsat)|Search\.fail|k\.abort)\b)|(?<word>[A-Za-z_$][\w$]*)/gu

const pushTemplate = (text: string, out: Token[]) => {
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
        if (text[j] === "{") {
          depth += 1
        } else if (text[j] === "}") {
          depth -= 1
        }

        j += 1
      }

      if (depth === 0) {
        if (i > chunkStart) {
          out.push({ kind: "string", text: text.slice(chunkStart, i) })
        }

        out.push({ kind: "keyword", text: "${" })
        const inner = text.slice(i + 2, j - 1)

        if (inner.length > 0) {
          for (const tok of tokenizeLine(inner, false).tokens) {
            out.push(tok)
          }
        }

        out.push({ kind: "keyword", text: "}" })
        i = j
        chunkStart = j
        continue
      }
    }

    i += 1
  }

  if (chunkStart < text.length) {
    out.push({ kind: "string", text: text.slice(chunkStart) })
  }
}

const classify = (match: RegExpExecArray, declared: boolean): TokenKind => {
  const group = match.groups

  if (group?.line !== undefined) {
    return "comment"
  }

  if (group?.quoted !== undefined) {
    return "string"
  }

  if (group?.number !== undefined) {
    return "number"
  }

  if (group?.api !== undefined) {
    return "effect"
  }

  if (group?.fork !== undefined) {
    return "fork"
  }

  if (group?.fail !== undefined) {
    return "fail"
  }

  if (declared) {
    return "fn"
  }

  if (keywords.has(match[0])) {
    return "keyword"
  }

  return builtins.has(match[0]) ? "builtin" : ""
}

interface TokenizedLine {
  readonly tokens: readonly Token[]
  readonly inBlockComment: boolean
}

const tokenizeLine = (line: string, inBlockComment: boolean): TokenizedLine => {
  const tokens: Token[] = []
  let start = 0
  let block = inBlockComment

  if (block) {
    const close = line.indexOf("*/")

    if (close === -1) {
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
  let functionKeyword = false
  const slice = start === 0 ? line : line.slice(start)

  for (const match of slice.matchAll(pattern)) {
    const at = start + match.index

    if (at > last) {
      tokens.push({ kind: "", text: line.slice(last, at) })
    }

    const [text] = match
    const blockComment = match.groups?.block
    const template = match.groups?.template

    if (blockComment !== undefined) {
      tokens.push({ kind: "comment", text })

      if (!text.endsWith("*/")) {
        block = true
      }

      functionKeyword = false
      last = at + text.length
      continue
    }

    if (template !== undefined) {
      pushTemplate(template, tokens)
      functionKeyword = false
      last = at + text.length
      continue
    }

    const declared = functionKeyword && /^\s+$/u.test(line.slice(last, at))

    tokens.push({ kind: classify(match, declared), text })
    functionKeyword = text === "function"
    last = at + text.length
  }

  if (last < line.length) {
    tokens.push({ kind: "", text: line.slice(last) })
  }

  return { tokens, inBlockComment: block }
}

export const highlightLine = (line: string): readonly Token[] => tokenizeLine(line, false).tokens

export const highlightLines = (source: string): readonly (readonly Token[])[] => {
  const out: (readonly Token[])[] = []
  let inBlockComment = false

  for (const line of source.split("\n")) {
    const { tokens, inBlockComment: continued } = tokenizeLine(line, inBlockComment)
    out.push(tokens)
    inBlockComment = continued
  }

  return out
}
