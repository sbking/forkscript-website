/**
 * forkrace's race engine driver: runs inside the ForkScript VM, assembled first in `race.guest.bundle.ts` so every
 * line number in this file matches `raceEngineSource` 1:1 (including `EngineDialog` excerpts).
 *
 * The supporting worlds, recorder, and promise instrumentation hooks live in focused modules under `src/guest/engine/`.
 */
import type { FxGlobal, PromiseExplorationReport } from "@forkscript-website/forkscript-runtime"

import { field, prLineIn, str } from "./engine/helpers.ts"
import type {
  __forkraceAt,
  __forkraceAwait,
  __forkraceForAwait,
  __forkraceSetHookKey,
} from "./engine/hooks.ts"
import { makeRecorder, MAX_EVENTS } from "./engine/recorder.ts"
import type { BranchRecord, Entry, RaceGuestRequest, Snapshot, TraceEvent, Verdict } from "./engine/types.ts"
import { worldOf } from "./engine/worlds/index.ts"

type RaceFxGlobal = Omit<FxGlobal, "explorePromisesReport"> & {
  explorePromisesReport<T>(
    run: () => T | Promise<T>,
    options?: { readonly maxBranches?: number },
  ): PromiseExplorationReport<T>
}

declare const Fx: RaceFxGlobal

/**
 * Starts one lane: one call of the PR, awaited inside this branch, so a rejection in any interleaving is caught in
 * the very schedule tree the wall reports, and a call that returns is counted in the same continuation, at no extra
 * job.
 */
export function startLane(
  entry: Entry,
  ctx: object,
  arg: string | number,
  done: () => void,
  failed: (reason: unknown) => void,
): void {
  const run = async () => {
    try {
      await entry(ctx, arg)
      done()
    } catch (error) {
      failed(error)
    }
  }
  run()
}

/** The verdict of a branch where a lane never returned: it is still awaiting a promise nothing will settle. */
const suspendedVerdict: Verdict = {
  verdict: "incident",
  verdictLabel: "LANE SUSPENDED",
  summary: "A lane remained suspended on a promise that never settled.",
}

