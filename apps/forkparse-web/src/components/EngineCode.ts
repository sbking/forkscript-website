/**
 * The engine's code as the page shows it: excerpts cut from the bundle the page runs (types stripped), drawn with
 * syntax highlighting (the dialog's whole-engine blocks numbered from 1). The readings plate shows the few functions behind the current specimen,
 * with the `choose()` behind the shown reading lit; ReDoS shows its matcher's quantifier fork; the How ForkParse
 * works dialog shows the whole engine, handler first, with the run's counters.
 */
import type { ParseRun, Reading, SpecimenId, TreeNode } from "#domain/Parse"

import { AppMessage } from "../AppMessage.ts"
import { parseEngineSource } from "../guest/parse.guest.bundle.ts"
import type { InlineExplain } from "./Backtracking.ts"
import { ExplainButton } from "./Explain.ts"
import { count, type H } from "./Plate.ts"
import { hasFork, highlightLines, type Token, tokenClass } from "./SyntaxHighlight.ts"
import { childKey, nodeKey, sharedKeys } from "./SyntaxTree.ts"

export interface CodeExcerpt {
  readonly title: string
  /** The first line's number in the engine's source: where the excerpt was cut, not what the page prints. */
  readonly start: number
  readonly lines: ReadonlyArray<string>
}

const engineLines = parseEngineSource.split("\n")

const indentOf = (line: string) => line.length - line.trimStart().length

/**
 * The lines from the one starting with `opening` (after indentation) to its closing line: `closing` when given,
 * otherwise the next line that is the opening line's indentation followed by `}`.
 */
export const excerpt = (title: string, opening: string, closing?: string): CodeExcerpt => {
  const start = engineLines.findIndex((line) => line.trimStart().startsWith(opening))
  const firstLine = engineLines[start]
  if (start < 0 || firstLine === undefined)
    return { title, start: 1, lines: [`// ${opening} is missing from the engine bundle`] }
  const indent = indentOf(firstLine)
  const close = closing ?? `${" ".repeat(indent)}}`
  const end = engineLines.findIndex((line, index) => index > start && line === close)
  const lines = engineLines.slice(start, end < 0 ? start + 1 : end + 1)
  // Dedent by the opening line's indentation, so the excerpt starts at column 0.
  return { title, start: start + 1, lines: lines.map((line) => line.slice(Math.min(indent, indentOf(line)))) }
}

const statement = (title: string, opening: string, closing: string): CodeExcerpt => {
  const code = excerpt(title, opening, closing)

  return { ...code, lines: [code.lines.map((line) => line.trim()).join("")] }
}

/** The handler, its `finally`-guarded wrapper, and `Fx.use(handler).run(guarded)`. */
export const handlerExcerpt = (): CodeExcerpt =>
  excerpt("Multiverse handler", "const handler = Fx.handler(", "  const results = Fx.use(handler).run(guarded)")

/**
 * The functions behind a specimen's readings, small enough to trace by eye. Telescope shows both phrases' parsers,
 * after `tagWord` when the shown reading took a part-of-speech fork (an edited lexicon's). Time Flies pairs the part-of-speech fork
 * with every phrase whose attachment fork the shown reading took (`forks`, as `readingForks` gives them): the noun
 * phrase's, the verb phrase's, or both when one PP attaches to each; the noun phrase's when it took neither. ReDoS has
 * a trace and `matcherExcerpt`.
 */
export const readingExcerpts = (
  specimen: SpecimenId,
  forks: ReadonlySet<string> = new Set()
): ReadonlyArray<CodeExcerpt> => {
  switch (specimen) {
    case "telescope":
      return [
        // The bundled lexicon gives every word one tag; a word given two (`watch: Noun | Verb`) forks in `tagWord`.
        ...([...forks].some((fork) => fork.startsWith("POS ")) ? [excerpt("tagWord", "function tagWord(")] : []),
        excerpt("parseNounPhrase", "function parseNounPhrase("),
        excerpt("parseVerbPhrase", "function parseVerbPhrase("),
      ]
    case "timeflies": {
      const toVerbPhrase = forks.has("attach PP to VP")
      const toNounPhrase = forks.has("attach PP to NP")
      const toRelClause = forks.has("attach RelClause")
      return [
        excerpt("tagWord", "function tagWord("),
        ...(toRelClause ? [excerpt("attachRelClause", "function attachRelClause(")] : []),
        ...(toNounPhrase || (!toVerbPhrase && !toRelClause)
          ? [excerpt("parseNounPhrase", "function parseNounPhrase(")]
          : []),
        ...(toVerbPhrase ? [excerpt("parseVerbPhrase", "function parseVerbPhrase(")] : []),
      ]
    }
    case "precedence":
      return [excerpt("deriveRule", "function deriveRule("), excerpt("deriveSequence", "function deriveSequence(")]
    case "redos":
      return []
  }
}

