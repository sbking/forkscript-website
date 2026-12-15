/**
 * Exact enumeration solver and Continuation Survival Tree builder for forkprob's guest engine.
 */
import type { Continuation, FxGlobal } from "@forkscript-website/forkscript-runtime"
import type { EngineReport, TreeNode, TreeNodeKind } from "../../domain/engine.ts"
import type { PrimitivesModule } from "./primitives.guest.ts"
import type { Choice, EngineContext, Enumeration, ProbClauses, ProbEffect, PrunedWorld, Step, World } from "./types.ts"

declare const Fx: FxGlobal
declare const opName: PrimitivesModule["opName"]
declare const flipChoice: PrimitivesModule["flipChoice"]
declare const categoricalChoice: PrimitivesModule["categoricalChoice"]
declare const uniformChoice: PrimitivesModule["uniformChoice"]
declare const checkLogWeight: PrimitivesModule["checkLogWeight"]
declare const aggregate: PrimitivesModule["aggregate"]

const TREE_BUDGET = 30
const TREE_DEPTH = 5
const DEEP_TREE_THRESHOLD = 4
const DEEP_ROOT_WIDTH = 3
const SHALLOW_ROOT_WIDTH = 4
const SECOND_LEVEL_WIDTH = 2
const LEAF_LEVEL_WIDTH = 1
const MAX_STUMP_DEPTH = 3

function exactClauses(context: EngineContext): ProbClauses<Enumeration> {
  const { stats, checked } = context
  /** Resumes `k` once per outcome, each in its own world. */
  function fork(k: Continuation<any, Enumeration>, make: () => Choice): Enumeration {
    const choice = checked(k, make)
    stats.value.ops++
    const worlds: Array<World> = []
    const pruned: Array<PrunedWorld> = []
    let resumed = false
    for (const { value, logProb, label } of choice.outcomes) {
      if (!(logProb > -Infinity)) continue
      resumed = true
      stats.value.resumes++
      const branch = k.resume(value)
      const step: Step = { op: choice.op, choice: label }
      for (const world of branch.worlds) {
        worlds.push({
          ...world,
          logPrior: world.logPrior + logProb,
          path: [step, ...world.path],
        })
      }
      for (const world of branch.pruned) {
        pruned.push({
          logPrior: world.logPrior + logProb,
          path: [step, ...world.path],
        })
      }
    }
    if (!resumed) k.abort("no_outcome")
    return { worlds, pruned }
  }
  /** A world `k.abort()` unwound where `op` failed. */
  function cut(op: string, label: string): Enumeration {
    const step: Step = { op, choice: label }
    const world: PrunedWorld = { logPrior: 0, path: [step] }
    return { worlds: [], pruned: [world] }
  }
  return {
    return: (value) => ({
      worlds: [{ value, logPrior: 0, logLik: 0, path: [] }],
      pruned: [],
    }),
    flip: (probability, label, k) =>
      fork(k, () => flipChoice(probability, label)),
    categorical: (weights, values, label, k) =>
      fork(k, () => categoricalChoice(weights, values, label)),
    uniformInt: (low, high, label, k) =>
      fork(k, () => uniformChoice(low, high, label)),
    observe: (condition, label, k) => {
      stats.value.ops++
      if (condition) {
        stats.value.resumes++
        return k.resume(undefined)
      }
      stats.value.aborts++
      k.abort("observe_failed")
      return cut(opName("observe", label), label ?? "observe")
    },
    factor: (logWeight, label, k) => {
      stats.value.ops++
      checked(k, () => checkLogWeight(logWeight))
      if (logWeight === -Infinity) {
        stats.value.aborts++
        k.abort("zero_weight")
        return cut(opName("factor", label), label ?? "factor")
      }
      stats.value.resumes++
      const branch = k.resume(undefined)
      const worlds = branch.worlds.map((world) => ({
        ...world,
        logLik: world.logLik + logWeight,
      }))
      return { worlds, pruned: branch.pruned }
    },
  }
}

interface TrieNode {
  readonly id: number
  readonly parent: number
  readonly depth: number
  readonly op: string
  readonly label: string
  priorMass: number
  postMass: number
  survivors: number
  pruned: number
  value: string | null
  abortedHere: boolean
  readonly children: Map<string, TrieNode>
}

