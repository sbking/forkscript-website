import { parse } from "acorn"
import type { ExportDefaultDeclaration, ExportNamedDeclaration, Identifier, Literal, Node, Program } from "acorn"
import { Context, Effect, Layer, Option, Predicate, Schema } from "effect"
import { transform } from "sucrase"

import { CallSiteInsertion } from "./call-site-insertion.ts"
import { callSiteEdits, firstParameterName, isFunctionNode, topLevelFunctions } from "./call-site-instrumentation.ts"
import type { CallSiteHook, Edit, FunctionNode } from "./call-site-instrumentation.ts"
import type { ModelCompileError } from "./errors.ts"
import { MissingModelExportError } from "./missing-model-export-error.ts"
import { ModelFactory } from "./model-factory.ts"
import { ModelSyntaxError } from "./model-syntax-error.ts"
import { SourceLocation } from "./source-location.ts"
import { strippedColumnsOf } from "./source-map-columns.ts"
import { strippedToOriginal } from "./stripped-column.ts"
import type { StrippedColumn } from "./stripped-column.ts"
import { UnsupportedImportError } from "./unsupported-import-error.ts"

export type { CallSiteHook } from "./call-site-instrumentation.ts"

export interface ModelFactoryOptions {
  readonly callSiteHook?: CallSiteHook | undefined
}

const LocatedError = Schema.Struct({ loc: SourceLocation })

const decodeLocatedError = Schema.decodeUnknownOption(LocatedError)

const syntaxError = (cause: unknown, segments: readonly StrippedColumn[] = []): ModelSyntaxError => {
  const message = Predicate.isError(cause) ? cause.message : String(cause)

  return Option.match(decodeLocatedError(cause), {
    onNone: () => new ModelSyntaxError({ message }),
    onSome: ({ loc }) =>
      new ModelSyntaxError({
        message,
        location: { line: loc.line, column: strippedToOriginal(segments, loc.line, loc.column) },
      }),
  })
}

const locationOf = (node: Node, segments: readonly StrippedColumn[]): SourceLocation => {
  const line = node.loc?.start.line ?? 1

  return { line, column: strippedToOriginal(segments, line, node.loc?.start.column ?? 0) }
}

const stripSync = (source: string): string =>
  transform(source, { transforms: ["typescript"], disableESTransforms: true }).code

const stripModelSync = (source: string) => {
  const result = transform(source, {
    transforms: ["typescript"],
    disableESTransforms: true,
    filePath: "model.ts",
    sourceMapOptions: { compiledFilename: "model.js" },
  })

  return { js: result.code, strippedColumns: strippedColumnsOf(result.sourceMap?.mappings ?? "", result.code, source) }
}

const parseModule = (js: string): Program =>
  parse(js, { ecmaVersion: "latest", sourceType: "module", locations: true, allowHashBang: true })

const applyEdits = (js: string, edits: readonly Edit[]): string => {
  let out = ""
  let cursor = 0

  for (const edit of edits.toSorted((left, right) => left.start - right.start || left.end - right.end)) {
    out += `${js.slice(cursor, edit.start)}${edit.text}`
    cursor = edit.end
  }

  return `${out}${js.slice(cursor)}`
}

const LINE_CONTENT = /[^\n\r\u2028\u2029]/gu

const blank = (js: string, start: number, end: number): Edit => ({
  start,
  end,
  text: js.slice(start, end).replaceAll(LINE_CONTENT, " "),
})

const EXPORT_DEFAULT_KEYWORDS = /^export(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n\r\u2028\u2029]*)*default/u

const defaultKeywordEnd = (js: string, start: number): number => {
  const match = EXPORT_DEFAULT_KEYWORDS.exec(js.slice(start))

  return match === null ? start : start + match[0].length
}

const ENDS_WITH_SEMICOLON = /;\s*$/u

const exportedName = (node: Identifier | Literal): string =>
  node.type === "Identifier" ? node.name : String(node.value)

const freshBinding = (js: string): string => {
  let binding = "__forkcheckModel"

  while (js.includes(binding)) {
    binding = `${binding}_`
  }

  return binding
}

