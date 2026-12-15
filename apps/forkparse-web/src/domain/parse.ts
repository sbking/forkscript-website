import { makeWorkerProtocol } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Schema } from "effect"

export const SpecimenIdSchema = Schema.Literals(["telescope", "timeflies", "precedence", "redos"])

export type SpecimenId = typeof SpecimenIdSchema.Type

export const specimenIds: readonly SpecimenId[] = ["telescope", "timeflies", "precedence", "redos"]

export const specimenInputs = {
  telescope: Schema.TaggedStruct("telescope", { sentence: Schema.String, lexicon: Schema.String }),
  timeflies: Schema.TaggedStruct("timeflies", { sentence: Schema.String, lexicon: Schema.String }),
  precedence: Schema.TaggedStruct("precedence", { grammar: Schema.String, input: Schema.String }),
  redos: Schema.TaggedStruct("redos", { pattern: Schema.String, input: Schema.String }),
}

export const SpecimenInputSchema = Schema.Union([
  specimenInputs.telescope,
  specimenInputs.timeflies,
  specimenInputs.precedence,
  specimenInputs.redos,
])

export type SpecimenInput = typeof SpecimenInputSchema.Type

export const DefaultMaxBranches = 2048

export const ParseRequestSchema = Schema.Struct({
  input: SpecimenInputSchema,
  maxBranches: Schema.Int,
})

export type ParseRequest = typeof ParseRequestSchema.Type

export interface TreeNode {
  readonly label: string
  readonly word: string | null
  readonly start: number
  readonly end: number
  readonly fork: string | null
  readonly children: readonly TreeNode[]
}

export const TreeNodeSchema: Schema.Codec<TreeNode> = Schema.Struct({
  label: Schema.String,
  word: Schema.NullOr(Schema.String),
  start: Schema.Int,
  end: Schema.Int,
  fork: Schema.NullOr(Schema.String),
  children: Schema.Array(Schema.suspend((): Schema.Codec<TreeNode> => TreeNodeSchema)),
})

export const AttachmentSchema = Schema.Struct({
  phrase: Schema.String,
  start: Schema.Int,
  host: Schema.String,
  hostStart: Schema.Int,
  hostEnd: Schema.Int,
  hostText: Schema.String,
})

export type Attachment = typeof AttachmentSchema.Type

export const ReadingSchema = Schema.Struct({
  tree: TreeNodeSchema,
  bracket: Schema.String,
  gloss: Schema.String,
  tags: Schema.Array(Schema.String),
  value: Schema.NullOr(Schema.Finite),
  attachments: Schema.Array(AttachmentSchema),
})

export type Reading = typeof ReadingSchema.Type

export type PosTone = "adj" | "noun" | "verb" | "prep" | "gerund"

export const posTone = (tag: string): PosTone | null => {
  switch (tag) {
    case "Adj":
    case "JJ": {
      return "adj"
    }

    case "Noun":
    case "NN":
    case "NNS":
    case "NNP": {
      return "noun"
    }

    case "Verb":
    case "VB":
    case "VBD":
    case "VBZ":
    case "VBP": {
      return "verb"
    }

    case "Prep":
    case "IN": {
      return "prep"
    }

    case "Gerund":
    case "VBG": {
      return "gerund"
    }

    default: {
      return null
    }
  }
}

export const TokenSchema = Schema.Struct({
  text: Schema.String,
  tags: Schema.Array(Schema.String),
  known: Schema.Boolean,
})

export type Token = typeof TokenSchema.Type

export const TelemetrySchema = Schema.Struct({
  forks: Schema.Int,
  resumes: Schema.Int,
  aborts: Schema.Int,
  finallyRuns: Schema.Int,
  catchRuns: Schema.Int,
  branches: Schema.Int,
  parses: Schema.Int,
  capped: Schema.Boolean,
  depthCapped: Schema.Boolean,
  maxBranches: Schema.Int,
})

export type Telemetry = typeof TelemetrySchema.Type

export const FrameKindSchema = Schema.Literals(["resume", "abort", "match", "cut"])

export type FrameKind = typeof FrameKindSchema.Type

export const FrameOpSchema = Schema.Literals(["quantifier", "alternation", "abort", "match"])

export type FrameOp = typeof FrameOpSchema.Type

export const FrameSchema = Schema.Struct({
  step: Schema.Int,
  kind: FrameKindSchema,
  op: FrameOpSchema,
  pathIndex: Schema.Int,
  pos: Schema.Int,
  label: Schema.String,
  alt: Schema.Int,
  partition: Schema.String,
})

export type Frame = typeof FrameSchema.Type

export const RegexPartitionSchema = Schema.Union([
  Schema.Struct({ groups: Schema.Array(Schema.Struct({ text: Schema.String, open: Schema.Boolean })) }),
  Schema.Struct({ plain: Schema.String }),
])

export type RegexPartition = typeof RegexPartitionSchema.Type

export const RegexPartitionJson = Schema.fromJsonString(RegexPartitionSchema)

export const RegexPathSchema = Schema.Struct({
  pathIndex: Schema.Int,
  end: Schema.Int,
  fork: Schema.Int,
  partition: Schema.String,
  matched: Schema.Boolean,
})

export type RegexPath = typeof RegexPathSchema.Type

export const ScalingPointSchema = Schema.Struct({ n: Schema.Int, branches: Schema.Int, capped: Schema.Boolean })

export type ScalingPoint = typeof ScalingPointSchema.Type

export const RegexReportSchema = Schema.Struct({
  pattern: Schema.String,
  input: Schema.String,
  matched: Schema.Boolean,
  matchEnd: Schema.Int,
  reach: Schema.Int,
  paths: Schema.Array(RegexPathSchema),
  pathStride: Schema.Int,
  frames: Schema.Array(FrameSchema),
  frameTotal: Schema.Int,
  quantifierForks: Schema.Int,
  active: Schema.Array(ScalingPointSchema),
  linear: Schema.Array(ScalingPointSchema),
})

export type RegexReport = typeof RegexReportSchema.Type

export const ParseReportSchema = Schema.Struct({
  specimen: SpecimenIdSchema,
  tokens: Schema.Array(TokenSchema),
  readings: Schema.Array(ReadingSchema),
  telemetry: TelemetrySchema,
  regex: Schema.NullOr(RegexReportSchema),
})

export type ParseReport = typeof ParseReportSchema.Type

export const GuestOutcomeSchema = Schema.Union([
  Schema.TaggedStruct("Report", { report: ParseReportSchema }),
  Schema.TaggedStruct("Diagnostic", { message: Schema.String, line: Schema.NullOr(Schema.Int) }),
])

export type GuestOutcome = typeof GuestOutcomeSchema.Type

export const ParseRunSchema = Schema.Struct({
  specimen: SpecimenIdSchema,
  report: ParseReportSchema,
  elapsedMs: Schema.Finite,
})

export type ParseRun = typeof ParseRunSchema.Type

export class ParseFailed extends Schema.TaggedError<ParseFailed, { readonly brand: unique symbol }>()("ParseFailed", {
  message: Schema.String,
  line: Schema.NullOr(Schema.Int),
}) {}

export const ParseProtocol = makeWorkerProtocol({
  Parse: { payload: ParseRequestSchema, success: ParseRunSchema, error: ParseFailed },
})
