type GuestOptions = import('./types.ts').Options
type GuestAPI = import('./types.ts').CheckAPI
type Resume = import('../../../forkscript/src/index.ts').Continuation<number, void>
type FiberResume = import('../../../forkscript/src/index.ts').Continuation<void, void>
declare const Effect: import('../../../forkscript/src/index.ts').EffectGlobal

type GuestSnapshot = { canonical: string }
type GuestTraceEvent =
  | { kind: 'step'; actor: string; event: string; detail?: string; snapshot?: GuestSnapshot }
  | { kind: 'choice'; label: string; index: number; value: string; optionsCount: number }
  | { kind: 'schedule'; actor: string; index: number; readyActors: string[] }
  | { kind: 'async'; schedule: number[]; value: string }
  | { kind: 'assert'; message: string; snapshot?: GuestSnapshot }

/**
 * Convert plain guest values into a deterministic, type-tagged JSON tree so
 * snapshots are immutable at capture time and can be diffed cleanly on the host.
 */
function encodeValue(value: unknown, seen = new Set<unknown>()): unknown[] {
  if (value === null) return ['null']
  if (value === undefined) return ['undefined']

  const kind = typeof value
  if (kind === 'string' || kind === 'boolean') return [kind, value]
  if (kind === 'number') return ['number', Object.is(value, -0) ? '-0' : String(value)]
  if (kind === 'bigint') return ['bigint', String(value)]
  if (kind !== 'object') return ['opaque', kind]
  if (seen.has(value)) return ['opaque', 'cycle']

  seen.add(value)
  const encodeChild = (item: unknown) => encodeValue(item, seen)

  let encoded: unknown[]
  if (Array.isArray(value)) {
    const entries: unknown[] = []
    for (let i = 0; i < value.length; i++) {
      entries.push(Object.hasOwn(value, i) ? encodeChild(value[i]) : ['hole'])
    }
    encoded = ['array', entries]
  } else if (value instanceof Map) {
    const pairs = Array.from(value.entries(), ([k, v]) => [
      encodeChild(k),
      encodeChild(v),
    ])
    encoded = ['map', pairs]
  } else if (value instanceof Set) {
    encoded = ['set', Array.from(value.values(), encodeChild)]
  } else {
    const proto = Object.getPrototypeOf(value)
    if (proto !== null && proto !== Object.prototype) {
      encoded = ['opaque', value.constructor?.name ?? 'object']
    } else {
      const keys = Object.keys(value as Record<string, unknown>).sort()
      encoded = [
        'object',
        keys.map(key => [key, encodeChild((value as Record<string, unknown>)[key])]),
      ]
    }
  }

  seen.delete(value)
  return encoded
}

function safeEncodeJson(value: unknown): string {
  try {
    return JSON.stringify(encodeValue(value))
  } catch {
    return JSON.stringify(['opaque', typeof value])
  }
}

interface QueuedBranch {
  continuation: Resume
  optionCount: number
  kind: 'choice' | 'schedule'
}

interface Fiber {
  actor: string
  condition: (() => boolean) | null
  resume: () => void
}

/**
 * ForkScript-native concurrency & fault-injection explorer.
 *
 * Uses nested delimited continuations to run concurrent actors (`m.spawn`,
 * `m.yield`, `m.waitUntil`), nondeterministic faults (`m.maybe`, `m.choose`),
 * and delimited Promise microtask exploration (`m.exploreAsync`) under a single
 * BFS/DFS search harness.
 *
 * All model variables, suspended actor call stacks, and per-branch trace state
 * live inside the outer `Effect.handle` world so ForkScript's Copy-on-Write
 * heap isolates every branch automatically. Cross-branch metrics, counterexamples,
 * the decision tree, and the BFS queue live in `Effect.shared(...)`.
 */