/** The regex matcher's quantifier: the `choose(2, …)` every `+`, `*` and `?` forks on. */
export const matcherExcerpt = (): CodeExcerpt => excerpt("quantify", "function quantify(")

/** The whole engine, in five numbered excerpts for the How ForkParse works dialog: the handler first. */
export const fullEngine = (): ReadonlyArray<CodeExcerpt> => [
  handlerExcerpt(),
  statement("Parse effect", "const Parse = Fx.define", '("Parse")'),
  excerpt("English parser", "function englishParser("),
  excerpt("BNF parser", "function bnfParser("),
  excerpt("Regex matcher", "function matcher("),
]

/**
 * Where a fork label's `choose()` sits in the parsers' code: the label itself where the code spells it out, or the
 * computed label's call (a part of speech, a rule's alternatives, a split point).
 */
export const forkSite = (label: string): string =>
  label.startsWith("POS ")
    ? "choose(options.length"
    : label.endsWith(" →")
      ? "choose(alts.length"
      : label.startsWith("split ")
        ? "choose(ends.length"
        : `"${label}"`

/** A node's production: each child as a token or a rule, `R:E T:+ R:E`, so `S -> 'A'` and `S -> A` differ. */
const productionKey = (node: TreeNode) => node.children.map(childKey).join(" ")

/** A node's label and span, `E:0:5`: the same rule over the same tokens in another reading. */
const spanKey = (node: TreeNode) => `${node.label}:${node.start}:${node.end}`

/**
 * The forks that made a reading differ from the others, as `choose()` labels. An English tree names each divergent
 * node's fork. A grammar's tree says which of a rule's two forks it took, against the same rule over the same tokens
 * in the other readings: another production is the rule's alternative fork (`E →`); the same production split at
 * another token is the split-point fork (`split E`), as in the two readings of `1 + 2 + 3`.
 */
export const readingForks = (
  specimen: SpecimenId,
  reading: Reading | null,
  readings: ReadonlyArray<Reading>
): ReadonlySet<string> => {
  const out = new Set<string>()
  if (reading === null) return out
  const shared = sharedKeys(readings)
  const peers = new Map<string, Array<TreeNode>>()
  const collect = (node: TreeNode) => {
    peers.set(spanKey(node), [...(peers.get(spanKey(node)) ?? []), node])
    node.children.forEach(collect)
  }
  for (const other of readings) if (other !== reading) collect(other.tree)
  const visit = (node: TreeNode) => {
    if (!shared.has(nodeKey(node))) {
      if (specimen !== "precedence") {
        if (node.fork !== null) out.add(node.fork)
      } else if (node.children.length > 0) {
        const there = peers.get(spanKey(node)) ?? []
        const production = productionKey(node)
        if (node.fork !== null && there.some((peer) => productionKey(peer) !== production)) out.add(node.fork)
        const split = node.children.find((child, index) =>
          there.some((peer) => productionKey(peer) === production && peer.children[index]?.end !== child.end)
        )
        if (split !== undefined) out.add(`split ${split.label}`)
      }
    }
    node.children.forEach(visit)
  }
  visit(reading.tree)
  return out
}

/** Whether a line is the `choose()` behind one of `forks`. */
export const isActiveFork = (line: string, tokens: ReadonlyArray<Token>, forks: ReadonlySet<string>): boolean =>
  hasFork(tokens) && [...forks].some((fork) => line.includes(forkSite(fork)))

/**
 * Each excerpt's lines, highlighted, function by function; a hairline separates two functions. `numbered` draws a
 * gutter numbered from 1 (the dialog's whole-engine blocks); a companion pane's stacked excerpts go without, since each
 * function would restart at 1. A line `lit` picks (the `choose()` behind the shown reading's cobalt forks) carries the
 * accent.
 */
const CodeLines = (
  h: H,
  excerpts: ReadonlyArray<CodeExcerpt>,
  lit: (line: string, tokens: ReadonlyArray<Token>) => boolean = () => false,
  numbered = true
) =>
  excerpts.flatMap((code, segment) => {
    const tokens = highlightLines("javascript", code.lines)
    return code.lines.map((line, index) => {
      const lineTokens = tokens[index] ?? []
      return h.span
        .class(
          "code-line",
          hasFork(lineTokens) && "is-fork",
          lit(line, lineTokens) && "is-active",
          segment > 0 && index === 0 && "is-segment"
        )
        .key(`l${segment}:${index}`)
        .children(
          numbered &&
            h.span
              .class("code-num")
              .attr("aria-hidden", "true")
              .children(String(index + 1)),
          line === ""
            ? " "
            : lineTokens.map((token) =>
                token.kind === "plain" ? token.text : h.span.class(tokenClass(token.kind)).children(token.text)
              )
        )
    })
  })

