import { absurd } from "effect/Function"

import type { ParseRun, Reading, SpecimenId, TreeNode } from "#domain/parse"
import { hasFork, highlightLines, tokenClass } from "#domain/syntax-highlight"
import type { Token } from "#domain/syntax-highlight"

import { AppMessage } from "../app-message.ts"
import { parseTypedSource } from "../guest/parse.guest.bundle.ts"
import { count } from "./plate-format.ts"
import type { H } from "./plate-format.ts"
import { childKey, nodeKey, sharedKeys } from "./syntax-tree.ts"

export interface CodeExcerpt {
  readonly title: string
  readonly start: number
  readonly lines: readonly string[]
}

const engineLines = parseTypedSource.split("\n")

const indentOf = (line: string) => line.length - line.trimStart().length

export const excerpt = (title: string, opening: string, closing?: string): CodeExcerpt => {
  const start = engineLines.findIndex((line) => line.trimStart().startsWith(opening))
  const firstLine = engineLines[start]

  if (start === -1 || firstLine === undefined) {
    return { title, start: 1, lines: [`// ${opening} is missing from the engine bundle`] }
  }

  const indent = indentOf(firstLine)
  const close = closing ?? `${" ".repeat(indent)}}`
  const end = engineLines.findIndex((line, index) => index > start && line === close)
  const lines = engineLines.slice(start, end === -1 ? start + 1 : end + 1)

  return { title, start: start + 1, lines: lines.map((line) => line.slice(Math.min(indent, indentOf(line)))) }
}

export const handlerExcerpt = (): CodeExcerpt =>
  excerpt("Multiverse handler", "const handler = Fx.handler(", "  const results = Fx.use(handler).run(guarded)")

export const readingExcerpts = (
  specimen: SpecimenId,
  forks: ReadonlySet<string> = new Set()
): readonly CodeExcerpt[] => {
  switch (specimen) {
    case "telescope": {
      return [
        ...([...forks].some((fork) => fork.startsWith("POS ")) ? [excerpt("tagWord", "function tagWord(")] : []),
        excerpt("parseNounPhrase", "function parseNounPhrase("),
        excerpt("parseVerbPhrase", "function parseVerbPhrase("),
      ]
    }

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

    case "precedence": {
      return [excerpt("deriveRule", "function deriveRule("), excerpt("deriveSequence", "function deriveSequence(")]
    }

    case "redos": {
      return []
    }

    default: {
      return absurd<never>(specimen)
    }
  }
}

export const matcherExcerpt = (): CodeExcerpt => excerpt("quantify", "function quantify(")

export const fullEngine = (): readonly CodeExcerpt[] => [
  excerpt("Parse effect", "const Parse = Fx.define", '}>("Parse")'),
  handlerExcerpt(),
  excerpt("English parser", "function englishParser("),
  excerpt("BNF parser", "function bnfParser("),
  excerpt("Regex matcher", "function matcher("),
]

export const forkSite = (label: string): string => {
  if (label.startsWith("POS ")) {
    return "choose(options.length"
  }

  if (label.endsWith(" →")) {
    return "choose(alts.length"
  }

  if (label.startsWith("split ")) {
    return "choose(ends.length"
  }

  return `"${label}"`
}

const productionKey = (node: TreeNode) => node.children.map(childKey).join(" ")

const spanKey = (node: TreeNode) => `${node.label}:${node.start}:${node.end}`

