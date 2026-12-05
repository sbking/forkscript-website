#!/usr/bin/env node
import { NodeRuntime } from "@effect/platform-node"
import { absurd, Console, Data, Effect, FileSystem, Match, Option, Result, Runtime, Schema } from "effect"
import { Argument, Command, Flag } from "effect/cli"

import { ModelFileError } from "./domain/errors/model-file-error.ts"
import { UnknownModelError } from "./domain/errors/unknown-model-error.ts"
import { Variant } from "./domain/model.ts"
import type { CheckOptionsInput, VmKind } from "./domain/model.ts"
import type { CheckResult, CheckStatus } from "./domain/result.ts"
import type { Counterexample, SnapshotDiff, TraceEvent } from "./domain/trace.ts"
import { findScenario, scenarios, variantOf } from "./models/index.ts"
import { ForkCheckNodeLayer } from "./node.ts"
import { ForkCheckEngine } from "./services/fork-check-engine.ts"

const exitCodes: Record<CheckStatus | "ERROR", number> = { PASS: 0, COUNTEREXAMPLE: 1, TRUNCATED: 2, ERROR: 3 }

class VerdictExit extends Data.TaggedError("VerdictExit")<{ readonly code: number }> {
  override readonly [Runtime.errorExitCode]: number = this.code
  override readonly [Runtime.errorReported] = false
}

const safeShellToken = /^[\w./:,-]+$/u

