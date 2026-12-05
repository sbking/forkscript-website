import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

/**
 * How the Rust runner classifies a run that went wrong, against stand-in runner scripts in place of the real binary.
 * Only a process that never started is `SpawnFailed`. A process that started may already have run the policy, so a
 * child that dies by a signal (and fails `exitCode`) is `ExitedAbnormally`, and the server says the edit may have run.
 */
import { NodeServices } from "@effect/platform-node"
import { assert, describe, it } from "@effect/vitest"
import { ConfigProvider, Effect, Layer } from "effect"
import { afterAll } from "vitest"

import { injectLoop, policyTemplates } from "../src/domain/Domains.ts"
import { RustSimRunner } from "../src/services/RustSimRunner.ts"
import * as SimEngineServer from "../src/services/SimEngineServer.ts"
import { requestFor, simulate } from "./fixtures.ts"

const dir = mkdtempSync(join(tmpdir(), "forksim-stand-in-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Writes a stand-in runner script with the given file mode. */
const standIn = (name: string, script: string, mode: number): string => {
  const file = join(dir, name)
  writeFileSync(file, script)
  chmodSync(file, mode)
  return file
}

// Reads the whole request on stdin, as the real runner does, then terminates itself by a signal: no exit code.
const signalled = standIn("signalled-runner", "#!/bin/sh\ncat > /dev/null\nkill -TERM $$\nsleep 5\n", 0o755)
// Exists, so the runner counts as available, but can't be executed: the process is never created.
const unexecutable = standIn("unexecutable-runner", "#!/bin/sh\nexit 0\n", 0o644)

const runnerAt = (binary: string) =>
  RustSimRunner.layer.pipe(
    Layer.provide(NodeServices.layer),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ FORKSIM_RUST_RUNNER: binary })))
  )

const options = { bindings: {}, timeoutMs: 2_000, maxHeapBytes: 64 * 1024 * 1024, maxOutputBytes: 1024 * 1024 }
const edited = injectLoop(policyTemplates.pricing.buggy)

describe("the Rust runner's failure classification", () => {
  it.effect("calls a runner killed by a signal after it started ExitedAbnormally, not SpawnFailed", () =>
    Effect.gen(function* () {
      const runner = yield* RustSimRunner
      assert.isTrue(runner.available)
      const error = yield* Effect.flip(runner.execute("1", options))
      assert.strictEqual(error.reason, "ExitedAbnormally", error.message)
      assert.match(error.message, /SIGTERM/)
    }).pipe(Effect.provide(runnerAt(signalled)))
  )

  it.effect("says an edit may have run when the runner started it and was then killed by a signal", () =>
    Effect.gen(function* () {
      const failure = yield* Effect.flip(simulate(requestFor("pricing", "stress", { source: edited })))
      assert.strictEqual(failure.reason, "engine")
      assert.strictEqual(failure.vmKind, "rust-native")
      assert.match(failure.message, /The Rust runner failed \(ExitedAbnormally\)/)
      assert.isTrue(failure.mayHaveExecuted)
    }).pipe(Effect.provide(SimEngineServer.layerServer.pipe(Layer.provide(runnerAt(signalled)))))
  )

  it.effect("calls a runner whose process couldn't be created SpawnFailed, and the edit never ran", () =>
    Effect.gen(function* () {
      const runner = yield* RustSimRunner
      const error = yield* Effect.flip(runner.execute("1", options))
      assert.strictEqual(error.reason, "SpawnFailed", error.message)
      const failure = yield* Effect.flip(simulate(requestFor("pricing", "stress", { source: edited })))
      assert.match(failure.message, /The Rust runner failed \(SpawnFailed\)/)
      assert.isUndefined(failure.mayHaveExecuted)
    }).pipe(Effect.provide(Layer.provideMerge(SimEngineServer.layerServer, runnerAt(unexecutable))))
  )
})
