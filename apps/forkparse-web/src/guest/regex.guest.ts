/**
 * Regular-expression pattern parser, direct-style ForkScript backtracking matcher, and scaling benchmark for the
 * ReDoS specimen.
 */
import type { ParseReport, RegexReport, ScalingPoint, Telemetry } from "../domain/parse.ts"
import type { ForkMeta, ForkOp, Leaf, ParseCoreExports } from "./parse.core.guest.ts"

declare const Parse: ParseCoreExports["Parse"]
declare const diagnose: ParseCoreExports["diagnose"]
declare const explore: ParseCoreExports["explore"]

const MaxPatternLength = 48
const MaxRegexInputLength = 32
const ScalingMinLength = 4
const ScalingMaxLength = 16
const ScalingStep = 2

/** `x?`, `x+`, or `x*`: `src` holds its pattern slice for the fork label. */
interface QuantifiedNode {
  readonly kind: "star" | "plus" | "opt"
  readonly body: RegexNode
  readonly src: string
}

type RegexNode =
  | { readonly kind: "char"; readonly char: string }
  | { readonly kind: "any" }
  | { readonly kind: "end" }
  | { readonly kind: "seq"; readonly items: ReadonlyArray<RegexNode> }
  | { readonly kind: "alt"; readonly alts: ReadonlyArray<RegexNode>; readonly src: string }
  | { readonly kind: "group"; readonly body: RegexNode; readonly index: number }
  | QuantifiedNode

function readPattern(source: string): { readonly pattern: RegexNode; readonly groups: number } {
  let offset = 0
  let groups = 0
  const lineAt = (index: number): number => source.slice(0, index).split("\n").length
  if (source.length > MaxPatternLength) {
    diagnose(`At most ${MaxPatternLength} characters, please`, lineAt(MaxPatternLength))
  }
  if (source.startsWith("^")) offset = 1

  function parseAlternation(): RegexNode {
    const start = offset
    const alts: Array<RegexNode> = [parseSequence()]
    while (source[offset] === "|") {
      offset++
      alts.push(parseSequence())
    }
    if (alts.length === 1) return alts[0] ?? { kind: "seq", items: [] }
    return { kind: "alt", alts, src: source.slice(start, offset) }
  }

  function parseSequence(): RegexNode {
    const items: Array<RegexNode> = []
    while (offset < source.length && source[offset] !== "|" && source[offset] !== ")") {
      items.push(parseQuantified())
    }
    return items.length === 1 ? (items[0] ?? { kind: "seq", items: [] }) : { kind: "seq", items }
  }

  function parseQuantified(): RegexNode {
    const start = offset
    let node = parseAtom()
    while (offset < source.length && "*+?".includes(source[offset] ?? "")) {
      const quantifierAt = offset
      const quantifier = source[offset++] ?? ""
      if (node.kind === "end") diagnose(`Nothing to repeat before ${quantifier}`, lineAt(quantifierAt))
      if (source[offset] === "?") {
        diagnose("Lazy quantifiers (+?, *?, ??) aren't supported: this engine runs greedy-first.", lineAt(offset))
      }
      if (source[offset] === "+" || source[offset] === "*") {
        diagnose(
          "Stacked or possessive quantifiers (like ++) aren't supported. Group explicitly as (a+)+ to nest repetition.",
          lineAt(offset)
        )
      }
      const kind = quantifier === "*" ? "star" : quantifier === "+" ? "plus" : "opt"
      node = { kind, body: node, src: source.slice(start, offset) }
    }
    return node
  }

  function parseAtom(): RegexNode {
    const start = offset
    const char = source[offset++]
    if (char === undefined) diagnose("Unexpected end of pattern", lineAt(start))
    if (char === "(") {
      const index = ++groups
      const body = parseAlternation()
      if (source[offset] !== ")") diagnose("Unclosed group: add )", lineAt(start))
      offset++
      return { kind: "group", body, index }
    }
    if ("*+?".includes(char)) diagnose(`Nothing to repeat before ${char}`, lineAt(start))
    if (char === ")") diagnose("Unmatched )", lineAt(start))
    if (char === ".") return { kind: "any" }
    if (char === "$") return { kind: "end" }
    if (char === "\\") {
      const escaped = source[offset++]
      if (escaped === undefined) diagnose("Trailing backslash", lineAt(start))
      return { kind: "char", char: escaped }
    }
    return { kind: "char", char }
  }

  const pattern = parseAlternation()
  if (offset < source.length) diagnose("Unmatched )", lineAt(offset))
  return { pattern, groups }
}

/**
 * Direct-style backtracking matcher: quantifiers and `|` fork with `Parse.choose` (greedy first), and mismatches
 * unwind with `Parse.fail`. `pos` and `parts` are isolated per branch via copy-on-write.
 */
