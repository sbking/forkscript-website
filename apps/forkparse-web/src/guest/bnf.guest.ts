/**
 * Context-free BNF grammar reader, left-recursion-safe ForkScript interpreter, and arithmetic evaluator for the
 * Precedence specimen.
 */
import type { FxGlobal, SharedCell } from "@forkscript-website/forkscript-runtime"
import type { ParseReport, Reading, TreeNode } from "../domain/parse.ts"
import type { ParseCoreExports } from "./parse.core.guest.ts"

declare const Fx: FxGlobal
declare const Parse: ParseCoreExports["Parse"]
declare const DepthLimit: ParseCoreExports["DepthLimit"]
declare const ReadingLimit: ParseCoreExports["ReadingLimit"]
declare const diagnose: ParseCoreExports["diagnose"]
declare const explore: ParseCoreExports["explore"]
declare const leafNode: ParseCoreExports["leafNode"]
declare const phrase: ParseCoreExports["phrase"]
declare const bracketOf: ParseCoreExports["bracketOf"]

const MaxGrammarTokens = 15

/**
 * A grammar symbol, tagged when read: `quoted` is always a literal token, `symbol` is an unquoted terminal (`num` and
 * `id` match token classes, anything else matches literally), and `rule` expands via its productions.
 */
interface GrammarSymbol {
  readonly kind: "quoted" | "symbol" | "rule"
  readonly text: string
}

interface Grammar {
  readonly start: string
  readonly rules: Record<string, Array<Array<GrammarSymbol>>>
}

/** Where a quoted symbol (`'|'`, `"#"`) starting at `offset` ends, or `-1`. */
function quotedEnd(text: string, offset: number): number {
  const quote = text[offset]
  if (quote !== "'" && quote !== '"') return -1
  const previous = offset > 0 ? text[offset - 1] : undefined
  if (previous !== undefined && !/[\s|>=→]/.test(previous)) return -1
  const close = text.indexOf(quote, offset + 1)
  return close > offset + 1 ? close + 1 : -1
}

/** Strips a trailing `#` comment while preserving quoted `'#'` tokens. */
function withoutComment(line: string): string {
  for (let offset = 0; offset < line.length; offset++) {
    const end = quotedEnd(line, offset)
    if (end > 0) offset = end - 1
    else if (line[offset] === "#") return line.slice(0, offset)
  }
  return line
}

/** Splits a rule body into `|`-separated alternatives while preserving quoted `'|'` tokens. */
function alternativesOf(body: string): Array<Array<string>> {
  const alternatives: Array<Array<string>> = [[]]
  let offset = 0
  while (offset < body.length) {
    const char = body[offset] ?? ""
    if (/\s/.test(char)) {
      offset++
    } else if (char === "|") {
      alternatives.push([])
      offset++
    } else {
      let end = quotedEnd(body, offset)
      if (end < 0) {
        end = offset
        while (end < body.length && !/[\s|]/.test(body[end] ?? "")) end++
      }
      const current = alternatives[alternatives.length - 1]
      if (current !== undefined) current.push(body.slice(offset, end))
      offset = end
    }
  }
  return alternatives
}

