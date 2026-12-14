import { Effect, FileSystem, Path, Predicate, Schema } from "effect"
import { transform } from "sucrase"

export class GuestBundleError extends Schema.TaggedError<GuestBundleError, { readonly brand: unique symbol }>()(
  "GuestBundleError",
  {
    message: Schema.String,
    stage: Schema.optionalKey(Schema.Literals(["resolve", "read", "strip", "require", "isolate", "check", "write"])),
    reason: Schema.optionalKey(Schema.Literals(["parse", "moduleSyntax", "lineCount", "missing", "unclosed", "stale"])),
    file: Schema.optionalKey(Schema.String),
    line: Schema.optionalKey(Schema.Int),
    cause: Schema.optionalKey(Schema.Unknown),
  }
) {}

const moduleSyntax = /^\s*(?:import|export)\b/mu

const lineCount = (text: string): number => text.split("\n").length

export const stripGuestSource = (source: string, file = "the guest"): Effect.Effect<string, GuestBundleError> =>
  Effect.gen(function* strip() {
    const js = yield* Effect.try({
      try: () => transform(source, { transforms: ["typescript"], disableESTransforms: true }).code,
      catch: (cause) =>
        new GuestBundleError({
          stage: "strip",
          reason: "parse",
          file,
          cause,
          message: `${file} doesn't parse: ${Predicate.isError(cause) ? cause.message : String(cause)}`,
        }),
    })

    const leftover = moduleSyntax.exec(js)

    if (leftover !== null) {
      const line = lineCount(js.slice(0, leftover.index + leftover[0].length))

      return yield* new GuestBundleError({
        stage: "strip",
        reason: "moduleSyntax",
        file,
        line,
        message: `${file} line ${line} is module syntax; a guest may only import and export types`,
      })
    }

    if (lineCount(js) !== lineCount(source)) {
      return yield* new GuestBundleError({
        stage: "strip",
        reason: "lineCount",
        file,
        message: `Stripping ${file} moved its lines (${lineCount(source)} became ${lineCount(js)})`,
      })
    }

    return js
  })

const declarationLine = (lines: readonly string[], name: string): number =>
  lines.findIndex((line) => line.startsWith(`function ${name}(`) || line.startsWith(`async function ${name}(`))

export const requireGuestFunctions = (
  js: string,
  names: readonly string[],
  file = "the guest"
): Effect.Effect<void, GuestBundleError> => {
  const lines = js.split("\n")
  const missing = names.filter((name) => declarationLine(lines, name) < 0)

  return missing.length === 0
    ? Effect.void
    : Effect.fail(
        new GuestBundleError({
          stage: "require",
          reason: "missing",
          file,
          message: `${file} has no top-level function ${missing.join(", ")}`,
        })
      )
}

export const isolateGuestFunction = (
  js: string,
  name: string,
  file = "the guest"
): Effect.Effect<string, GuestBundleError> => {
  const lines = js.split("\n")
  const start = declarationLine(lines, name)

  if (start < 0) {
    return Effect.fail(
      new GuestBundleError({
        stage: "isolate",
        reason: "missing",
        file,
        message: `${file} has no top-level function ${name}`,
      })
    )
  }

  const end = lines.findIndex((line, index) => index > start && line === "}")

  if (end === -1) {
    return Effect.fail(
      new GuestBundleError({
        stage: "isolate",
        reason: "unclosed",
        file,
        line: start + 1,
        message: `function ${name} in ${file} never closes`,
      })
    )
  }

  return Effect.succeed(lines.map((line, index) => (index >= start && index <= end ? line : "")).join("\n"))
}

export interface GuestExport {
  readonly name: string
  readonly doc?: string | undefined
  readonly code: string
}

export interface GuestBundleModule {
  readonly sources: readonly string[]
  readonly regenerate: string
  readonly generator?: string | undefined
  readonly description?: string | undefined
  readonly exports: readonly GuestExport[]
  readonly appendix?: readonly string[] | undefined
}

const identifier = /^[A-Za-z_$][\w$]*$/u

const wrapComment = (text: string, width = 116): string[] => {
  const out: string[] = []
  let line = ""

  for (const word of text.split(/\s+/u).filter((piece) => piece !== "")) {
    if (line !== "" && line.length + 1 + word.length > width) {
      out.push(` * ${line}`)
      line = word
    } else {
      line = line === "" ? word : `${line} ${word}`
    }
  }

  if (line !== "") {
    out.push(` * ${line}`)
  }

  return out
}

