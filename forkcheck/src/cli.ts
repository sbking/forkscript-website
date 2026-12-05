import { checkModel, replayModel } from './engine.ts'
import type { Options, Result } from './types.ts'

const SAFE_SHELL_TOKEN = /^[\w./-]+$/

function quoteShellArg(value: string): string {
  if (SAFE_SHELL_TOKEN.test(value)) return value
  return `'${value.replaceAll("'", "'\\''")}'`
}

function formatBanner(result: Result): string {
  switch (result.status) {
    case 'PASS':
      return 'PASS (all interleavings & faults verified)'
    case 'COUNTEREXAMPLE':
      return `COUNTEREXAMPLE FOUND (${result.counterexamples[0].depth} decisions)`
    case 'TRUNCATED':
      return 'TRUNCATED (budget reached)'
    case 'ERROR':
      return 'ERROR'
  }
}

export function format(
  result: Result,
  file: string,
  vm: Options['vm'] = 'ts',
): string {
  const { metrics } = result
  const lines: string[] = [
    formatBanner(result),
    [
      `branches: ${metrics.branches}`,
      `completed: ${metrics.completed}`,
      `schedule forks: ${metrics.scheduleForks}`,
      `fault/choice forks: ${metrics.choiceForks}`,
      `elapsed ms: ${metrics.elapsedMs}`,
    ].join(' | '),
  ]

  if (result.error) {
    lines.push(result.error)
  }
  if (result.truncated) {
    lines.push(`Bound reached: ${result.reasons.join(', ')}`)
  }

  const vmFlag = vm === 'rust' ? ' --vm rust' : ''

  for (const failure of result.counterexamples) {
    lines.push(`assertion failed: ${failure.message}`)

    let stepNum = 0
    for (const item of failure.trace) {
      if (item.kind === 'step') {
        stepNum++
        const detail = item.detail ? ` (${item.detail})` : ''
        lines.push(`  ${stepNum}. [${item.actor}] ${item.event}${detail}`)
        if (item.snapshot?.diffs.length) {
          lines.push(`     ${item.snapshot.diffs.join('; ')}`)
        }
      } else if (item.kind === 'choice') {
        lines.push(`     ↳ branch: ${item.label} = ${item.value}`)
      } else if (item.kind === 'schedule') {
        lines.push(
          `     ↳ scheduler ran [${item.actor}] (ready: ${item.readyActors.join(', ')})`,
        )
      } else if (item.kind === 'async') {
        lines.push(
          `     ↳ async schedule [${item.schedule.join(',')}] → ${item.value}`,
        )
      } else if (item.kind === 'assert') {
        lines.push(`  ✗ ${item.message}`)
        if (item.snapshot?.diffs.length) {
          lines.push(`     ${item.snapshot.diffs.join('; ')}`)
        }
      }
    }

    const replayArg = quoteShellArg(failure.decisions.join(','))
    lines.push(
      `Replay: bun run src/cli.ts ${quoteShellArg(file)}${vmFlag} --replay ${replayArg}`,
    )
  }

  return lines.join('\n')
}

function parseCliArgs(argv: string[]): {
  file: string
  options: Partial<Options>
  json: boolean
  replay: number[] | undefined
} {
  const [file, ...flags] = argv
  if (!file || file.startsWith('--')) {
    throw new Error(
      'Usage: bun run src/cli.ts <model.ts> [--vm ts|rust] [--strategy bfs|dfs] ' +
        '[--max-branches N] [--max-depth N] [--all] [--json] [--replay indices]',
    )
  }

  const options: Partial<Options> = {}
  let json = false
  let replay: number[] | undefined

  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i]
    const nextValue = (): string => {
      if (++i >= flags.length) throw new Error(`Missing value for ${flag}`)
      return flags[i]
    }

    switch (flag) {
      case '--json':
        json = true
        break
      case '--vm':
        options.vm = nextValue() as Options['vm']
        break
      case '--all':
        options.findAll = true
        break
      case '--strategy':
        options.strategy = nextValue() as Options['strategy']
        break
      case '--max-branches':
        options.maxBranches = Number(nextValue())
        break
      case '--max-depth':
        options.maxDepth = Number(nextValue())
        break
      case '--max-counterexamples':
        options.maxCounterexamples = Number(nextValue())
        break
      case '--replay': {
        const text = nextValue()
        if (text && !/^\d+(,\d+)*$/.test(text)) {
          throw new Error('Invalid replay indices')
        }
        replay = text ? text.split(',').map(Number) : []
        break
      }
      default:
        throw new Error(`Unknown flag: ${flag}`)
    }
  }

  return { file, options, json, replay }
}

const EXIT_CODES: Record<Result['status'], number> = {
  PASS: 0,
  COUNTEREXAMPLE: 1,
  TRUNCATED: 2,
  ERROR: 3,
}

if (import.meta.main) {
  try {
    const { file, options, json, replay } = parseCliArgs(Bun.argv.slice(2))
    const result = replay
      ? await replayModel(file, replay, options.vm)
      : await checkModel(file, options)

    console.log(
      json ? JSON.stringify(result, null, 2) : format(result, file, options.vm),
    )
    process.exitCode = EXIT_CODES[result.status]
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = EXIT_CODES.ERROR
  }
}