export const readingForks = (
  specimen: SpecimenId,
  reading: Reading | null,
  readings: readonly Reading[]
): ReadonlySet<string> => {
  const out = new Set<string>()

  if (reading === null) {
    return out
  }

  const shared = sharedKeys(readings)
  const peers = new Map<string, TreeNode[]>()

  const collect = (node: TreeNode) => {
    peers.set(spanKey(node), [...(peers.get(spanKey(node)) ?? []), node])

    for (const child of node.children) {
      collect(child)
    }
  }

  for (const other of readings) {
    if (other !== reading) {
      collect(other.tree)
    }
  }

  const visit = (node: TreeNode) => {
    if (!shared.has(nodeKey(node))) {
      if (specimen !== "precedence") {
        if (node.fork !== null) {
          out.add(node.fork)
        }
      } else if (node.children.length > 0) {
        const there = peers.get(spanKey(node)) ?? []
        const production = productionKey(node)

        if (node.fork !== null && there.some((peer) => productionKey(peer) !== production)) {
          out.add(node.fork)
        }

        const split = node.children.find((child, index) =>
          there.some((peer) => productionKey(peer) === production && peer.children[index]?.end !== child.end)
        )

        if (split !== undefined) {
          out.add(`split ${split.label}`)
        }
      }
    }

    for (const child of node.children) {
      visit(child)
    }
  }

  visit(reading.tree)

  return out
}

export const isActiveFork = (line: string, tokens: readonly Token[], forks: ReadonlySet<string>): boolean =>
  hasFork(tokens) && [...forks].some((fork) => line.includes(forkSite(fork)))

const CodeLines = (
  h: H,
  excerpts: readonly CodeExcerpt[],
  lit: (line: string, tokens: readonly Token[]) => boolean = () => false,
  numbered = true
) =>
  excerpts.flatMap((code, segment) => {
    const tokens = highlightLines("typescript", code.lines)

    return code.lines.map((line, index) => {
      const lineTokens = tokens[index] ?? []
      const sourceLine = code.start + index

      return h.span
        .class(
          "code-line",
          hasFork(lineTokens) && "is-fork",
          lit(line, lineTokens) && "is-active",
          segment > 0 && index === 0 && "is-segment"
        )
        .key(`${code.title}:${sourceLine}`)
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
              h.span.class("code-where").children(code.lines.length === 1 ? "1 line" : `${code.lines.length} lines`)
            )
        ),
      h.pre
        .class("code-pre")
        .attrs(id === undefined ? {} : { id: `${id}-code` })
        .children(CodeLines(h, [code]))
    )

const CodePane = (
  h: H,
  options: {
    readonly id: string
    readonly caption: string
    readonly excerpts: readonly CodeExcerpt[]
    readonly lit: (line: string, tokens: readonly Token[]) => boolean
    readonly note?: string | undefined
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
              h.button
                .class("btn-text", "code-action")
                .attrs({ id: "open-engine", type: "button" })
                .on("click", AppMessage.RequestedOpenEngineDialog())
                .children("Full engine →")
            )
        ),
      h.pre
        .class("code-pre", "is-gutterless")
        .attr("id", `${options.id}-lines`)
        .children(CodeLines(h, options.excerpts, options.lit, false)),
      options.note !== undefined && h.p.class("code-note").attr("id", `${options.id}-note`).children(options.note)
    )

export const ReadingCode = (h: H, specimen: SpecimenId, forks: ReadonlySet<string>) =>
  CodePane(h, {
    id: "parser-code",
    caption: "Parser excerpt",
    excerpts: readingExcerpts(specimen, forks),
    lit: (line, tokens) => isActiveFork(line, tokens, forks),
  })

interface MatcherRun {
  readonly quantifierForked: boolean
  readonly totalForks: number
}

const matcherNote = (run: MatcherRun | null) => {
  const note =
    (run?.totalForks ?? 0) > 0 ? "Only alternation forked in this run" : "No quantifier forks ran on this pattern"

  return run === null || run.quantifierForked ? undefined : note
}

export const MatcherCode = (h: H, run: MatcherRun | null) =>
  CodePane(h, {
    id: "matcher-code",
    caption: "Matcher excerpt",
    excerpts: [matcherExcerpt()],
    lit: (line, tokens) => run?.quantifierForked === true && hasFork(tokens) && line.includes('"quantifier"'),
    note: matcherNote(run),
  })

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
