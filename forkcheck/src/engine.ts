import { createRequire } from 'node:module'
import { stripTypeScript } from '../../../forkscript/src/typescript.ts'
import { executeRust } from './rust-runner.ts'
import type { Options, Result, TraceEvent } from './types.ts'

const parseAst = createRequire(
  new URL('../../../forkscript/package.json', import.meta.url),
)('acorn').parse

const guestRuntimePromise = Bun.file(
  new URL('./search.guest.ts', import.meta.url),
)
  .text()
  .then(source => stripTypeScript(source))

const DEFAULT_OPTIONS: Options = {
  strategy: 'bfs',
  maxBranches: 4096,
  maxDepth: 48,
  maxCounterexamples: 10,
  findAll: false,
  recordTree: false,
  maxTreeNodes: 240,
}

const VALID_STRATEGIES = new Set(['bfs', 'dfs'])

/**
 * Strip TypeScript and rewrite the model's ES module exports into a guest
 * factory function so user models execute strictly inside the ForkScript VM.
 */
function buildModelFactory(source: string): string {
  const js = stripTypeScript(source)
  const ast = parseAst(js, {
    ecmaVersion: 'latest',
    sourceType: 'module',
    preserveParens: true,
  })

  let defaultBinding = '__forkcheckModel'
  while (js.includes(defaultBinding)) {
    defaultBinding += '_'
  }

  let transformed = ''
  let cursor = 0
  let entryName = ''
  let hasDefaultExport = false

  for (const node of ast.body) {
    if (node.type === 'ImportDeclaration') {
      throw new Error(
        'Guest models support type-only imports (`import type { CheckAPI }`), not runtime module loading',
      )
    }

    if (!node.type.startsWith('Export')) continue

    const decl = node.declaration
    transformed += js.slice(cursor, node.start)

    if (node.type === 'ExportDefaultDeclaration') {
      hasDefaultExport = true
      if (decl.type === 'FunctionDeclaration' && decl.id) {
        entryName = decl.id.name
      } else {
        transformed += `const ${defaultBinding} = `
        entryName = defaultBinding
      }
    } else if (decl?.type === 'FunctionDeclaration' && decl.id.name === 'model') {
      if (!hasDefaultExport) {
        entryName = 'model'
      }
    } else {
      throw new Error('Expected a default export or `export async function model(...)`')
    }

    cursor = decl.start
  }

  if (!entryName) {
    throw new Error('Missing default export or `export async function model(...)`')
  }

  return `function() {\n${transformed}${js.slice(cursor)}\n;return ${entryName};\n}`
}

export async function guestProgram(
  filePath: string,
  options: Partial<Options> = {},
): Promise<string> {
  const { vm: _ignoredVm, ...config } = { ...DEFAULT_OPTIONS, ...options }
  const modelSource = await Bun.file(filePath).text()
  const guestRuntime = await guestRuntimePromise
  const factory = buildModelFactory(modelSource)
  return `${guestRuntime}\nreturn explore(${JSON.stringify(config)}, ${factory})`
}

type EncodedTree = [string, any?]

export function formatEncodedValue([tag, data]: EncodedTree): string {
  switch (tag) {
    case 'object':
      return (
        '{' +
        data
          .map(
            ([key, val]: [string, EncodedTree]) =>
              `${JSON.stringify(key)}: ${formatEncodedValue(val)}`,
          )
          .join(', ') +
        '}'
      )
    case 'array':
      return '[' + data.map(formatEncodedValue).join(', ') + ']'
    case 'set':
      return 'Set{' + data.map(formatEncodedValue).join(', ') + '}'
    case 'map':
      return (
        'Map{' +
        data
          .map(
            ([key, val]: [EncodedTree, EncodedTree]) =>
              `${formatEncodedValue(key)} => ${formatEncodedValue(val)}`,
          )
          .join(', ') +
        '}'
      )
    case 'string':
      return JSON.stringify(data)
    case 'bigint':
      return `${data}n`
    case 'number':
    case 'boolean':
      return String(data)
    case 'opaque':
      return `<${data}>`
    default:
      return tag
  }
}