const insertionAt = (js: string, offset: number, length: number): CallSiteInsertion => {
  const before = js.slice(0, offset)

  return new CallSiteInsertion({
    line: before.split("\n").length,
    column: offset - before.lastIndexOf("\n") - 1,
    length,
  })
}

interface ModelRewrite {
  readonly js: string
  readonly binding: string
  readonly edits: Edit[]
  readonly insertions: CallSiteInsertion[]
  defaultEntry: string | undefined
  modelEntry: string | undefined
  defaultFunction: FunctionNode | undefined
  defaultReference: string | undefined
}

const unsupportedImportOf = (
  node: Program["body"][number],
  strippedColumns: readonly StrippedColumn[]
): Option.Option<UnsupportedImportError> => {
  if (node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration") {
    const specifier = String(node.source.value)

    return Option.some(
      new UnsupportedImportError({
        message: `Guest models may only import types (\`import type { CheckAPI } from "..."\`); found a runtime import of "${specifier}"`,
        specifier,
        location: locationOf(node, strippedColumns),
      })
    )
  }

  if (node.type === "ExportNamedDeclaration" && node.source !== null && node.source !== undefined) {
    const specifier = String(node.source.value)

    return Option.some(
      new UnsupportedImportError({
        message: `Guest models can't re-export from other modules; found a re-export of "${specifier}"`,
        specifier,
        location: locationOf(node, strippedColumns),
      })
    )
  }

  return Option.none()
}

const rewriteNamedExport = (rewrite: ModelRewrite, node: ExportNamedDeclaration) => {
  const { declaration } = node

  if (declaration !== null && declaration !== undefined) {
    rewrite.edits.push(blank(rewrite.js, node.start, declaration.start))

    if (declaration.type === "FunctionDeclaration" && declaration.id.name === "model") {
      rewrite.modelEntry = "model"
    }

    return
  }

  for (const specifier of node.specifiers) {
    const exported = exportedName(specifier.exported)

    if (exported === "default") {
      rewrite.defaultEntry = exportedName(specifier.local)
    } else if (exported === "model") {
      rewrite.modelEntry = exportedName(specifier.local)
    }
  }

  rewrite.edits.push(blank(rewrite.js, node.start, node.end))
}

const bindDefaultExpression = (rewrite: ModelRewrite, node: ExportDefaultDeclaration) => {
  const { js, binding } = rewrite
  const keywords = blank(js, node.start, defaultKeywordEnd(js, node.start))
  const head = `const ${binding} =`
  const newline = keywords.text.indexOf("\n")
  const firstLine = newline === -1 ? keywords.text.length : newline

  rewrite.edits.push({ ...keywords, text: `${head}${keywords.text.slice(Math.min(head.length, firstLine))}` })

  if (head.length > firstLine) {
    rewrite.insertions.push(insertionAt(js, node.start + firstLine, head.length - firstLine))
  }

  if (!ENDS_WITH_SEMICOLON.test(js.slice(node.declaration.end, node.end))) {
    rewrite.edits.push({ start: node.end, end: node.end, text: ";" })
    rewrite.insertions.push(insertionAt(js, node.end, 1))
  }

  rewrite.defaultEntry = binding
}

const rewriteDefaultExport = (rewrite: ModelRewrite, node: ExportDefaultDeclaration) => {
  const { declaration } = node

  if (
    (declaration.type === "FunctionDeclaration" || declaration.type === "ClassDeclaration") &&
    declaration.id !== null
  ) {
    rewrite.edits.push(blank(rewrite.js, node.start, declaration.start))
    rewrite.defaultEntry = declaration.id.name

    return
  }

  if (declaration.type === "Identifier") {
    rewrite.defaultReference = declaration.name
  } else if (isFunctionNode(declaration)) {
    rewrite.defaultFunction = declaration
  }

  bindDefaultExpression(rewrite, node)
}

