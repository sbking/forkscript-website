/**
 * What one parse run asks for and what it reports, as Schemas: the wire format between the page, the worker and the
 * guest engine (`src/guest/parse.guest.ts`, which builds a `ParseReport` inside the ForkScript VM), and the data the
 * server renders and the client adopts.
 */
import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Schema } from "effect"

/** The four specimens: plates 01–04. */
export const SpecimenId = Schema.Literals(["telescope", "timeflies", "precedence", "redos"])
export type SpecimenId = typeof SpecimenId.Type
export const specimenIds: ReadonlyArray<SpecimenId> = ["telescope", "timeflies", "precedence", "redos"]

/** What a specimen runs on: the edited text the user controls. */
export const SpecimenInput = Schema.Union([
  /** An English sentence under a lexicon of `word: TAG | TAG` lines. */
  Schema.TaggedStruct("telescope", { sentence: Schema.String, lexicon: Schema.String }),
  Schema.TaggedStruct("timeflies", { sentence: Schema.String, lexicon: Schema.String }),
  /** A BNF grammar of `LHS -> alt | alt` lines, and the expression it parses. */
  Schema.TaggedStruct("precedence", { grammar: Schema.String, input: Schema.String }),
  /** A regular expression, matched from the input's first character. */
  Schema.TaggedStruct("redos", { pattern: Schema.String, input: Schema.String }),
])
export type SpecimenInput = typeof SpecimenInput.Type

/** Every run explores at most this many branches (finished parses plus failed paths). */
export const DefaultMaxBranches = 2048

export const ParseRequest = Schema.Struct({
  input: SpecimenInput,
  maxBranches: Schema.Int,
})
export type ParseRequest = typeof ParseRequest.Type

/** One node of a parse tree, as the guest builds it. */
export interface TreeNode {
  /** A phrase label (`S`, `NP`, `E`) or, for a leaf, its part-of-speech tag or terminal. */
  readonly label: string
  /** The token a leaf covers, else `null`. */
  readonly word: string | null
  /** The token span `[start, end)`. */
  readonly start: number
  readonly end: number
  /** The `p.choose()` that made this node, when one did (`attach PP to NP`, `POS time`, `E →`). */
  readonly fork: string | null
  readonly children: ReadonlyArray<TreeNode>
}
export const TreeNode: Schema.Codec<TreeNode> = Schema.Struct({
  label: Schema.String,
  word: Schema.NullOr(Schema.String),
  start: Schema.Int,
  end: Schema.Int,
  fork: Schema.NullOr(Schema.String),
  children: Schema.Array(Schema.suspend((): Schema.Codec<TreeNode> => TreeNode)),
})

/** Where one prepositional phrase attached in a reading. */
export const Attachment = Schema.Struct({
  /** The phrase, such as `with the telescope`. */
  phrase: Schema.String,
  start: Schema.Int,
  /** `NP` or `VP`: the phrase the PP modifies. */
  host: Schema.String,
  hostStart: Schema.Int,
  hostEnd: Schema.Int,
  /** The host's words. */
  hostText: Schema.String,
})
export type Attachment = typeof Attachment.Type

/** One complete parse: a tree the handler's `return` clause collected. */
export const Reading = Schema.Struct({
  tree: TreeNode,
  /** The labelled bracketing, `[S [NP I] [VP …]]`. */
  bracket: Schema.String,
  /** What the reading means, in plain words, derived from the tree inside the VM. */
  gloss: Schema.String,
  /** Each token's part of speech in this reading (English specimens), else empty. */
  tags: Schema.Array(Schema.String),
  /** The expression's value under this tree (arithmetic grammars), else `null`. */
  value: Schema.NullOr(Schema.Finite),
  attachments: Schema.Array(Attachment),
})
export type Reading = typeof Reading.Type

/** Canonical POS tone key for color-coding shifting tags (short names and Penn Treebank tags). */
export type PosTone = "adj" | "noun" | "verb" | "prep" | "gerund"

export const posTone = (tag: string): PosTone | null => {
  switch (tag) {
    case "Adj":
    case "JJ":
      return "adj"
    case "Noun":
    case "NN":
    case "NNS":
    case "NNP":
      return "noun"
    case "Verb":
    case "VB":
    case "VBD":
    case "VBZ":
    case "VBP":
      return "verb"
    case "Prep":
    case "IN":
      return "prep"
    case "Gerund":
    case "VBG":
      return "gerund"
    default:
      return null
  }
}

/** One input token and, for English, the tags the lexicon allows it. */
export const Token = Schema.Struct({
  text: Schema.String,
  tags: Schema.Array(Schema.String),
  /** Whether the lexicon knows the word (an unknown word is read as `NN`). */
  known: Schema.Boolean,
})
export type Token = typeof Token.Type

/** The handler's counters, kept in `Fx.shared` cells that every branch adds to. */
export const Telemetry = Schema.Struct({
  /** `p.choose()` operations handled. */
  forks: Schema.Int,
  /** `k.resume()` calls: each starts one branch from a fork. */
  resumes: Schema.Int,
  /** `k.abort()` calls: failed paths, plus alternatives cut by the branch cap or a first match. */
  aborts: Schema.Int,
  /** `finally` blocks run around the parser: one per finished or aborted branch. */
  finallyRuns: Schema.Int,
  /** `catch` blocks entered around the parser: zero, since `k.abort()` skips them. */
  catchRuns: Schema.Int,
  /** Paths explored to the end: parses plus failures. */
  branches: Schema.Int,
  /** Complete parses (or regex matches). */
  parses: Schema.Int,
  /** The run stopped at `maxBranches` with alternatives left unexplored. */
  capped: Schema.Boolean,
  /** A BNF derivation nested past the interpreter's depth limit, so some parses may be missing. */
  depthCapped: Schema.Boolean,
  maxBranches: Schema.Int,
})
export type Telemetry = typeof Telemetry.Type

