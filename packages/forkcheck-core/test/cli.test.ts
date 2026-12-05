import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema, Stream } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { CheckResult } from "../src/index.ts"

const runCli = Effect.fnUntraced(function* runCli(args: readonly string[], env: Record<string, string> = {}) {
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const cli = yield* path.fromFileUrl(new URL("../src/cli.ts", import.meta.url))
  const handle = yield* spawner.spawn(ChildProcess.make(process.execPath, [cli, ...args], { env, extendEnv: true }))

  return yield* Effect.all(
    {
      stdout: Stream.mkString(Stream.decodeText(handle.stdout)),
      stderr: Stream.mkString(Stream.decodeText(handle.stderr)),
      exitCode: handle.exitCode.pipe(Effect.map(Number)),
    },
    { concurrency: "unbounded" }
  )
}, Effect.scoped)

layer(NodeServices.layer)("forkcheck CLI", (it) => {
  it.effect("reports a counterexample with a replay command that reproduces it", () =>
    Effect.gen(function* reportsCounterexampleReplayCommandReproduces() {
      const found = yield* runCli(["scenario", "fencing-lock"])
      assert.strictEqual(found.exitCode, 1, found.stderr)
      assert.include(found.stdout, "COUNTEREXAMPLE FOUND")
      assert.include(found.stdout, "assertion failed: Storage accepted stale token")
      const replayLine = found.stdout.split("\n").find((line) => line.startsWith("Replay: "))
      assert.isDefined(replayLine)
      const [, decisions] = replayLine.split("--replay ")
      assert.isDefined(decisions)
      assert.match(decisions, /^\d+(?:,\d+)*$/u)

      const replayed = yield* runCli(["scenario", "fencing-lock", "--replay", decisions, "--json"])
      assert.strictEqual(replayed.exitCode, 1, replayed.stderr)
      const result = yield* Schema.decodeEffect(Schema.fromJsonString(CheckResult))(replayed.stdout)
      assert.strictEqual(result.metrics.branches, 1)
      assert.strictEqual(result.counterexamples[0]?.decisions.join(","), decisions)
    })
  )

  it.effect("passes a fixed scenario with exit code 0 and JSON output", () =>
    Effect.gen(function* passesFixedScenarioExitCode() {
      const fixed = yield* runCli(["scenario", "fencing-lock", "--variant", "fixed", "--json"])
      assert.strictEqual(fixed.exitCode, 0, fixed.stderr)
      const result = yield* Schema.decodeEffect(Schema.fromJsonString(CheckResult))(fixed.stdout)
      assert.strictEqual(result.status, "PASS")
    })
  )

  it.effect("checks model files and exits 2 when a budget truncates the search", () =>
    Effect.gen(function* checksModelFilesAndTruncates() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dir = yield* fs.makeTempDirectoryScoped()
      const file = path.join(dir, "three-flips.ts")
      yield* fs.writeFileString(file, "export default function model(m) { m.maybe('a'); m.maybe('b'); m.maybe('c') }\n")
      const truncated = yield* runCli(["check", file, "--max-branches", "2"])
      assert.strictEqual(truncated.exitCode, 2, truncated.stderr)
      assert.include(truncated.stdout, "Bound reached: maxBranches")

      const missing = yield* runCli(["check", path.join(dir, "missing.ts")])
      assert.strictEqual(missing.exitCode, 3)
      assert.include(missing.stderr, "ModelFileError")
    }).pipe(Effect.scoped)
  )

  it.effect("explains how to build the Rust runner when it is missing", () =>
    Effect.gen(function* explainsHowBuildRustRunner() {
      const rust = yield* runCli(["scenario", "fencing-lock", "--variant", "fixed", "--vm", "rust"], {
        FORKCHECK_RUST_RUNNER: "/nonexistent/forkcheck-rust-runner",
      })

      assert.strictEqual(rust.exitCode, 3)
      assert.include(rust.stderr, "pnpm build:rust")
    })
  )

  it.effect("lists the scenario catalog", () =>
    Effect.gen(function* listsScenarioCatalog() {
      const listed = yield* runCli(["list"])
      assert.strictEqual(listed.exitCode, 0, listed.stderr)
      assert.strictEqual(listed.stdout.trim().split("\n").length, 8)
      assert.include(listed.stdout, "fencing-lock")
    })
  )
})
