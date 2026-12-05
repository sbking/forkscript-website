/**
 * The race engine as a service. Every race compiles the PR's TypeScript with `TypeScriptStripper.modelFactory`,
 * instrumenting each `ctx.method(...)` call with its line, appends it to the guest engine (`race.guest.bundle.ts`)
 * and runs both in a fresh ForkScript VM, so the bundled PRs and an edited one take exactly the same path.
 *
 * In the browser races go to a Web Worker over the shared `WorkerChannel`, so an exploration never blocks the page
 * and a superseded race is cancelled there. The server's render, the tests, a page without Workers, and a page whose
 * worker never came up run inline.
 */
import {
  type ModelCompileError,
  makeGuestRuntime,
  TypeScriptStripper,
  type VmError,
} from "@forkscript-website/forkscript-runtime"
import {
  makeWorkerChannel,
  type WorkerPort,
  type WorkerPortEvent,
} from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Clock, Context, Effect, Exit, Layer, Schema, Scope } from "effect"

import { RaceFailed, RaceReport, type RaceRequest, type RaceRun } from "../domain/Race.ts"
import { RaceProtocol } from "../domain/RaceProtocol.ts"
import type { ScenarioId, Variant } from "../domain/Scenarios.ts"
import {
  authBuggySource,
  authFixedSource,
  cartBuggySource,
  cartFixedSource,
  checkoutBuggySource,
  checkoutFixedSource,
  raceEngineSource,
  searchBuggySource,
  searchFixedSource,
} from "../guest/race.guest.bundle.ts"

/** Each tape's two PRs, as written: what the PR desk shows and what an edit starts from. */
export const bundledSource: Readonly<Record<ScenarioId, Readonly<Record<Variant, string>>>> = {
  checkout: { buggy: checkoutBuggySource, fixed: checkoutFixedSource },
  search: { buggy: searchBuggySource, fixed: searchFixedSource },
  cart: { buggy: cartBuggySource, fixed: cartFixedSource },
  auth: { buggy: authBuggySource, fixed: authFixedSource },
}

/** The `ctx` methods whose call sites carry their line into the trace. */
export const ctxMethods: ReadonlyArray<string> = [
  "validateCart",
  "chargeCard",
  "confirmOrder",
  "ignoreClick",
  "setInput",
  "fetchSearch",
  "readJson",
  "setResults",
  "dropStale",
  "setOptimisticQty",
  "patchCart",
  "decodeReply",
  "setSyncedQty",
  "request",
  "refreshToken",
  "storeTokens",
  "render",
]

/** The most VM branches one race explores; the report says when the search was cut short. */
export const MAX_BRANCHES = 512

/** How long one race may take, and how large its report may grow. */
const RunBudget = { timeout: "20 seconds", maxOutputBytes: 16 * 1024 * 1024 } as const

/** The engine's lines: the PR's line 1 is this many lines plus two into the program. */
const engineLines = raceEngineSource.split("\n").length

/** The PR line a VM diagnostic points at, or `null` when it points into the engine. */
export const prLineOf = (programLine: number, prLines: number): number | null => {
  const line = programLine - engineLines - 1
  return line >= 1 && line <= prLines ? line : null
}

const compileFailure = (error: ModelCompileError): RaceFailed =>
  new RaceFailed({
    message:
      error._tag === "MissingModelExportError"
        ? "The PR needs a default export: `export default async function (ctx, arg) { ... }`."
        : error.message,
    line: error._tag === "MissingModelExportError" ? null : (error.location?.line ?? null),
  })

const vmFailure =
  (prLines: number) =>
  (error: VmError): RaceFailed => {
    if (error._tag === "VmBudgetExceededError") {
      return new RaceFailed({
        message:
          error.budget === "time"
            ? "The race ran past its 20 second budget: does the PR loop forever?"
            : "The race's report outgrew the output budget.",
        line: null,
      })
    }
    const line = error.location === undefined ? null : prLineOf(error.location.line, prLines)
    // The VM appends the program's own "(line N, col M)": the alert shows the PR's line instead.
    // The line instrumentation (`ctx.__at(12).chargeCard`) is the compiler's, not the user's: the message drops it.
    const message = error.message.replace(/\s*\(line \d+, col \d+\)\s*$/, "").replace(/\.__at\((?:\d+|\.\.\.)\)/g, "")
    return new RaceFailed({ message: `${error.kind}: ${message}`, line })
  }

