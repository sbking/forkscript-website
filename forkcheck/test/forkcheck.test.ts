import { afterAll, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkModel, replayModel } from '../src/engine.ts'

const tmpDir = await mkdtemp(join(tmpdir(), 'forkcheck-v2-'))
afterAll(() => rm(tmpDir, { recursive: true, force: true }))

let serial = 0
async function writeFixture(body: string, raw = false): Promise<string> {
  const path = join(tmpDir, `${++serial}.ts`)
  const code = raw ? body : `export default function model(m) {\n${body}\n}\n`
  await Bun.write(path, code)
  return path
}

test('BFS finds the shortest counterexample while DFS follows its first branch', async () => {
  const path = await writeFixture(`
    if (!m.maybe('fastBug')) {
      m.maybe('detour1')
      m.maybe('detour2')
    }
    m.assert(false, 'boom')
  `)
  const bfs = await checkModel(path, { strategy: 'bfs' })
  const dfs = await checkModel(path, { strategy: 'dfs' })
  expect(bfs.counterexamples[0]?.depth).toBe(1)
  expect(dfs.counterexamples[0]?.depth).toBe(3)
})

test('mutable heap, Maps, Sets, and actor local stacks stay 100% branch-isolated', async () => {
  const path = await writeFixture(`
    const seen = new Set<string>()
    const log: string[] = []
    for (const id of ['A', 'B']) {
      m.spawn(id, () => {
        const local = id + ':' + m.choose('pick', ['x', 'y'])
        m.yield(local)
        seen.add(local)
        log.push(local)
      })
    }
    m.join()
    m.assert(seen.size === 2 && log.length === 2, 'branch contamination')
  `)
  for (const strategy of ['bfs', 'dfs'] as const) {
    const result = await checkModel(path, { strategy })
    expect(result.status).toBe('PASS')
    expect(result.metrics.completed).toBeGreaterThan(4)
  }
})

test('maxBranches and maxDepth caps never turn truncation into PASS', async () => {
  const path = await writeFixture(`
    m.maybe('a')
    m.maybe('b')
    m.maybe('c')
  `)
  const branchCut = await checkModel(path, { maxBranches: 2 })
  expect(branchCut.status).toBe('TRUNCATED')
  expect(branchCut.reasons).toEqual(['maxBranches'])

  const depthCut = await checkModel(path, { maxDepth: 1 })
  expect(depthCut.status).toBe('TRUNCATED')
  expect(depthCut.reasons).toEqual(['maxDepth'])
})

test('assume(false) prunes branches without counting them as failures', async () => {
  const path = await writeFixture(`
    const n = m.choose('n', [0, 1, 2])
    m.assume(n !== 2)
    m.assert(n < 2, 'unreachable')
  `)
  const result = await checkModel(path)
  expect(result.status).toBe('PASS')
  expect(result.metrics.assumptionsPruned).toBe(1)
  expect(result.metrics.completed).toBe(2)
})

test('findAll collects multiple counterexamples up to maxCounterexamples', async () => {
  const path = await writeFixture(`
    const route = m.choose('route', [0, 1, 2])
    m.assert(false, 'failed on ' + route)
  `)
  const result = await checkModel(path, { findAll: true, maxCounterexamples: 2 })
  expect(result.counterexamples.map(c => c.decisions)).toEqual([[0], [1]])
  expect(result.reasons).toEqual(['maxCounterexamples'])
})

test('exploreAsync distinguishes exact-fit from real truncation via explorePromisesReport', async () => {
  const exact = await writeFixture(
    `m.exploreAsync(async () => 1, () => null, { maxBranches: 1 })`,
  )
  expect((await checkModel(exact)).status).toBe('PASS')

  const cut = await writeFixture(`
    m.exploreAsync(async () => {
      async function work() { await Promise.resolve() }
      await Promise.all([work(), work()])
    }, () => null, { maxBranches: 1 })
  `)
  expect((await checkModel(cut)).reasons).toEqual(['maxBranches'])
})

test('recordTree captures decision nodes, outcomes, and traces', async () => {
  const file = join(import.meta.dir, '../models/fencing-lock.ts')
  const result = await checkModel(file, { recordTree: true })
  expect(result.status).toBe('COUNTEREXAMPLE')
  expect(result.tree?.length).toBeGreaterThan(2)
  expect(result.tree?.some(node => node.kind === 'fail')).toBe(true)
})

test('invalid replay decisions and uncaught exceptions return ERROR', async () => {
  const path = await writeFixture(`m.assert(!m.maybe('fail'), 'boom')`)
  for (const bad of [[], [0], [2], [1, 0]]) {
    expect((await replayModel(path, bad)).status).toBe('ERROR')
  }
  const crash = await writeFixture(`throw new Error('uncaught')`)
  const crashed = await checkModel(crash)
  expect(crashed.status).toBe('ERROR')
  expect(crashed.error).toContain('uncaught')
})

const SCENARIOS = [
  'fencing-lock',
  'bank-transfer',
  'optimistic-ui',
  'token-refresh',
  'webhook-saga',
  'outbox-relay',
  'child-cancel',
  'cache-stampede',
] as const

for (const name of SCENARIOS) {
  test(`${name}: catches bug with shortest BFS trace, replays deterministically, fixed passes exhaustively`, async () => {
    const buggyFile = join(import.meta.dir, '../models', `${name}.ts`)
    const fixedFile = join(import.meta.dir, '../models', `${name}-fixed.ts`)

    const buggy = await checkModel(buggyFile)
    expect(buggy.status).toBe('COUNTEREXAMPLE')
    expect(buggy.error).toBeUndefined()
    expect(buggy.counterexamples.length).toBe(1)

    const failure = buggy.counterexamples[0]
    expect(failure.trace.some(ev => ev.kind === 'assert')).toBe(true)

    const replayed = await replayModel(buggyFile, failure.decisions)
    expect(replayed.status).toBe('COUNTEREXAMPLE')
    expect(replayed.counterexamples).toEqual([failure])
    expect(replayed.metrics.branches).toBe(1)

    const fixed = await checkModel(fixedFile)
    expect(fixed.status).toBe('PASS')
    expect(fixed.truncated).toBe(false)
    expect(fixed.metrics.completed).toBeGreaterThan(0)
  })
}
