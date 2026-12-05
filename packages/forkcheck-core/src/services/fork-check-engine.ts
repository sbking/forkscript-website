import { ForkScriptVm, TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
import type {
  CallSiteHook,
  ModelCompileError,
  ModelFactory,
  SourceLocation,
  VmBudgetExceededError,
  VmError,
} from "@forkscript-website/forkscript-runtime"
import { Context, Duration, Effect, FileSystem, Layer, Match, Option, pipe, Schema } from "effect"

import { annotateCounterexample, annotateSpine, annotateTrace, buildPrefixStats } from "../domain/annotate.ts"
import { CheckConfigError } from "../domain/errors/check-config-error.ts"
import { GuestCompileError } from "../domain/errors/guest-compile-error.ts"
import { GuestExecutionError } from "../domain/errors/guest-execution-error.ts"
import { GuestProtocolError } from "../domain/errors/guest-protocol-error.ts"
import { ModelFileError } from "../domain/errors/model-file-error.ts"
import type { RustRunnerError } from "../domain/errors/rust-runner-error.ts"
import { UnknownModelError } from "../domain/errors/unknown-model-error.ts"
import { BranchPath, CheckOptions, SliceOptions } from "../domain/model.ts"
import type { CheckOptionsInput, SliceOptionsInput, Variant, VmKind } from "../domain/model.ts"
import { GuestExploreReport } from "../domain/result.ts"
import type {
  CheckResult,
  CheckStatus,
  PathInspection,
  PrefixExpansion,
  ProbeResult,
  TruncationReason,
} from "../domain/result.ts"
import { ExpansionNode, GuestSpineData } from "../domain/trace.ts"
import { searchGuestSource } from "../guest/search.guest.bundle.ts"
import type { ExpandConfig, ExploreConfig, GuestOperation, InspectConfig } from "../guest/search.guest.ts"
import { findScenario, variantOf } from "../models/index.ts"
import { RustRunner } from "./rust-runner.ts"

export type CheckError =
  | CheckConfigError
  | ModelCompileError
  | GuestCompileError
  | GuestExecutionError
  | GuestProtocolError
  | VmBudgetExceededError
  | RustRunnerError

const guestLineCount = searchGuestSource.split("\n").length

export const modelCallSites: CallSiteHook = {
  hook: "__at",
  methods: [
    "spawn",
    "join",
    "yield",
    "waitUntil",
    "locals",
    "step",
    "choose",
    "maybe",
    "exploreAsync",
    "assert",
    "assume",
  ],
}

const compileKinds: ReadonlySet<string> = new Set(["ParseError", "UnsupportedSyntax"])

const withElapsedMs = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.timed(effect), ([duration, value]) => ({
    value,
    elapsedMs: Math.round(Duration.toMillis(duration) * 10) / 10,
  }))

const decodeOptions = <Options, OptionsInput>(schema: Schema.Codec<Options, OptionsInput>, input: OptionsInput) =>
  Schema.decodeEffect(schema)(input).pipe(
    Effect.mapError((invalid) => new CheckConfigError({ message: invalid.message }))
  )

const decodePath = (input: readonly number[]) =>
  Schema.decodeEffect(BranchPath)(input).pipe(
    Effect.mapError((invalid) => new CheckConfigError({ message: `Invalid branch path: ${invalid.message}` }))
  )

const statusOf = (counterexamples: number, reasons: readonly TruncationReason[]): CheckStatus => {
  if (counterexamples > 0) {
    return "COUNTEREXAMPLE"
  }

  return reasons.length > 0 ? "TRUNCATED" : "PASS"
}

const modelLocationOf = (location: SourceLocation | undefined, factory: ModelFactory) =>
  Option.fromUndefinedOr(location).pipe(
    Option.map((guestLocation) => {
      const line = guestLocation.line - guestLineCount - factory.lineOffset

      return { line, column: factory.originalColumn(line, Math.max(0, guestLocation.column - 1)) }
    }),
    Option.filter((modelLocation) => modelLocation.line >= 1)
  )

const toGuestError = (failure: VmError | RustRunnerError, factory: ModelFactory) =>
  Match.valueTags(failure, {
    VmBudgetExceededError: (budgetExceeded) => budgetExceeded,
    RustRunnerError: (runnerFailure) => runnerFailure,
    VmExecutionError: ({ kind, location, message }) => {
      const fields = Option.match(modelLocationOf(location, factory), {
        onNone: () => ({ kind, message }),
        onSome: (modelLocation) => ({ kind, message, modelLocation }),
      })

      return compileKinds.has(kind) ? new GuestCompileError(fields) : new GuestExecutionError(fields)
    },
  })