/** Explores every interleaving of two concurrent calls of the PR, and groups the final pages into cameras. */
export function runRace(modelFactory: () => Entry, request: RaceGuestRequest) {
  const prLines = request.source.split("\n").length
  const report = Fx.explorePromisesReport((): BranchRecord => {
    // The PR's module runs here, inside the exploration: its top-level `let`s are per branch.
    const entry = modelFactory()
    const world = worldOf(request.scenario)
    const rec = makeRecorder(world, prLines, request.lineOffset)
    const contexts = world.contexts(rec)
    let failure: { readonly reason: unknown } | null = null
    let completed = 0
    const done = (lane: number) => {
      rec.finish(lane)
      completed += 1
    }
    const failed = (reason: unknown) => {
      if (failure === null) failure = { reason }
    }
    for (let lane = 0; lane < world.lanes.length; lane++) {
      startLane(entry, contexts[lane]!, world.lanes[lane]!.arg, () => done(lane), failed)
    }
    let finalized = false
    const finalize = () => {
      if (!finalized) {
        finalized = true
        rec.flushAll()
      }
    }
    return {
      get trace() {
        finalize()
        return rec.trace
      },
      get snapshot() {
        finalize()
        return world.snapshot()
      },
      get verdict() {
        finalize()
        return world.verdict()
      },
      get capped() {
        finalize()
        return rec.capped()
      },
      get failure() {
        return failure
      },
      get completed() {
        return completed
      },
    }
  }, { maxBranches: request.maxBranches })

  const initialWorld = worldOf(request.scenario)
  const initial = initialWorld.snapshot()

  interface Schedule {
    readonly schedule: ReadonlyArray<number>
    readonly trace: ReadonlyArray<TraceEvent>
    readonly traceCapped: boolean
    readonly summary: string
  }
  interface Group {
    readonly key: string
    readonly snapshot: Snapshot
    readonly verdict: Verdict
    readonly first: number
    readonly schedules: Array<Schedule>
  }
  const groups: Array<Group> = []
  const byKey: Record<string, Group> = Object.create(null) as Record<string, Group>
  const seen: Record<string, boolean> = Object.create(null) as Record<string, boolean>
  let clean = 0
  let incidents = 0
  let capped = false
  let explored = 0
  for (let index = 0; index < report.outcomes.length; index++) {
    const outcome = report.outcomes[index]!
    const branch = outcome.value
    const failure = branch.failure
    if (failure !== null) {
      const name = field(failure.reason, "name")
      const message = field(failure.reason, "message")
      const headers =
        typeof message === "string" && message !== ""
          ? [(typeof name === "string" && name !== "" ? name + ": " : "") + message, "Error: " + message, message]
          : []
      const line = prLineIn(field(failure.reason, "stack"), prLines, request.lineOffset, headers)
      if (line === null) throw failure.reason
      return {
        failure: {
          message: (typeof name === "string" && name !== "" ? name : "Error") + ": " + str(message, String(failure.reason)),
          line,
        },
      }
    }
    const snapshot = branch.snapshot
    const suspended = branch.completed < initialWorld.lanes.length
    const verdict = suspended ? suspendedVerdict : branch.verdict
    const trace = branch.trace.slice()
    const traceCapped = branch.capped
    if (traceCapped) {
      trace.push({
        tick: trace.length + 1,
        lane: 0,
        kind: "cap",
        label: "Final state (trace capped)",
        detail: "The trace stopped recording after " + MAX_EVENTS + " steps; this is the page the schedule ended on.",
        line: null,
        call: null,
        snapshot,
      })
    }
    const signature =
      JSON.stringify(trace) +
      (traceCapped ? "|" + JSON.stringify(outcome.schedule) : "") +
      (suspended ? "|suspended" : "")
    if (seen[signature] === true) continue
    seen[signature] = true
    explored += 1
    if (traceCapped) capped = true
    if (verdict.verdict === "clean") clean += 1
    else incidents += 1
    const visibleKey =
      snapshot._tag === "checkout"
        ? JSON.stringify({
            _tag: snapshot._tag,
            chargesHead: snapshot.charges.slice(0, 4),
            chargeCount: snapshot.charges.length,
            charged: snapshot.charged,
            orderConfirmed: snapshot.orderConfirmed,
            busy: !snapshot.orderConfirmed && snapshot.busy > 0,
            invalid: snapshot.invalid > 0,
          })
        : snapshot._tag === "search"
          ? JSON.stringify({
              _tag: snapshot._tag,
              input: snapshot.input,
              resultsFor: snapshot.resultsFor,
              items: snapshot.items,
              loading: snapshot.loading > 0,
            })
          : snapshot._tag === "cart"
            ? JSON.stringify({
                _tag: snapshot._tag,
                qty: snapshot.qty,
                serverQty: snapshot.serverQty,
                patched: snapshot.patched,
                expected: snapshot.expected,
                price: snapshot.price,
                syncing: snapshot.syncing > 0,
              })
            : JSON.stringify({
                _tag: snapshot._tag,
                session: snapshot.session,
                accessToken: snapshot.accessToken,
                accessValid: snapshot.accessValid,
                reusedToken: snapshot.reusedToken,
                refreshes: snapshot.refreshes,
                billing: snapshot.billing,
                profile: snapshot.profile,
              })
    const key = visibleKey + "|" + verdict.verdict + "|" + verdict.verdictLabel + (suspended ? "|suspended" : "")
    let group = byKey[key]
    if (group === undefined) {
      group = { key, snapshot, verdict, first: index, schedules: [] }
      byKey[key] = group
      groups.push(group)
    }
    group.schedules.push({ schedule: outcome.schedule.slice(), trace, traceCapped, summary: verdict.summary })
  }
  groups.sort((a, b) => {
    if (a.verdict.verdict !== b.verdict.verdict) return a.verdict.verdict === "clean" ? -1 : 1
    if (a.schedules.length !== b.schedules.length) return b.schedules.length - a.schedules.length
    return a.first - b.first
  })
  const cameras = groups.map((group, index) => ({
    id: "CAM " + (index < 9 ? "0" : "") + (index + 1),
    verdict: group.verdict.verdict,
    verdictLabel: group.verdict.verdictLabel,
    summary: group.verdict.summary,
    snapshot: group.snapshot,
    schedules: group.schedules,
  }))
  return {
    scenario: request.scenario,
    explored,
    branches: report.exploredBranches,
    truncated: report.truncated,
    maxBranches: report.maxBranches,
    clean,
    incidents,
    capped,
    lanes: initialWorld.lanes.map((lane) => ({ label: lane.label, arg: String(lane.arg) })),
    initial,
    cameras,
  }
}

/** The entry functions, by the names the program `RaceEngine` builds calls them. */
export interface GuestEntries {
  readonly runRace: typeof runRace
  readonly __forkraceAwait: typeof __forkraceAwait
  readonly __forkraceAt: typeof __forkraceAt
  readonly __forkraceForAwait: typeof __forkraceForAwait
  readonly __forkraceSetHookKey: typeof __forkraceSetHookKey
}