/** What the guest engine returns: a report, or the PR's own rejection with the PR line its stack names. */
const GuestResult = Schema.Union([
  Schema.Struct({ failure: Schema.Struct({ message: Schema.String, line: Schema.NullOr(Schema.Int) }) }),
  RaceReport,
])

const decodeResult = Schema.decodeUnknownEffect(GuestResult)

export interface RaceEngineShape {
  /** Where races run. */
  readonly kind: "worker" | "inline"
  /** Compiles and explores one PR. */
  readonly run: (request: RaceRequest) => Effect.Effect<RaceRun, RaceFailed>
}

/**
 * Wraps every `await <UnaryExpression>` in `<hookId>.a(await <UnaryExpression>)` without adding or removing any
 * newlines, so every awaited response records at the exact point its `await` resumes with zero extra microtasks,
 * zero formatting sensitivity, zero outer-closure capture, and zero collision with user identifiers or property/method
 * names named `await`.
 */
const wrapAwaits = (code: string, hookId: string): string => {
  type BraceKind = "block" | "expr_block" | "obj" | "class" | "class_expr" | "tpl"
  type TokKind = "id" | "lit" | "punc" | "tpl" | "tpl_head" | "tpl_mid" | "tpl_tail"
  type Tok = {
    readonly kind: TokKind
    readonly text: string
    readonly start: number
    readonly end: number
    readonly line: number
    readonly enclosingBrace: BraceKind
    readonly closedKind?: "header" | "expr" | "ternary" | "label" | BraceKind
  }
  const tokens: Array<Tok> = []
  const exprStartKw = new Set([
    "return",
    "await",
    "typeof",
    "void",
    "delete",
    "in",
    "instanceof",
    "of",
    "throw",
    "case",
    "else",
    "do",
    "new",
    "yield",
  ])
  const headerParenKw = new Set(["if", "while", "for", "with"])
  const exprStartPunc = new Set([
    "(",
    "[",
    "{",
    ",",
    ";",
    ":",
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
    "=>",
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
  const objStartPunc = new Set([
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
  const objStartKw = new Set([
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
  const noLineBreakKw = new Set(["return", "yield", "throw"])
  const ID_START = /[\p{ID_Start}$_]/u
  const ID_PART = /[\p{ID_Continue}$\u200C\u200D]/u
  const readCodePoint = (pos: number): { readonly ch: string; readonly cp: number; readonly size: number } => {
    const cp = code.codePointAt(pos)!
    return { ch: String.fromCodePoint(cp), cp, size: cp > 0xffff ? 2 : 1 }
  }
  const isIdentStartAt = (pos: number): number => {
    if (pos >= code.length) return 0
    const c = code.charCodeAt(pos)
    if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36) return 1
    if (c === 92 && code[pos + 1] === "u") {
      if (code[pos + 2] === "{") {
        const close = code.indexOf("}", pos + 3)
        if (close > pos + 3) return close - pos + 1
      } else if (pos + 6 <= code.length) {
        return 6
      }
    }
    if (c > 127) {
      const { ch, size } = readCodePoint(pos)
      if (ID_START.test(ch)) return size
    }
    return 0
  }
  const isIdentPartAt = (pos: number): number => {
    if (pos >= code.length) return 0
    const c = code.charCodeAt(pos)
    if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36) return 1
    if (c === 92 && code[pos + 1] === "u") {
      if (code[pos + 2] === "{") {
        const close = code.indexOf("}", pos + 3)
        if (close > pos + 3) return close - pos + 1
      } else if (pos + 6 <= code.length) {
        return 6
      }
    }
    if (c > 127) {
      const { ch, size } = readCodePoint(pos)
      if (ID_PART.test(ch)) return size
    }
    return 0
  }

  let i = 0
  let line = 1
  const n = code.length
  const braceStack: Array<BraceKind> = []
  const parenStack: Array<"header" | "expr"> = []
  const classParenDepths: Array<{ readonly depth: number; readonly expr: boolean }> = []
  const fnExprParenDepths: Array<number> = []
  const ternaryStack: Array<number> = []
  let ternaryDepth = 0
  const currentBrace = (): BraceKind => braceStack[braceStack.length - 1] ?? "block"
  const isKeywordAt = (idx: number, set: ReadonlySet<string>): boolean => {
    const t = tokens[idx]
    if (t === undefined || t.kind !== "id" || !set.has(t.text)) return false
    const before = tokens[idx - 1]
    return before === undefined || (before.text !== "." && before.text !== "?.")
  }
  const isExprStartBefore = (idx: number): boolean => {
    const prev = tokens[idx]
    if (prev === undefined) return false
    if (prev.kind === "tpl_head" || prev.kind === "tpl_mid") return true
    if (prev.kind === "punc") {
      if (prev.text === ":") return currentBrace() === "obj" || prev.closedKind === "ternary"
      return objStartPunc.has(prev.text) || prev.text === "=>"
    }
    if (prev.kind === "id" && isKeywordAt(idx, objStartKw)) {
      return !(noLineBreakKw.has(prev.text) && prev.line < line)
    }
    return false
  }

  const canStartRegex = (): boolean => {
    const prev = tokens[tokens.length - 1]
    if (prev === undefined) return true
    if (prev.kind === "tpl_head" || prev.kind === "tpl_mid") return true
    if (prev.kind === "punc") {
      if (prev.text === ")") return prev.closedKind === "header"
      if (prev.text === "}") return prev.closedKind === "block" || prev.closedKind === "class"
      return exprStartPunc.has(prev.text)
    }
    if (prev.kind === "id") return isKeywordAt(tokens.length - 1, exprStartKw)
    return false
  }

  const classifyOpenBrace = (): BraceKind => {
    if (classParenDepths.length > 0 && classParenDepths[classParenDepths.length - 1]!.depth === parenStack.length) {
      const pending = classParenDepths.pop()!
      return pending.expr ? "class_expr" : "class"
    }
    if (fnExprParenDepths.length > 0 && fnExprParenDepths[fnExprParenDepths.length - 1] === parenStack.length) {
      fnExprParenDepths.pop()
      return "expr_block"
    }
    const prev = tokens[tokens.length - 1]
    if (prev === undefined) return "block"
    if (prev.kind === "tpl_head" || prev.kind === "tpl_mid") return "obj"
    if (prev.kind === "punc") {
      if (prev.text === ":") {
        if (currentBrace() === "obj") return "obj"
        return prev.closedKind === "ternary" ? "obj" : "block"
      }
      if (objStartPunc.has(prev.text)) return "obj"
      return "block"
    }
    if (prev.kind === "id" && isKeywordAt(tokens.length - 1, objStartKw)) {
      if (noLineBreakKw.has(prev.text) && prev.line < line) return "block"
      return "obj"
    }
    return "block"
  }

  const scanTemplateChunk = (start: number, continuation: boolean): void => {
    const enclosing = currentBrace()
    while (i < n) {
      const ch = code[i]!
      if (ch === "\n") {
        line++
        i++
        continue
      }
      if (ch === "\\") {
        if (i + 1 < n && code[i + 1] === "\n") line++
        i += 2
        continue
      }
      if (ch === "`") {
        i++
        tokens.push({
          kind: continuation ? "tpl_tail" : "tpl",
          text: code.slice(start, i),
          start,
          end: i,
          line,
          enclosingBrace: enclosing,
        })
        return
      }
      if (ch === "$" && code[i + 1] === "{") {
        i += 2
        tokens.push({
          kind: continuation ? "tpl_mid" : "tpl_head",
          text: code.slice(start, i),
          start,
          end: i,
          line,
          enclosingBrace: enclosing,
        })
        braceStack.push("tpl")
        return
      }
      i++
    }
    tokens.push({
      kind: continuation ? "tpl_tail" : "tpl",
      text: code.slice(start, i),
      start,
      end: i,
      line,
      enclosingBrace: enclosing,
    })
  }

  while (i < n) {
    const ch = code[i]!
    const cc = code.charCodeAt(i)
    if (ch === "\n") {
      line++
      i++
      continue
    }
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\f" || ch === "\v" || cc === 0xfeff) {
      i++
      continue
    }
    if (ch === "/" && code[i + 1] === "/") {
      i += 2
      while (i < n && code[i] !== "\n") i++
      continue
    }
    if (ch === "/" && code[i + 1] === "*") {
      i += 2
      while (i < n && !(code[i] === "*" && code[i + 1] === "/")) {
        if (code[i] === "\n") line++
        i++
      }
      i += 2
      continue
    }
    if (ch === "'" || ch === '"') {
      const start = i
      const q = ch
      i++
      while (i < n && code[i] !== q) {
        if (code[i] === "\\") {
          if (code[i + 1] === "\n") line++
          i += 2
          continue
        }
        if (code[i] === "\n") line++
        i++
      }
      if (i < n) i++
      tokens.push({ kind: "lit", text: code.slice(start, i), start, end: i, line, enclosingBrace: currentBrace() })
      continue
    }
    if (ch === "`") {
      const start = i
      i++
      scanTemplateChunk(start, false)
      continue
    }
    if (ch === "/" && canStartRegex()) {
      const start = i
      i++
      let inClass = false
      while (i < n) {
        const c = code[i]!
        if (c === "\\") {
          i += 2
          continue
        }
        if (c === "[") {
          inClass = true
          i++
          continue
        }
        if (c === "]") {
          inClass = false
          i++
          continue
        }
        if (c === "/" && !inClass) {
          i++
          break
        }
        if (c === "\n") break
        i++
      }
      let step: number
      while (i < n && (step = isIdentPartAt(i)) > 0) i += step
      tokens.push({ kind: "lit", text: code.slice(start, i), start, end: i, line, enclosingBrace: currentBrace() })
      continue
    }
    const idStartSize = isIdentStartAt(i)
    if (idStartSize > 0) {
      const start = i
      i += idStartSize
      let step: number
      while (i < n && (step = isIdentPartAt(i)) > 0) i += step
      const text = code.slice(start, i)
      const prev = tokens[tokens.length - 1]
      if (text === "class" && prev?.text !== "." && prev?.text !== "?.") {
        classParenDepths.push({ depth: parenStack.length, expr: isExprStartBefore(tokens.length - 1) })
      } else if (text === "function" && prev?.text !== "." && prev?.text !== "?.") {
        const beforeIdx =
          prev?.kind === "id" && prev.text === "async" && prev.line === line ? tokens.length - 2 : tokens.length - 1
        if (isExprStartBefore(beforeIdx)) fnExprParenDepths.push(parenStack.length)
      }
      tokens.push({ kind: "id", text, start, end: i, line, enclosingBrace: currentBrace() })
      continue
    }
    if (
      (cc >= 48 && cc <= 57) ||
      (ch === "." && i + 1 < n && code.charCodeAt(i + 1) >= 48 && code.charCodeAt(i + 1) <= 57)
    ) {
      const start = i
      i++
      while (i < n) {
        const cur = code[i]!
        if (cur === "." || ((cur === "+" || cur === "-") && (code[i - 1] === "e" || code[i - 1] === "E"))) {
          i++
          continue
        }
        const step = isIdentPartAt(i)
        if (step > 0) {
          i += step
          continue
        }
        break
      }
      tokens.push({ kind: "lit", text: code.slice(start, i), start, end: i, line, enclosingBrace: currentBrace() })
      continue
    }
    if (ch === "(") {
      const kind: "header" | "expr" = isKeywordAt(tokens.length - 1, headerParenKw) ? "header" : "expr"
      parenStack.push(kind)
      ternaryStack.push(ternaryDepth)
      ternaryDepth = 0
      tokens.push({ kind: "punc", text: "(", start: i, end: i + 1, line, enclosingBrace: currentBrace() })
      i++
      continue
    }
    if (ch === ")") {
      const closedKind = parenStack.pop() ?? "expr"
      ternaryDepth = ternaryStack.pop() ?? 0
      tokens.push({ kind: "punc", text: ")", start: i, end: i + 1, line, enclosingBrace: currentBrace(), closedKind })
      i++
      continue
    }
    if (ch === "[") {
      ternaryStack.push(ternaryDepth)
      ternaryDepth = 0
      tokens.push({ kind: "punc", text: "[", start: i, end: i + 1, line, enclosingBrace: currentBrace() })
      i++
      continue
    }
    if (ch === "]") {
      ternaryDepth = ternaryStack.pop() ?? 0
      tokens.push({ kind: "punc", text: "]", start: i, end: i + 1, line, enclosingBrace: currentBrace() })
      i++
      continue
    }
    if (ch === "{") {
      const enclosing = currentBrace()
      const kind = classifyOpenBrace()
      braceStack.push(kind)
      ternaryStack.push(ternaryDepth)
      ternaryDepth = 0
      tokens.push({ kind: "punc", text: "{", start: i, end: i + 1, line, enclosingBrace: enclosing })
      i++
      continue
    }
    if (ch === "}") {
      const closed = braceStack.pop() ?? "block"
      if (closed === "tpl") {
        const start = i
        i++
        scanTemplateChunk(start, true)
        continue
      }
      ternaryDepth = ternaryStack.pop() ?? 0
      tokens.push({
        kind: "punc",
        text: "}",
        start: i,
        end: i + 1,
        line,
        enclosingBrace: currentBrace(),
        closedKind: closed,
      })
      i++
      continue
    }
    const three = code.slice(i, i + 3)
    const two = code.slice(i, i + 2)
    const multi =
      three === "===" ||
      three === "!==" ||
      three === "..." ||
      three === ">>>" ||
      three === "**=" ||
      three === "&&=" ||
      three === "||=" ||
      three === "??="
        ? three
        : two === "?." ||
            two === "=>" ||
            two === "&&" ||
            two === "||" ||
            two === "??" ||
            two === "==" ||
            two === "!=" ||
            two === "<=" ||
            two === ">=" ||
            two === "++" ||
            two === "--" ||
            two === "**" ||
            two === "+=" ||
            two === "-=" ||
            two === "*=" ||
            two === "/=" ||
            two === "%="
          ? two
          : ch
    if (multi === "?") {
      ternaryDepth++
      tokens.push({ kind: "punc", text: multi, start: i, end: i + 1, line, enclosingBrace: currentBrace() })
      i++
      continue
    }
    if (multi === ":") {
      const closedKind = ternaryDepth > 0 ? (ternaryDepth--, "ternary") : "label"
      tokens.push({ kind: "punc", text: multi, start: i, end: i + 1, line, enclosingBrace: currentBrace(), closedKind })
      i++
      continue
    }
    tokens.push({ kind: "punc", text: multi, start: i, end: i + multi.length, line, enclosingBrace: currentBrace() })
    i += multi.length
  }

  const matchGroup = (idx: number, open: string, close: string): number => {
    let depth = 0
    let k = idx
    while (k < tokens.length) {
      const t = tokens[k]!
      if (t.kind === "punc" && t.text === open) depth++
      else if (t.kind === "punc" && t.text === close) {
        depth--
        if (depth === 0) return k
      }
      k++
    }
    return tokens.length - 1
  }

  const matchTemplate = (idx: number): number => {
    let depth = 0
    let k = idx
    while (k < tokens.length) {
      const kind = tokens[k]!.kind
      if (kind === "tpl_head") depth++
      else if (kind === "tpl_tail") {
        depth--
        if (depth === 0) return k
      }
      k++
    }
    return tokens.length - 1
  }

  const unaryOps = new Set(["+", "-", "!", "~", "++", "--", "typeof", "void", "delete", "await", "new"])

  const scanUnaryEnd = (idx: number): number => {
    let k = idx
    while (k < tokens.length && unaryOps.has(tokens[k]!.text)) k++
    if (k >= tokens.length) return -1
    const t = tokens[k]!
    if (t.kind === "punc" && t.text === "(") k = matchGroup(k, "(", ")")
    else if (t.kind === "punc" && t.text === "[") k = matchGroup(k, "[", "]")
    else if (t.kind === "punc" && t.text === "{") k = matchGroup(k, "{", "}")
    else if (t.kind === "tpl_head") k = matchTemplate(k)
    else if (t.kind === "tpl") {
      // Single-chunk template literal primary expression.
    } else if (
      t.kind === "id" &&
      (t.text === "function" || t.text === "class" || (t.text === "async" && tokens[k + 1]?.text === "function"))
    ) {
      while (k < tokens.length && !(tokens[k]!.kind === "punc" && tokens[k]!.text === "{")) {
        if (tokens[k]!.kind === "punc" && tokens[k]!.text === "(") k = matchGroup(k, "(", ")")
        else if (tokens[k]!.kind === "punc" && tokens[k]!.text === "[") k = matchGroup(k, "[", "]")
        k++
      }
      if (k < tokens.length) k = matchGroup(k, "{", "}")
    } else if (t.kind !== "id" && t.kind !== "lit") {
      return -1
    }
    // Consume postfix member access, calls, indexing, tagged templates (plain or interpolated), and same-line ++/--.
    while (k + 1 < tokens.length) {
      const next = tokens[k + 1]!
      if (next.kind === "punc" && (next.text === "." || next.text === "?.")) {
        if (k + 2 < tokens.length) {
          const after = tokens[k + 2]!
          if (after.kind === "punc" && after.text === "(") {
            k = matchGroup(k + 2, "(", ")")
            continue
          }
          if (after.kind === "punc" && after.text === "[") {
            k = matchGroup(k + 2, "[", "]")
            continue
          }
          if (after.kind === "id") {
            k = k + 2
            continue
          }
        }
        break
      }
      if (next.kind === "punc" && next.text === "(") {
        k = matchGroup(k + 1, "(", ")")
        continue
      }
      if (next.kind === "punc" && next.text === "[") {
        k = matchGroup(k + 1, "[", "]")
        continue
      }
      if (next.kind === "tpl") {
        k = k + 1
        continue
      }
      if (next.kind === "tpl_head") {
        k = matchTemplate(k + 1)
        continue
      }
      if (next.kind === "punc" && (next.text === "++" || next.text === "--") && next.line === tokens[k]!.line) {
        k = k + 1
        continue
      }
      break
    }
    return k
  }

  const matchGroupBack = (idx: number, open: string, close: string): number => {
    let depth = 0
    let k = idx
    while (k >= 0) {
      const t = tokens[k]!
      if (t.kind === "punc" && t.text === close) depth++
      else if (t.kind === "punc" && t.text === open) {
        depth--
        if (depth === 0) return k
      }
      k--
    }
    return 0
  }

  const scanReceiverStart = (endIdx: number): number => {
    let k = endIdx
    while (k >= 0) {
      const t = tokens[k]!
      if (t.kind === "punc" && t.text === ")") k = matchGroupBack(k, "(", ")")
      else if (t.kind === "punc" && t.text === "]") k = matchGroupBack(k, "[", "]")
      else if (t.kind === "punc" && t.text === "}") k = matchGroupBack(k, "{", "}")
      else if (t.kind === "tpl_tail") {
        let depth = 0
        while (k >= 0) {
          if (tokens[k]!.kind === "tpl_tail") depth++
          else if (tokens[k]!.kind === "tpl_head") {
            depth--
            if (depth === 0) break
          }
          k--
        }
      } else if (t.kind !== "id" && t.kind !== "lit" && t.kind !== "tpl") {
        return -1
      }
      const prev = tokens[k - 1]
      if (prev !== undefined && prev.kind === "punc" && (prev.text === "." || prev.text === "?.")) {
        k -= 2
        continue
      }
      break
    }
    return k
  }

  const skipPrev = new Set([".", "?.", "for", "function", "class", "const", "let", "var", "get", "set", "static"])
  const skipNext = new Set([
    ":",
    ",",
    "}",
    ")",
    "]",
    ";",
    "=",
    "+=",
    "-=",
    "*=",
    "/=",
    "%=",
    "**=",
    "??=",
    "||=",
    "&&=",
  ])
  const methodPrev = new Set(["{", ",", ";", "}", "async", "static", "*", "get", "set"])
  const edits: Array<{ readonly pos: number; readonly end?: number; readonly text: string; readonly order: number }> =
    []
  for (let idx = 0; idx < tokens.length; idx++) {
    const tok = tokens[idx]!
    // Guard compiler-inserted `<recv>.__at(LINE)` so reconstructed plain `ctx` objects without `__at` still work.
    if (
      tok.kind === "punc" &&
      (tok.text === "." || tok.text === "?.") &&
      tokens[idx + 1]?.kind === "id" &&
      tokens[idx + 1]?.text === "__at" &&
      tokens[idx + 2]?.kind === "punc" &&
      tokens[idx + 2]?.text === "(" &&
      tokens[idx + 3]?.kind === "lit" &&
      /^\d+$/.test(tokens[idx + 3]!.text) &&
      tokens[idx + 4]?.kind === "punc" &&
      tokens[idx + 4]?.text === ")"
    ) {
      const recvStart = scanReceiverStart(idx - 1)
      if (recvStart >= 0) {
        const opt = tok.text === "?." && tokens[idx + 5]?.kind === "punc" && tokens[idx + 5]?.text === "."
        edits.push({ pos: tokens[recvStart]!.start, text: `${hookId}.c(`, order: 2 })
        edits.push({
          pos: tok.start,
          end: opt ? tokens[idx + 5]!.end : tokens[idx + 4]!.end,
          text: opt ? `, ${tokens[idx + 3]!.text})?.` : `, ${tokens[idx + 3]!.text})`,
          order: 0,
        })
      }
      continue
    }
    if (tok.kind !== "id" || tok.text !== "await") continue
    const prev = tokens[idx - 1]
    const next = tokens[idx + 1]
    if (
      prev !== undefined &&
      prev.kind === "id" &&
      prev.text === "for" &&
      next !== undefined &&
      next.kind === "punc" &&
      next.text === "("
    ) {
      const closeIdx = matchGroup(idx + 1, "(", ")")
      let depth = 0
      let ofIdx = -1
      for (let k = idx + 2; k < closeIdx; k++) {
        const t = tokens[k]!
        if (t.kind === "punc" && (t.text === "(" || t.text === "[" || t.text === "{")) depth++
        else if (t.kind === "punc" && (t.text === ")" || t.text === "]" || t.text === "}")) depth--
        else if (depth === 0 && t.kind === "id" && t.text === "of") {
          ofIdx = k
          break
        }
      }
      if (ofIdx > idx + 1 && ofIdx + 1 < closeIdx) {
        edits.push({ pos: tokens[ofIdx + 1]!.start, text: `${hookId}.i(`, order: 1 })
        edits.push({ pos: tokens[closeIdx]!.start, text: ")", order: 0 })
      }
      continue
    }
    if (prev !== undefined && skipPrev.has(prev.text)) continue
    if (next === undefined || skipNext.has(next.text)) continue
    // Method definition `{ await() { ... } }` or `class C { await() { ... } }` inside an object or class body.
    if (
      (tok.enclosingBrace === "obj" || tok.enclosingBrace === "class" || tok.enclosingBrace === "class_expr") &&
      (prev === undefined || methodPrev.has(prev.text)) &&
      next.kind === "punc" &&
      next.text === "(" &&
      tokens[matchGroup(idx + 1, "(", ")") + 1]?.text === "{"
    )
      continue
    const endIdx = scanUnaryEnd(idx + 1)
    if (endIdx < idx + 1) continue
    edits.push({ pos: tok.start, text: `${hookId}.a(`, order: 1 })
    edits.push({ pos: tokens[endIdx]!.end, text: ")", order: 0 })
  }
  if (edits.length === 0) return code
  edits.sort((a, b) => (b.pos !== a.pos ? b.pos - a.pos : a.order - b.order))
  let out = code
  for (const edit of edits) {
    out = out.slice(0, edit.pos) + edit.text + out.slice(edit.end ?? edit.pos)
  }
  return out
}

/** Runs races in this thread. */
export const makeInlineEngine = Effect.gen(function* () {
  const stripper = yield* TypeScriptStripper
  const run = Effect.fn("RaceEngine.run", { attributes: { kind: "inline" } })(function* (request: RaceRequest) {
    yield* Effect.annotateCurrentSpan({
      scenario: request.scenario,
      variant: request.variant,
      edited: request.source !== null,
    })
    const started = yield* Clock.currentTimeMillis
    const source = request.source ?? bundledSource[request.scenario][request.variant]
    const factory = yield* stripper
      .modelFactory(source, { callSiteHook: { hook: "__at", methods: ctxMethods } })
      .pipe(Effect.mapError(compileFailure))
    let hookId = "__forkraceRt"
    while (source.includes(hookId) || factory.source.includes(hookId)) hookId += "_"
    let hookKey = `__forkrace_k_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`
    while (source.includes(hookKey) || factory.source.includes(hookKey)) hookKey += "_"
    const factorySource = wrapAwaits(factory.source, hookId)
    // The engine calls the factory inside every explored branch, so the PR's module-level state is per branch.
    const program =
      `${raceEngineSource}\n__forkraceSetHookKey(${JSON.stringify(hookKey)}); ${hookId}.a = __forkraceAwait; ${hookId}.c = __forkraceAt; ${hookId}.i = __forkraceForAwait; const __forkraceFactory = (${factorySource});\n` +
      "return runRace(__forkraceFactory, request)"
    const runtime = makeGuestRuntime({ timeout: RunBudget.timeout, maxOutputBytes: RunBudget.maxOutputBytes })
    const value = yield* runtime
      .execute(program, {
        bindings: {
          request: { scenario: request.scenario, source, lineOffset: engineLines + 1, maxBranches: MAX_BRANCHES },
          [hookId]: {},
        },
      })
      .pipe(Effect.mapError(vmFailure(source.split("\n").length)))
    const result = yield* decodeResult(value).pipe(
      Effect.mapError(
        (error) =>
          new RaceFailed({
            message: `The race's report doesn't fit its Schema: ${error.message.split("\n")[0] ?? "not JSON data"}`,
            line: null,
          })
      )
    )
    if ("failure" in result) {
      return yield* new RaceFailed({
        message: `ExecutionFailure: ${result.failure.message.replace(/\.__at\((?:\d+|\.\.\.)\)/g, "")}`,
        line: result.failure.line,
      })
    }
    const report = result
    const ended = yield* Clock.currentTimeMillis
    return {
      scenario: request.scenario,
      variant: request.variant,
      edited: request.source !== null,
      source,
      report,
      elapsedMs: Math.max(0, ended - started),
    } satisfies RaceRun
  })
  return { kind: "inline", run } satisfies RaceEngineShape
})

/** Whether a worker message is the endpoint's `Ready`, as `attachWorkerEndpoint` posts it. */
const isReadyMessage = (data: unknown): boolean =>
  typeof data === "object" && data !== null && (data as { readonly _tag?: unknown })._tag === "Ready"

/**
 * Runs races in a Web Worker for the caller's Scope, falling back to `inline` when no worker can start: one that
 * can't be constructed, or one that ends before it says `Ready` (a worker script that fails to load, a blocked
 * import). A worker that ends after `Ready` fails the race it was running, or the next one, visibly.
 */
export const makeWorkerEngine = (spawn: () => WorkerPort, inline: RaceEngineShape) =>
  Effect.gen(function* () {
    const startChannel = Effect.gen(function* () {
      const childScope = yield* Scope.make()
      // Whether the worker ever said `Ready`, heard synchronously on the port itself: `channel.ready` fails the same
      // way before `Ready` and after it, and a `Ready` followed at once by a crash must still count as a worker that
      // came up. A page that hydrated from the server's render may idle on a ready worker that later dies, and its
      // first race must say so rather than quietly run here.
      let sawReady = false
      let untrack = () => {}
      const trackedSpawn = (): WorkerPort => {
        const port = spawn()
        const onMessage = (event: WorkerPortEvent) => {
          if (!isReadyMessage(event.data)) return
          sawReady = true
          untrack()
        }
        // The worker ended first: a `Ready` can no longer mean it came up.
        const onEnded = () => untrack()
        port.addEventListener("message", onMessage)
        port.addEventListener("messageerror", onEnded)
        port.addEventListener("error", onEnded)
        untrack = () => {
          untrack = () => {}
          port.removeEventListener("message", onMessage)
          port.removeEventListener("messageerror", onEnded)
          port.removeEventListener("error", onEnded)
        }
        return port
      }
      const close = Effect.sync(() => untrack()).pipe(Effect.andThen(Scope.close(childScope, Exit.void)))
      const channel = yield* makeWorkerChannel(RaceProtocol, trackedSpawn, { name: "race" }).pipe(
        Effect.provideService(Scope.Scope, childScope),
        Effect.onError(() => close)
      )
      return { channel, sawReady: () => sawReady, close }
    })

    let active = yield* startChannel
    let needsRespawn = false
    yield* Effect.addFinalizer(() => active.close)

    const run = Effect.fn("RaceEngine.run", { attributes: { kind: "worker" } })(function* (request: RaceRequest) {
      if (needsRespawn) {
        yield* active.close
        const restarted = yield* startChannel.pipe(Effect.catchTag("WorkerChannelError", () => Effect.succeed(null)))
        if (restarted === null) return yield* inline.run(request)
        active = restarted
        needsRespawn = false
      }
      const current = active
      // Only a worker that never said `Ready` falls back here; one that did fails its call below, visibly.
      const neverReady = yield* current.channel.ready.pipe(
        Effect.as(false),
        Effect.catchTag("WorkerChannelError", () => Effect.sync(() => !current.sawReady()))
      )
      if (neverReady) return yield* inline.run(request)
      return yield* current.channel.call("Race", request).pipe(
        Effect.catchTag("WorkerChannelError", (error) => {
          if (error.reason === "SpawnFailed") return inline.run(request)
          needsRespawn = true
          return Effect.fail(new RaceFailed({ message: `The race worker failed: ${error.message}`, line: null }))
        })
      )
    })
    return { kind: "worker", run } satisfies RaceEngineShape
  })

export class RaceEngine extends Context.Service<RaceEngine, RaceEngineShape>()(
  "@forkscript-website/forkrace-web/RaceEngine"
) {
  /** Runs in this thread: the server's render, the tests, and the worker itself. */
  static readonly layerInline: Layer.Layer<RaceEngine> = Layer.effect(RaceEngine, makeInlineEngine).pipe(
    Layer.provide(TypeScriptStripper.layer)
  )

  /** Runs in Web Workers made by `spawn`, or inline where Workers are unavailable. The worker ends with the Layer. */
  static readonly layerBrowser = (spawn: () => WorkerPort): Layer.Layer<RaceEngine> =>
    Layer.effect(
      RaceEngine,
      Effect.gen(function* () {
        const inline = yield* makeInlineEngine
        if (typeof Worker === "undefined") return inline
        return yield* makeWorkerEngine(spawn, inline).pipe(
          Effect.catchTag("WorkerChannelError", () => Effect.succeed(inline))
        )
      })
    ).pipe(Layer.provide(TypeScriptStripper.layer))
}