/** One excerpt as a captioned, numbered, highlighted figure: `01 · Multiverse handler`. */
export const CodeBlock = (h: H, code: CodeExcerpt, index: number, id?: string) =>
  h.figure
    .class("code")
    .attrs(id === undefined ? {} : { id })
    .children(
      h.figcaption
        .class("code-title")
        .children(
          h.span.children(`${String(index + 1).padStart(2, "0")} · ${code.title}`),
          h.span
            .class("code-title-meta")
            .children(
              h.span.class("code-scroll-cue").attr("aria-hidden", "true").children("scroll →"),
              h.span.class("code-where").children(code.lines.length === 1 ? "1 line" : `${code.lines.length} lines`)
            )
        ),
      h.pre
        .class("code-pre")
        .attrs(id === undefined ? {} : { id: `${id}-code` })
        .children(CodeLines(h, [code]))
    )

/** A companion plate's excerpt, captioned, with the way into the handler & parsers dialog. */
const CodePane = (
  h: H,
  options: {
    readonly id: string
    readonly caption: string
    readonly excerpts: ReadonlyArray<CodeExcerpt>
    readonly lit: (line: string, tokens: ReadonlyArray<Token>) => boolean
    /** A quiet line under the code, when the run gives it nothing to light. */
    readonly note?: string | undefined
    readonly explain?: InlineExplain | undefined
  }
) =>
  h.figure
    .class("code", "reading-code")
    .attrs({
      id: options.id,
      "aria-label": `${options.caption}: ${options.excerpts.map((code) => code.title).join(", ")}`,
    })
    .children(
      h.figcaption
        .class("code-title")
        .children(
          h.span.class("code-title-text").children(options.caption),
          h.span
            .class("code-title-meta")
            .children(
              h.span.class("code-scroll-cue").attr("aria-hidden", "true").children("scroll →"),
              h.button
                .class("btn-text", "code-action")
                .attrs({ id: "open-engine", type: "button" })
                .on("click", AppMessage.RequestedOpenEngineDialog())
                .children("Handler & parsers →"),
              options.explain !== undefined && ExplainButton(h, { ...options.explain, compact: true })
            )
        ),
      h.pre
        .class("code-pre", "is-gutterless")
        .attr("id", `${options.id}-lines`)
        .children(CodeLines(h, options.excerpts, options.lit, false)),
      options.note !== undefined && h.p.class("code-note").attr("id", `${options.id}-note`).children(options.note)
    )

/**
 * The specimen's parser beside its readings. The `choose()` behind the shown reading's cobalt forks (`readingForks`)
 * is lit. Callers skip ReDoS.
 */
export const ReadingCode = (h: H, specimen: SpecimenId, forks: ReadonlySet<string>, explain?: InlineExplain) =>
  CodePane(h, {
    id: "parser-code",
    caption: "Parser excerpt",
    excerpts: readingExcerpts(specimen, forks),
    lit: (line, tokens) => isActiveFork(line, tokens, forks),
    explain,
  })

/**
 * ReDoS's matcher code: the quantifier's `choose(2, …)`, lit only when the run resumed a quantifier fork
 * (`quantifierForked`; `null` while the run is pending). A pattern whose only forks are alternations (`a|b`) or that
 * never forks (`/a/`) never reaches it, so nothing is lit and a quiet note says which.
 */
export const MatcherCode = (
  h: H,
  run: { readonly quantifierForked: boolean; readonly totalForks: number } | null,
  explain?: InlineExplain
) =>
  CodePane(h, {
    id: "matcher-code",
    caption: "Matcher excerpt",
    excerpts: [matcherExcerpt()],
    lit: (line, tokens) => run?.quantifierForked === true && hasFork(tokens) && line.includes('"quantifier"'),
    note:
      run === null || run.quantifierForked
        ? undefined
        : run.totalForks > 0
          ? "This pattern forked on alternation, not quantifiers"
          : "No quantifier forks ran on this pattern",
    explain,
  })

/** The run's proof counters: what the handler did, as it counted it. */
export const RunProof = (h: H, run: ParseRun | null) => {
  const t = run?.report.telemetry ?? null
  const dash = "…"
  const cell = (id: string, label: string, value: string, tone: string | false) =>
    h.div
      .class("proof-cell")
      .children(h.dt.children(label), h.dd.class("proof-value", tone).attr("id", id).children(value))
  return h.dl
    .class("run-proof")
    .attr("id", "run-proof")
    .children(
      cell("proof-resumes", "Branches resumed", t === null ? dash : count(t.resumes), "tone-cobalt"),
      cell("proof-aborts", "Branches unwound", t === null ? dash : count(t.aborts), "tone-crimson"),
      cell("proof-finally", "Cleanups run", t === null ? dash : count(t.finallyRuns), false),
      cell("proof-catch", "Errors caught", t === null ? dash : count(t.catchRuns), false),
      cell(
        "proof-branches",
        "Paths / cap",
        t === null ? dash : `${count(t.branches)} / ${count(t.maxBranches)}`,
        t?.capped === true && "tone-crimson"
      ),
      cell("proof-elapsed", "Elapsed", run === null ? dash : `${Math.round(run.elapsedMs)} ms`, false)
    )
}
