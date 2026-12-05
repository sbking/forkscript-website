// Browser counterpart of forkcheck/src/engine.ts + src/search.guest.ts.
// Executes user TypeScript models directly inside the ForkScript VM in a
// Web Worker with zero server round-trips.
//
// Supports three operations that scale from tiny exhaustive models to
// million-branch state spaces:
//   1. checkModel       — global BFS/DFS search + bounded outcome rollups
//   2. inspectModelPath — single-path linear replay (<1ms) returning every fork,
//                         all sibling options, auto-steps, and watched state
//   3. probeModelPrefix — bounded BFS search rooted at any decision prefix

import '../../wild-showdown/shared/polyfills.js'
import { ForkScript } from '../../wild-showdown/shared/vendor/forkscript.js'
import { stripTypeScriptBrowser } from '../../wild-showdown/shared/vendor/ts-strip.js'

export const defaults = {
  strategy: 'bfs',
  maxBranches: 4096,
  maxDepth: 48,
  maxCounterexamples: 10,
  findAll: false,
  maxStatNodes: 8192,
}

const GUEST = String.raw`
function encodeValue(value, seen = new Set()) {
  if (value === null) return ['null']
  if (value === undefined) return ['undefined']

  const kind = typeof value
  if (kind === 'string' || kind === 'boolean') return [kind, value]
  if (kind === 'number') return ['number', Object.is(value, -0) ? '-0' : String(value)]
  if (kind === 'bigint') return ['bigint', String(value)]
  if (kind !== 'object') return ['opaque', kind]
  if (seen.has(value)) return ['opaque', 'cycle']

  seen.add(value)
  const encodeChild = item => encodeValue(item, seen)

  let encoded
  if (Array.isArray(value)) {
    const entries = []
    for (let i = 0; i < value.length; i++) {
      entries.push(Object.hasOwn(value, i) ? encodeChild(value[i]) : ['hole'])
    }
    encoded = ['array', entries]
  } else if (value instanceof Map) {
    encoded = ['map', Array.from(value.entries(), ([k, v]) => [encodeChild(k), encodeChild(v)])]
  } else if (value instanceof Set) {
    encoded = ['set', Array.from(value.values(), encodeChild)]
  } else {
    const proto = Object.getPrototypeOf(value)
    if (proto !== null && proto !== Object.prototype) {
      encoded = ['opaque', value.constructor?.name ?? 'object']
    } else {
      const keys = Object.keys(value).sort()
      encoded = ['object', keys.map(key => [key, encodeChild(value[key])])]
    }
  }

  seen.delete(value)
  return encoded
}

function safeEncodeJson(value) {
  try { return JSON.stringify(encodeValue(value)) }
  catch { return JSON.stringify(['opaque', typeof value]) }
}

function prettyOptionValue(value) {
  if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') {
    return String(value)
  }
  return safeEncodeJson(value)
}

function explore(config, loadModel) {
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
  const reasons = Effect.shared(new Set())
  const failures = Effect.shared([])
  const seenFailureKeys = Effect.shared(new Set())
  const allActors = Effect.shared([])
  const stopped = Effect.shared(false)
  const firstPassBranchPath = Effect.shared(null)

  const prefix = Array.isArray(config.prefixBranchPath) ? config.prefixBranchPath : []
  const maxStatNodes = config.maxStatNodes ?? 8192
  // Each stat node is [parentId, decisionIdx, pass, fail, pruned, trunc]
  const statNodes = Effect.shared([[-1, -1, 0, 0, 0, 0]])
  const statChildren = Effect.shared(new Map())
  const statFailPaths = Effect.shared({})
  const statOverflow = Effect.shared(false)
  const bfsQueue = Effect.shared([])

  const registerActor = actor => {
    if (actor && !allActors.value.includes(actor)) allActors.value.push(actor)
  }

  const getOrCreateStatNode = (parentStatId, decisionIdx) => {
    if (parentStatId < 0) return -1
    const key = parentStatId + ':' + decisionIdx
    const existing = statChildren.value.get(key)
    if (existing !== undefined) return existing
    if (statNodes.value.length >= maxStatNodes) {
      statOverflow.value = true
      return -1
    }
    const id = statNodes.value.length
    statNodes.value.push([parentStatId, decisionIdx, 0, 0, 0, 0])
    statChildren.value.set(key, id)
    return id
  }

  const rollupOutcome = (ancestors, col, failBranchPath) => {
    for (let i = 0; i < ancestors.length; i++) {
      const sid = ancestors[i]
      if (sid >= 0) {
        statNodes.value[sid][col]++
        if (failBranchPath && statFailPaths.value[sid] === undefined) {
          statFailPaths.value[sid] = failBranchPath
        }
      }
    }
  }

  Effect.handle(() => {
    const trace = []
    const decisions = []
    const branchPath = []
    const statAncestors = [0]
    let currentStatId = 0
    const branchActors = []
    const fibers = []
    let currentActor = 'main'
    let inFiber = false
    let watcher = null

    const captureSnapshot = () => (watcher ? { canonical: safeEncodeJson(watcher()) } : undefined)
    const noteActor = actor => {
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

    const performBranch = (kind, optionCount) => {
      const chosen = Effect.perform(branchOp, [
        kind,
        optionCount,
        branchPath.length,
        statAncestors.slice(),
      ])
      decisions.push(chosen)
      branchPath.push(chosen)
      currentStatId = getOrCreateStatNode(currentStatId, chosen)
      if (currentStatId >= 0) statAncestors.push(currentStatId)
      bumpDepth()
      return chosen
    }

    const recordFailure = message => {
      trace.push({ kind: 'assert', message, snapshot: captureSnapshot() })

      const bp = branchPath.slice()
      rollupOutcome(statAncestors, 3, bp)

      const dedupKey = JSON.stringify([decisions, message])
      if (!seenFailureKeys.value.has(dedupKey)) {
        seenFailureKeys.value.add(dedupKey)
        failures.value.push(JSON.stringify({
          message,
          depth: bp.length,
          decisions: decisions.slice(),
          branchPath: bp,
          actors: branchActors.slice(),
          trace,
        }))
      }

      if (config.findAll && failures.value.length >= config.maxCounterexamples) {
        reasons.value.add('maxCounterexamples')
      }
      if (!config.findAll || failures.value.length >= config.maxCounterexamples) {
        stopped.value = true
      }

      abortBranch()
    }

    function drainFibers() {
      while (fibers.length > 0) {
        const runnableIndices = []
        for (let i = 0; i < fibers.length; i++) {
          const cond = fibers[i].condition
          if (!cond || cond()) runnableIndices.push(i)
        }
        if (runnableIndices.length === 0) break

        let pickPos = 0
        if (runnableIndices.length > 1) {
          const readyActors = runnableIndices.map(idx => fibers[idx].actor)
          pickPos = performBranch('schedule', runnableIndices.length)
          const pickedActor = readyActors[pickPos]
          trace.push({ kind: 'schedule', actor: pickedActor, index: pickPos, readyActors })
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

    const api = {
      spawn(actor, body) {
        if (typeof body !== 'function') throw new Error('spawn("' + actor + '") expects a function body')
        noteActor(actor)
        fibers.push({
          actor,
          condition: null,
          resume: () => {
            Effect.handle(() => {
              const res = body()
              if (res && typeof res.then === 'function') {
                throw new Error('spawn("' + actor + '") body must be synchronous; use m.yield() instead of await')
              }
            }, {
              [yieldOp](condition, fiberK) {
                fibers.push({ actor, condition, resume: () => fiberK.resume(undefined) })
              },
            })
          },
        })
      },

      join() {
        if (inFiber) throw new Error('join() must be called from the top-level model, not inside spawn()')
        drainFibers()
      },

      yield(event, detail) {
        if (!inFiber) throw new Error('yield() can only be called inside a spawned actor')
        if (event !== undefined) api.step(currentActor, event, detail)
        Effect.perform(yieldOp, null)
      },

      waitUntil(condition) {
        if (!inFiber) throw new Error('waitUntil() can only be called inside a spawned actor')
        while (!condition()) Effect.perform(yieldOp, condition)
      },

      step(eventOrActor, maybeEvent, detail) {
        const actor = maybeEvent === undefined ? currentActor : eventOrActor
        const event = maybeEvent === undefined ? eventOrActor : maybeEvent
        noteActor(actor)
        const entry = { kind: 'step', actor, event, snapshot: captureSnapshot() }
        if (detail !== undefined) entry.detail = safeEncodeJson(detail)
        trace.push(entry)
      },

      choose(label, options) {
        if (!Array.isArray(options) || options.length === 0) {
          throw new Error('choose("' + label + '") requires at least one option')
        }
        if (options.length === 1) return options[0]

        const chosenIndex = performBranch('choice', options.length)
        const chosen = options[chosenIndex]

        trace.push({
          kind: 'choice',
          label,
          index: chosenIndex,
          value: safeEncodeJson(chosen),
          optionsCount: options.length,
        })
        return chosen
      },

      maybe(label) {
        return api.choose(label, [false, true])
      },

      exploreAsync(fn, check, options) {
        const maxBranches = options?.maxBranches ?? 1024
        if (!Number.isSafeInteger(maxBranches) || maxBranches < 1) throw new Error('Invalid maxBranches')

        let outcomes, truncated
        if (typeof Effect.explorePromisesReport === 'function') {
          const report = Effect.explorePromisesReport(fn, { maxBranches })
          outcomes = report.outcomes
          truncated = Boolean(report.truncated)
        } else {
          outcomes = Effect.explorePromises(fn, { maxBranches })
          truncated = outcomes.length >= maxBranches
        }

        if (outcomes.length === 0) throw new Error('Promise explorer returned no outcomes')
        if (truncated) reasons.value.add('maxBranches')

        const chosenIndex = performBranch('schedule', outcomes.length)
        const outcome = outcomes[chosenIndex]
        decisions.push(outcome.schedule.length, ...outcome.schedule)
        bumpDepth()

        trace.push({
          kind: 'async',
          schedule: outcome.schedule.slice(),
          value: safeEncodeJson(outcome.value),
        })

        const failureMessage = check(outcome.value, outcome.schedule.slice())
        if (failureMessage !== null) recordFailure(failureMessage)
      },

      assert(condition, message) {
        if (!condition) recordFailure(message)
      },

      assume(condition) {
        if (condition) return
        metrics.value.assumptionsPruned++
        rollupOutcome(statAncestors, 4, null)
        abortBranch()
      },

      watch(readState) {
        if (typeof readState !== 'function') throw new Error('watch(...) expects a function')
        watcher = readState
      },
    }

    const modelFn = loadModel()
    if (typeof modelFn !== 'function') {
      throw new Error('Model module must export a function (default or named model)')
    }
    const returned = modelFn(api)
    if (returned && typeof returned.then === 'function') {
      throw new Error('Top-level model must be synchronous; use m.spawn() + m.yield() or m.exploreAsync()')
    }
    drainFibers()

    metrics.value.completed++
    if (firstPassBranchPath.value === null) {
      firstPassBranchPath.value = branchPath.slice()
    }
    rollupOutcome(statAncestors, 2, null)
  }, {
    [pruneOp](_, continuation) { continuation.abort() },
    [branchOp](request, continuation) {
      const [kind, optionCount, depth, ancestors] = request
      if (depth < prefix.length) {
        const forced = Math.max(0, Math.min(optionCount - 1, prefix[depth]))
        continuation.resume(forced)
        return
      }
      if (depth >= config.maxDepth) {
        reasons.value.add('maxDepth')
        rollupOutcome(ancestors, 5, null)
        continuation.abort()
        return
      }
      if (config.strategy === 'bfs') {
        bfsQueue.value.push({ continuation, optionCount, kind, ancestors })
        return
      }
      for (let i = 0; i < optionCount && !stopped.value; i++) {
        if (i > 0) {
          if (metrics.value.branches >= config.maxBranches) {
            reasons.value.add('maxBranches')
            rollupOutcome(ancestors, 5, null)
            break
          }
          metrics.value.branches++
          if (kind === 'schedule') metrics.value.scheduleForks++
          else metrics.value.choiceForks++
        }
        continuation.resume(i)
      }
    },
  })

  while (bfsQueue.value.length > 0 && !stopped.value) {
    const layer = bfsQueue.value
    bfsQueue.value = []
    for (let head = 0; head < layer.length && !stopped.value; head++) {
      const item = layer[head]
      layer[head] = null
      for (let i = 0; i < item.optionCount && !stopped.value; i++) {
        if (i > 0) {
          if (metrics.value.branches >= config.maxBranches) {
            reasons.value.add('maxBranches')
            rollupOutcome(item.ancestors, 5, null)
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

  return {
    reasons: Array.from(reasons.value),
    actors: allActors.value,
    counterexamples: failures.value.map(entry => JSON.parse(entry)),
    firstPassBranchPath: firstPassBranchPath.value,
    statNodesJson: JSON.stringify(statNodes.value),
    statFailPathsJson: JSON.stringify(statFailPaths.value),
    statOverflow: statOverflow.value,
    metrics: metrics.value,
  }
}

function inspectPath(config, loadModel) {
  const yieldOp = Effect.op('forkcheck.yield')
  const pruneOp = Effect.op('forkcheck.prune')

  const target = Array.isArray(config.branchPath) ? config.branchPath : []
  const maxDepth = config.maxDepth ?? 48
  const resultHolder = Effect.shared(null)

  Effect.handle(() => {
    const trace = []
    const decisions = []
    const branchPath = []
    const spine = []
    const branchActors = []
    const fibers = []
    let stepBuffer = []
    let currentActor = 'main'
    let inFiber = false
    let watcher = null

    const captureSnapshot = () => (watcher ? { canonical: safeEncodeJson(watcher()) } : undefined)
    const noteActor = actor => {
      if (actor && !branchActors.includes(actor)) branchActors.push(actor)
    }
    const finish = (kind, message) => {
      resultHolder.value = JSON.stringify({
        actors: branchActors,
        spine,
        terminal: {
          kind,
          message,
          stepsBefore: stepBuffer.slice(),
          snapshot: captureSnapshot(),
          decisions: decisions.slice(),
          branchPath: branchPath.slice(),
        },
        trace,
      })
      Effect.perform(pruneOp)
    }

    const chooseAtFork = (kind, prompt, options) => {
      const depth = branchPath.length
      if (depth >= maxDepth) {
        finish('truncated', 'Reached maxDepth (' + maxDepth + ') along this branch.')
      }
      const raw = depth < target.length ? target[depth] : 0
      const chosenIndex = Math.max(0, Math.min(options.length - 1, raw))
      const prefixBefore = branchPath.slice()
      const prefixAfter = prefixBefore.concat(chosenIndex)
      const traceIndex = trace.length

      spine.push({
        depth,
        kind,
        prompt,
        chosenIndex,
        prefixBefore,
        prefixAfter,
        options,
        stepsBefore: stepBuffer.slice(),
        snapshotBefore: captureSnapshot(),
        traceIndex,
      })
      stepBuffer = []
      decisions.push(chosenIndex)
      branchPath.push(chosenIndex)
      return chosenIndex
    }

    function drainFibers() {
      while (fibers.length > 0) {
        const runnableIndices = []
        for (let i = 0; i < fibers.length; i++) {
          const cond = fibers[i].condition
          if (!cond || cond()) runnableIndices.push(i)
        }
        if (runnableIndices.length === 0) break

        let pickPos = 0
        if (runnableIndices.length > 1) {
          const readyActors = runnableIndices.map(idx => fibers[idx].actor)
          const options = readyActors.map((actor, index) => ({
            index,
            label: actor,
            actor,
            isTrue: false,
            isFalse: false,
          }))
          pickPos = chooseAtFork('schedule', 'Schedule next actor', options)
          trace.push({
            kind: 'schedule',
            actor: readyActors[pickPos],
            index: pickPos,
            readyActors,
          })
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

    const api = {
      spawn(actor, body) {
        if (typeof body !== 'function') throw new Error('spawn("' + actor + '") expects a function body')
        noteActor(actor)
        fibers.push({
          actor,
          condition: null,
          resume: () => {
            Effect.handle(() => {
              const res = body()
              if (res && typeof res.then === 'function') {
                throw new Error('spawn("' + actor + '") body must be synchronous; use m.yield() instead of await')
              }
            }, {
              [yieldOp](condition, fiberK) {
                fibers.push({ actor, condition, resume: () => fiberK.resume(undefined) })
              },
            })
          },
        })
      },

      join() {
        if (inFiber) throw new Error('join() must be called from the top-level model, not inside spawn()')
        drainFibers()
      },

      yield(event, detail) {
        if (!inFiber) throw new Error('yield() can only be called inside a spawned actor')
        if (event !== undefined) api.step(currentActor, event, detail)
        Effect.perform(yieldOp, null)
      },

      waitUntil(condition) {
        if (!inFiber) throw new Error('waitUntil() can only be called inside a spawned actor')
        while (!condition()) Effect.perform(yieldOp, condition)
      },

      step(eventOrActor, maybeEvent, detail) {
        const actor = maybeEvent === undefined ? currentActor : eventOrActor
        const event = maybeEvent === undefined ? eventOrActor : maybeEvent
        noteActor(actor)
        const entry = { kind: 'step', actor, event, snapshot: captureSnapshot() }
        if (detail !== undefined) entry.detail = safeEncodeJson(detail)
        trace.push(entry)
        stepBuffer.push(entry)
      },

      choose(label, options) {
        if (!Array.isArray(options) || options.length === 0) {
          throw new Error('choose("' + label + '") requires at least one option')
        }
        if (options.length === 1) return options[0]

        const optMeta = options.map((val, index) => {
          const text = prettyOptionValue(val)
          return {
            index,
            label: text,
            actor: null,
            isTrue: val === true,
            isFalse: val === false,
          }
        })
        const chosenIndex = chooseAtFork('choice', label, optMeta)
        const chosen = options[chosenIndex]

        trace.push({
          kind: 'choice',
          label,
          index: chosenIndex,
          value: safeEncodeJson(chosen),
          optionsCount: options.length,
        })
        return chosen
      },

      maybe(label) {
        return api.choose(label, [false, true])
      },

      exploreAsync(fn, check, options) {
        const maxBranches = options?.maxBranches ?? 1024
        if (!Number.isSafeInteger(maxBranches) || maxBranches < 1) throw new Error('Invalid maxBranches')

        let outcomes
        if (typeof Effect.explorePromisesReport === 'function') {
          outcomes = Effect.explorePromisesReport(fn, { maxBranches }).outcomes
        } else {
          outcomes = Effect.explorePromises(fn, { maxBranches })
        }
        if (outcomes.length === 0) throw new Error('Promise explorer returned no outcomes')

        const optMeta = outcomes.map((out, index) => ({
          index,
          label: '[' + out.schedule.join(',') + ']',
          actor: null,
          isTrue: false,
          isFalse: false,
        }))
        const chosenIndex = chooseAtFork('async', 'Async microtask schedule', optMeta)
        const outcome = outcomes[chosenIndex]
        decisions.push(outcome.schedule.length, ...outcome.schedule)

        trace.push({
          kind: 'async',
          schedule: outcome.schedule.slice(),
          value: safeEncodeJson(outcome.value),
        })

        const failureMessage = check(outcome.value, outcome.schedule.slice())
        if (failureMessage !== null) {
          trace.push({ kind: 'assert', message: failureMessage, snapshot: captureSnapshot() })
          finish('fail', failureMessage)
        }
      },

      assert(condition, message) {
        if (!condition) {
          trace.push({ kind: 'assert', message, snapshot: captureSnapshot() })
          finish('fail', message)
        }
      },

      assume(condition) {
        if (!condition) finish('pruned', 'Pruned by m.assume(false).')
      },

      watch(readState) {
        if (typeof readState !== 'function') throw new Error('watch(...) expects a function')
        watcher = readState
      },
    }

    const modelFn = loadModel()
    if (typeof modelFn !== 'function') {
      throw new Error('Model module must export a function (default or named model)')
    }
    modelFn(api)
    drainFibers()
    finish('pass', 'All assertions passed on this branch.')
  }, {
    [pruneOp](_, continuation) { continuation.abort() },
  })

  return resultHolder.value ? JSON.parse(resultHolder.value) : null
}

function expandFrom(config, loadModel) {
  const branchOp = Effect.op('forkcheck.branch')
  const yieldOp = Effect.op('forkcheck.yield')
  const pruneOp = Effect.op('forkcheck.prune')

  const prefix = Array.isArray(config.prefixBranchPath) ? config.prefixBranchPath : []
  const maxNodes = config.maxNodes ?? 48
  const maxDepth = config.maxDepth ?? 48
  const nodes = Effect.shared([])
  const byKey = Effect.shared(new Map())
  const bfsQueue = Effect.shared([])

  const keyOf = bp => (bp.length ? bp.join(',') : '')

  const upsertNode = (bp, patch) => {
    const key = keyOf(bp)
    const existing = byKey.value.get(key)
    if (existing) {
      Object.assign(existing, patch)
      return existing
    }
    const parentKey = bp.length > 0 ? keyOf(bp.slice(0, -1)) : null
    const node = {
      key,
      parentKey,
      branchPath: bp.slice(),
      depth: bp.length,
      kind: 'pending',
      edgeLabel: '',
      prompt: '',
      actor: null,
      isTrue: false,
      isFalse: false,
      message: '',
      childrenCount: 0,
      expanded: false,
      ...patch,
    }
    byKey.value.set(key, node)
    nodes.value.push(node)
    return node
  }

  Effect.handle(() => {
    const branchPath = []
    const fibers = []
    let currentActor = 'main'
    let inFiber = false

    const ensureChildMeta = (bp, opt) => {
      const childBp = bp.concat(opt.index)
      upsertNode(childBp, {
        edgeLabel: opt.label,
        actor: opt.actor ?? null,
        isTrue: Boolean(opt.isTrue),
        isFalse: Boolean(opt.isFalse),
      })
    }

    const doBranch = (kind, prompt, optMeta) => {
      const depth = branchPath.length
      if (depth >= prefix.length) {
        const cur = upsertNode(branchPath, { kind, prompt, childrenCount: optMeta.length })
        if (depth >= maxDepth) {
          cur.kind = 'truncated'
          cur.message = 'Reached maxDepth (' + maxDepth + ')'
          Effect.perform(pruneOp)
        }
        // Only expand this node if we still have budget (or it's the target prefix root itself)
        const isRootTarget = depth === prefix.length
        if (!isRootTarget && nodes.value.length >= maxNodes) {
          Effect.perform(pruneOp)
        }
        cur.expanded = true
        for (let i = 0; i < optMeta.length; i++) ensureChildMeta(branchPath, optMeta[i])
      }
      const chosen = Effect.perform(branchOp, [optMeta.length, depth])
      branchPath.push(chosen)
      return chosen
    }

    function drainFibers() {
      while (fibers.length > 0) {
        const runnableIndices = []
        for (let i = 0; i < fibers.length; i++) {
          const cond = fibers[i].condition
          if (!cond || cond()) runnableIndices.push(i)
        }
        if (runnableIndices.length === 0) break

        let pickPos = 0
        if (runnableIndices.length > 1) {
          const readyActors = runnableIndices.map(idx => fibers[idx].actor)
          const optMeta = readyActors.map((actor, index) => ({ index, label: actor, actor }))
          pickPos = doBranch('schedule', 'Schedule next actor', optMeta)
        }

        const fiberIndex = runnableIndices[pickPos]
        const [fiber] = fibers.splice(fiberIndex, 1)
        const prevActor = currentActor
        const prevInFiber = inFiber
        currentActor = fiber.actor
        inFiber = true
        fiber.resume()
        currentActor = prevActor
        inFiber = prevInFiber
      }
    }

    const api = {
      spawn(actor, body) {
        fibers.push({
          actor,
          condition: null,
          resume: () => {
            Effect.handle(() => { body() }, {
              [yieldOp](condition, fiberK) {
                fibers.push({ actor, condition, resume: () => fiberK.resume(undefined) })
              },
            })
          },
        })
      },
      join() { drainFibers() },
      yield() { Effect.perform(yieldOp, null) },
      waitUntil(condition) { while (!condition()) Effect.perform(yieldOp, condition) },
      step() {},
      choose(label, options) {
        if (!Array.isArray(options) || options.length === 0) return undefined
        if (options.length === 1) return options[0]
        const optMeta = options.map((val, index) => ({
          index,
          label: prettyOptionValue(val),
          isTrue: val === true,
          isFalse: val === false,
        }))
        const idx = doBranch('choice', label, optMeta)
        return options[idx]
      },
      maybe(label) { return api.choose(label, [false, true]) },
      exploreAsync(fn, check, options) {
        const maxBranches = options?.maxBranches ?? 1024
        const outcomes =
          typeof Effect.explorePromisesReport === 'function'
            ? Effect.explorePromisesReport(fn, { maxBranches }).outcomes
            : Effect.explorePromises(fn, { maxBranches })
        if (outcomes.length === 0) return
        const optMeta = outcomes.map((out, index) => ({
          index,
          label: '[' + out.schedule.join(',') + ']',
        }))
        const idx = doBranch('async', 'Async microtask schedule', optMeta)
        const outcome = outcomes[idx]
        const failureMessage = check(outcome.value, outcome.schedule.slice())
        if (failureMessage !== null) {
          if (branchPath.length >= prefix.length) {
            upsertNode(branchPath, { kind: 'fail', message: failureMessage, expanded: true })
          }
          Effect.perform(pruneOp)
        }
      },
      assert(condition, message) {
        if (!condition) {
          if (branchPath.length >= prefix.length) {
            upsertNode(branchPath, { kind: 'fail', message, expanded: true })
          }
          Effect.perform(pruneOp)
        }
      },
      assume(condition) {
        if (!condition) {
          if (branchPath.length >= prefix.length) {
            upsertNode(branchPath, { kind: 'pruned', message: 'Pruned by m.assume(false)', expanded: true })
          }
          Effect.perform(pruneOp)
        }
      },
      watch() {},
    }

    const modelFn = loadModel()
    modelFn(api)
    drainFibers()
    if (branchPath.length >= prefix.length) {
      upsertNode(branchPath, { kind: 'pass', message: 'All assertions passed on this branch.', expanded: true })
    }
  }, {
    [pruneOp](_, continuation) { continuation.abort() },
    [branchOp](request, continuation) {
      const [optionCount, depth] = request
      if (depth < prefix.length) {
        const forced = Math.max(0, Math.min(optionCount - 1, prefix[depth]))
        continuation.resume(forced)
        return
      }
      bfsQueue.value.push({ continuation, optionCount })
    },
  })

  while (bfsQueue.value.length > 0) {
    const layer = bfsQueue.value
    bfsQueue.value = []
    for (let head = 0; head < layer.length; head++) {
      const item = layer[head]
      layer[head] = null
      for (let i = 0; i < item.optionCount; i++) {
        item.continuation.resume(i)
      }
    }
  }

  return nodes.value
}
`

