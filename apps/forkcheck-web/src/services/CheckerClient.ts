/**
 * The studio's model checker. In the browser it runs `ForkCheckEngine` in Web Workers so a long search never blocks
 * the page, and stops a worker whose only request was interrupted, so a superseded check stops computing. On the
 * server, in tests, and wherever Workers are unavailable it runs the engine in-process.
 */
import {
  type CheckError,
  type ExpansionNode,
  ForkCheckEngine,
  type ProbeResult,
  RustRunner,
  type SpineData,
} from "@forkscript-website/forkcheck-core"
import { ForkScriptVm, TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
import { Context, Effect, FileSystem, Layer, type Scope } from "effect"

import type { CheckerResponse } from "../domain/CheckerProtocol.ts"
import {
  CheckFailed,
  checkOptionsOf,
  fingerprintOf,
  type SearchOptions,
  type StudioRun,
} from "../domain/StudioState.ts"
import { makeWorkerChannel, type WorkerChannel, type WorkerPort } from "./WorkerChannel.ts"

/** How many tree nodes a fresh run fetches below the root. */
export const INITIAL_TREE_NODES = 56

export interface SliceBudget {
  readonly maxDepth: number
}

export interface CheckerClientShape {
  /** Where checks run. */
  readonly kind: "worker" | "inline"
  /**
   * Completes once the engine takes requests: when the check worker has loaded it, or at once in-process. Fails
   * when the check worker can't start or stopped for good.
   */
  readonly warm: Effect.Effect<void, CheckFailed>
  /**
   * Checks a model and opens its shortest counterexample (else its first passing branch) and the top of its tree. A
   * Find All budget searches on past the first counterexample, keeping up to 64.
   */
  readonly checkSource: (source: string, options: SearchOptions) => Effect.Effect<StudioRun, CheckFailed>
  /** Replays one branch path with every fork's options and the state between forks. */
  readonly inspectPath: (
    source: string,
    branchPath: ReadonlyArray<number>,
    budget: SliceBudget
  ) => Effect.Effect<SpineData, CheckFailed>
  /** Fetches the tree below a prefix, breadth first, up to `maxNodes` nodes. */
  readonly expandPrefix: (
    source: string,
    prefix: ReadonlyArray<number>,
    budget: SliceBudget & { readonly maxNodes: number }
  ) => Effect.Effect<ReadonlyArray<ExpansionNode>, CheckFailed>
  /** Searches the subtree below a prefix, breadth first, up to `maxBranches` branches. */
  readonly probePrefix: (
    source: string,
    prefix: ReadonlyArray<number>,
    budget: SliceBudget & { readonly maxBranches: number }
  ) => Effect.Effect<ProbeResult, CheckFailed>
}

const lineOf = (error: CheckError): number | null => {
  switch (error._tag) {
    case "GuestCompileError":
    case "GuestExecutionError":
      return error.modelLocation?.line ?? null
    case "ModelSyntaxError":
      return error.location?.line ?? null
    case "UnsupportedImportError":
      return error.location.line
    default:
      return null
  }
}

const messageOf = (error: CheckError): string => {
  switch (error._tag) {
    case "GuestCompileError":
    case "GuestExecutionError":
      return `${error.kind}: ${error.message}`
    default:
      return error.message
  }
}

/** The one failure the studio shows for every way a check can fail before it has a verdict. */
export const toCheckFailed = (error: CheckError): CheckFailed =>
  new CheckFailed({ message: messageOf(error), line: lineOf(error) })

/**
 * The passing leaf a run with no counterexample opens on, so a fixed model replays the race its fix survives rather
 * than the path where nothing went wrong. Of the fetched tree's passing leaves: the one whose path took the most
 * `true` fault and choice edges, then one that opens on the root's first option (so a fixed model replays the same
 * opening as its buggy twin's counterexample), then the deepest, then the most adversarial schedule after that
 * opening (the most later decisions that took other than their first option), then the first in breadth-first
 * order. `null` when the fetched tree holds no passing leaf.
 */
/** Whether one score beats another, compared field by field. */
const outranks = (score: ReadonlyArray<number>, other: ReadonlyArray<number>): boolean => {
  for (let i = 0; i < score.length; i++) {
    if (score[i] !== other[i]) return (score[i] ?? 0) > (other[i] ?? 0)
  }
  return false
}

export const mostExercisedPassOf = (nodes: ReadonlyArray<ExpansionNode>): ReadonlyArray<number> | null => {
  const byKey = new Map(nodes.map((node) => [node.key, node]))
  let best: { readonly path: ReadonlyArray<number>; readonly score: ReadonlyArray<number> } | null = null
  for (const leaf of nodes) {
    if (leaf.kind !== "pass") continue
    let faults = 0
    for (let node: ExpansionNode | undefined = leaf; node !== undefined;) {
      if (node.isTrue) faults++
      node = node.parentKey === null ? undefined : byKey.get(node.parentKey)
    }
    const [root, ...rest] = leaf.branchPath
    const score = [faults, root === 0 ? 1 : 0, leaf.branchPath.length, rest.filter((index) => index !== 0).length]
    if (best === null || outranks(score, best.score)) best = { path: leaf.branchPath, score }
  }
  return best?.path ?? null
}

/** The checker over an engine in this process. */
export const makeEngineChecker = (engine: ForkCheckEngine["Service"]): CheckerClientShape => ({
  kind: "inline",
  warm: Effect.void,
  checkSource: Effect.fn("CheckerClient.checkSource")(function* (source: string, options: SearchOptions) {
    const result = yield* engine.checkSource(source, checkOptionsOf(options)).pipe(Effect.mapError(toCheckFailed))
    // The verdict stands without these: a path or slice that fails to replay just isn't shown.
    const nodes = yield* engine
      .expandPrefix(source, [], { maxNodes: INITIAL_TREE_NODES, maxDepth: options.maxDepth })
      .pipe(
        Effect.map((expansion): ReadonlyArray<ExpansionNode> => expansion.nodes),
        Effect.orElseSucceed((): ReadonlyArray<ExpansionNode> => [])
      )
    // A failure opens on the shortest counterexample; a pass, on the passing path that survived the most faults.
    const opening =
      result.counterexamples[0]?.branchPath ??
      (result.status === "PASS" ? mostExercisedPassOf(nodes) : null) ??
      result.firstPassBranchPath ??
      []
    const spine = yield* engine.inspectPath(source, opening, { maxDepth: options.maxDepth }).pipe(
      Effect.map((inspection): SpineData | null => inspection.data),
      Effect.orElseSucceed(() => null)
    )
    return { fingerprint: fingerprintOf(source, options), source, options, result, spine, nodes } satisfies StudioRun
  }),
  inspectPath: Effect.fn("CheckerClient.inspectPath")(function* (
    source: string,
    branchPath: ReadonlyArray<number>,
    { maxDepth }: SliceBudget
  ) {
    const inspection = yield* engine.inspectPath(source, branchPath, { maxDepth }).pipe(Effect.mapError(toCheckFailed))
    return inspection.data
  }),
  expandPrefix: Effect.fn("CheckerClient.expandPrefix")(function* (
    source: string,
    prefix: ReadonlyArray<number>,
    { maxDepth, maxNodes }: SliceBudget & { readonly maxNodes: number }
  ) {
    const expansion = yield* engine
      .expandPrefix(source, prefix, { maxDepth, maxNodes })
      .pipe(Effect.mapError(toCheckFailed))
    return expansion.nodes
  }),
  probePrefix: Effect.fn("CheckerClient.probePrefix")(function* (
    source: string,
    prefix: ReadonlyArray<number>,
    { maxBranches, maxDepth }: SliceBudget & { readonly maxBranches: number }
  ) {
    return yield* engine.probePrefix(source, prefix, { maxBranches, maxDepth }).pipe(Effect.mapError(toCheckFailed))
  }),
})

/** `ForkCheckEngine` with the TypeScript VM, for any JavaScript host: browser, worker, or server. The studio never
 * runs the Rust runner, which is a CLI backend. */
export const EngineLayer: Layer.Layer<ForkCheckEngine> = ForkCheckEngine.layer.pipe(
  Layer.provide(
    Layer.mergeAll(TypeScriptStripper.layer, ForkScriptVm.layer, RustRunner.layerUnavailable, FileSystem.layerNoop({}))
  )
)

const unexpected = (response: CheckerResponse, expected: string): CheckFailed =>
  response._tag === "Failed"
    ? response.failure
    : new CheckFailed({ message: `The check worker answered ${response._tag}, not ${expected}`, line: null })

const isResponse = <T extends CheckerResponse["_tag"]>(
  response: CheckerResponse,
  tag: T
): response is Extract<CheckerResponse, { readonly _tag: T }> => response._tag === tag

/** The response a request expects, by tag, or the failure it carries. */
const expect =
  <T extends CheckerResponse["_tag"]>(tag: T) =>
  (response: CheckerResponse): Effect.Effect<Extract<CheckerResponse, { readonly _tag: T }>, CheckFailed> =>
    isResponse(response, tag) ? Effect.succeed(response) : Effect.fail(unexpected(response, tag))

/**
 * A checker over four worker channels, one each for checks, path inspections, expansions and probes, so a
 * superseded request of one kind never stops another. A worker that can't be spawned falls back to `inline`; a
 * worker that failed fails its requests, as `WorkerChannel` describes.
 */
export const makeWorkerChecker = Effect.fnUntraced(function* (spawn: () => WorkerPort, inline: CheckerClientShape) {
  const channel = (name: string): Effect.Effect<WorkerChannel, never, Scope.Scope> => makeWorkerChannel(name, spawn)
  const checks = yield* channel("check")
  const inspections = yield* channel("inspection")
  const expansions = yield* channel("expansion")
  const probes = yield* channel("probe")
  return CheckerClient.of({
    kind: "worker",
    warm: checks.warm.pipe(
      Effect.catchTag("WorkerUnavailable", () => inline.warm),
      Effect.withSpan("CheckerClient.warm", { attributes: { kind: "worker" } })
    ),
    checkSource: Effect.fn("CheckerClient.checkSource", { attributes: { kind: "worker" } })(function* (
      source: string,
      options: SearchOptions
    ) {
      const response = yield* checks
        .call((id) => ({ _tag: "CheckSource", id, source, options }))
        .pipe(
          Effect.flatMap(expect("CheckedSource")),
          Effect.map((response): StudioRun | null => response.run),
          Effect.catchTag("WorkerUnavailable", () => Effect.succeed(null))
        )
      return response ?? (yield* inline.checkSource(source, options))
    }),
    inspectPath: Effect.fn("CheckerClient.inspectPath", { attributes: { kind: "worker" } })(function* (
      source: string,
      branchPath: ReadonlyArray<number>,
      budget: SliceBudget
    ) {
      const spine = yield* inspections
        .call((id) => ({
          _tag: "InspectPath",
          id,
          source,
          branchPath,
          maxDepth: budget.maxDepth,
        }))
        .pipe(
          Effect.flatMap(expect("InspectedPath")),
          Effect.map((response): SpineData | null => response.spine),
          Effect.catchTag("WorkerUnavailable", () => Effect.succeed(null))
        )
      return spine ?? (yield* inline.inspectPath(source, branchPath, budget))
    }),
    expandPrefix: Effect.fn("CheckerClient.expandPrefix", { attributes: { kind: "worker" } })(function* (
      source: string,
      prefix: ReadonlyArray<number>,
      budget: SliceBudget & { readonly maxNodes: number }
    ) {
      const nodes = yield* expansions
        .call((id) => ({
          _tag: "ExpandPrefix",
          id,
          source,
          prefix,
          maxNodes: budget.maxNodes,
          maxDepth: budget.maxDepth,
        }))
        .pipe(
          Effect.flatMap(expect("ExpandedPrefix")),
          Effect.map((response): ReadonlyArray<ExpansionNode> | null => response.nodes),
          Effect.catchTag("WorkerUnavailable", () => Effect.succeed(null))
        )
      return nodes ?? (yield* inline.expandPrefix(source, prefix, budget))
    }),
    probePrefix: Effect.fn("CheckerClient.probePrefix", { attributes: { kind: "worker" } })(function* (
      source: string,
      prefix: ReadonlyArray<number>,
      budget: SliceBudget & { readonly maxBranches: number }
    ) {
      const probe = yield* probes
        .call((id) => ({
          _tag: "ProbePrefix",
          id,
          source,
          prefix,
          maxBranches: budget.maxBranches,
          maxDepth: budget.maxDepth,
        }))
        .pipe(
          Effect.flatMap(expect("ProbedPrefix")),
          Effect.map((response): ProbeResult | null => response.probe),
          Effect.catchTag("WorkerUnavailable", () => Effect.succeed(null))
        )
      return probe ?? (yield* inline.probePrefix(source, prefix, budget))
    }),
  })
})

export class CheckerClient extends Context.Service<CheckerClient, CheckerClientShape>()(
  "@forkscript-website/forkcheck-web/CheckerClient"
) {
  /** Checks in this process. The server renders with it, and tests use it for deterministic runs. */
  static readonly layerInline: Layer.Layer<CheckerClient> = Layer.effect(
    CheckerClient,
    Effect.map(ForkCheckEngine, makeEngineChecker)
  ).pipe(Layer.provide(EngineLayer))

  /**
   * Checks in Web Workers made by `spawn`. Falls back to the in-process engine where Workers are unavailable. The
   * workers, and everyone waiting on them, end with the layer's Scope.
   */
  static readonly layerBrowser = (spawn: () => WorkerPort): Layer.Layer<CheckerClient> =>
    Layer.effect(
      CheckerClient,
      Effect.gen(function* () {
        const inline = makeEngineChecker(yield* ForkCheckEngine)
        if (typeof Worker === "undefined") return inline
        return yield* makeWorkerChecker(spawn, inline)
      })
    ).pipe(Layer.provide(EngineLayer))
}
