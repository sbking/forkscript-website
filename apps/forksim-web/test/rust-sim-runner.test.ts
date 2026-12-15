import { NodeServices } from "@effect/platform-node"
import { assert, describe, it } from "@effect/vitest"
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect"

import { policyTemplates } from "#domain/domains"
import { injectLoop } from "#domain/policy-ast"

import { RustSimRunner } from "../src/services/rust-sim-runner.ts"
import * as SimEngineServer from "../src/services/sim-engine-server.ts"
import { requestFor, simulate } from "./fixtures.ts"

const runnerAt = (script: string, mode: number) =>
  Layer.unwrap(
    Effect.gen(function* temporaryRunner() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "forksim-runner-" })
      const file = path.join(dir, "runner")
      yield* fs.writeFileString(file, script)
      yield* fs.chmod(file, mode)

      return RustSimRunner.layer.pipe(
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ FORKSIM_RUST_RUNNER: file })))
      )
    })
  ).pipe(Layer.provide(NodeServices.layer))

const signalled = runnerAt("#!/bin/sh\ncat > /dev/null\nkill -TERM $$\n", 0o755)

const unexecutable = runnerAt("#!/bin/sh\nexit 0\n", 0o644)

const options = { bindings: {}, timeoutMs: 2000, maxHeapBytes: 64 * 1024 * 1024, maxOutputBytes: 1024 * 1024 }

const edited = injectLoop(policyTemplates.pricing.buggy)

describe("the Rust runner's failure classification", () => {
  it.live("calls a runner killed by a signal after it started ExitedAbnormally, not SpawnFailed", () =>
    Effect.gen(function* verify() {
      const runner = yield* RustSimRunner
      assert.isTrue(runner.available)
      const error = yield* Effect.flip(runner.execute("1", options))
      assert.strictEqual(error.reason, "ExitedAbnormally", error.message)
      assert.match(error.message, /SIGTERM/u)
    }).pipe(Effect.provide(signalled))
  )

  it.live("says an edit may have run when the runner started it and was then killed by a signal", () =>
    Effect.gen(function* verify() {
      const failure = yield* Effect.flip(simulate(requestFor("pricing", "stress", { source: edited })))
      assert.strictEqual(failure.reason, "engine")
      assert.strictEqual(failure.vmKind, "rust-native")
      assert.match(failure.message, /The Rust runner failed \(ExitedAbnormally\)/u)
      assert.isTrue(failure.mayHaveExecuted)
    }).pipe(Effect.provide(SimEngineServer.layerServer.pipe(Layer.provide(signalled))))
  )

  it.live("calls a runner whose process couldn't be created SpawnFailed, and the edit never ran", () =>
    Effect.gen(function* verify() {
      const runner = yield* RustSimRunner
      const error = yield* Effect.flip(runner.execute("1", options))
      assert.strictEqual(error.reason, "SpawnFailed", error.message)
      const failure = yield* Effect.flip(simulate(requestFor("pricing", "stress", { source: edited })))
      assert.match(failure.message, /The Rust runner failed \(SpawnFailed\)/u)
      assert.isUndefined(failure.mayHaveExecuted)
    }).pipe(Effect.provide(Layer.provideMerge(SimEngineServer.layerServer, unexecutable)))
  )
})
