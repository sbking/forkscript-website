import { NodeServices } from "@effect/platform-node"
import { assert, layer } from "@effect/vitest"
import { Context, Effect, FileSystem, Layer, Path, Schema } from "effect"
import { build } from "vite"

import type { ForkCheckEngine } from "../src/index.ts"
import { searchGuestSource } from "../src/index.ts"
import type { ForkCheckNodeLayer } from "../src/node.ts"

const MinifiedEngineModule = Schema.Struct({
  searchGuestSource: Schema.String,
  ForkCheckEngine: Schema.declare((value): value is typeof ForkCheckEngine => Context.isKey(value)),
  ForkCheckNodeLayer: Schema.declare((value): value is typeof ForkCheckNodeLayer => Layer.isLayer(value)),
})

const importMinifiedEngine = (file: string) =>
  Effect.promise(() => import(file)).pipe(Effect.flatMap(Schema.decodeUnknownEffect(MinifiedEngineModule)))

layer(NodeServices.layer)("a minified host bundle", (it) => {
  it.effect("ships the guest engine byte for byte and still runs checks", () =>
    Effect.gen(function* minifyAndCheck() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const packageDir = yield* path.fromFileUrl(new URL("..", import.meta.url))
      const cacheDir = path.join(packageDir, "node_modules", ".cache")
      yield* fs.makeDirectory(cacheDir, { recursive: true })
      const dir = yield* fs.makeTempDirectoryScoped({ directory: cacheDir, prefix: "minify-" })
      const entry = path.join(dir, "entry.ts")
      yield* fs.writeFileString(
        entry,
        [
          `export { ForkCheckEngine, searchGuestSource } from ${JSON.stringify(path.join(packageDir, "src/index.ts"))}`,
          `export { ForkCheckNodeLayer } from ${JSON.stringify(path.join(packageDir, "src/node.ts"))}`,
        ].join("\n")
      )
      const outDir = path.join(dir, "out")
      yield* Effect.promise(() =>
        build({
          configFile: false,
          logLevel: "silent",
          root: dir,
          build: {
            ssr: entry,
            outDir,
            emptyOutDir: true,
            minify: true,
            target: "node22",
            rolldownOptions: {
              external: (id) => !id.startsWith(".") && !path.isAbsolute(id) && !id.startsWith("\0"),
              output: { entryFileNames: "engine.mjs" },
            },
          },
        })
      )
      const bundled = path.join(outDir, "engine.mjs")
      const code = yield* fs.readFileString(bundled)
      assert.notInclude(code, "withElapsedMs")
      assert.notInclude(code, "toGuestError")

      const minified = yield* importMinifiedEngine(bundled)
      assert.strictEqual(minified.searchGuestSource, searchGuestSource)

      const result = yield* Effect.gen(function* checkThroughMinifiedLayer() {
        const engine = yield* minified.ForkCheckEngine

        return yield* engine.checkModelById("fencing-lock", "buggy")
      }).pipe(Effect.provide(minified.ForkCheckNodeLayer))

      assert.strictEqual(result.status, "COUNTEREXAMPLE")
      assert.include(result.counterexamples[0]?.message ?? "", "stale token")
    }).pipe(Effect.scoped)
  )
})
