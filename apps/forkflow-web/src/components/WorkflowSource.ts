import type { WorkflowId } from "#domain/Flow"

/**
 * The straight-line workflows as the page shows them: each one's TypeScript exactly as written in
 * `workflow.guest.ts` (checked in by `build-guest.ts`), the line each `flow.ask(...)` sits on, and a small tokenizer for
 * the source panel's syntax colours.
 */
import {
  dunningRecoveryTypeScript,
  spendApprovalTypeScript,
  taxReturnTypeScript,
} from "../guest/workflow.guest.bundle.ts"

const sources: { readonly [K in WorkflowId]: string } = {
  "tax-return": taxReturnTypeScript,
  "spend-approval": spendApprovalTypeScript,
  "dunning-recovery": dunningRecoveryTypeScript,
}

const linesOf: { readonly [K in WorkflowId]: ReadonlyArray<string> } = {
  "tax-return": taxReturnTypeScript.split("\n"),
  "spend-approval": spendApprovalTypeScript.split("\n"),
  "dunning-recovery": dunningRecoveryTypeScript.split("\n"),
}

export const sourceOf = (workflowId: WorkflowId): string => sources[workflowId]

export const sourceLines = (workflowId: WorkflowId): ReadonlyArray<string> => linesOf[workflowId]

/** The 1-based line of the workflow's source that calls `flow.ask("<askId>", ...)`, or 0 when none does. */
export const askLine = (workflowId: WorkflowId, askId: string): number =>
  linesOf[workflowId].findIndex((line) => line.includes(`flow.ask("${askId}"`)) + 1

/** How many `flow.ask(` calls the workflow's source makes. */
export const askCount = (workflowId: WorkflowId): number => sources[workflowId].split("flow.ask(").length - 1

export type TokenKind = "plain" | "keyword" | "string" | "number" | "comment" | "call" | "ask"

export interface Token {
  readonly kind: TokenKind
  readonly text: string
}