function matcher(
  pattern: RegexNode,
  input: string,
  groups: number
): () => Leaf {
  return () => {
    let pos = 0
    const parts: Array<string> = []
    // Opening position of the current group 1 capture.
    let groupStart = -1

    // Save group 1 captures or the matched prefix.
    const tracePartition = (): string => {
      if (groups === 0) {
        return JSON.stringify({ plain: input.slice(0, pos) })
      }
      if (parts.length === 0 && groupStart < 0) return ""
      const captured = parts.map((text) => ({
        text, open: false,
      }))
      if (groupStart >= 0) {
        const text = input.slice(groupStart, pos)
        captured.push({ text, open: true })
      }
      return JSON.stringify({ groups: captured })
    }

    const meta = (op: ForkOp): ForkMeta => ({
      op,
      partition: tracePartition(),
    })
    const currentChar = () =>
      pos < input.length ? `'${input[pos]}'` : "end"

    function matchNode(node: RegexNode): void {
      switch (node.kind) {
        case "char":
          if (input[pos] !== node.char) {
            const detail = `${currentChar()} ≠ '${node.char}'`
            Parse.fail(detail, pos, tracePartition())
          }
          pos++
          return
        case "any":
          if (pos >= input.length) {
            Parse.fail("end ≠ .", pos, tracePartition())
          }
          pos++
          return
        case "end":
          if (pos < input.length) {
            const detail = `${currentChar()} ≠ $`
            Parse.fail(detail, pos, tracePartition())
          }
          return
        case "seq":
          for (const item of node.items) matchNode(item)
          return
        case "alt": {
          const pick = Parse.choose(
            node.alts.length,
            node.src,
            pos,
            meta("alternation")
          )
          const branch = node.alts[pick]
          if (branch !== undefined) matchNode(branch)
          return
        }
        case "group": {
          const from = pos
          if (node.index === 1) groupStart = from
          matchNode(node.body)
          if (node.index === 1) {
            parts.push(input.slice(from, pos))
            groupStart = -1
          }
          return
        }
        case "opt":
        case "plus":
        case "star":
          quantify(node)
          return
      }
    }

    function quantify(node: QuantifiedNode): void {
      // 0 repeats the body. 1 gives back.
      if (node.kind === "plus") matchNode(node.body)
      const step = (): number =>
        Parse.choose(2, node.src, pos, meta("quantifier"))
      while (step() === 0) {
        const from = pos
        matchNode(node.body)
        if (node.kind === "opt") return
        if (pos === from) {
          Parse.fail("empty loop", pos, tracePartition())
        }
      }
    }

    matchNode(pattern)
    return { end: pos, partition: tracePartition() }
  }
}

function scalingSummary(telemetry: Telemetry): { readonly branches: number; readonly capped: boolean } {
  return { branches: telemetry.branches, capped: telemetry.capped }
}

function regexReport(patternText: string, input: string, maxBranches: number): ParseReport {
  const { groups, pattern } = readPattern(patternText)
  if (input.length > MaxRegexInputLength) diagnose(`At most ${MaxRegexInputLength} input characters`, null)
  const leafOf = (value: Leaf) => value
  const run = explore(matcher(pattern, input, groups), "first", leafOf, maxBranches)
  const linearPattern = readPattern("a+$").pattern
  const active: Array<ScalingPoint> = []
  const linear: Array<ScalingPoint> = []
  for (let length = ScalingMinLength; length <= ScalingMaxLength; length += ScalingStep) {
    const subject = "a".repeat(length) + "!"
    const activeRun = explore(matcher(pattern, subject, groups), "first", leafOf, maxBranches)
    const linearRun = explore(matcher(linearPattern, subject, 0), "first", leafOf, maxBranches)
    active.push({ n: length, ...scalingSummary(activeRun.telemetry) })
    linear.push({ n: length, ...scalingSummary(linearRun.telemetry) })
  }
  const firstMatch = run.results[0]
  const regex: RegexReport = {
    pattern: patternText,
    input,
    matched: firstMatch !== undefined,
    matchEnd: firstMatch === undefined ? -1 : firstMatch.end,
    reach: run.log.reach,
    paths: run.log.paths.map(({ end, fork, matched, partition, pathIndex }) =>
      ({ end, fork, matched, partition, pathIndex })
    ),
    pathStride: run.log.stride,
    frames: [
      ...run.log.frames,
      ...run.log.paths
        .map((path) => path.terminal)
        .filter((frame) => frame.step >= run.log.frames.length),
    ],
    frameTotal: run.log.frameTotal,
    quantifierForks: run.log.quantifierForks,
    active,
    linear,
  }
  const tokens = input.split("").map((text) => ({ text, tags: [], known: true }))
  return {
    specimen: "redos",
    tokens,
    readings: [],
    telemetry: run.telemetry,
    regex,
  }
}

export interface RegexGuestExports {
  readonly regexReport: typeof regexReport
}
