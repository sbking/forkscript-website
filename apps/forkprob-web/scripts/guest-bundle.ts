import type { GuestBundleSync } from "@forkscript-website/forkscript-runtime/GuestBundle"
import {
  GuestBundleError,
  guestBundleFreshness,
  renderGuestBundleModule,
  requireGuestFunctions,
  stripGuestSource,
} from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

export const bundleUrl = new URL("../src/guest/prob.guest.bundle.ts", import.meta.url)

export const regenerate = "pnpm --filter @forkscript-website/forkprob-web build:guest"

const primitivesUrl = new URL("../src/guest/engine/primitives.guest.ts", import.meta.url)

export const engineModules = [
  primitivesUrl,
  new URL("../src/guest/engine/exact.guest.ts", import.meta.url),
  new URL("../src/guest/engine/importance.guest.ts", import.meta.url),
  new URL("../src/guest/engine/smc.guest.ts", import.meta.url),
  new URL("../src/guest/prob.guest.ts", import.meta.url),
] as const

const models = ["wordle", "sonar", "bayes", "trueskill"] as const

const modelUrl = (name: string) => new URL(`../src/guest/models/${name}.model.ts`, import.meta.url)

const description =
  "forkprob's inference engine as plain JavaScript, assembled from the focused guest modules under `src/guest/engine/` " +
  "and `src/guest/prob.guest.ts`, plus the canonical models' TypeScript as written. String literals, so every host build " +
  "(Node, Vitest, SSR, minified browser bundles and the worker) ships them byte for byte."

export const compileEngineSource: Effect.Effect<
  { readonly sources: readonly string[]; readonly code: string },
  GuestBundleError,
  FileSystem.FileSystem | Path.Path
> = Effect.gen(function* compile() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const sources: string[] = []
  const chunks: string[] = []

  for (const moduleUrl of engineModules) {
    const file = yield* path
      .fromFileUrl(moduleUrl)
      .pipe(Effect.mapError((error) => new GuestBundleError({ message: error.message })))

    const base = path.basename(file)

    const text = yield* fs
      .readFileString(file)
      .pipe(Effect.mapError((error) => new GuestBundleError({ message: `Couldn't read ${base}: ${error.message}` })))

    const stripped = yield* stripGuestSource(text, base)
    sources.push(base)
    chunks.push(stripped)
  }

  const code = chunks.join("\n")
  yield* requireGuestFunctions(code, ["runInference", "systematicResample"], "prob engine")

  return { sources, code }
})

const declarationOpening = "const Prob = Fx.define<{"

const declarationClosing = '}>("Prob")'

export const probDeclaration: Effect.Effect<string, GuestBundleError, FileSystem.FileSystem | Path.Path> = Effect.gen(
  function* declaration() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const file = yield* path
      .fromFileUrl(primitivesUrl)
      .pipe(Effect.mapError((error) => new GuestBundleError({ message: error.message })))

    const text = yield* fs
      .readFileString(file)
      .pipe(
        Effect.mapError(
          (error) => new GuestBundleError({ message: `Couldn't read primitives.guest.ts: ${error.message}` })
        )
      )

    const lines = text.split("\n")
    const start = lines.findIndex((line) => line.trimStart() === declarationOpening)

    const end = lines.findIndex(
      (line, index) => start !== -1 && index > start && line.trimStart() === declarationClosing
    )

    if (start === -1 || end === -1) {
      return yield* new GuestBundleError({
        message: `primitives.guest.ts has no \`${declarationOpening}\` declaration closed by \`${declarationClosing}\``,
      })
    }

    return lines.slice(start, end + 1).join("\n")
  }
)

export const expectedBundle: Effect.Effect<string, GuestBundleError, FileSystem.FileSystem | Path.Path> = Effect.gen(
  function* render() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const { code, sources } = yield* compileEngineSource
    const declaration = yield* probDeclaration

    const appendix: string[] = [
      "/** `Prob`'s declaration as written in `engine/primitives.guest.ts`: stripping erases its shape. */",
      `export const probDeclarationSource: string = ${JSON.stringify(declaration)}`,
      "",
    ]

    for (const name of models) {
      const file = yield* path
        .fromFileUrl(modelUrl(name))
        .pipe(Effect.mapError((error) => new GuestBundleError({ message: error.message })))

      const text = yield* fs
        .readFileString(file)
        .pipe(
          Effect.mapError(
            (error) => new GuestBundleError({ message: `Couldn't read ${name}.model.ts: ${error.message}` })
          )
        )

      appendix.push(
        `/** \`models/${name}.model.ts\`, as the editor shows it. */`,
        `export const ${name}ModelSource: string = ${JSON.stringify(text)}`,
        ""
      )
    }

    return renderGuestBundleModule({
      sources,
      regenerate,
      description,
      exports: [
        {
          name: "probEngineSource",
          code,
          doc: "`function runInference(modelFactory, request)`: the Exact, Importance and SMC handlers and their drivers.",
        },
      ],
      appendix: appendix.slice(0, -1),
    })
  }
)

export const syncProbGuestBundle = (
  check: boolean
): Effect.Effect<GuestBundleSync, GuestBundleError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* sync() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const file = yield* path
      .fromFileUrl(bundleUrl)
      .pipe(Effect.mapError((error) => new GuestBundleError({ message: error.message })))

    const base = path.basename(file)
    const expected = yield* expectedBundle
    const exists = yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false))

    const current = exists
      ? yield* fs
          .readFileString(file)
          .pipe(
            Effect.mapError((error) => new GuestBundleError({ message: `Couldn't read ${base}: ${error.message}` }))
          )
      : undefined

    const freshness = guestBundleFreshness(current, expected)

    if (freshness === "fresh") {
      return "up to date"
    }

    if (check) {
      return yield* new GuestBundleError({ message: `${base} is ${freshness}: run \`${regenerate}\`` })
    }

    yield* fs
      .writeFileString(file, expected)
      .pipe(Effect.mapError((error) => new GuestBundleError({ message: `Couldn't write ${base}: ${error.message}` })))

    return "written"
  })