export class ForkCheckEngine extends Context.Service<
  ForkCheckEngine,
  {
    readonly checkSource: (source: string, options?: CheckOptionsInput) => Effect.Effect<CheckResult, CheckError>
    readonly checkModelById: (
      id: string,
      variant: Variant,
      options?: CheckOptionsInput
    ) => Effect.Effect<CheckResult, CheckError | UnknownModelError>
    readonly checkFile: (
      path: string,
      options?: CheckOptionsInput
    ) => Effect.Effect<CheckResult, CheckError | ModelFileError>
    readonly replay: (
      source: string,
      decisions: readonly number[],
      options?: { readonly vm?: VmKind }
    ) => Effect.Effect<CheckResult, CheckError>
    readonly inspectPath: (
      source: string,
      branchPath: readonly number[],
      options?: SliceOptionsInput
    ) => Effect.Effect<PathInspection, CheckError>
    readonly expandPrefix: (
      source: string,
      prefix: readonly number[],
      options?: SliceOptionsInput
    ) => Effect.Effect<PrefixExpansion, CheckError>
    readonly probePrefix: (
      source: string,
      prefix: readonly number[],
      options?: SliceOptionsInput
    ) => Effect.Effect<ProbeResult, CheckError>
  }
>()("@forkscript-website/forkcheck-core/ForkCheckEngine") {
  static readonly layer: Layer.Layer<
    ForkCheckEngine,
    never,
    TypeScriptStripper | ForkScriptVm | RustRunner | FileSystem.FileSystem
  > = Layer.effect(
    ForkCheckEngine,
    Effect.gen(function* layer() {
      const stripper = yield* TypeScriptStripper
      const tsVm = yield* ForkScriptVm
      const rust = yield* RustRunner
      const fs = yield* FileSystem.FileSystem

      const runGuest = <A>(
        operation: GuestOperation,
        config: ExploreConfig | InspectConfig | ExpandConfig,
        factory: ModelFactory,
        schema: Schema.Decoder<A>,
        vm: VmKind,
        timeoutMs: number
      ) => {
        const program = `${searchGuestSource}\nreturn ${operation}(${JSON.stringify(config)}, ${factory.source})`
        const timeout = Duration.millis(timeoutMs)
        const run = vm === "rust" ? rust.execute(program, { timeout }) : tsVm.execute(program, { timeout })

        return run.pipe(
          Effect.mapError((failure) => toGuestError(failure, factory)),
          Effect.flatMap(Schema.decodeUnknownEffect(schema)),
          Effect.catchTag("SchemaError", (invalid) =>
            Effect.fail(new GuestProtocolError({ operation, message: invalid.message }))
          ),
          Effect.withSpan(`ForkCheckEngine.guest.${operation}`, { attributes: { vm } })
        )
      }

      const explore = Effect.fnUntraced(function* explore(
        source: string,
        options: CheckOptions,
        overrides: { readonly replayDecisions: number[] | null; readonly prefix: number[] }
      ) {
        const factory = yield* stripper.modelFactory(source, { callSiteHook: modelCallSites })

        const config: ExploreConfig = {
          strategy: options.strategy,
          maxBranches: options.maxBranches,
          maxDepth: options.maxDepth,
          maxCounterexamples: options.maxCounterexamples,
          findAll: options.findAll,
          recordTree: options.recordTree,
          maxTreeNodes: options.maxTreeNodes,
          maxStatNodes: options.maxStatNodes,
          ...overrides,
        }

        const report = yield* runGuest("explore", config, factory, GuestExploreReport, options.vm, options.timeoutMs)

        const counterexamples = yield* pipe(
          report.counterexamples,
          Effect.forEach((failure) => annotateCounterexample(failure, "explore"))
        )

        const tree =
          report.tree === null
            ? undefined
            : yield* pipe(
                report.tree,
                Effect.forEach(({ trace, ...node }) =>
                  trace === undefined
                    ? Effect.succeed(node)
                    : Effect.map(annotateTrace(trace, "explore"), (annotated) => ({ ...node, trace: annotated }))
                )
              )

        return { report, counterexamples, tree }
      })

      const checkSource = Effect.fn("ForkCheckEngine.checkSource")(function* checkSource(
        source: string,
        input: CheckOptionsInput = {}
      ) {
        const {
          elapsedMs,
          value: { counterexamples, report, tree },
        } = yield* withElapsedMs(
          Effect.flatMap(decodeOptions(CheckOptions, input), (options) =>
            explore(source, options, { replayDecisions: null, prefix: [] })
          )
        )

        const result = {
          status: statusOf(counterexamples.length, report.reasons),
          truncated: report.reasons.length > 0,
          reasons: report.reasons,
          actors: report.actors,
          metrics: { ...report.metrics, elapsedMs },
          counterexamples,
          firstPassBranchPath: report.firstPassBranchPath,
          prefixStats: buildPrefixStats(report.stats, report.statFailPaths),
          statOverflow: report.statOverflow,
        } satisfies CheckResult

        return tree === undefined ? result : ({ ...result, tree } satisfies CheckResult)
      })

      const replay = Effect.fn("ForkCheckEngine.replay")(function* replay(
        source: string,
        decisions: readonly number[],
        replayOptions: { readonly vm?: VmKind } = {}
      ) {
        const {
          elapsedMs,
          value: { counterexamples, report },
        } = yield* withElapsedMs(
          Effect.gen(function* replayDecisions() {
            const path = yield* decodePath(decisions)

            const options = yield* decodeOptions(CheckOptions, {
              ...replayOptions,
              maxBranches: 1,
              maxDepth: Math.max(path.length, 64),
            })

            return yield* explore(source, options, { replayDecisions: [...path], prefix: [] })
          })
        )

        return {
          status: statusOf(counterexamples.length, report.reasons),
          truncated: report.reasons.length > 0,
          reasons: report.reasons,
          actors: report.actors,
          metrics: { ...report.metrics, elapsedMs },
          counterexamples,
          firstPassBranchPath: report.firstPassBranchPath,
          prefixStats: buildPrefixStats(report.stats, report.statFailPaths),
          statOverflow: report.statOverflow,
        } satisfies CheckResult
      })

      const checkModelById = Effect.fn("ForkCheckEngine.checkModelById")(function* checkModelById(
        id: string,
        variant: Variant,
        options?: CheckOptionsInput
      ) {
        const scenario = yield* Effect.fromOption(
          findScenario(id),
          () => new UnknownModelError({ id, message: `No scenario named "${id}"` })
        )

        return yield* checkSource(variantOf(scenario, variant).source, options)
      })

      const checkFile = Effect.fn("ForkCheckEngine.checkFile")(function* checkFile(
        path: string,
        options?: CheckOptionsInput
      ) {
        const source = yield* fs
          .readFileString(path)
          .pipe(Effect.mapError((unreadable) => new ModelFileError({ path, message: unreadable.message })))

        return yield* checkSource(source, options)
      })

      const inspectPath = Effect.fn("ForkCheckEngine.inspectPath")(function* inspectPath(
        source: string,
        branchPath: readonly number[],
        input: SliceOptionsInput = {}
      ) {
        const { elapsedMs, value } = yield* withElapsedMs(
          Effect.gen(function* inspectBranch() {
            const options = yield* decodeOptions(SliceOptions, input)
            const path = yield* decodePath(branchPath)
            const factory = yield* stripper.modelFactory(source, { callSiteHook: modelCallSites })
            const config: InspectConfig = { branchPath: [...path], maxDepth: options.maxDepth }
            const guest = yield* runGuest("inspectPath", config, factory, GuestSpineData, options.vm, options.timeoutMs)

            return { branchPath: path, data: yield* annotateSpine(guest) }
          })
        )

        return { ...value, elapsedMs } satisfies PathInspection
      })

      const expandPrefix = Effect.fn("ForkCheckEngine.expandPrefix")(function* expandPrefix(
        source: string,
        prefix: readonly number[],
        input: SliceOptionsInput = {}
      ) {
        const { elapsedMs, value } = yield* withElapsedMs(
          Effect.gen(function* expandBelowPrefix() {
            const options = yield* decodeOptions(SliceOptions, input)
            const path = yield* decodePath(prefix)
            const factory = yield* stripper.modelFactory(source, { callSiteHook: modelCallSites })
            const config: ExpandConfig = { prefix: [...path], maxNodes: options.maxNodes, maxDepth: options.maxDepth }

            const nodes = yield* runGuest(
              "expandPrefix",
              config,
              factory,
              Schema.Array(ExpansionNode),
              options.vm,
              options.timeoutMs
            )

            return { prefix: path, nodes }
          })
        )

        return { ...value, elapsedMs } satisfies PrefixExpansion
      })

      const probePrefix = Effect.fn("ForkCheckEngine.probePrefix")(function* probePrefix(
        source: string,
        prefix: readonly number[],
        input: SliceOptionsInput = {}
      ) {
        const {
          elapsedMs,
          value: { counterexamples, path, report },
        } = yield* withElapsedMs(
          Effect.gen(function* probeBelowPrefix() {
            const slice = yield* decodeOptions(SliceOptions, input)
            const prefixPath = yield* decodePath(prefix)

            const options = yield* decodeOptions(CheckOptions, {
              vm: slice.vm,
              strategy: "bfs",
              maxBranches: slice.maxBranches,
              maxDepth: slice.maxDepth,
              maxStatNodes: 4096,
              timeoutMs: slice.timeoutMs,
            })

            const explored = yield* explore(source, options, { replayDecisions: null, prefix: [...prefixPath] })

            return { ...explored, path: prefixPath }
          })
        )

        return {
          prefix: path,
          status: statusOf(counterexamples.length, report.reasons),
          truncated: report.reasons.length > 0,
          reasons: report.reasons,
          counterexamples,
          firstPassBranchPath: report.firstPassBranchPath,
          prefixStats: buildPrefixStats(report.stats, report.statFailPaths),
          statOverflow: report.statOverflow,
          metrics: { ...report.metrics, elapsedMs },
        } satisfies ProbeResult
      })

      return ForkCheckEngine.of({
        checkSource,
        checkModelById,
        checkFile,
        replay,
        inspectPath,
        expandPrefix,
        probePrefix,
      })
    })
  )
}
