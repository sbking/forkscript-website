import {
  GuestBundleError,
  guestBundleFreshness,
  renderGuestBundleModule,
  requireGuestFunctions,
  stripGuestSource,
} from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

export const bundleUrl = new URL("../src/guest/race.guest.bundle.ts", import.meta.url)

export const regenerate = "pnpm --filter @forkscript-website/forkrace-web build:guest"

export const engineModules = [
  "race.guest.ts",
  "engine/helpers.ts",
  "engine/recorder.ts",
  "engine/hooks.ts",
  "engine/worlds/checkout.ts",
  "engine/worlds/search.ts",
  "engine/worlds/cart.ts",
  "engine/worlds/auth.ts",
  "engine/worlds/index.ts",
] as const

export type EngineModule = (typeof engineModules)[number]

export const engineModuleUrl = (file: EngineModule): URL => new URL(`../src/guest/${file}`, import.meta.url)

export const scenarioFiles = [
  ["checkoutBuggySource", "checkout.buggy"],
  ["checkoutFixedSource", "checkout.fixed"],
  ["searchBuggySource", "search.buggy"],
  ["searchFixedSource", "search.fixed"],
  ["cartBuggySource", "cart.buggy"],
  ["cartFixedSource", "cart.fixed"],
  ["authBuggySource", "auth.buggy"],
  ["authFixedSource", "auth.fixed"],
] as const

export const scenarioUrl = (file: string): URL => new URL(`../src/guest/scenarios/${file}.ts`, import.meta.url)

const relativeImportPattern =
  /^import\s+(?:type\s+)?(?:\{[\s\S]*?\}|\*\s+as\s+\w+|\w+)\s+from\s+["']\.\.?\/[^"']+["'];?$/gmu

const exportDeclarationPattern = /^export\s+(?=(?:async\s+)?function\b|const\b|let\b|class\b)/gmu

const blankLinesFor = (matched: string): string => "\n".repeat(matched.split("\n").length - 1)

const description =
  "forkrace's race engine as plain JavaScript, assembled deterministically from `race.guest.ts` (lines 1..N 1:1 with " +
  "the driver) and `src/guest/engine/*.ts`, plus the eight pull requests' TypeScript as written. String literals, so " +
  "every host build (Node, Vitest, SSR, minified browser bundles and the worker) ships them byte for byte."

export const stripEngineModule = (file: EngineModule, source: string) => {
  const withoutRelativeImports = source.replaceAll(relativeImportPattern, blankLinesFor)
  const withoutExports = withoutRelativeImports.replaceAll(exportDeclarationPattern, "")

  return stripGuestSource(withoutExports, file)
}

export const compileEngineSource = Effect.gen(function* compileEngineSource() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const parts: string[] = []

  for (const file of engineModules) {
    const fullPath = yield* path
      .fromFileUrl(engineModuleUrl(file))
      .pipe(Effect.mapError((error) => new GuestBundleError({ message: error.message })))

    const source = yield* fs
      .readFileString(fullPath)
      .pipe(Effect.mapError((error) => new GuestBundleError({ message: `Couldn't read ${file}: ${error.message}` })))

    parts.push(yield* stripEngineModule(file, source))
  }

  const code = parts.join("\n")
  yield* requireGuestFunctions(code, ["runRace", "startLane"], "race.guest.ts")

  return code
})

export const expectedBundle = Effect.gen(function* expectedBundle() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const code = yield* compileEngineSource
  const appendix: string[] = []

  for (const [name, file] of scenarioFiles) {
    const fullPath = yield* path
      .fromFileUrl(scenarioUrl(file))
      .pipe(Effect.mapError((error) => new GuestBundleError({ message: error.message })))

    const text = yield* fs
      .readFileString(fullPath)
      .pipe(Effect.mapError((error) => new GuestBundleError({ message: `Couldn't read ${file}.ts: ${error.message}` })))

    appendix.push(
      `/** \`scenarios/${file}.ts\`, as the PR desk shows it. */`,
      `export const ${name}: string = ${JSON.stringify(text)}`,
      ""
    )
  }

  return renderGuestBundleModule({
    sources: engineModules,
    regenerate,
    description,
    exports: [
      {
        name: "raceEngineSource",
        code,
        doc: "`function runRace(modelFactory, request)`: two concurrent calls of the PR under `Fx.explorePromisesReport`.",
      },
    ],
    appendix: appendix.slice(0, -1),
  })
})

export const syncRaceGuestBundle = (check: boolean) =>
  Effect.gen(function* syncBundle() {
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
      return "up to date" as const
    }

    if (check) {
      return yield* new GuestBundleError({ message: `${base} is ${freshness}: run \`${regenerate}\`` })
    }

    yield* fs
      .writeFileString(file, expected)
      .pipe(Effect.mapError((error) => new GuestBundleError({ message: `Couldn't write ${base}: ${error.message}` })))

    return "written" as const
  })