const quoteShellArg = (value: string): string =>
  safeShellToken.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`

const banner = (result: CheckResult): string =>
  Match.value(result.status).pipe(
    Match.when("PASS", () => "PASS (all interleavings & faults verified)"),
    Match.when("COUNTEREXAMPLE", () => `COUNTEREXAMPLE FOUND (${result.counterexamples[0]?.depth ?? 0} decisions)`),
    Match.when("TRUNCATED", () => "TRUNCATED (budget reached)"),
    Match.exhaustive
  )

const snapshotLines = (snapshot: SnapshotDiff | undefined): string[] =>
  snapshot === undefined || snapshot.diffs.length === 0 ? [] : [`     ${snapshot.diffs.join("; ")}`]

const traceEventLines = (event: TraceEvent, stepNumber: number): string[] => {
  switch (event.kind) {
    case "step": {
      const detail = event.detail === undefined ? "" : ` (${event.detail})`

      return [`  ${stepNumber}. [${event.actor}] ${event.event}${detail}`, ...snapshotLines(event.snapshot)]
    }

    case "choice": {
      return [`     ↳ branch: ${event.label} = ${event.value}`]
    }

    case "schedule": {
      return [`     ↳ scheduler ran [${event.actor}] (ready: ${event.readyActors.join(", ")})`]
    }

    case "async": {
      return [`     ↳ async schedule [${event.schedule.join(",")}] → ${event.value}`]
    }

    case "assert": {
      return [`  ✗ ${event.message}`, ...snapshotLines(event.snapshot)]
    }

    default: {
      return absurd(event)
    }
  }
}

const counterexampleLines = (failure: Counterexample, replayCommand: (decisions: string) => string): string[] => {
  const lines = [`assertion failed: ${failure.message}`]
  let stepNumber = 0

  for (const event of failure.trace) {
    if (event.kind === "step") {
      stepNumber += 1
    }

    lines.push(...traceEventLines(event, stepNumber))
  }

  lines.push(`Replay: ${replayCommand(failure.decisions.join(","))}`)

  return lines
}

export const formatResult = (result: CheckResult, replayCommand: (decisions: string) => string): string => {
  const { metrics } = result

  const summary = [
    banner(result),
    [
      `branches: ${metrics.branches}`,
      `completed: ${metrics.completed}`,
      `schedule forks: ${metrics.scheduleForks}`,
      `fault/choice forks: ${metrics.choiceForks}`,
      `elapsed ms: ${metrics.elapsedMs}`,
    ].join(" | "),
  ]

  const bound = result.truncated ? [`Bound reached: ${result.reasons.join(", ")}`] : []
  const failures = result.counterexamples.flatMap((failure) => counterexampleLines(failure, replayCommand))

  return [...summary, ...bound, ...failures].join("\n")
}

const searchFlags = {
  vm: Flag.Literals("vm", ["ts", "rust"]).pipe(
    Flag.withDescription("ForkScript VM to run the search on"),
    Flag.withDefault("ts")
  ),
  strategy: Flag.Literals("strategy", ["bfs", "dfs"]).pipe(
    Flag.withDescription("bfs finds a shortest counterexample; dfs follows the first branch down"),
    Flag.withDefault("bfs")
  ),
  maxBranches: Flag.Int("max-branches").pipe(Flag.withDescription("Branch budget"), Flag.optional),
  maxDepth: Flag.Int("max-depth").pipe(Flag.withDescription("Decision depth limit"), Flag.optional),
  maxCounterexamples: Flag.Int("max-counterexamples").pipe(
    Flag.withDescription("Counterexamples to collect with --all"),
    Flag.optional
  ),
  all: Flag.Boolean("all").pipe(
    Flag.withDescription("Keep searching after the first counterexample"),
    Flag.withDefault(false)
  ),
  recordTree: Flag.Boolean("record-tree").pipe(
    Flag.withDescription("Include the decision tree in --json output"),
    Flag.withDefault(false)
  ),
  json: Flag.Boolean("json").pipe(Flag.withDescription("Print the result as JSON"), Flag.withDefault(false)),
  replay: Flag.String("replay").pipe(
    Flag.withDescription("Replay one branch by its comma-separated decisions, as a counterexample prints them"),
    Flag.withSchema(
      Schema.String.pipe(
        Schema.check(Schema.isPattern(/^(?:\d+(?:,\d+)*)?$/u, { message: "Expected comma-separated decision indices" }))
      )
    ),
    Flag.optional
  ),
}

interface SearchFlags {
  readonly vm: VmKind
  readonly strategy: "bfs" | "dfs"
  readonly maxBranches: Option.Option<number>
  readonly maxDepth: Option.Option<number>
  readonly maxCounterexamples: Option.Option<number>
  readonly all: boolean
  readonly recordTree: boolean
  readonly json: boolean
  readonly replay: Option.Option<string>
}

const checkOptionsOf = (flags: SearchFlags): CheckOptionsInput => {
  const chosen: CheckOptionsInput = {
    vm: flags.vm,
    strategy: flags.strategy,
    findAll: flags.all,
    recordTree: flags.recordTree,
  }

  const withBranches: CheckOptionsInput = Option.match(flags.maxBranches, {
    onNone: () => chosen,
    onSome: (maxBranches) => ({ ...chosen, maxBranches }),
  })

  const withDepth: CheckOptionsInput = Option.match(flags.maxDepth, {
    onNone: () => withBranches,
    onSome: (maxDepth) => ({ ...withBranches, maxDepth }),
  })

  return Option.match(flags.maxCounterexamples, {
    onNone: () => withDepth,
    onSome: (maxCounterexamples) => ({ ...withDepth, maxCounterexamples }),
  })
}

const replayDecisionsOf = (text: string): number[] => (text === "" ? [] : text.split(",").map(Number))

const report = Effect.fnUntraced(function* report(
  flags: SearchFlags,
  target: string,
  loadSource: Effect.Effect<string, ModelFileError | UnknownModelError>
) {
  const engine = yield* ForkCheckEngine

  const outcome = yield* loadSource.pipe(
    Effect.flatMap((source) =>
      Option.match(flags.replay, {
        onNone: () => engine.checkSource(source, checkOptionsOf(flags)),
        onSome: (text) => engine.replay(source, replayDecisionsOf(text), { vm: flags.vm }),
      })
    ),
    Effect.result
  )

  if (Result.isFailure(outcome)) {
    const message = `${outcome.failure._tag}: ${outcome.failure.message}`
    yield* flags.json
      ? Console.log(JSON.stringify({ status: "ERROR", error: message }, null, 2))
      : Console.error(message)

    return yield* new VerdictExit({ code: exitCodes.ERROR })
  }

  const result = outcome.success
  const vmFlag = flags.vm === "rust" ? " --vm rust" : ""
  yield* Console.log(
    flags.json
      ? JSON.stringify(result, null, 2)
      : formatResult(result, (decisions) => `forkcheck ${target}${vmFlag} --replay ${quoteShellArg(decisions)}`)
  )

  return yield* result.status === "PASS"
    ? Effect.void
    : Effect.fail(new VerdictExit({ code: exitCodes[result.status] }))
})

const check = Command.make(
  "check",
  { ...searchFlags, file: Argument.String("model").pipe(Argument.withDescription("Path to a model .ts file")) },
  Effect.fnUntraced(function* check(flags) {
    const fs = yield* FileSystem.FileSystem

    const source = fs
      .readFileString(flags.file)
      .pipe(Effect.mapError((unreadable) => new ModelFileError({ path: flags.file, message: unreadable.message })))

    return yield* report(flags, `check ${quoteShellArg(flags.file)}`, source)
  })
).pipe(Command.withDescription("Check a model file across every interleaving and fault"))

const scenario = Command.make(
  "scenario",
  {
    ...searchFlags,
    id: Argument.String("id").pipe(Argument.withDescription("Catalog scenario id (see `forkcheck list`)")),
    variant: Flag.Literals("variant", Variant.literals).pipe(
      Flag.withDescription("Which variant of the scenario to check"),
      Flag.withDefault("buggy")
    ),
  },
  (flags) =>
    report(
      flags,
      `scenario ${flags.id} --variant ${flags.variant}`,
      Option.match(findScenario(flags.id), {
        onNone: () => Effect.fail(new UnknownModelError({ id: flags.id, message: `No scenario named "${flags.id}"` })),
        onSome: (entry) => Effect.succeed(variantOf(entry, flags.variant).source),
      })
    )
).pipe(Command.withDescription("Check a built-in scenario"))

const list = Command.make("list", {}, () =>
  Console.log(
    scenarios.map((entry) => `${entry.meta.id.padEnd(16)} ${entry.meta.name}: ${entry.meta.blurb}`).join("\n")
  )
).pipe(Command.withDescription("List the built-in scenarios"))

export const forkcheck = Command.make("forkcheck").pipe(
  Command.withDescription("Exhaustive concurrency and fault-injection model checking on the ForkScript VM"),
  Command.withSubcommands([check, scenario, list])
)

if (import.meta.main) {
  NodeRuntime.runMain(forkcheck.pipe(Command.run({ version: "0.0.0" }), Effect.provide(ForkCheckNodeLayer)))
}
