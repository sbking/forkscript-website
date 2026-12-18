import type { Continuation, FxGlobal, HandlerLayer, SharedCell } from "@forkscript-website/forkscript-runtime"
import type {
  GuestPatchResult,
  GuestPatchTrace,
  GuestPendingStep,
  PatchRunRequest,
  ScopeFrame,
} from "../domain/patchbay.ts"

declare const Fx: FxGlobal

interface Exit {
  readonly to: string
  readonly cost: number
}

type TxId = "A" | "B"
type Reg = "R1" | "R2" | "R3"
type RegMap = Record<string, Reg>

interface PaintEvent {
  readonly kind: "assign" | "clash"
  readonly node: string
  readonly reg: Reg
}

interface BranchOutcome {
  readonly status: "settled" | "clipped"
  readonly balance: number
  readonly log: Array<string>
  readonly points: Array<number>
  readonly rolls?: Array<number>
  readonly clipAt: number | null
}

type Choice = Exit | TxId | Reg | number

interface Observations {
  readonly points: ReadonlyArray<number>
  readonly log: ReadonlyArray<string>
  readonly rolls: ReadonlyArray<number>
}

interface Candidate {
  readonly f: number
  readonly order: number
  readonly k: Continuation<Choice, Array<GuestPatchTrace>>
  readonly choice: Choice
  readonly state: Observations
}

