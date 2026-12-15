import type { WorkflowId } from "#domain/flow"

import {
  dunningRecoveryTypeScript,
  spendApprovalTypeScript,
  taxReturnTypeScript,
} from "../guest/workflow.guest.bundle.ts"

const sources = {
  "tax-return": taxReturnTypeScript,
  "spend-approval": spendApprovalTypeScript,
  "dunning-recovery": dunningRecoveryTypeScript,
} as const

export const sourceOf = (workflowId: WorkflowId): string => sources[workflowId]

export const sourceLines = (workflowId: WorkflowId): readonly string[] => sourceOf(workflowId).split("\n")

export const askLine = (workflowId: WorkflowId, askId: string): number =>
  sourceLines(workflowId).findIndex((line) => line.includes(`flow.ask("${askId}"`)) + 1

export const askCount = (workflowId: WorkflowId): number => sourceOf(workflowId).split("flow.ask(").length - 1

export type TokenKind = "plain" | "keyword" | "string" | "number" | "comment" | "call" | "ask"

export interface Token {
  readonly kind: TokenKind
  readonly text: string
}

const tokenPattern =
  /(?<comment>\/\/.*$)|(?<string>"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)|\b(?<keyword>const|let|if|else|while|return|break|continue|try|finally|function|true|false|void|string|number|boolean|Workflow|AskFrame)\b|\b(?<number>\d[\d.]*)\b|(?<ask>flow\.ask|Fx\.define)\b|(?<call>flow\.[a-z]+|householdTax|recompute|track|captured|money|Math\.[a-z]+)\b/gu

const kindOf = (match: RegExpMatchArray): TokenKind => {
  const { groups } = match

  if (groups?.comment !== undefined) {
    return "comment"
  }

  if (groups?.string !== undefined) {
    return "string"
  }

  if (groups?.keyword !== undefined) {
    return "keyword"
  }

  if (groups?.number !== undefined) {
    return "number"
  }

  if (groups?.ask !== undefined) {
    return "ask"
  }

  return "call"
}

const template = (literal: string) => {
  const result: Token[] = []
  let start = 0

  for (const match of literal.matchAll(/\$\{(?<expression>[^{}]*)\}/gu)) {
    result.push(
      { kind: "string", text: literal.slice(start, match.index + 2) },
      ...tokenize(match.groups?.expression ?? "")
    )
    start = match.index + match[0].length - 1
  }

  result.push({ kind: "string", text: literal.slice(start) })

  return result
}

export const tokenize = (line: string): readonly Token[] => {
  const tokens: Token[] = []
  let last = 0

  for (const match of line.matchAll(tokenPattern)) {
    const at = match.index

    if (at > last) {
      tokens.push({ kind: "plain", text: line.slice(last, at) })
    }

    if (match[0].startsWith("`")) {
      tokens.push(...template(match[0]))
    } else {
      tokens.push({ kind: kindOf(match), text: match[0] })
    }

    last = at + match[0].length
  }

  if (last < line.length) {
    tokens.push({ kind: "plain", text: line.slice(last) })
  }

  return tokens
}

const sourceWindow = (total: number, start: number, size: number) => {
  const from = Math.max(1, Math.min(start - 3, total - size + 1))

  return Array.from({ length: Math.min(total, size) }, (_, position) => from + position)
}

export const visibleSourceLines = (total: number, focus: readonly number[], full: boolean) => {
  if (full) {
    return sourceWindow(total, 1, total)
  }

  const active = focus.filter((line) => line > 0)

  if (active.length === 0) {
    return sourceWindow(total, total, 17)
  }

  const low = Math.min(...active)
  const high = Math.max(...active)

  if (high - low > 8) {
    return [...sourceWindow(total, low, 8), 0, ...sourceWindow(total, high, 8)]
  }

  return sourceWindow(total, low, 17)
}

export const askCallSpan = (lines: readonly string[], start: number) => {
  let depth = 0

  for (let at = start; at > 0 && at <= lines.length; at += 1) {
    const code = (lines[at - 1] ?? "").replaceAll(/"(?:[^"\\]|\\.)*"/gu, "")

    for (const char of code) {
      if (char === "(") {
        depth += 1
      }

      if (char === ")") {
        depth -= 1
      }
    }

    if (depth <= 0) {
      return { from: start, to: at }
    }
  }

  return { from: start, to: start }
}