function annotateTrace(trace: TraceEvent[]): void {
  let previous: EncodedTree | undefined

  for (const event of trace) {
    if (event.kind === 'choice') {
      event.value = formatEncodedValue(JSON.parse(event.value))
      continue
    }

    if (event.kind === 'async') {
      event.value = formatEncodedValue(JSON.parse(event.value))
      continue
    }

    if (event.kind === 'step' && event.detail !== undefined) {
      event.detail = formatEncodedValue(JSON.parse(event.detail))
    }

    if ((event.kind === 'step' || event.kind === 'assert') && event.snapshot) {
      const current: EncodedTree = JSON.parse(event.snapshot.canonical)
      const diffs: string[] = []

      if (previous?.[0] === 'object' && current[0] === 'object') {
        const before = new Map<string, EncodedTree>(previous[1])
        const after = new Map<string, EncodedTree>(current[1])
        const allKeys = [...new Set([...before.keys(), ...after.keys()])].sort()

        for (const key of allKeys) {
          const oldVal = before.get(key)
          const newVal = after.get(key)
          if (JSON.stringify(oldVal) !== JSON.stringify(newVal)) {
            const left = before.has(key) ? formatEncodedValue(oldVal!) : '∅'
            const right = after.has(key) ? formatEncodedValue(newVal!) : '∅'
            diffs.push(`${key}: ${left} → ${right}`)
          }
        }
      } else if (!previous || JSON.stringify(previous) !== event.snapshot.canonical) {
        diffs.push(
          previous
            ? `${formatEncodedValue(previous)} → ${formatEncodedValue(current)}`
            : `initial: ${formatEncodedValue(current)}`,
        )
      }

      event.snapshot.diffs = diffs
      previous = current
    }
  }
}

function validateOptions(vm: string, config: Options): void {
  if (vm !== 'ts' && vm !== 'rust') {
    throw new Error('Invalid VM (expected ts or rust)')
  }
  if (!VALID_STRATEGIES.has(config.strategy)) {
    throw new Error('Invalid strategy (expected bfs or dfs)')
  }

  for (const key of ['maxBranches', 'maxDepth', 'maxCounterexamples'] as const) {
    const min = key === 'maxDepth' ? 0 : 1
    if (!Number.isSafeInteger(config[key]) || config[key] < min) {
      throw new Error(`Invalid ${key}`)
    }
  }

  if (config.replayDecisions) {
    const valid =
      Array.isArray(config.replayDecisions) &&
      config.replayDecisions.every(idx => Number.isSafeInteger(idx) && idx >= 0)
    if (!valid) {
      throw new Error('Invalid replay decisions')
    }
  }
}

type GuestReport = Pick<
  Result,
  'reasons' | 'actors' | 'metrics' | 'counterexamples' | 'tree'
>

export async function checkModel(
  filePath: string,
  options: Partial<Options> = {},
): Promise<Result> {
  const startedAt = performance.now()
  const result: Result = {
    status: 'ERROR',
    truncated: false,
    reasons: [],
    actors: [],
    counterexamples: [],
    metrics: {
      branches: 0,
      completed: 0,
      assumptionsPruned: 0,
      scheduleForks: 0,
      choiceForks: 0,
      maxDepthReached: 0,
      elapsedMs: 0,
    },
  }

  try {
    const { vm = 'ts', ...config } = { ...DEFAULT_OPTIONS, ...options }
    validateOptions(vm, config)

    const source = await guestProgram(filePath, config)
    const timeoutMs = 60_000

    const run =
      vm === 'rust'
        ? await executeRust(source, timeoutMs)
        : await (
            await import('../../../forkscript/src/index.ts')
          ).ForkScript.make({
            typescript: false,
            limits: { timeoutMs },
          }).execute(source)

    if (!run.ok) {
      throw new Error(`${run.error.kind}: ${run.error.message}`)
    }
    if (run.valueTruncated) {
      throw new Error('VM result exceeded output budget')
    }

    const report = run.value as unknown as GuestReport

    for (const failure of report.counterexamples) {
      annotateTrace(failure.trace)
    }
    if (report.tree) {
      for (const node of report.tree) {
        if (node.trace) annotateTrace(node.trace)
      }
    }

    Object.assign(result, report)
    result.truncated = report.reasons.length > 0
    result.status =
      report.counterexamples.length > 0
        ? 'COUNTEREXAMPLE'
        : result.truncated
          ? 'TRUNCATED'
          : 'PASS'
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error)
  }

  result.metrics.elapsedMs = Math.round((performance.now() - startedAt) * 10) / 10
  return result
}

export function replayModel(
  filePath: string,
  decisions: number[],
  vm: Options['vm'] = 'ts',
): Promise<Result> {
  return checkModel(filePath, {
    vm,
    replayDecisions: decisions,
    maxDepth: Math.max(decisions.length, 64),
    maxBranches: 1,
  })
}