const GUEST_LINES = GUEST.split('\n').length

let cachedCompile = { source: null, factory: null }

function compileModelFactory(source) {
  if (cachedCompile.source === source && cachedCompile.factory) {
    return cachedCompile.factory
  }
  const js = stripTypeScriptBrowser(source)
  const factory = rewriteModuleExports(js)
  cachedCompile = { source, factory }
  return factory
}

function rewriteModuleExports(js) {
  let rewritten = js.replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"]\s*;?\s*$/gm, '')
  let entry = null

  rewritten = rewritten.replace(
    /^\s*export\s+default\s+function\s+([A-Za-z_$][\w$]*)/m,
    (_, name) => {
      entry = name
      return `function ${name}`
    },
  )

  if (!entry) {
    rewritten = rewritten.replace(/^\s*export\s+default\b/m, () => {
      entry = '__forkcheckModel'
      return 'const __forkcheckModel ='
    })
  }

  if (!entry) {
    rewritten = rewritten.replace(/^\s*export\s+function\s+model\b/m, () => {
      entry = 'model'
      return 'function model'
    })
  }

  if (!entry) {
    throw new Error('Model must have a default export or `export function model(m)`')
  }

  return `function() {\n${rewritten}\n;return ${entry};\n}`
}

export function formatEncodedValue([tag, data]) {
  switch (tag) {
    case 'object':
      return '{' + data.map(([k, v]) => `${JSON.stringify(k)}: ${formatEncodedValue(v)}`).join(', ') + '}'
    case 'array':
      return '[' + data.map(formatEncodedValue).join(', ') + ']'
    case 'set':
      return 'Set{' + data.map(formatEncodedValue).join(', ') + '}'
    case 'map':
      return 'Map{' + data.map(([k, v]) => `${formatEncodedValue(k)} => ${formatEncodedValue(v)}`).join(', ') + '}'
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

function annotateTrace(trace) {
  let previous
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
      const current = JSON.parse(event.snapshot.canonical)
      const diffs = []
      if (previous?.[0] === 'object' && current[0] === 'object') {
        const before = new Map(previous[1])
        const after = new Map(current[1])
        const allKeys = [...new Set([...before.keys(), ...after.keys()])].sort()
        for (const key of allKeys) {
          const oldVal = before.get(key)
          const newVal = after.get(key)
          if (JSON.stringify(oldVal) !== JSON.stringify(newVal)) {
            const left = before.has(key) ? formatEncodedValue(oldVal) : '∅'
            const right = after.has(key) ? formatEncodedValue(newVal) : '∅'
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

function buildPrefixStats(statNodesJson, statFailPathsJson) {
  const nodes = JSON.parse(statNodesJson || '[]')
  const failPaths = JSON.parse(statFailPathsJson || '{}')
  const keys = new Array(nodes.length)
  const prefixStats = {}

  for (let i = 0; i < nodes.length; i++) {
    const [parentId, decision, pass, fail, pruned, trunc] = nodes[i]
    const key =
      parentId < 0
        ? ''
        : keys[parentId]
          ? `${keys[parentId]},${decision}`
          : String(decision)
    keys[i] = key
    prefixStats[key] = {
      pass,
      fail,
      pruned,
      trunc,
      failPath: failPaths[i] ?? null,
    }
  }
  return prefixStats
}

function annotateSpine(spineResult) {
  if (!spineResult) return null
  annotateTrace(spineResult.trace)
  // Annotate stepsBefore details so they render cleanly in the spine too.
  for (const fork of spineResult.spine) {
    for (const step of fork.stepsBefore) {
      if (step.detail !== undefined && step.detail.startsWith('[')) {
        try { step.detail = formatEncodedValue(JSON.parse(step.detail)) } catch {}
      }
    }
  }
  for (const step of spineResult.terminal.stepsBefore) {
    if (step.detail !== undefined && step.detail.startsWith('[')) {
      try { step.detail = formatEncodedValue(JSON.parse(step.detail)) } catch {}
    }
  }
  return spineResult
}

export async function expandTreePrefix(source, prefixBranchPath = [], options = {}) {
  try {
    const factory = compileModelFactory(source)
    const cfg = {
      prefixBranchPath,
      maxNodes: options.maxNodes ?? 24,
      maxDepth: options.maxDepth ?? defaults.maxDepth,
    }
    const program = `${GUEST}\nreturn expandFrom(${JSON.stringify(cfg)}, ${factory})`
    const run = await ForkScript.make({
      typescript: false,
      limits: { timeoutMs: 10_000 },
    }).execute(program)
    if (!run.ok) throw new Error(`${run.error.kind}: ${run.error.message}`)
    return { ok: true, nodes: run.value ?? [] }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export async function inspectModelPath(source, branchPath = [], options = {}) {
  try {
    const factory = compileModelFactory(source)
    const cfg = { branchPath, maxDepth: options.maxDepth ?? defaults.maxDepth }
    const program = `${GUEST}\nreturn inspectPath(${JSON.stringify(cfg)}, ${factory})`
    const run = await ForkScript.make({
      typescript: false,
      limits: { timeoutMs: 10_000 },
    }).execute(program)
    if (!run.ok) throw new Error(`${run.error.kind}: ${run.error.message}`)
    return { ok: true, spine: annotateSpine(run.value) }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export async function probeModelPrefix(source, prefixBranchPath = [], options = {}) {
  const startedAt = performance.now()
  try {
    const factory = compileModelFactory(source)
    const config = {
      ...defaults,
      strategy: 'bfs',
      maxBranches: options.maxBranches ?? 400,
      maxDepth: options.maxDepth ?? defaults.maxDepth,
      maxStatNodes: 4096,
      prefixBranchPath,
    }
    const program = `${GUEST}\nreturn explore(${JSON.stringify(config)}, ${factory})`
    const run = await ForkScript.make({
      typescript: false,
      limits: { timeoutMs: 10_000 },
    }).execute(program)
    if (!run.ok) throw new Error(`${run.error.kind}: ${run.error.message}`)

    const report = run.value
    for (const failure of report.counterexamples) annotateTrace(failure.trace)
    const prefixStats = buildPrefixStats(report.statNodesJson, report.statFailPathsJson)

    return {
      ok: true,
      prefixBranchPath,
      prefixStats,
      truncated: report.reasons.length > 0,
      reasons: report.reasons,
      counterexamples: report.counterexamples,
      firstPassBranchPath: report.firstPassBranchPath,
      metrics: {
        ...report.metrics,
        elapsedMs: Math.round((performance.now() - startedAt) * 10) / 10,
      },
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

export async function checkModel(source, options = {}) {
  const startedAt = performance.now()
  const result = {
    status: 'ERROR',
    truncated: false,
    reasons: [],
    actors: [],
    counterexamples: [],
    prefixStats: {},
    statOverflow: false,
    firstPassBranchPath: null,
    initialSpine: null,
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
    const config = { ...defaults, ...options }
    const factory = compileModelFactory(source)
    const program = `${GUEST}\nreturn explore(${JSON.stringify(config)}, ${factory})`

    const run = await ForkScript.make({
      typescript: false,
      limits: { timeoutMs: 20_000 },
    }).execute(program)

    if (!run.ok) {
      const lineMatch = run.error.message.match(/line (\d+)/i)
      if (lineMatch) {
        const mappedLine = Number(lineMatch[1]) - GUEST_LINES - 1
        if (mappedLine >= 1) result.errorLine = mappedLine
      }
      throw new Error(`${run.error.kind}: ${run.error.message}`)
    }
    if (run.valueTruncated) throw new Error('VM result exceeded output budget')

    const report = run.value
    for (const failure of report.counterexamples) annotateTrace(failure.trace)

    result.reasons = report.reasons
    result.actors = report.actors
    result.counterexamples = report.counterexamples
    result.firstPassBranchPath = report.firstPassBranchPath
    result.prefixStats = buildPrefixStats(report.statNodesJson, report.statFailPathsJson)
    result.statOverflow = Boolean(report.statOverflow)
    result.metrics = report.metrics
    result.truncated = report.reasons.length > 0
    result.status =
      report.counterexamples.length > 0
        ? 'COUNTEREXAMPLE'
        : result.truncated
          ? 'TRUNCATED'
          : 'PASS'

    // Immediately inspect the initial spine path (shortest counterexample or first passing leaf)
    // AND expand the initial symmetric tree slice in the same worker turn.
    const initialBranchPath =
      report.counterexamples[0]?.branchPath ??
      report.firstPassBranchPath ??
      []
    const [inspected, expanded] = await Promise.all([
      inspectModelPath(source, initialBranchPath, { maxDepth: config.maxDepth }),
      expandTreePrefix(source, [], { maxNodes: 56, maxDepth: config.maxDepth }),
    ])
    if (inspected.ok) result.initialSpine = inspected.spine
    if (expanded.ok) result.initialTreeNodes = expanded.nodes
  } catch (error) {
    result.error = error instanceof Error ? error.message : String(error)
  }

  result.metrics.elapsedMs = Math.round((performance.now() - startedAt) * 10) / 10
  return result
}
