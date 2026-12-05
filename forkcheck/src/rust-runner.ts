import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export type NativeOutcome =
  | { ok: true; value: unknown; valueTruncated: boolean }
  | { ok: false; error: { kind: string; message: string } }

export function rustRunnerPath(): string {
  if (process.env.FORKCHECK_RUST_RUNNER) {
    return resolve(process.env.FORKCHECK_RUST_RUNNER)
  }

  const targetDir =
    process.env.CARGO_TARGET_DIR ||
    fileURLToPath(new URL('../rust-runner/target/', import.meta.url))
  const extension = process.platform === 'win32' ? '.exe' : ''
  return resolve(targetDir, 'release', `forkcheck-rust-runner${extension}`)
}

export async function executeRust(
  source: string,
  timeoutMs: number,
): Promise<NativeOutcome> {
  const binary = rustRunnerPath()

  try {
    await access(binary, constants.X_OK)
  } catch {
    throw new Error(
      `Rust runner not executable: ${binary}. ` +
        'From forkcheck, run (cd rust-runner && cargo build --release --locked) ' +
        'or set FORKCHECK_RUST_RUNNER.',
    )
  }

  const payload = JSON.stringify({ source, options: { timeoutMs } })
  const child = Bun.spawn([binary], {
    stdin: new Blob([payload]),
    stdout: 'pipe',
    stderr: 'pipe',
  })

  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])

  if (exitCode !== 0) {
    throw new Error(`Rust runner exited ${exitCode}: ${stderr.trim()}`)
  }

  return JSON.parse(stdout) as NativeOutcome
}
