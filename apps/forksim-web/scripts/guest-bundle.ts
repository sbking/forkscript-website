import type { GuestBundleSync } from "@forkscript-website/forkscript-runtime/GuestBundle"
import {
  GuestBundleError,
  guestBundleFreshness,
  renderGuestBundleModule,
  requireGuestFunctions,
  stripGuestSource,
} from "@forkscript-website/forkscript-runtime/GuestBundle"
import { Effect, FileSystem, Path } from "effect"

export const bundleUrl = new URL("../src/guest/sim.guest.bundle.ts", import.meta.url)

export const regenerate = "pnpm --filter @forkscript-website/forksim-web build:guest"

export const engineModules = [
  new URL("../src/guest/engine/helpers.guest.ts", import.meta.url),
  new URL("../src/guest/engine/suites.guest.ts", import.meta.url),
  new URL("../src/guest/engine/reports.guest.ts", import.meta.url),
  new URL("../src/guest/sim.guest.ts", import.meta.url),
] as const

const engineEntryUrl = new URL("../src/guest/sim.guest.ts", import.meta.url)

export const policyFiles = [
  ["pricingBuggyPolicySource", "pricing.buggy"],
  ["pricingFixedPolicySource", "pricing.fixed"],
  ["orderRiskBuggyPolicySource", "order-risk.buggy"],
  ["orderRiskFixedPolicySource", "order-risk.fixed"],
  ["rateLimiterBuggyPolicySource", "rate-limiter.buggy"],
  ["rateLimiterFixedPolicySource", "rate-limiter.fixed"],
  ["cloudSlaBuggyPolicySource", "cloud-sla.buggy"],
  ["cloudSlaFixedPolicySource", "cloud-sla.fixed"],
] as const

export const policyUrl = (file: string) => new URL(`../src/guest/policies/${file}.policy.ts`, import.meta.url)

const description =
  "forksim's simulation engine as plain JavaScript, assembled from the focused guest modules under `src/guest/engine/` " +
  "and `src/guest/sim.guest.ts`, plus the policy templates' TypeScript as written. String literals, so every host build " +
  "(Node, Vitest, SSR, minified browser bundles, the worker and the Rust runner's input) ships them byte for byte."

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
  yield* requireGuestFunctions(
    code,
    ["runSim", "makeRng", "pricingSuite", "orderSuite", "limiterSuite", "slaSuite"],
    "sim engine"
  )

  return { sources, code }
})

export const expectedBundle: Effect.Effect<string, GuestBundleError, FileSystem.FileSystem | Path.Path> = Effect.gen(
  function* render() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const { code, sources } = yield* compileEngineSource

    const engineTypeScript = yield* path.fromFileUrl(engineEntryUrl).pipe(
      Effect.mapError((error) => new GuestBundleError({ message: error.message })),
      Effect.flatMap((file) =>
        fs
          .readFileString(file)
          .pipe(
            Effect.mapError(
              (error) => new GuestBundleError({ message: `Couldn't read sim.guest.ts: ${error.message}` })
            )
          )
      )
    )

    const appendix: string[] = [
      "/** `sim.guest.ts`, as written with TypeScript types, for the Inspect Engine excerpts. */",
      `export const simEngineTypeScript: string = ${JSON.stringify(engineTypeScript)}`,
      "",
    ]

    for (const [name, file] of policyFiles) {
      const policyPath = yield* path
        .fromFileUrl(policyUrl(file))
        .pipe(Effect.mapError((error) => new GuestBundleError({ message: error.message })))

      const text = yield* fs
        .readFileString(policyPath)
        .pipe(
          Effect.mapError(
            (error) => new GuestBundleError({ message: `Couldn't read ${file}.policy.ts: ${error.message}` })
          )
        )

      appendix.push(
        `/** \`policies/${file}.policy.ts\`, as the editor shows it. */`,
        `export const ${name}: string = ${JSON.stringify(text)}`,
        ""
      )
    }

    return renderGuestBundleModule({
      sources,
      regenerate,
      description,
      exports: [
        {
          name: "simEngineSource",
          code,
          doc: "`function runSim(policyFactory, request)`: the `Sim` effect, its multi-shot handler and the four suites.",
        },
      ],
      appendix: appendix.slice(0, -1),
    })
  }
)

export const syncSimGuestBundle = (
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