/** The Continuation Survival Tree: every path, then a bounded drawing of it (the heaviest branches, a stump). */
function survivalTree(enumeration: Enumeration, logEvidence: number | null): Array<TreeNode> {
  const nodes: Array<TrieNode> = []
  const makeNode = (parent: number, depth: number, op: string, label: string): TrieNode => {
    const node: TrieNode = {
      id: nodes.length,
      parent,
      depth,
      op,
      label,
      priorMass: 0,
      postMass: 0,
      survivors: 0,
      pruned: 0,
      value: null,
      abortedHere: false,
      children: new Map(),
    }
    nodes.push(node)
    return node
  }
  const root = makeNode(-1, 0, "model(prob, input)", "root")
  const walk = (path: ReadonlyArray<Step>, visit: (node: TrieNode, isLast: boolean) => void) => {
    let node = root
    visit(node, path.length === 0)
    for (let stepIndex = 0; stepIndex < path.length; stepIndex++) {
      const step = path[stepIndex]
      if (step === undefined) continue
      const key = `${step.op}\u0000${step.choice}`
      let child = node.children.get(key)
      if (child === undefined) {
        child = makeNode(node.id, node.depth + 1, step.op, step.choice)
        node.children.set(key, child)
      }
      node = child
      visit(node, stepIndex === path.length - 1)
    }
  }
  for (const world of enumeration.worlds) {
    const prior = Math.exp(world.logPrior)
    const posterior = logEvidence === null ? 0 : Math.exp(world.logPrior + world.logLik - logEvidence)
    walk(world.path, (node, isLast) => {
      node.priorMass += prior
      node.postMass += posterior
      node.survivors++
      if (isLast) node.value = JSON.stringify(world.value) ?? "null"
    })
  }
  for (const world of enumeration.pruned) {
    const prior = Math.exp(world.logPrior)
    walk(world.path, (node, isLast) => {
      node.priorMass += prior
      node.pruned++
      if (isLast) node.abortedHere = true
    })
  }
  const kindOf = (node: TrieNode): TreeNodeKind =>
    node.parent === -1 ? "root" : node.children.size === 0 ? (node.survivors > 0 ? "world" : "pruned") : "branch"

  const out: Array<TreeNode> = []
  const emit = (node: TrieNode, parent: number, hidden: ReadonlyArray<TrieNode>): number => {
    const id = out.length
    let hiddenPrior = 0
    let hiddenPost = 0
    for (const other of hidden) {
      hiddenPrior += other.priorMass
      hiddenPost += other.postMass
    }
    out.push({
      id,
      parent,
      depth: node.depth,
      op: node.op,
      label: node.label,
      kind: kindOf(node),
      priorMass: node.priorMass,
      postMass: node.postMass,
      survivors: node.survivors,
      pruned: node.pruned,
      value: node.children.size === 0 ? node.value : null,
      hiddenCount: hidden.length,
      hiddenPrior,
      hiddenPost,
    })
    return id
  }

  const maxDepth = Math.min(TREE_DEPTH, nodes.reduce((max, node) => Math.max(max, node.depth), 0))
  const rootWidth = maxDepth >= DEEP_TREE_THRESHOLD ? DEEP_ROOT_WIDTH : SHALLOW_ROOT_WIDTH
  let budget = TREE_BUDGET
  const queue: Array<{ node: TrieNode; parent: number }> = [{ node: root, parent: -1 }]
  for (let queueIndex = 0; queueIndex < queue.length; queueIndex++) {
    const current = queue[queueIndex]
    if (current === undefined) continue
    const { node, parent } = current
    const children = Array.from(node.children.values())
    const living = children
      .filter((child) => child.survivors > 0)
      .sort((left, right) => right.postMass - left.postMass || right.priorMass - left.priorMass)
    const dead = children
      .filter((child) => child.survivors === 0)
      .sort((left, right) => right.priorMass - left.priorMass)
    const width = node.depth === 0 ? rootWidth : node.depth === 1 ? SECOND_LEVEL_WIDTH : LEAF_LEVEL_WIDTH
    const shown: Array<TrieNode> = []
    if (node.depth < TREE_DEPTH) {
      for (const child of living.slice(0, width)) {
        if (budget <= 0) break
        budget--
        shown.push(child)
      }
      const stump = dead[0]
      if (stump !== undefined && budget > 0 && (node.depth < MAX_STUMP_DEPTH || living.length === 0)) {
        budget--
        shown.push(stump)
      }
    }
    const hidden = children.filter((child) => !shown.includes(child))
    const id = emit(node, parent, hidden)
    for (const child of shown) queue.push({ node: child, parent: id })
  }
  return out
}

function runExact(context: EngineContext): EngineReport {
  const { prob, stats, body } = context
  const enumeration = Fx.use(Fx.handler<ProbEffect, Enumeration>(prob, () => exactClauses(context))).run(body)
  const summary = aggregate(
    enumeration.worlds.map((world) => ({ value: world.value, logWeight: world.logPrior + world.logLik }))
  )
  let survivingMass = 0
  for (const world of enumeration.worlds) survivingMass += Math.exp(world.logPrior)
  let prunedMass = 0
  for (const world of enumeration.pruned) prunedMass += Math.exp(world.logPrior)
  return {
    mode: "exact",
    ...summary,
    survivingMass,
    prunedWorlds: enumeration.pruned.length,
    prunedMass,
    worlds: enumeration.worlds.length,
    effectOps: stats.value.ops,
    resumes: stats.value.resumes,
    aborts: stats.value.aborts,
    finallyRuns: stats.value.finallyRuns,
    catchRuns: stats.value.catchRuns,
    tree: survivalTree(enumeration, summary.logEvidence),
    importance: null,
    smc: null,
  }
}

export type ExactModule = {
  readonly runExact: typeof runExact
}