const tokenPattern =
  /(\/\/.*$)|("(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`)|\b(const|let|if|else|while|return|break|continue|try|finally|function|true|false|void)\b|\b(\d[\d.]*)\b|(flow\.ask)\b|(flow\.[a-z]+|householdTax|recompute|money|Math\.[a-z]+)\b/g

/** Splits a backtick template literal so `${...}` interpolations tokenize as code rather than flat string green. */
const tokenizeTemplate = (literal: string): Array<Token> => {
  const tokens: Array<Token> = []
  let index = 0
  let chunkStart = 0
  while (index < literal.length) {
    if (literal[index] === "\\" && index + 1 < literal.length) {
      index += 2
      continue
    }
    if (literal[index] === "$" && literal[index + 1] === "{") {
      if (index > chunkStart) tokens.push({ kind: "string", text: literal.slice(chunkStart, index) })
      tokens.push({ kind: "plain", text: "${" })
      const exprStart = index + 2
      let depth = 1
      index = exprStart
      while (index < literal.length && depth > 0) {
        if (literal[index] === "{") depth++
        else if (literal[index] === "}") depth--
        if (depth > 0) index++
      }
      if (index > exprStart) tokens.push(...tokenize(literal.slice(exprStart, index)))
      if (index < literal.length && literal[index] === "}") {
        tokens.push({ kind: "plain", text: "}" })
        index++
      }
      chunkStart = index
      continue
    }
    index++
  }
  if (chunkStart < literal.length) tokens.push({ kind: "string", text: literal.slice(chunkStart) })
  return tokens
}

/** One source line as coloured tokens; their texts concatenate back to the line. */
export const tokenize = (line: string): ReadonlyArray<Token> => {
  const tokens: Array<Token> = []
  let last = 0
  for (const match of line.matchAll(tokenPattern)) {
    const at = match.index
    if (at > last) tokens.push({ kind: "plain", text: line.slice(last, at) })
    if (match[2] !== undefined && match[2].startsWith("`") && match[2].includes("${")) {
      tokens.push(...tokenizeTemplate(match[2]))
    } else {
      const kind: TokenKind =
        match[1] !== undefined
          ? "comment"
          : match[2] !== undefined
            ? "string"
            : match[3] !== undefined
              ? "keyword"
              : match[4] !== undefined
                ? "number"
                : match[5] !== undefined
                  ? "ask"
                  : "call"
      tokens.push({ kind, text: match[0] })
    }
    last = at + match[0].length
  }
  if (last < line.length) tokens.push({ kind: "plain", text: line.slice(last) })
  return tokens
}

/**
 * Whether a source line leaves its statement open: it ends on a comma, an opening bracket, a binary or assignment
 * operator, `?`, `:` or `=>` (comments aside), so the next line carries on the same statement.
 */
const continues = (line: string): boolean =>
  /(?:[,{([+\-*%?:=]|&&|\|\||=>)$/.test(line.replace(/\/\*.*?\*\/|\/\/.*$/g, "").trimEnd())

/** Whether a source line carries on the statement above it: it opens on `?`, `:`, `.`, `&&`, `||` or a `+`/`-`. */
const carriesOn = (line: string): boolean => /^(?:[?:.+\-]|&&|\|\|)/.test(line.trimStart())

/**
 * The lines the source panel shows around `focus` (1-based lines): every line when `full`, else an 18-line window that
 * opens `contextBefore` lines above the first focus line, so the pause comes almost at once, and runs on past the last
 * one: code reads forward, so what the pause does next stays in view. Neither edge ever cuts a statement: the window
 * opens on a statement's first line (reaching up a few lines when the line above the pause is a continuation), and
 * while its last line leaves a statement open it takes the next line too, opening that much later (only ever on a
 * statement's first line, and keeping at least the line above the pause) so the panel keeps its height.
 */
export const sourceWindow = (
  lines: ReadonlyArray<string>,
  focus: ReadonlyArray<number>,
  full: boolean,
  options: { readonly contextBefore?: number; readonly size?: number } = {}
): { readonly from: number; readonly to: number } => {
  const total = lines.length
  const shown = focus.filter((line) => line > 0)
  if (full || shown.length === 0) return { from: 1, to: total }
  const before = options.contextBefore ?? 1
  const low = Math.min(...shown)
  const high = Math.max(...shown)
  const size = Math.max(options.size ?? 18, high - low + before + 5)
  const opens = (at: number) => at <= 1 || (!continues(lines[at - 2] ?? "") && !carriesOn(lines[at - 1] ?? ""))
  let from = Math.max(1, low - before)
  for (let extra = 0; extra < 4 && from > 1 && !opens(from); extra++) from--
  let to = Math.min(total, from + size - 1)
  for (let extra = 0; extra < 3 && to < total && !opens(to + 1); extra++) to++
  // The panel keeps its height: a statement that runs past the end slides the window down rather than growing it, as
  // far as one line of context above the first focus line, and only onto a line that opens a statement.
  for (let at = Math.min(to - size + 1, low - 1); at > from; at--) {
    if (opens(at)) return { from: at, to }
  }
  return { from, to }
}

/**
 * The 1-based lines of the call that starts on `line`: that line, then each following line until its brackets close,
 * so a paused `flow.ask(...)` reads whole and never ends on a dangling comma.
 */
export const callLines = (
  lines: ReadonlyArray<string>,
  line: number
): { readonly from: number; readonly to: number } => {
  let depth = 0
  for (let at = line; at <= lines.length && at < line + 6; at++) {
    const code = (lines[at - 1] ?? "").replace(/\/\/.*$/, "").replace(/"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, '""')
    for (const char of code) {
      if ("([{".includes(char)) depth++
      else if (")]}".includes(char)) depth--
    }
    if (depth <= 0 && !continues(code)) return { from: line, to: at }
  }
  return { from: line, to: line }
}

/**
 * The 1-based lines of the paused `flow.ask(...)` call that starts on `startLine` of the workflow's source, through the
 * line its brackets balance on, so the source panel highlights the whole call and not only its first line. A line of
 * 0 (no pause) spans nothing.
 */
export const askCallSpan = (
  workflowId: WorkflowId,
  startLine: number
): { readonly from: number; readonly to: number } =>
  startLine > 0 ? callLines(linesOf[workflowId], startLine) : { from: 0, to: 0 }
