import { prLineIn } from "./helpers.ts"
import type { Call, Recorder, TraceEvent, TraceKind, World } from "./types.ts"

/** A trace never grows past this many steps, so a PR that loops can't flood the report. */
export const MAX_EVENTS = 160

/**
 * Records one branch: requests, responses (recorded when observed or settled before the lane's next step), state
 * updates, watched guard reads, and faults caught by the world.
 */
export function makeRecorder(world: World, prLines: number, lineOffset: number): Recorder {
  const snapshot = world.snapshot
  const trace: Array<TraceEvent> = []
  const calls: Array<Call> = []
  const answers: Record<number, { readonly label: string; readonly detail: string }> = {}
  let cappedAt = false

  function push(
    lane: number,
    kind: TraceKind,
    label: string,
    detail: string,
    line: number | null,
    call: number | null,
  ) {
    if (trace.length >= MAX_EVENTS) {
      cappedAt = true
      return
    }
    trace.push({ tick: trace.length + 1, lane, kind, label, detail, line, call, snapshot: snapshot() })
  }

  function close(call: Call) {
    call.open = false
    if (call.onClose !== undefined) call.onClose()
    world.settled(call.lane)
    const answer = answers[call.id]!
    push(call.lane, "response", answer.label, answer.detail, call.line, call.id)
  }

  function flushSettled(lane: number) {
    for (const call of calls) {
      if (call.lane === lane && call.open && call.settled) close(call)
    }
  }

  return {
    trace,
    capped: () => cappedAt,
    consume(lane, id) {
      flushSettled(lane)
      const call = calls[id - 1]
      if (call !== undefined && call.lane === lane && call.open) close(call)
    },
    flush: flushSettled,
    finish(lane) {
      for (const call of calls) {
        if (call.lane === lane && call.open && (call.settled || call.syncResolved)) close(call)
      }
    },
    flushAll() {
      for (const call of calls) {
        if (call.open && (call.settled || call.syncResolved)) close(call)
      }
    },
    settle(id) {
      const call = calls[id - 1]
      if (call !== undefined) call.settled = true
    },
    markSyncResolved(id) {
      const call = calls[id - 1]
      if (call !== undefined) call.syncResolved = true
    },
    emit(lane, kind, label, detail, line) {
      flushSettled(lane)
      push(lane, kind, label, detail, line, null)
    },
    fault(lane, label, detail, line) {
      push(lane, "fault", label, detail, line, null)
    },
    request(lane, line, label, detail, response, onClose) {
      flushSettled(lane)
      const id = calls.length + 1
      calls.push(
        onClose !== undefined
          ? { id, lane, label, detail, line, open: true, settled: false, syncResolved: false, onClose }
          : { id, lane, label, detail, line, open: true, settled: false, syncResolved: false },
      )
      answers[id] = response
      push(lane, "request", label, detail, line, id)
      return id
    },
    read(lane, label, detail) {
      flushSettled(lane)
      push(lane, "guard", label, detail, prLineIn(new Error("forkrace:read").stack, prLines, lineOffset), null)
    },
  }
}