function explore(
  config: GuestOptions,
  loadModel: () => (api: GuestAPI) => unknown,
) {
  const branchOp = Effect.op('forkcheck.branch')
  const yieldOp = Effect.op('forkcheck.yield')
  const pruneOp = Effect.op('forkcheck.prune')

  const metrics = Effect.shared({
    branches: 1,
    completed: 0,
    assumptionsPruned: 0,
    scheduleForks: 0,
    choiceForks: 0,
    maxDepthReached: 0,
  })
  const reasons = Effect.shared(new Set<string>())
  const failures = Effect.shared<string[]>([])
  const seenFailureKeys = Effect.shared(new Set<string>())
  const allActors = Effect.shared<string[]>([])
  const stopped = Effect.shared(false)

  const recordTree = Boolean(config.recordTree)
  const maxTreeNodes = config.maxTreeNodes ?? 240
  const treeNodes = Effect.shared<string[]>([])
  const bfsQueue = Effect.shared<(QueuedBranch | null)[]>([])

  const replay = config.replayDecisions

  const registerActor = (actor: string) => {
    if (actor && !allActors.value.includes(actor)) {
      allActors.value.push(actor)
    }
  }

  const addTreeNode = (node: {
    parentId: number | null
    kind: string
    edgeLabel: string
    label: string
    depth: number
    decisions: number[]
    message?: string
    trace?: GuestTraceEvent[]
  }): number => {
    if (!recordTree || treeNodes.value.length >= maxTreeNodes) return -1
    const id = treeNodes.value.length
    treeNodes.value.push(JSON.stringify({ id, ...node }))
    return id
  }

  const rootNodeId = addTreeNode({
    parentId: null,
    kind: 'root',
    edgeLabel: '',
    label: 'start',
    depth: 0,
    decisions: [],
  })

  Effect.handle(
    () => {
      // Everything allocated inside this handler is automatically CoW-forked per branch.
      const trace: GuestTraceEvent[] = []
      const decisions: number[] = []
      const branchActors: string[] = []
      const fibers: Fiber[] = []
      let currentActor = 'main'
      let inFiber = false
      let watcher: (() => unknown) | null = null
      let currentNodeId = rootNodeId

      const captureSnapshot = (): GuestSnapshot | undefined => {
        if (!watcher) return undefined
        return { canonical: safeEncodeJson(watcher()) }
      }

      const noteActor = (actor: string) => {
        if (!actor) return
        if (!branchActors.includes(actor)) branchActors.push(actor)
        registerActor(actor)
      }

      const bumpDepth = () => {
        if (decisions.length > metrics.value.maxDepthReached) {
          metrics.value.maxDepthReached = decisions.length
        }
      }

      const abortBranch = () => Effect.perform(pruneOp)

      const performBranch = (
        kind: 'choice' | 'schedule',
        optionCount: number,
      ): number => {
        const chosen = Effect.perform<number>(branchOp, [
          kind,
          optionCount,
          decisions.length,
          currentNodeId,
          decisions.slice(),
        ])
        decisions.push(chosen)
        bumpDepth()
        return chosen
      }

      const recordFailure = (message: string) => {
        trace.push({
          kind: 'assert',
          message,
          snapshot: captureSnapshot(),
        })

        if (replay && decisions.length !== replay.length) {
          throw new Error(
            `Assertion failed at decision ${decisions.length}, expected replay length ${replay.length}`,
          )
        }

        const dedupKey = JSON.stringify([decisions, message])
        if (!seenFailureKeys.value.has(dedupKey)) {
          seenFailureKeys.value.add(dedupKey)
          failures.value.push(
            JSON.stringify({
              message,
              depth: decisions.length,
              decisions: decisions.slice(),
              actors: branchActors.slice(),
              trace,
            }),
          )
        }

        addTreeNode({
          parentId: currentNodeId,
          kind: 'fail',
          edgeLabel: 'assert failed',
          label: message,
          depth: decisions.length,
          decisions: decisions.slice(),
          message,
          trace: trace.slice(),
        })

        if (
          config.findAll &&
          failures.value.length >= config.maxCounterexamples
        ) {
          reasons.value.add('maxCounterexamples')
        }
        if (
          !config.findAll ||
          failures.value.length >= config.maxCounterexamples
        ) {
          stopped.value = true
        }

        abortBranch()
      }

      function drainFibers(): void {
        while (fibers.length > 0) {
          const runnableIndices: number[] = []
          for (let i = 0; i < fibers.length; i++) {
            const cond = fibers[i].condition
            if (!cond || cond()) {
              runnableIndices.push(i)
            }
          }

          // All remaining fibers are blocked on unsatisfied waitUntil conditions.
          if (runnableIndices.length === 0) break

          let pickPos = 0
          if (runnableIndices.length > 1) {
            const readyActors = runnableIndices.map(idx => fibers[idx].actor)
            pickPos = performBranch('schedule', runnableIndices.length)
            const pickedActor = readyActors[pickPos]
            trace.push({
              kind: 'schedule',
              actor: pickedActor,
              index: pickPos,
              readyActors,
            })

            const childId = addTreeNode({
              parentId: currentNodeId,
              kind: 'schedule',
              edgeLabel: `run ${pickedActor}`,
              label: pickedActor,
              depth: decisions.length,
              decisions: decisions.slice(),
            })
            if (childId >= 0) currentNodeId = childId
          }

          const fiberIndex = runnableIndices[pickPos]
          const [fiber] = fibers.splice(fiberIndex, 1)
          const previousActor = currentActor
          const previousInFiber = inFiber
          currentActor = fiber.actor
          inFiber = true
          fiber.resume()
          currentActor = previousActor
          inFiber = previousInFiber
        }
      }

      const api: GuestAPI = {
        spawn(actor, body) {
          if (typeof body !== 'function') {
            throw new Error(`spawn("${actor}") expects a function body`)
          }
          noteActor(actor)
          fibers.push({
            actor,
            condition: null,
            resume: () => {
              Effect.handle(
                () => {
                  const res = body() as unknown
                  if (res && typeof (res as Promise<unknown>).then === 'function') {
                    throw new Error(
                      `spawn("${actor}") body must be synchronous; use m.yield() instead of await`,
                    )
                  }
                },
                {
                  [yieldOp as unknown as symbol](
                    condition: (() => boolean) | null,
                    fiberK: FiberResume,
                  ) {
                    fibers.push({
                      actor,
                      condition,
                      resume: () => fiberK.resume(undefined),
                    })
                  },
                },
              )
            },
          })
        },

        join() {
          if (inFiber) {
            throw new Error('join() must be called from the top-level model, not inside spawn()')
          }
          drainFibers()
        },

        yield(event, detail) {
          if (!inFiber) {
            throw new Error('yield() can only be called inside a spawned actor')
          }
          if (event !== undefined) {
            api.step(currentActor, event, detail)
          }
          Effect.perform(yieldOp, null)
        },

        waitUntil(condition) {
          if (!inFiber) {
            throw new Error('waitUntil() can only be called inside a spawned actor')
          }
          while (!condition()) {
            Effect.perform(yieldOp, condition)
          }
        },

        step(eventOrActor: string, maybeEvent?: string, detail?: unknown) {
          const actor = maybeEvent === undefined ? currentActor : eventOrActor
          const event = maybeEvent === undefined ? eventOrActor : maybeEvent
          noteActor(actor)

          const entry: GuestTraceEvent = {
            kind: 'step',
            actor,
            event,
            snapshot: captureSnapshot(),
          }
          if (detail !== undefined) {
            entry.detail = safeEncodeJson(detail)
          }
          trace.push(entry)
        },

        choose(label, options) {
          if (!Array.isArray(options) || options.length === 0) {
            throw new Error(`choose("${label}") requires at least one option`)
          }
          if (options.length === 1) {
            return options[0]
          }

          const chosenIndex = performBranch('choice', options.length)
          const chosen = options[chosenIndex]
          const prettyValue =
            typeof chosen === 'boolean' ||
            typeof chosen === 'number' ||
            typeof chosen === 'string'
              ? String(chosen)
              : safeEncodeJson(chosen)

          trace.push({
            kind: 'choice',
            label,
            index: chosenIndex,
            value: safeEncodeJson(chosen),
            optionsCount: options.length,
          })

          const childId = addTreeNode({
            parentId: currentNodeId,
            kind: 'choice',
            edgeLabel: `${prettyValue} · ${label}`,
            label: prettyValue,
            depth: decisions.length,
            decisions: decisions.slice(),
          })
          if (childId >= 0) currentNodeId = childId

          return chosen
        },

        maybe(label) {
          return api.choose(label, [false, true])
        },

        exploreAsync(fn, check, options) {
          const maxBranches = options?.maxBranches ?? 1024
          if (!Number.isSafeInteger(maxBranches) || maxBranches < 1) {
            throw new Error('Invalid maxBranches')
          }

          let outcome: { value: any; schedule: readonly number[] }

          if (replay) {
            const offset = decisions.length
            const scheduleLen = replay[offset + 1]
            if (
              scheduleLen === undefined ||
              scheduleLen > replay.length - offset - 2
            ) {
              throw new Error('Invalid async replay schedule')
            }
            const schedule = replay.slice(offset + 2, offset + 2 + scheduleLen)
            performBranch('schedule', maxBranches)
            // Consume the embedded schedule indices so decision length matches replay.
            decisions.push(scheduleLen, ...schedule)
            bumpDepth()

            let cursor = 0
            const value = Effect.handle(() => Effect.runDelimited(fn), {
              [Effect.Schedule as unknown as symbol](
                readyCount: number,
                continuation: Resume,
              ) {
                const next = schedule[cursor++]
                if (next === undefined || next >= readyCount) {
                  throw new Error('Invalid replay microtask index')
                }
                return continuation.resume(next)
              },
            })
            if (cursor !== scheduleLen) {
              throw new Error('Unused replay microtask indices')
            }
            outcome = { value, schedule }
          } else {
            let outcomes: { value: any; schedule: readonly number[] }[]
            let truncated: boolean

            if (typeof (Effect as any).explorePromisesReport === 'function') {
              const report = (Effect as any).explorePromisesReport(fn, {
                maxBranches,
              })
              outcomes = report.outcomes
              truncated = Boolean(report.truncated)
            } else {
              outcomes = Effect.explorePromises(fn, { maxBranches })
              truncated = outcomes.length >= maxBranches
            }

            if (outcomes.length === 0) {
              throw new Error('Promise explorer returned no outcomes')
            }
            if (truncated) {
              reasons.value.add('maxBranches')
            }

            const chosenIndex = performBranch('schedule', outcomes.length)
            outcome = outcomes[chosenIndex]
            decisions.push(outcome.schedule.length, ...outcome.schedule)
            bumpDepth()

            const childId = addTreeNode({
              parentId: currentNodeId,
              kind: 'schedule',
              edgeLabel: `schedule [${outcome.schedule.join(',')}]`,
              label: `[${outcome.schedule.join(',')}]`,
              depth: decisions.length,
              decisions: decisions.slice(),
            })
            if (childId >= 0) currentNodeId = childId
          }

          trace.push({
            kind: 'async',
            schedule: outcome.schedule.slice(),
            value: safeEncodeJson(outcome.value),
          })

          const failureMessage = check(outcome.value, outcome.schedule.slice())
          if (failureMessage !== null) {
            recordFailure(failureMessage)
          }
        },

        assert(condition, message) {
          if (!condition) {
            recordFailure(message)
          }
        },

        assume(condition) {
          if (condition) return
          metrics.value.assumptionsPruned++
          addTreeNode({
            parentId: currentNodeId,
            kind: 'pruned',
            edgeLabel: 'assume(false)',
            label: 'pruned',
            depth: decisions.length,
            decisions: decisions.slice(),
          })
          abortBranch()
        },

        watch(readState) {
          if (typeof readState !== 'function') {
            throw new Error(
              'watch(...) expects a function returning the state to snapshot',
            )
          }
          watcher = readState
        },
      }

      const modelFn = loadModel()
      if (typeof modelFn !== 'function') {
        throw new Error(
          'Model module must export a function (default or named `model`)',
        )
      }

      const returned = modelFn(api) as unknown
      if (returned && typeof (returned as Promise<unknown>).then === 'function') {
        throw new Error(
          'Top-level model must be synchronous; use m.spawn() + m.yield() or m.exploreAsync()',
        )
      }

      // Automatically run any spawned actors if the model didn't call m.join().
      drainFibers()

      if (replay && decisions.length !== replay.length) {
        throw new Error(
          `Unused replay decisions: consumed ${decisions.length} of ${replay.length}`,
        )
      }

      metrics.value.completed++
      addTreeNode({
        parentId: currentNodeId,
        kind: 'pass',
        edgeLabel: 'done',
        label: 'ok',
        depth: decisions.length,
        decisions: decisions.slice(),
        trace: trace.slice(),
      })
    },
    {
      [pruneOp as unknown as symbol](_: unknown, continuation: Resume) {
        continuation.abort()
      },

      [branchOp as unknown as symbol](
        request: ['choice' | 'schedule', number, number, number, number[]],
        continuation: Resume,
      ) {
        const [kind, optionCount, depth, parentNodeId, path] = request

        if (replay) {
          const next = replay[depth]
          if (next === undefined || next < 0 || next >= optionCount) {
            throw new Error(
              `Invalid replay decision at index ${depth}: got ${next} for ${optionCount} options`,
            )
          }
          continuation.resume(next)
          return
        }

        if (depth >= config.maxDepth) {
          reasons.value.add('maxDepth')
          addTreeNode({
            parentId: parentNodeId,
            kind: 'truncated',
            edgeLabel: 'maxDepth',
            label: 'depth limit',
            depth,
            decisions: path,
          })
          continuation.abort()
          return
        }

        if (config.strategy === 'bfs') {
          bfsQueue.value.push({ continuation, optionCount, kind })
          return
        }

        // DFS: resume each sibling inline.
        for (let i = 0; i < optionCount && !stopped.value; i++) {
          if (i > 0) {
            if (metrics.value.branches >= config.maxBranches) {
              reasons.value.add('maxBranches')
              break
            }
            metrics.value.branches++
            if (kind === 'schedule') metrics.value.scheduleForks++
            else metrics.value.choiceForks++
          }
          continuation.resume(i)
        }
      },
    },
  )

  // BFS layer drain: expands every branch at depth `d` before moving to `d + 1`,
  // guaranteeing the shortest counterexample by decision depth.
  while (bfsQueue.value.length > 0 && !stopped.value) {
    const layer = bfsQueue.value
    bfsQueue.value = []

    for (let head = 0; head < layer.length && !stopped.value; head++) {
      const item = layer[head]!
      layer[head] = null

      for (let i = 0; i < item.optionCount && !stopped.value; i++) {
        if (i > 0) {
          if (metrics.value.branches >= config.maxBranches) {
            reasons.value.add('maxBranches')
            break
          }
          metrics.value.branches++
          if (item.kind === 'schedule') metrics.value.scheduleForks++
          else metrics.value.choiceForks++
        }
        item.continuation.resume(i)
      }
    }
  }

  if (replay && failures.value.length === 0 && reasons.value.size === 0) {
    throw new Error('Replay completed without reproducing an assertion failure')
  }

  return {
    reasons: Array.from(reasons.value),
    actors: allActors.value,
    metrics: metrics.value,
    counterexamples: failures.value.map(json => JSON.parse(json)),
    ...(recordTree ? { tree: treeNodes.value.map(json => JSON.parse(json)) } : {}),
  }
}