const entryFunctionOf = (rewrite: ModelRewrite, program: Program, entryName: string): FunctionNode | undefined => {
  if (entryName !== rewrite.binding) {
    return topLevelFunctions(program).get(entryName)
  }

  return rewrite.defaultReference === undefined
    ? rewrite.defaultFunction
    : topLevelFunctions(program).get(rewrite.defaultReference)
}

const instrumentEntry = (rewrite: ModelRewrite, program: Program, entryName: string, hook: CallSiteHook) => {
  const entry = entryFunctionOf(rewrite, program, entryName)
  const receiver = entry === undefined ? undefined : firstParameterName(entry)

  if (entry === undefined || receiver === undefined) {
    return
  }

  for (const edit of callSiteEdits(entry, receiver, hook)) {
    rewrite.edits.push(edit)
    rewrite.insertions.push(new CallSiteInsertion({ line: edit.line, column: edit.column, length: edit.text.length }))
  }
}

const modelFactoryOf = (
  rewrite: ModelRewrite,
  entryName: string,
  strippedColumns: readonly StrippedColumn[],
  options: ModelFactoryOptions
): ModelFactory => {
  const insertions = rewrite.insertions.toSorted((left, right) => left.line - right.line || left.column - right.column)

  const required = {
    source: `function() {\n${applyEdits(rewrite.js, rewrite.edits)}\n;return ${entryName};\n}`,
    entryName,
    lineOffset: 1,
  }

  const withInsertions =
    insertions.length === 0 && options.callSiteHook === undefined ? required : { ...required, insertions }

  return new ModelFactory(strippedColumns.length === 0 ? withInsertions : { ...withInsertions, strippedColumns })
}

const rewriteModel = Effect.fnUntraced(function* rewriteModel(
  js: string,
  strippedColumns: readonly StrippedColumn[],
  options: ModelFactoryOptions
) {
  const program = yield* Effect.try({
    try: () => parseModule(js),
    catch: (cause) => syntaxError(cause, strippedColumns),
  })

  const rewrite: ModelRewrite = {
    js,
    binding: freshBinding(js),
    edits: [],
    insertions: [],
    defaultEntry: undefined,
    modelEntry: undefined,
    defaultFunction: undefined,
    defaultReference: undefined,
  }

  for (const node of program.body) {
    const unsupported = unsupportedImportOf(node, strippedColumns)

    if (Option.isSome(unsupported)) {
      return yield* unsupported.value
    }

    if (node.type === "ExportNamedDeclaration") {
      rewriteNamedExport(rewrite, node)
    } else if (node.type === "ExportDefaultDeclaration") {
      rewriteDefaultExport(rewrite, node)
    }
  }

  const entryName = rewrite.defaultEntry ?? rewrite.modelEntry

  if (entryName === undefined) {
    return yield* new MissingModelExportError({
      message: "A model needs a default export or `export function model(m) { ... }`",
    })
  }

  if (options.callSiteHook !== undefined) {
    instrumentEntry(rewrite, program, entryName, options.callSiteHook)
  }

  return modelFactoryOf(rewrite, entryName, strippedColumns, options)
})

export class TypeScriptStripper extends Context.Service<
  TypeScriptStripper,
  {
    readonly strip: (source: string) => Effect.Effect<string, ModelSyntaxError>
    readonly modelFactory: (
      source: string,
      options?: ModelFactoryOptions
    ) => Effect.Effect<ModelFactory, ModelCompileError>
  }
>()("@forkscript-website/forkscript-runtime/TypeScriptStripper") {
  static readonly layer: Layer.Layer<TypeScriptStripper> = Layer.succeed(TypeScriptStripper, {
    strip: (source) => Effect.try({ try: () => stripSync(source), catch: (cause) => syntaxError(cause) }),
    modelFactory: Effect.fn("TypeScriptStripper.modelFactory")(function* compileModelFactory(
      source: string,
      options: ModelFactoryOptions = {}
    ) {
      const { js, strippedColumns } = yield* Effect.try({ try: () => stripModelSync(source), catch: syntaxError })

      return yield* rewriteModel(js, strippedColumns, options)
    }),
  })
}