function runPatch(config: PatchRunRequest): GuestPatchResult {
  const mazeGraph: Record<string, ReadonlyArray<Exit>> = {
    A1: [
      { to: "A2", cost: 26 },
      { to: "B1", cost: 5 },
    ],
    A2: [
      { to: "B2", cost: 5 },
      { to: "A3", cost: 36 },
    ],
    A3: [{ to: "A4", cost: 12 }],
    A4: [],
    B1: [
      { to: "B2", cost: 5 },
      { to: "C1", cost: 5 },
    ],
    B2: [
      { to: "B3", cost: 5 },
      { to: "C2", cost: 32 },
    ],
    B3: [{ to: "C3", cost: 5 }],
    C1: [
      { to: "C2", cost: 32 },
      { to: "D1", cost: 54 },
    ],
    D1: [],
    C2: [{ to: "D2", cost: 5 }],
    D2: [{ to: "D3", cost: 5 }],
    C3: [
      { to: "C4", cost: 22 },
      { to: "D3", cost: 5 },
    ],
    C4: [
      { to: "D4", cost: 5 },
      { to: "B4", cost: 26 },
    ],
    B4: [],
    D3: [{ to: "D4", cost: 5 }],
    D4: [],
  }

  function mazeExits(cell: string): ReadonlyArray<Exit> {
    return mazeGraph[cell] ?? []
  }

  const Nav = Fx.define<{
    pick(exits: Exit[]): Exit
    step(cell: string, energy: number): void
  }>("Nav")

  function findExit() {
    const path = ["A1"]
    let energy = 100

    while (path[path.length - 1] !== "D4") {
      const at = path[path.length - 1] ?? "A1"
      const exits = mazeExits(at).filter((e) => !path.includes(e.to))

      if (exits.length === 0) {
        return 0
      }

      const next = Nav.pick(exits)
      path.push(next.to)
      energy -= next.cost

      Nav.step(next.to, energy)
    }

    return energy
  }

  function txSteps(): Array<string> {
    return ["read", "check", "write"]
  }

  const Sched = Fx.define<{
    next(ready: TxId[]): TxId
    trace(tag: string, bal: number): void
  }>("Sched")

  function withdrawTwice() {
    const amount = 60
    const ops = { A: txSteps(), B: txSteps() }
    const seen = { A: 0, B: 0 }
    let balance = 100
    let ready: TxId[] = ["A", "B"]

    while (ready.length > 0) {
      const id = Sched.next(ready)
      let op = ops[id].shift() ?? "done"

      if (op === "read") seen[id] = balance
      else if (op === "write") balance -= amount
      else if (seen[id] < amount) op = "deny"

      if (op === "write" || op === "deny") {
        ready = ready.filter((t) => t !== id)
      }

      Sched.trace(`${id}:${op}`, balance)
    }

    return balance
  }

  const d20Sides: ReadonlyArray<number> = [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
  ]
  const d6Sides: ReadonlyArray<number> = [1, 2, 3, 4, 5, 6]
  const fumbleDamage = 12

  function applyBreath(heroHp: number, dragonHp: number): number {
    const breathDamage = 6 + dragonHp * 2
    return Math.max(0, heroHp - breathDamage)
  }

  const Dice = Fx.define<{
    d20(): number
    d6(): number
    log(ev: string, hp: number): void
  }>("Dice")

  function dragonStrike() {
    const stats = { ac: 15, atk: 5, str: 3 }
    let heroHp = 24
    let dragonHp = 8

    const atk = Dice.d20()

    if (atk === 1) {
      heroHp -= fumbleDamage
      Dice.log("NAT 1", heroHp)
    } else if (atk + stats.atk >= stats.ac) {
      const isCrit = atk === 20
      dragonHp -= Dice.d6() + stats.str
      if (isCrit) dragonHp -= Dice.d6()
      Dice.log(isCrit ? "CRIT!" : "HIT", heroHp)
    } else {
      Dice.log("MISS", heroHp)
    }

    if (dragonHp > 0) {
      heroHp = applyBreath(heroHp, dragonHp)
      Dice.log("BREATH", heroHp)
    }

    return dragonHp <= 0 ? heroHp : 0
  }

  const colorGraphEdges: Record<string, ReadonlyArray<string>> = {
    a: ["b", "c", "d"],
    b: ["a", "c", "e"],
    c: ["a", "b", "d", "e", "f", "g", "h"],
    d: ["a", "c", "f"],
    e: ["b", "c", "g", "i"],
    f: ["c", "d", "j"],
    g: ["c", "e", "h", "k"],
    h: ["c", "g", "j"],
    i: ["e", "k", "l"],
    j: ["f", "h", "k", "m"],
    k: ["g", "i", "j", "l", "m", "n"],
    l: ["i", "k", "n"],
    m: ["j", "k", "n"],
    n: ["k", "l", "m"],
  }
  const graphNodes: ReadonlyArray<string> = "bcdefghijklmn".split("")

  function neighbors(node: string): ReadonlyArray<string> {
    return colorGraphEdges[node] ?? []
  }

  function onClash(node: string, reg: Reg): PaintEvent {
    return { kind: "clash", node, reg }
  }

  function onAssign(node: string, reg: Reg): PaintEvent {
    return { kind: "assign", node, reg }
  }

  function formatPaintEvent(ev: PaintEvent): string {
    return ev.kind === "clash" ? `${ev.node}!=${ev.reg}` : `${ev.node}=${ev.reg}`
  }

  const Color = Fx.define<{
    pick(regs: Reg[]): Reg
    paint(ev: PaintEvent, pt: number): void
  }>("Color")

  function colorGraph() {
    const regCost = { R1: 3, R2: 6, R3: 10 }
    const regs: Reg[] = ["R1", "R2", "R3"]
    const reg: RegMap = { a: "R1" }
    let budget = 100

    for (const node of graphNodes) {
      const pick = Color.pick(regs)
      const clash = neighbors(node).some((nb) => reg[nb] === pick)

      if (clash) {
        Color.paint(onClash(node, pick), budget)
        return 0
      }

      reg[node] = pick
      budget -= regCost[pick]

      Color.paint(onAssign(node, pick), budget)
    }

    return budget
  }

  const startValue = config.programId === "odds" ? 24 : 100

  const setupRuns = Fx.shared(0)
  const forks = Fx.shared(0)
  const expansions = Fx.shared(0)
  const clippedCount = Fx.shared(0)
  const cleanupRuns = Fx.shared(0)
  const nextTraceId = Fx.shared(0)
  const scopeSeq = Fx.shared(0)
  const monteSampling = Fx.shared(false)
  const scopeFrames: SharedCell<Array<ScopeFrame>> = Fx.shared<Array<ScopeFrame>>([])
  const rng = Fx.shared({ state: (config.seed >>> 0) || 1 })
  const activePoints: SharedCell<ReadonlyArray<number>> = Fx.shared<ReadonlyArray<number>>([startValue])
  const activeLog: SharedCell<ReadonlyArray<string>> = Fx.shared<ReadonlyArray<string>>([])
  const activeRolls: SharedCell<ReadonlyArray<number>> = Fx.shared<ReadonlyArray<number>>([])
  const stepChoices: ReadonlyArray<number> = config.stepChoices ?? []
  const stepCursor = Fx.shared(0)
  const pendingStep: SharedCell<GuestPendingStep | null> = Fx.shared<GuestPendingStep | null>(null)

  function copyNumbers(source: ReadonlyArray<number>, extra: number | null): Array<number> {
    const out: Array<number> = []
    for (const item of source) out.push(item)
    if (extra !== null) out.push(extra)
    return out
  }

  function copyStrings(source: ReadonlyArray<string>, extra: string | null): Array<string> {
    const out: Array<string> = []
    for (const item of source) out.push(item)
    if (extra !== null) out.push(extra)
    return out
  }

  function nextRandom(): number {
    rng.value.state = (rng.value.state + 0x6d2b79f5) >>> 0
    let t = rng.value.state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  function pickRandom<T>(options: ReadonlyArray<T>): T {
    const idx = Math.floor(nextRandom() * options.length)
    return options[idx] ?? options[0]!
  }

  function isBranchOutcome(value: number | BranchOutcome): value is BranchOutcome {
    return typeof value !== "number"
  }

  function toTrace(value: number | BranchOutcome): GuestPatchTrace {
    const id = nextTraceId.value
    nextTraceId.value += 1
    if (isBranchOutcome(value)) {
      const out: GuestPatchTrace = {
        id,
        status: value.status,
        balance: value.balance,
        log: copyStrings(value.log, null),
        points: copyNumbers(value.points, null),
        setupRuns: setupRuns.value,
        clipAt: value.clipAt,
      }
      return value.rolls !== undefined ? { ...out, rolls: copyNumbers(value.rolls, null) } : out
    }
    const base: GuestPatchTrace = {
      id,
      status: "settled",
      balance: value,
      log: copyStrings(activeLog.value, null),
      points: copyNumbers(activePoints.value, null),
      setupRuns: setupRuns.value,
      clipAt: null,
    }
    return config.programId === "odds" ? { ...base, rolls: copyNumbers(activeRolls.value, null) } : base
  }

  function capReturn(balance: number): BranchOutcome {
    const out: BranchOutcome = {
      status: "settled",
      balance,
      log: copyStrings(activeLog.value, null),
      points: copyNumbers(activePoints.value, null),
      clipAt: null,
    }
    return config.programId === "odds" ? { ...out, rolls: copyNumbers(activeRolls.value, null) } : out
  }

  function capObserve(
    limit: number,
    ev: string,
    metric: number,
    k: Continuation<void, BranchOutcome>,
  ): BranchOutcome {
    const nextPoints = copyNumbers(activePoints.value, metric)
    const nextLog = copyStrings(activeLog.value, ev)
    if (metric < limit) {
      clippedCount.value += 1
      k.abort("budget_cap")
      const clipped: BranchOutcome = {
        status: "clipped",
        balance: metric,
        log: nextLog,
        points: nextPoints,
        clipAt: nextLog.length,
      }
      return config.programId === "odds" ? { ...clipped, rolls: copyNumbers(activeRolls.value, null) } : clipped
    }
    const prevPoints = activePoints.value
    const prevLog = activeLog.value
    activePoints.value = nextPoints
    activeLog.value = nextLog
    const settled = k.resume(undefined)
    activePoints.value = prevPoints
    activeLog.value = prevLog
    return settled
  }

  function primaryObserve(
    ev: string,
    metric: number,
    k: Continuation<void, Array<GuestPatchTrace>>,
  ): Array<GuestPatchTrace> {
    const prevPoints = activePoints.value
    const prevLog = activeLog.value
    activePoints.value = copyNumbers(prevPoints, metric)
    activeLog.value = copyStrings(prevLog, ev)
    const out = k.resume(undefined)
    activePoints.value = prevPoints
    activeLog.value = prevLog
    return out
  }

  function branchFork<T>(
    options: ReadonlyArray<T>,
    k: Continuation<T, Array<GuestPatchTrace>>,
    recordRoll: boolean,
  ): Array<GuestPatchTrace> {
    if (options.length > 1) {
      forks.value += 1
    }
    const savedPoints = activePoints.value
    const savedLog = activeLog.value
    const savedRolls = activeRolls.value
    const out: Array<GuestPatchTrace> = []
    for (const option of options) {
      activePoints.value = savedPoints
      activeLog.value = savedLog
      activeRolls.value = recordRoll ? copyNumbers(savedRolls, Number(option)) : savedRolls
      expansions.value += 1
      for (const trace of k.resume(option)) out.push(trace)
    }
    activePoints.value = savedPoints
    activeLog.value = savedLog
    activeRolls.value = savedRolls
    return out
  }

  function observePaint(
    ev: PaintEvent,
    metric: number,
    k: Continuation<void, Array<GuestPatchTrace>>,
  ): Array<GuestPatchTrace> {
    return primaryObserve(formatPaintEvent(ev), metric, k)
  }

  function save(): Observations {
    return { points: activePoints.value, log: activeLog.value, rolls: activeRolls.value }
  }

  function restore(state: Observations, choice: Choice): void {
    activePoints.value = state.points
    activeLog.value = state.log
    activeRolls.value = typeof choice === "number" ? copyNumbers(state.rolls, choice) : state.rolls
  }

  const frontier = Fx.shared<Array<Candidate>>([])
  const insertionOrder = Fx.shared(0)

  function precedes(a: Candidate, b: Candidate): boolean {
    if (a.f !== b.f) return a.f < b.f
    if (a.state.log.length !== b.state.log.length) return a.state.log.length > b.state.log.length
    return a.order < b.order
  }

  function pushCandidate(candidate: Omit<Candidate, "order">): void {
    const entry = { ...candidate, order: insertionOrder.value++ }
    const heap = frontier.value
    let i = heap.length
    heap.push(entry)
    while (i > 0) {
      const parent = Math.floor((i - 1) / 2)
      if (!precedes(entry, heap[parent]!)) break
      heap[i] = heap[parent]!
      i = parent
    }
    heap[i] = entry
  }

  function popMin(): Candidate {
    const heap = frontier.value
    const first = heap[0]!
    const last = heap.pop()!
    if (heap.length === 0) return first
    let i = 0
    while (i * 2 + 1 < heap.length) {
      let child = i * 2 + 1
      if (child + 1 < heap.length && precedes(heap[child + 1]!, heap[child]!)) child += 1
      if (!precedes(heap[child]!, last)) break
      heap[i] = heap[child]!
      i = child
    }
    heap[i] = last
    return first
  }

  const regCost = { R1: 3, R2: 6, R3: 10 }

  function manhattan(cell: string, goal: string): number {
    return Math.abs(goal.charCodeAt(0) - cell.charCodeAt(0)) + Math.abs(Number(goal[1]) - Number(cell[1]))
  }

  function spent(): number {
    const points = activePoints.value
    return 100 - points[points.length - 1]!
  }

  function remainingNodes(): number {
    return graphNodes.length - activeLog.value.length - 1
  }

  function priority(choice: Choice, count: number): number {
    if (typeof choice === "object") {
      const g = spent() + choice.cost
      const h = manhattan(choice.to, "D4") * 5
      return g + h
    }
    if (typeof choice === "number") return count - choice
    if (choice === "A" || choice === "B") {
      const op = nextTxOp(choice)
      const penalty = op === "read" ? 0 : op === "check" ? 1 : 2
      return penalty - activeLog.value.length * 3
    }
    const g = spent() + regCost[choice]
    const h = remainingNodes() * 3
    return g + h
  }

  function enqueue<T extends Choice>(
    choices: ReadonlyArray<T>,
    k: Continuation<T, Array<GuestPatchTrace>>,
  ): Array<GuestPatchTrace> {
    if (choices.length > 1) forks.value += 1
    const state = save()
    for (const choice of choices) {
      const f = priority(choice, choices.length)
      pushCandidate({ f, k, choice, state })
    }
    return []
  }

  function aStarLayer(): HandlerLayer<any, Array<GuestPatchTrace>> {
    const finish = (result: number | BranchOutcome): Array<GuestPatchTrace> => [toTrace(result)]
    if (config.programId === "maze") {
      return Fx.handler(Nav, { return: finish, pick: enqueue, step: primaryObserve })
    }
    if (config.programId === "race") {
      return Fx.handler(Sched, { return: finish, next: enqueue, trace: primaryObserve })
    }
    if (config.programId === "color") {
      return Fx.handler(Color, {
        return: finish,
        pick: enqueue,
        paint: observePaint,
      })
    }
    return Fx.handler(Dice, {
      return: finish,
      d20: (k) => enqueue(d20Sides, k),
      d6: (k) => enqueue(d6Sides, k),
      log: primaryObserve,
    })
  }

  function isGoal(trace: GuestPatchTrace): boolean {
    if (config.programId === "race") return trace.balance < 0
    return trace.status === "settled" && trace.balance > 0
  }

  function search(traces: Array<GuestPatchTrace>): void {
    while (frontier.value.length > 0) {
      const { k, choice, state } = popMin()
      restore(state, choice)
      expansions.value += 1
      const [trace] = k.resume(choice)
      if (trace === undefined) continue
      traces.push(trace)
      if (isGoal(trace)) break
    }
    for (const { k } of frontier.value) {
      if (k.used === 0 && !k.aborted) k.abort("goal_found")
    }
  }

  function monteFork<T>(
    samples: number,
    options: ReadonlyArray<T>,
    k: Continuation<T, Array<GuestPatchTrace>>,
    recordRoll: boolean,
  ): Array<GuestPatchTrace> {
    const savedPoints = activePoints.value
    const savedLog = activeLog.value
    const savedRolls = activeRolls.value
    if (!monteSampling.value) {
      monteSampling.value = true
      const out: Array<GuestPatchTrace> = []
      for (let sample = 0; sample < samples; sample++) {
        forks.value += 1
        activePoints.value = savedPoints
        activeLog.value = savedLog
        const choice = pickRandom(options)
        activeRolls.value = recordRoll ? copyNumbers(savedRolls, Number(choice)) : savedRolls
        expansions.value += 1
        for (const trace of k.resume(choice)) out.push(trace)
      }
      monteSampling.value = false
      activePoints.value = savedPoints
      activeLog.value = savedLog
      activeRolls.value = savedRolls
      return out
    }
    const choice = pickRandom(options)
    activeRolls.value = recordRoll ? copyNumbers(savedRolls, Number(choice)) : savedRolls
    expansions.value += 1
    const out = k.resume(choice)
    activePoints.value = savedPoints
    activeLog.value = savedLog
    activeRolls.value = savedRolls
    return out
  }

  function nextTxOp(tx: string): string {
    const prefix = `${tx}:`
    let done = 0
    for (const entry of activeLog.value) {
      if (entry.startsWith(prefix)) done += 1
    }
    if (done === 0) return "read"
    if (done === 1) return "check"
    return "write"
  }

  function buildPendingStep<T>(
    options: ReadonlyArray<T>,
    stepIndex: number,
    totalChosen: number,
  ): GuestPendingStep {
    if (config.programId === "maze") {
      const log = activeLog.value
      const at = log.length === 0 ? "A1" : (log[log.length - 1] ?? "A1")
      const exits = options as unknown as ReadonlyArray<Exit>
      const choices: Array<{
        readonly index: number
        readonly label: string
        readonly detail: string
        readonly tone: "cyan" | "amber" | "emerald" | "rose" | "violet"
      }> = []
      for (let i = 0; i < exits.length; i += 1) {
        const ex = exits[i]!
        const tone = ex.cost >= 30 ? "rose" : ex.cost >= 20 ? "amber" : "cyan"
        choices.push({ index: i, label: ex.to, detail: `-${ex.cost}⚡`, tone })
      }
      return {
        prompt: `AT ${at} · PICK CORRIDOR`,
        effectCall: "Nav.pick(exits)",
        stepIndex,
        totalChosen,
        focusTarget: at,
        choices,
      }
    }

    if (config.programId === "race") {
      const ready = options as unknown as ReadonlyArray<TxId>
      const slot = activeLog.value.length + 1
      const choices: Array<{
        readonly index: number
        readonly label: string
        readonly detail: string
        readonly tone: "cyan" | "amber" | "emerald" | "rose" | "violet"
      }> = []
      for (let i = 0; i < ready.length; i += 1) {
        const tx = ready[i]!
        choices.push({
          index: i,
          label: `TX ${tx}`,
          detail: nextTxOp(tx),
          tone: tx === "A" ? "cyan" : "amber",
        })
      }
      return {
        prompt: `T${slot} · SCHEDULE NEXT TX`,
        effectCall: "Sched.next(ready)",
        stepIndex,
        totalChosen,
        focusTarget: `T${slot}`,
        choices,
      }
    }

    if (config.programId === "color") {
      const node = graphNodes[activeLog.value.length] ?? "b"
      return {
        prompt: `NODE ${node.toUpperCase()} · PICK REGISTER`,
        effectCall: "Color.pick(regs)",
        stepIndex,
        totalChosen,
        focusTarget: node,
        choices: [
          { index: 0, label: "R1", detail: "-3pt", tone: "cyan" },
          { index: 1, label: "R2", detail: "-6pt", tone: "amber" },
          { index: 2, label: "R3", detail: "-10pt", tone: "violet" },
        ],
      }
    }

    if (options.length === 20) {
      return {
        prompt: "ATTACK ROLL · Dice.d20()",
        effectCall: "Dice.d20()",
        stepIndex,
        totalChosen,
        focusTarget: "d20",
        choices: [
          { index: 0, label: "NAT 1", detail: "fumble", tone: "rose" },
          { index: 7, label: "8", detail: "miss", tone: "amber" },
          { index: 14, label: "15", detail: "hit", tone: "cyan" },
          { index: 19, label: "NAT 20", detail: "crit!", tone: "emerald" },
          { index: -1, label: "RAND", detail: "d20", tone: "violet" },
        ],
      }
    }

    const isBonus = activeRolls.value.length >= 2
    return {
      prompt: isBonus ? "CRIT BONUS · Dice.d6()" : "DAMAGE ROLL · Dice.d6()",
      effectCall: "Dice.d6()",
      stepIndex,
      totalChosen,
      focusTarget: isBonus ? "d6-2" : "d6-1",
      choices: [
        { index: 0, label: "1", detail: "+1 dmg", tone: "amber" },
        { index: 2, label: "3", detail: "+3 dmg", tone: "cyan" },
        { index: 5, label: "6", detail: "+6 max", tone: "emerald" },
        { index: -1, label: "RAND", detail: "d6", tone: "violet" },
      ],
    }
  }

  function stepFork<T>(
    options: ReadonlyArray<T>,
    k: Continuation<T, Array<GuestPatchTrace>>,
    recordRoll: boolean,
  ): Array<GuestPatchTrace> {
    const savedPoints = activePoints.value
    const savedLog = activeLog.value
    const savedRolls = activeRolls.value
    const idx = stepCursor.value

    if (idx < stepChoices.length) {
      stepCursor.value = idx + 1
      const chosenIdx = stepChoices[idx] ?? 0
      const choice = chosenIdx === -1 ? pickRandom(options) : (options[chosenIdx] ?? options[0]!)
      activeRolls.value = recordRoll ? copyNumbers(savedRolls, Number(choice)) : savedRolls
      expansions.value += 1
      const out = k.resume(choice)
      activePoints.value = savedPoints
      activeLog.value = savedLog
      activeRolls.value = savedRolls
      return out
    }

    pendingStep.value = buildPendingStep(options, idx, stepChoices.length)
    k.abort("await_choice")
    const id = nextTraceId.value
    nextTraceId.value += 1
    const pts = copyNumbers(savedPoints, null)
    const bal = pts.length > 0 ? pts[pts.length - 1]! : startValue
    const paused: GuestPatchTrace = {
      id,
      status: "paused",
      balance: bal,
      log: copyStrings(savedLog, null),
      points: pts,
      setupRuns: setupRuns.value,
      clipAt: null,
    }
    const trace = config.programId === "odds" ? { ...paused, rolls: copyNumbers(savedRolls, null) } : paused
    activePoints.value = savedPoints
    activeLog.value = savedLog
    activeRolls.value = savedRolls
    return [trace]
  }

  function singleFork<T>(
    options: ReadonlyArray<T>,
    k: Continuation<T, Array<GuestPatchTrace>>,
    recordRoll: boolean,
  ): Array<GuestPatchTrace> {
    if (config.singleBias === "step") {
      return stepFork(options, k, recordRoll)
    }
    const savedPoints = activePoints.value
    const savedLog = activeLog.value
    const savedRolls = activeRolls.value
    const choice =
      config.singleBias === "random"
        ? pickRandom(options)
        : config.singleBias === "high"
          ? options[options.length - 1]!
          : options[0]!
    activeRolls.value = recordRoll ? copyNumbers(savedRolls, Number(choice)) : savedRolls
    expansions.value += 1
    const out = k.resume(choice)
    activePoints.value = savedPoints
    activeLog.value = savedLog
    activeRolls.value = savedRolls
    return out
  }

  function pickChoice<T>(
    options: ReadonlyArray<T>,
    k: Continuation<T, Array<GuestPatchTrace>>,
    recordRoll = false,
  ): Array<GuestPatchTrace> {
    if (config.handler === "branchAll") return branchFork(options, k, recordRoll)
    if (config.handler === "monteCarlo") return monteFork(config.samples, options, k, recordRoll)
    return singleFork(options, k, recordRoll)
  }

  function recordScopeFrame(ev: string, metric: number): void {
    const seq = scopeSeq.value
    scopeSeq.value += 1
    scopeFrames.value.push({
      seq,
      depth: activeLog.value.length + 1,
      event: ev,
      metric,
    })
  }

  function forwardScopeStep(forward: () => void, k: Continuation<void, number>): number {
    let passed = false
    try {
      forward()
      passed = true
    } finally {
      if (!passed) {
        k.abort("budget_cap")
      }
    }
    return k.resume(undefined)
  }

  function traceScopeLayer(): HandlerLayer<any, any> {
    if (config.programId === "maze") {
      return Fx.handler(Nav, {
        return: (result: number) => result,
        step: (ev, metric, k) => {
          recordScopeFrame(ev, metric)
          return forwardScopeStep(() => Nav.step(ev, metric), k)
        },
      })
    }
    if (config.programId === "race") {
      return Fx.handler(Sched, {
        return: (result: number) => result,
        trace: (ev, metric, k) => {
          recordScopeFrame(ev, metric)
          return forwardScopeStep(() => Sched.trace(ev, metric), k)
        },
      })
    }
    if (config.programId === "color") {
      return Fx.handler(Color, {
        return: (result: number) => result,
        paint: (ev, metric, k) => {
          recordScopeFrame(formatPaintEvent(ev), metric)
          return forwardScopeStep(() => Color.paint(ev, metric), k)
        },
      })
    }
    return Fx.handler(Dice, {
      return: (result: number) => result,
      log: (ev, metric, k) => {
        recordScopeFrame(ev, metric)
        return forwardScopeStep(() => Dice.log(ev, metric), k)
      },
    })
  }

  function budgetCapLayer(limit: number): HandlerLayer<any, any> {
    if (config.programId === "maze") {
      return Fx.handler(Nav, {
        return: capReturn,
        step: (ev, metric, k) => capObserve(limit, ev, metric, k),
      })
    }
    if (config.programId === "race") {
      return Fx.handler(Sched, {
        return: capReturn,
        trace: (ev, metric, k) => capObserve(limit, ev, metric, k),
      })
    }
    if (config.programId === "color") {
      return Fx.handler(Color, {
        return: capReturn,
        paint: (ev, metric, k) => capObserve(limit, formatPaintEvent(ev), metric, k),
      })
    }
    return Fx.handler(Dice, {
      return: capReturn,
      log: (ev, metric, k) => capObserve(limit, ev, metric, k),
    })
  }

  function primaryLayer(): HandlerLayer<any, Array<GuestPatchTrace>> {
    if (config.programId === "maze") {
      return Fx.collector(Nav, {
        return: (result: number | BranchOutcome): Array<GuestPatchTrace> => [toTrace(result)],
        pick: (exits, k) => pickChoice(exits, k),
        step: primaryObserve,
      })
    }
    if (config.programId === "race") {
      return Fx.collector(Sched, {
        return: (result: number | BranchOutcome): Array<GuestPatchTrace> => [toTrace(result)],
        next: (runnable, k) => pickChoice(runnable, k),
        trace: primaryObserve,
      })
    }
    if (config.programId === "color") {
      return Fx.collector(Color, {
        return: (result: number | BranchOutcome): Array<GuestPatchTrace> => [toTrace(result)],
        pick: (regs, k) => pickChoice(regs, k),
        paint: observePaint,
      })
    }
    return Fx.collector(Dice, {
      return: (result: number | BranchOutcome): Array<GuestPatchTrace> => [toTrace(result)],
      d20: (k) => pickChoice(d20Sides, k, true),
      d6: (k) => pickChoice(d6Sides, k, true),
      log: primaryObserve,
    })
  }

  function runProgram(): number {
    setupRuns.value += 1
    try {
      if (config.programId === "maze") return findExit()
      if (config.programId === "race") return withdrawTwice()
      if (config.programId === "color") return colorGraph()
      return dragonStrike()
    } finally {
      cleanupRuns.value += 1
    }
  }

  const useAStar = config.handler === "branchAll" && config.branchMode === "astar"
  const base = Fx.use(useAStar ? aStarLayer() : primaryLayer())
  const withCap = config.middleware === "budgetCap" ? base.use(budgetCapLayer(config.budgetLimit)) : base
  const pipeline = config.traceScope !== false ? withCap.use(traceScopeLayer()) : withCap
  const traces: Array<GuestPatchTrace> = pipeline.run(runProgram)
  if (useAStar) search(traces)

  let settledCount = 0
  for (const trace of traces) {
    if (trace.status === "settled") settledCount += 1
  }

  return {
    programId: config.programId,
    handler: config.handler,
    middleware: config.middleware,
    setupRuns: setupRuns.value,
    forks: forks.value,
    expansions: expansions.value,
    clippedCount: clippedCount.value,
    settledCount,
    cleanupRuns: cleanupRuns.value,
    traces,
    scopeFrames: scopeFrames.value,
    pendingStep: pendingStep.value,
  }
}

export interface GuestEntries {
  readonly runPatch: typeof runPatch
}