export const renderGuestBundleModule = (module: GuestBundleModule): string => {
  const seen = new Set<string>()

  for (const { name } of module.exports) {
    if (!identifier.test(name)) {
      throw new TypeError(`Guest export name ${JSON.stringify(name)} isn't an identifier`)
    }

    if (seen.has(name)) {
      throw new TypeError(`Guest export ${name} is exported twice`)
    }

    seen.add(name)
  }

  const description =
    module.description ??
    "Guest programs as plain JavaScript, line for line with their TypeScript sources, so a VM diagnostic's line is the " +
      "source's line. String literals, so every host build (Node, Vitest, SSR, minified browser bundles and workers) " +
      "ships them byte for byte."

  const lines = [
    `// Generated by ${module.generator ?? "scripts/build-guest.ts"} from ${module.sources.join(", ")}: do not edit.`,
    `// Regenerate with \`${module.regenerate}\`.`,
    "",
    "/**",
    ...wrapComment(description),
    " */",
  ]

  for (const entry of module.exports) {
    lines.push("")

    if (entry.doc !== undefined) {
      lines.push(`/** ${entry.doc} */`)
    }

    lines.push(`export const ${entry.name}: string = ${JSON.stringify(entry.code)}`)
  }

  if (module.appendix !== undefined && module.appendix.length > 0) {
    lines.push("", ...module.appendix)
  }

  lines.push("")

  return lines.join("\n")
}

export type GuestBundleFreshness = "fresh" | "stale" | "missing"

export const guestBundleFreshness = (current: string | undefined, expected: string): GuestBundleFreshness => {
  if (current === undefined) {
    return "missing"
  }

  return current === expected ? "fresh" : "stale"
}

export interface GuestProgramSource {
  readonly name: string
  readonly source: URL
  readonly doc?: string | undefined
  readonly requires?: readonly string[] | undefined
  readonly isolate?: string | undefined
}

export interface SyncGuestBundleOptions {
  readonly bundle: URL
  readonly programs: readonly GuestProgramSource[]
  readonly regenerate: string
  readonly check: boolean
  readonly generator?: string | undefined
  readonly description?: string | undefined
  readonly appendix?: readonly string[] | undefined
}

export type GuestBundleSync = "up to date" | "written"

const fileError = (stage: "read" | "write" | "check", file: string) => (cause: Error) =>
  new GuestBundleError({ stage, file, cause, message: `Couldn't ${stage} ${file}: ${cause.message}` })

const resolveError = (url: URL) => (cause: Error) =>
  new GuestBundleError({ stage: "resolve", file: url.href, cause, message: cause.message })

export const compileGuestBundle = (
  options: Omit<SyncGuestBundleOptions, "bundle" | "check">
): Effect.Effect<string, GuestBundleError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* compile() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const stripped = new Map<string, string>()
    const sources: string[] = []
    const exports: GuestExport[] = []

    for (const program of options.programs) {
      const file = yield* path.fromFileUrl(program.source).pipe(Effect.mapError(resolveError(program.source)))

      const base = path.basename(file)
      let js = stripped.get(file)

      if (js === undefined) {
        const text = yield* fs.readFileString(file).pipe(Effect.mapError(fileError("read", base)))

        js = yield* stripGuestSource(text, base)
        stripped.set(file, js)
        sources.push(base)
      }

      yield* requireGuestFunctions(js, program.requires ?? [], base)
      const code = program.isolate === undefined ? js : yield* isolateGuestFunction(js, program.isolate, base)
      exports.push({ name: program.name, doc: program.doc, code })
    }

    return renderGuestBundleModule({
      sources,
      regenerate: options.regenerate,
      generator: options.generator,
      description: options.description,
      exports,
      appendix: options.appendix,
    })
  })

export const syncGuestBundle = (
  options: SyncGuestBundleOptions
): Effect.Effect<GuestBundleSync, GuestBundleError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* sync() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path

    const file = yield* path.fromFileUrl(options.bundle).pipe(Effect.mapError(resolveError(options.bundle)))

    const base = path.basename(file)
    const expected = yield* compileGuestBundle(options)

    const exists = yield* fs.exists(file).pipe(Effect.mapError(fileError("check", base)))
    const current = exists ? yield* fs.readFileString(file).pipe(Effect.mapError(fileError("read", base))) : undefined

    const freshness = guestBundleFreshness(current, expected)

    if (freshness === "fresh") {
      return "up to date"
    }

    if (options.check) {
      return yield* new GuestBundleError({
        stage: "check",
        reason: freshness,
        file: base,
        message: `${base} is ${freshness}: run \`${options.regenerate}\``,
      })
    }

    yield* fs.writeFileString(file, expected).pipe(Effect.mapError(fileError("write", base)))

    return "written"
  })
