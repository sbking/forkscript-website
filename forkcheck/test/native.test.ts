import { expect, test } from 'bun:test'
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { rustRunnerPath } from '../src/rust-runner.ts'
import type { Options, Result } from '../src/types.ts'

const root = join(import.meta.dir, '..')
const native = test.skipIf(
  !process.env.FORKCHECK_RUST_RUNNER && !(await Bun.file(rustRunnerPath()).exists()),
)

async function runCli(
  file: string,
  vm: NonNullable<Options['vm']>,
  flags: string[],
  expectedExit: number,
): Promise<string> {
  const proc = Bun.spawn(
    [process.execPath, 'run', 'src/cli.ts', `models/${file}`, '--vm', vm, ...flags],
    { cwd: root, stdout: 'pipe', stderr: 'pipe' },
  )
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  expect(exitCode, stdout + stderr).toBe(expectedExit)
  return stdout
}

test('missing native binary explains how to build without breaking default TS', async () => {
  for (const [flags, expected] of [[['--vm', 'rust'], 3], [[], 0]] as const) {
    const proc = Bun.spawnSync(
      [process.execPath, 'run', 'src/cli.ts', 'models/fencing-lock-fixed.ts', ...flags],
      {
        cwd: root,
        env: { ...process.env, FORKCHECK_RUST_RUNNER: join(root, 'missing-runner') },
      },
    )
    expect(proc.exitCode).toBe(expected)
    expect(proc.stdout.toString()).toContain(
      expected === 0 ? 'PASS' : 'cargo build --release',
    )
  }
})

const modelFiles = (await readdir(join(root, 'models')))
  .filter(name => name.endsWith('.ts'))
  .sort()

for (const file of modelFiles) {
  native(`${file}: TS and Rust VMs produce identical traces, decisions, and replays`, async () => {
    const expectedExit = file.endsWith('-fixed.ts') ? 0 : 1

    const [tsJson, rustJson] = await Promise.all(
      (['ts', 'rust'] as const).map(async vm => {
        const parsed = JSON.parse(await runCli(file, vm, ['--json'], expectedExit)) as Result
        parsed.metrics.elapsedMs = 0
        return parsed
      }),
    )
    expect(rustJson).toEqual(tsJson)

    for (const failure of tsJson.counterexamples) {
      const replayArg = failure.decisions.join(',')
      const [tsReplay, rustReplay] = await Promise.all(
        (['ts', 'rust'] as const).map(async vm => {
          const parsed = JSON.parse(
            await runCli(file, vm, ['--replay', replayArg, '--json'], expectedExit),
          ) as Result
          parsed.metrics.elapsedMs = 0
          return parsed
        }),
      )
      expect(rustReplay).toEqual(tsReplay)
      expect(rustReplay.counterexamples).toEqual([failure])
    }
  })
}
