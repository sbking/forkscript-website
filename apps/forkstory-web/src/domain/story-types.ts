import { Schema } from "effect"

import { SealTokenSchema, SessionIdSchema } from "./seal-token.ts"

export const LocalScalar = Schema.Union([Schema.Finite, Schema.String, Schema.Boolean, Schema.Null])

export const LocalValueSchema = Schema.Union([LocalScalar, Schema.Array(LocalScalar)])

export type LocalValue = typeof LocalValueSchema.Type

export const LocalsSchema = Schema.Record(Schema.String, LocalValueSchema)

export type Locals = typeof LocalsSchema.Type

export const StoryViewSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("passage"),
    passage: Schema.String,
    choices: Schema.Array(Schema.String),
    locals: LocalsSchema,
  }),
  Schema.Struct({ kind: Schema.Literal("ending"), ending: Schema.String }),
])

export type StoryView = typeof StoryViewSchema.Type

export const StoryPeekSchema = Schema.Struct({
  view: StoryViewSchema,
  askLine: Schema.NullOr(Schema.Int),
  returnLine: Schema.NullOr(Schema.Int),
})

export type StoryPeek = typeof StoryPeekSchema.Type

export const StoryNodeIdSchema = Schema.Int.pipe(Schema.brand("StoryNodeId"))

export type StoryNodeId = typeof StoryNodeIdSchema.Type

export const StoryNodeSchema = Schema.Struct({
  id: StoryNodeIdSchema,
  parentId: Schema.NullOr(StoryNodeIdSchema),
  choice: Schema.NullOr(Schema.Int),
  label: Schema.NullOr(Schema.String),
  view: StoryViewSchema,
  askLine: Schema.optional(Schema.Int),
  returnLine: Schema.optional(Schema.Int),
})

export type StoryNode = typeof StoryNodeSchema.Type

export const StoryOpenedSchema = Schema.Struct({
  sessionId: SessionIdSchema,
  root: StoryViewSchema,
  rootAskLine: Schema.optional(Schema.Int),
  rootReturnLine: Schema.optional(Schema.Int),
})

export type StoryOpened = typeof StoryOpenedSchema.Type

export const StorySealSchema = Schema.Struct({ token: SealTokenSchema, bytes: Schema.Int })

export type StorySeal = typeof StorySealSchema.Type

export const EndingPathSchema = Schema.Struct({
  steps: Schema.Int,
  path: Schema.Array(Schema.Int),
  labels: Schema.Array(Schema.String),
  passages: Schema.Array(Schema.String),
})

export type EndingPath = typeof EndingPathSchema.Type

export const TransitionSchema = Schema.Struct({
  from: Schema.String,
  choice: Schema.Int,
  label: Schema.String,
  to: Schema.String,
  ending: Schema.Boolean,
})

export type Transition = typeof TransitionSchema.Type

export const StoryProofReply = Schema.Struct({
  explored: Schema.Int,
  resumes: Schema.Int,
  uniqueStates: Schema.Int,
  passages: Schema.Array(Schema.String),
  deadEnds: Schema.Int,
  endings: Schema.Record(Schema.String, EndingPathSchema),
  transitions: Schema.Array(TransitionSchema),
  cancelled: Schema.Boolean,
  truncated: Schema.Boolean,
  sharedState: Schema.Boolean,
  nondeterministic: Schema.Boolean,
  crossBranch: Schema.NullOr(Schema.String),
  failures: Schema.Array(Schema.String),
})

export const StoryProofSchema = Schema.Struct({
  ...StoryProofReply.fields,
  inconclusive: Schema.NullOr(Schema.String),
  disproved: Schema.Record(Schema.String, Schema.String),
  durationMs: Schema.Finite,
})

export type StoryProof = typeof StoryProofSchema.Type

export const SharedStateReason = "Shared state (Fx.shared) leaks across sibling branches; proof is inconclusive"

export const NondeterministicReason =
  "Non-deterministic input (clock or randomness) read during exploration; proof is inconclusive"

export const crossBranchReason = (at: string): string =>
  `State outside the story's own variables leaks across sibling branches (at ${at}); proof is inconclusive`

export const witnessMismatchReason = (ending: string, reached: string): string =>
  `The shortest path to ${ending} replayed from a fresh start reached ${reached} instead: state leaks across ` +
  "branches, so the proof is inconclusive"

export type EndingVerdict =
  | { readonly kind: "reached"; readonly path: EndingPath }
  | { readonly kind: "disproved"; readonly path: EndingPath; readonly instead: string }
  | { readonly kind: "unreachable" }
  | { readonly kind: "unverified" }

export const isConclusive = (proof: StoryProof): boolean =>
  !proof.truncated && !proof.cancelled && proof.inconclusive === null

export type InconclusiveCause =
  | "budget"
  | "cancelled"
  | "shared state"
  | "clock or randomness"
  | "cross-branch state"
  | "witness"

export const inconclusiveCause = (proof: StoryProof): InconclusiveCause | null => {
  if (proof.truncated) {
    return "budget"
  }

  if (proof.cancelled) {
    return "cancelled"
  }

  if (proof.inconclusive === null) {
    return null
  }

  if (proof.sharedState) {
    return "shared state"
  }

  if (proof.nondeterministic) {
    return "clock or randomness"
  }

  return proof.crossBranch === null ? "witness" : "cross-branch state"
}

export const verdictOf = (proof: StoryProof, ending: string): EndingVerdict => {
  const path = proof.endings[ending]

  if (path !== undefined) {
    const instead = proof.disproved[ending]

    return instead === undefined ? { kind: "reached", path } : { kind: "disproved", path, instead }
  }

  return isConclusive(proof) ? { kind: "unreachable" } : { kind: "unverified" }
}

export const reachedEndings = (proof: StoryProof): readonly string[] =>
  Object.keys(proof.endings).filter((ending) => proof.disproved[ending] === undefined)

export const isReached = (proof: StoryProof, ending: string): boolean =>
  proof.endings[ending] !== undefined && proof.disproved[ending] === undefined

export const MaxProofStates = 5000

export const StoryProofOptionsSchema = Schema.Struct({ maxStates: Schema.optional(Schema.Int) })

export type StoryProofOptions = typeof StoryProofOptionsSchema.Type

export const proofBudget = (options?: StoryProofOptions): number => {
  const requested = options?.maxStates
  const whole = requested === undefined || !Number.isFinite(requested) ? MaxProofStates : Math.floor(requested)

  return Math.max(1, Math.min(whole, MaxProofStates))
}