/** One event in the handler's log: a fork resumed, a path aborted, a match. */
export const FrameKind = Schema.Literals(["resume", "abort", "match", "cut"])
export type FrameKind = typeof FrameKind.Type

/** What the frame's operation was: a quantifier's fork, an alternation's fork, an abort, or the match. */
export const FrameOp = Schema.Literals(["quantifier", "alternation", "abort", "match"])
export type FrameOp = typeof FrameOp.Type

export const Frame = Schema.Struct({
  step: Schema.Int,
  kind: FrameKind,
  op: FrameOp,
  /** The 0-based ordinal of the explored path this frame belongs to. */
  pathIndex: Schema.Int,
  /** The cursor when it happened. */
  pos: Schema.Int,
  /** The fork's label (`a+`, `(a+)+`, `a|aa`) or the failure's reason. */
  label: Schema.String,
  /** The alternative a `resume` took, or the first one a `cut` dropped. */
  alt: Schema.Int,
  /**
   * What this frame's branch had captured when it happened, as `RegexPartitionJson`, or empty when it doesn't own
   * one. A `cut` frame holds why the handler cut instead (`matched` or `branch_cap`).
   */
  partition: Schema.String,
})
export type Frame = typeof Frame.Type

/**
 * What a regex branch had captured, as the matcher writes it into a frame's or path's `partition`: group 1's
 * captures in order, the last one `open` while the cursor is still inside it, or, for a pattern without groups, the
 * prefix it matched. Structured, so a captured `(`, `)` or `"` is text and never a delimiter.
 */
export const RegexPartition = Schema.Union([
  Schema.Struct({ groups: Schema.Array(Schema.Struct({ text: Schema.String, open: Schema.Boolean })) }),
  Schema.Struct({ plain: Schema.String }),
])
export type RegexPartition = typeof RegexPartition.Type
export const RegexPartitionJson = Schema.fromJsonString(RegexPartition)

/** One explored path of the regex matcher: the fork it resumed from, and where it ended. */
export const RegexPath = Schema.Struct({
  /** The 0-based ordinal of the path among every path explored. */
  pathIndex: Schema.Int,
  /** The cursor where the path ended. */
  end: Schema.Int,
  /** The cursor of the fork the path resumed from, or -1. */
  fork: Schema.Int,
  /** What the path had captured where it ended, as `RegexPartitionJson`. */
  partition: Schema.String,
  matched: Schema.Boolean,
})
export type RegexPath = typeof RegexPath.Type

/** Branches one pattern explored on `aⁿ!`. */
export const ScalingPoint = Schema.Struct({ n: Schema.Int, branches: Schema.Int, capped: Schema.Boolean })
export type ScalingPoint = typeof ScalingPoint.Type

export const RegexReport = Schema.Struct({
  pattern: Schema.String,
  input: Schema.String,
  matched: Schema.Boolean,
  /** Where the first match ended, or -1. */
  matchEnd: Schema.Int,
  /** The longest prefix any path matched. */
  reach: Schema.Int,
  /**
   * Explored paths in order, one per bucket of `pathStride` consecutive paths: `paths[i]` is the path of paths
   * `i * pathStride` to `(i + 1) * pathStride - 1` that rewound deepest (its smallest `fork`), or the match.
   */
  paths: Schema.Array(RegexPath),
  pathStride: Schema.Int,
  /** The first frames of the handler's log. */
  frames: Schema.Array(Frame),
  frameTotal: Schema.Int,
  /** Quantifier forks resumed across the whole run, counted past the frame log's limit. */
  quantifierForks: Schema.Int,
  /** The active pattern on `aⁿ!`, n = 4…16. */
  active: Schema.Array(ScalingPoint),
  /** `a+$` on the same inputs. */
  linear: Schema.Array(ScalingPoint),
})
export type RegexReport = typeof RegexReport.Type

/** Everything one run of the guest engine reports. */
export const ParseReport = Schema.Struct({
  specimen: SpecimenId,
  tokens: Schema.Array(Token),
  /** The first readings (all of them, below the reading limit). */
  readings: Schema.Array(Reading),
  telemetry: Telemetry,
  regex: Schema.NullOr(RegexReport),
})
export type ParseReport = typeof ParseReport.Type

/** What the guest returns: a report, or a diagnostic about the user's text (a grammar, lexicon or pattern). */
export const GuestOutcome = Schema.Union([
  Schema.TaggedStruct("Report", { report: ParseReport }),
  Schema.TaggedStruct("Diagnostic", { message: Schema.String, line: Schema.NullOr(Schema.Int) }),
])
export type GuestOutcome = typeof GuestOutcome.Type

/** A report with how long the run took on the host's clock. */
export const ParseRun = Schema.Struct({
  specimen: SpecimenId,
  report: ParseReport,
  elapsedMs: Schema.Finite,
})
export type ParseRun = typeof ParseRun.Type

/** A run that couldn't finish: text that doesn't parse as a grammar, lexicon or pattern, or a VM failure. */
export class ParseFailed extends Schema.TaggedError<ParseFailed, { readonly brand: unique symbol }>()("ParseFailed", {
  message: Schema.String,
  /** The 1-based line of the edited text the failure points at, when it points at one. */
  line: Schema.NullOr(Schema.Int),
}) {}

/** The page and the parse worker share one operation. */
export const ParseProtocol = makeWorkerProtocol({
  Parse: { payload: ParseRequest, success: ParseRun, error: ParseFailed },
})
