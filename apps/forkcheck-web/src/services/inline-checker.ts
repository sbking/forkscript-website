import { ForkCheckBrowserLayer, SourceCheckEngine } from "@forkscript-website/forkcheck-core"
import type { CheckError, ExpansionNode } from "@forkscript-website/forkcheck-core"
import { Effect, Match } from "effect"

import { CheckFailed } from "#domain/studio-state"
import type { SearchBudget } from "#domain/studio-state"

import type { Checker } from "./checker-client.ts"

const failureAt = (error: CheckError) => {
  const line = Match.value(error).pipe(
    Match.tag("GuestCompileError", "GuestExecutionError", (e) => e.modelLocation?.line ?? null),
    Match.tag("ModelSyntaxError", "UnsupportedImportError", (e) => e.location?.line ?? null),
    Match.orElse(() => null)
  )

  return new CheckFailed({ message: error.message, line })
}

const better = (score: readonly number[], other: readonly number[]) => {
  for (const [index, value] of score.entries()) {
    const previous = other[index] ?? -1

    if (value !== previous) {
      return value > previous
    }
  }

  return false
}

const mostExercisedPass = (nodes: readonly ExpansionNode[]) => {
  const byKey = new Map(nodes.map((node) => [node.key, node]))
  let best: readonly number[] | undefined
  let rank: readonly number[] = []

  for (const leaf of nodes) {
    if (leaf.kind !== "pass") {
      continue
    }

    let faults = 0
    let node: ExpansionNode | undefined = leaf

    while (node !== undefined) {
      if (node.isTrue) {
        faults += 1
      }

      node = node.parentKey === null ? undefined : byKey.get(node.parentKey)
    }

    const [start, ...later] = leaf.branchPath
    const score = [faults, Number(start === 0), leaf.depth, later.filter((decision) => decision > 0).length]

    if (better(score, rank)) {
      best = leaf.branchPath
      rank = score
    }
  }

  return best
}

const inlineChecker = (engine: SourceCheckEngine["Service"]): Checker => ({
  kind: "inline",
  checkSource: Effect.fn("CheckerClient.checkSource")(function* checkSource(source: string, options: SearchBudget) {
    const { replayPath, ...budget } = options

    const result = yield* engine
      .checkSource(source, { ...budget, maxCounterexamples: 64 })
      .pipe(Effect.mapError(failureAt))

    const { maxDepth } = options

    const nodes = yield* engine.expandPrefix(source, [], { maxNodes: 56, maxDepth }).pipe(
      Effect.map((expansion) => expansion.nodes),
      Effect.orElseSucceed((): readonly ExpansionNode[] => [])
    )

    const path =
      replayPath ??
      result.counterexamples[0]?.branchPath ??
      mostExercisedPass(nodes) ??
      result.firstPassBranchPath ??
      []

    const spine = yield* engine.inspectPath(source, path, { maxDepth }).pipe(
      Effect.map((inspection) => inspection.data),
      Effect.catch((error) => (replayPath === undefined ? Effect.succeed(null) : Effect.fail(failureAt(error))))
    )

    return { source, options, result, spine, nodes }
  }),
  inspectPath: (source, path, maxDepth) =>
    engine.inspectPath(source, path, { maxDepth }).pipe(
      Effect.map((inspection) => inspection.data),
      Effect.mapError(failureAt)
    ),
  expandPrefix: (source, path, maxDepth, maxNodes) =>
    engine.expandPrefix(source, path, { maxDepth, maxNodes }).pipe(
      Effect.map((expansion) => expansion.nodes),
      Effect.mapError(failureAt)
    ),
  probePrefix: (source, path, maxDepth, maxBranches) =>
    engine.probePrefix(source, path, { maxDepth, maxBranches }).pipe(Effect.mapError(failureAt)),
})

export const inline = Effect.gen(function* buildChecker() {
  return inlineChecker(yield* SourceCheckEngine)
}).pipe(Effect.provide(ForkCheckBrowserLayer))