/** Parses `LHS -> a b | c` lines (`::=` and `→` also accepted; `#` starts a comment). */
function readGrammar(text: string): Grammar {
  const raw: Record<string, Array<Array<string>>> = {}
  let start = ""
  const lines = text.split("\n")
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const line = withoutComment(lines[lineIndex] ?? "").trim()
    if (line === "") continue
    const arrow = /\s*(->|::=|→)\s*/.exec(line)
    if (arrow === null) diagnose('Needs "LHS -> …"', lineIndex + 1)
    const lhs = line.slice(0, arrow.index).trim()
    if (!/^[A-Za-z_][\w']*$/.test(lhs)) {
      diagnose(`"${lhs}" can't name a rule`, lineIndex + 1)
    }
    if (start === "") start = lhs
    const body = line.slice(arrow.index + arrow[0].length)
    for (const symbols of alternativesOf(body)) {
      if (symbols.length === 0) {
        diagnose(`Empty alternative for ${lhs} (ε isn't supported)`, lineIndex + 1)
      }
      const list = raw[lhs] ?? []
      list.push(symbols)
      raw[lhs] = list
    }
  }
  if (start === "") diagnose("The grammar has no rules", null)
  // Tag every symbol before unquoting it so `'A'` stays a literal token.
  const rules: Record<string, Array<Array<GrammarSymbol>>> = {}
  for (const [lhs, alts] of Object.entries(raw)) {
    rules[lhs] = alts.map((alt) =>
      alt.map((symbol): GrammarSymbol => {
        if (/^(['"]).+\1$/.test(symbol)) {
          return { kind: "quoted", text: symbol.slice(1, -1) }
        }
        return { kind: raw[symbol] === undefined ? "symbol" : "rule", text: symbol }
      })
    )
  }
  return { start, rules }
}

function tokenizeBnf(input: string): Array<string> {
  return input.match(/\d+(?:\.\d+)?|[A-Za-z_]\w*|\S/g) ?? []
}

/**
 * Derives `grammar.start` over `tokens`: each rule picks an alternative via `Parse.choose`, and each nonterminal
 * picks where its span ends. Repeating a `(rule, span)` pair fails immediately, so left recursion (`E -> E + E`)
 * terminates cleanly; nesting past `DepthLimit` rules sets `depthCapped` and fails.
 */
function bnfParser(
  grammar: Grammar,
  tokens: ReadonlyArray<string>,
  depthCapped: SharedCell<boolean>
): () => TreeNode {
  const rules = grammar.rules
  const isNumber = (token: string) => /^\d/.test(token)
  const isIdentifier = (token: string) =>
    /^[A-Za-z_]/.test(token)

  // Quoted terminals match literally.
  function matches(
    sym: GrammarSymbol,
    token: string | undefined
  ): boolean {
    if (token === undefined || sym.kind === "rule") {
      return false
    }
    if (sym.kind === "quoted") return token === sym.text
    if (sym.text === "num") return isNumber(token)
    if (sym.text === "id") return isIdentifier(token)
    return token === sym.text
  }

  return () => {
    // Active rule spans on this branch.
    const active: Array<string> = []

    /** Derives `sym` over `from..to`, forking per alt. */
    function deriveRule(
      sym: GrammarSymbol,
      from: number,
      to: number
    ): TreeNode {
      if (sym.kind !== "rule") {
        return leafOf(sym, from, to)
      }
      enterRule(sym.text, from, to)
      try {
        const alts = fittingAlts(sym.text, from, to)
        const tag = alts.length > 1
          ? `${sym.text} →` : null
        const pick = tag
          ? Parse.choose(alts.length, tag, from) : 0
        const chosen = alts[pick] ?? []
        const parts = deriveSequence(chosen, from, to)
        return phrase(sym.text, parts, tag)
      } finally {
        leaveRule()
      }
    }

    // Split the span across the chosen symbols.
    function deriveSequence(
      symbols: readonly GrammarSymbol[],
      from: number,
      to: number
    ): TreeNode[] {
      const parts: Array<TreeNode> = []
      let at = from
      for (const sym of symbols) {
        const index = parts.length
        const ends = spanEnds(symbols, index, at, to)
        const label = `split ${sym.text}`
        const pick = ends.length === 1
          ? 0 : Parse.choose(ends.length, label, at)
        const end = ends[pick] ?? to
        parts.push(deriveRule(sym, at, end))
        at = end
      }
      return parts
    }

    // Reject cycles without banning left recursion.
    function enterRule(
      name: string,
      start: number,
      end: number
    ): void {
      const key = `${name}@${start}:${end}`
      if (active.includes(key)) {
        Parse.fail("left-recursive cycle", start, key)
      }
      if (active.length >= DepthLimit) {
        depthCapped.value = true
        Parse.fail("depth cap", start, key)
      }
      active.push(key)
    }

    function leaveRule(): void {
      active.pop()
    }

    // Only consider rules that fit the span.
    function fittingAlts(
      name: string,
      start: number,
      end: number
    ): Array<Array<GrammarSymbol>> {
      const fitting = (rules[name] ?? []).filter(
        (alt) => alt.length <= end - start
      )
      if (fitting.length === 0) {
        Parse.fail("span too short", start, name)
      }
      return fitting
    }

    /** A terminal covers exactly one matching token. */
    function leafOf(
      sym: GrammarSymbol,
      start: number,
      end: number
    ): TreeNode {
      const token = tokens[start]
      if (
        end !== start + 1 ||
        token === undefined ||
        !matches(sym, token)
      ) {
        const reason = `expected ${sym.text}`
        return Parse.fail(reason, start, token ?? "end")
      }
      // Distinguish quoted tokens from token classes.
      const quotedClass =
        sym.kind === "quoted" &&
        (sym.text === "num" || sym.text === "id")
      const label = quotedClass ? `'${sym.text}'` : sym.text
      return leafNode(label, token, start, null)
    }

    // Each valid end is a possible split point.
    function spanEnds(
      symbols: ReadonlyArray<GrammarSymbol>,
      symbolIndex: number,
      at: number,
      end: number
    ): Array<number> {
      const sym = symbols[symbolIndex]
      const remaining = symbols.length - symbolIndex - 1
      if (sym === undefined || remaining === 0) return [end]
      if (sym.kind !== "rule") return [at + 1]
      const nextSymbol = symbols[symbolIndex + 1]
      const ends: Array<number> = []
      const last = end - remaining
      for (let split = at + 1; split <= last; split++) {
        const canFollow =
          nextSymbol === undefined ||
          nextSymbol.kind === "rule" ||
          matches(nextSymbol, tokens[split])
        if (canFollow) ends.push(split)
      }
      if (ends.length === 0) {
        Parse.fail(`no room for ${sym.text}`, at, sym.text)
      }
      return ends
    }

    const root: GrammarSymbol = {
      kind: "rule", text: grammar.start,
    }
    return deriveRule(root, 0, tokens.length)
  }
}

/** Evaluates an arithmetic parse tree, or returns `null` for non-arithmetic grammars. */
function valueOf(node: TreeNode): number | null {
  if (node.word !== null) {
    const parsed = Number(node.word)
    return Number.isFinite(parsed) ? parsed : null
  }
  const kids = node.children
  if (kids.length === 1) {
    const only = kids[0]
    return only === undefined ? null : valueOf(only)
  }
  const first = kids[0]
  const middle = kids[1]
  const third = kids[2]
  if (kids.length === 3 && first?.word === "(" && third?.word === ")" && middle !== undefined) {
    return valueOf(middle)
  }
  if (kids.length !== 3 || first === undefined || middle === undefined || third === undefined || middle.word === null) {
    return null
  }
  const left = valueOf(first)
  const right = valueOf(third)
  if (left === null || right === null) return null
  const operator = middle.word
  const evaluated =
    operator === "+"
      ? left + right
      : operator === "-"
        ? left - right
        : operator === "*"
          ? left * right
          : operator === "/"
            ? left / right
            : operator === "^"
              ? Math.pow(left, right)
              : NaN
  return Number.isFinite(evaluated) ? evaluated : null
}

/** Formats numeric evaluations with thousands commas for integers and 15 significant digits for floats. */
function formatValue(value: number): string {
  return Number.isInteger(value)
    ? value.toLocaleString("en-US")
    : value.toLocaleString("en-US", { maximumSignificantDigits: 15 })
}

/** Renders a tree's parenthesized grouping, e.g. `(1 + 2) * 3`. */
function groupingOf(node: TreeNode, isTopLevel = true): string {
  if (node.word !== null) return node.word
  if (node.children.length === 1) {
    const only = node.children[0]
    return only === undefined ? "" : groupingOf(only, isTopLevel)
  }
  const inner = node.children.map((child) => groupingOf(child, false))
  const text = inner.join(" ")
  return isTopLevel ? text : `(${text})`
}

function grammarReport(grammarText: string, input: string, maxBranches: number): ParseReport {
  const grammar = readGrammar(grammarText)
  const tokens = tokenizeBnf(input)
  if (tokens.length === 0) diagnose("Type an input to parse", null)
  if (tokens.length > MaxGrammarTokens) diagnose(`At most ${MaxGrammarTokens} tokens, please`, null)
  const depthCapped = Fx.shared(false)
  const run = explore(
    bnfParser(grammar, tokens, depthCapped),
    "all",
    () => ({ end: tokens.length, partition: "" }),
    maxBranches
  )
  const readings: Array<Reading> = []
  for (const tree of run.results) {
    if (readings.length >= ReadingLimit) break
    const value = valueOf(tree)
    const grouping = groupingOf(tree)
    readings.push({
      tree,
      bracket: bracketOf(tree),
      gloss: value === null ? grouping : `${grouping} = ${formatValue(value)}`,
      tags: [],
      value,
      attachments: [],
    })
  }
  return {
    specimen: "precedence",
    tokens: tokens.map((text) => ({ text, tags: [], known: true })),
    readings,
    telemetry: { ...run.telemetry, depthCapped: depthCapped.value },
    regex: null,
  }
}

export interface BnfGuestExports {
  readonly grammarReport: typeof grammarReport
}
