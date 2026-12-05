/**
 * The ForkDeck VM in this thread, over `@forkscript-website/forkscript-runtime`: the server render, the tests, the browser's
 * fallback and the Web Worker all run this one implementation.
 *
 * - `initial` runs the guest once (`solveProgram`): the puzzle's first decision and a solve from it, in a run that
 *   ends with the call. The server renders the table and its proof from it.
 * - A session is one run of the driver program (`driverProgram`) holding the turn's paused continuations by node id.
 *   The host keeps the timeline beside it; every operation that reads host state, exchanges with the driver and
 *   commits the reply does so inside one `GuestSession.transaction`, so two steps never allocate the same node id.
 */
import {
  type GuestSession,
  type GuestSessionEndedError,
  Host,
  makeGuestRuntime,
  makeGuestSession,
  type VmError,
} from "@forkscript-website/forkscript-runtime"
import { Duration, Effect, Exit, Option, Schema, Scope } from "effect"

import { puzzleOf, type PuzzleId, specOf } from "../domain/Puzzles.ts"
import {
  DeckVmError,
  GuestReport,
  type InitialState,
  NodeId,
  type Objective,
  type OpenedSession,
  type PuzzleSpec,
  SessionId,
  type SolveMode,
  type SolveReport,
  type TurnNode,
  TurnView,
} from "../domain/Turn.ts"
import { driverProgram, solveProgram } from "../guest/deck.guest.bundle.ts"
import type { GuestCommand } from "../guest/deck.guest.ts"
import type { DeckVmApi } from "./DeckVm.ts"

/** The most decision states one solve may expand before it reports a truncated answer. */
export const MaxStates = 25_000

/** How long and how much one guest run may take. */
interface Budget {
  readonly timeout: Duration.Input
  readonly maxOutputBytes: number
}

/** A one-shot solve: the server render waits on it, so seconds, not minutes. */
const SolveBudget: Budget = { timeout: Duration.seconds(20), maxOutputBytes: 4 * 1024 * 1024 }
/** A live session the page plays: long, since a player may leave a tab open. */
const SessionBudget: Budget = { timeout: Duration.minutes(30), maxOutputBytes: 4 * 1024 * 1024 }

// ---------------------------------------------------------------------------------------------------------------
// Guest replies
// ---------------------------------------------------------------------------------------------------------------

const ViewReply = Schema.Struct({ view: TurnView })
const SolvedPuzzle = Schema.Struct({ root: TurnView, report: GuestReport })
const ErrorReply = Schema.Struct({ error: Schema.String })
const isErrorReply = Schema.is(ErrorReply)

const decodeReply = <S extends Schema.Decoder<unknown>>(schema: S, reply: unknown) =>
  isErrorReply(reply)
    ? Effect.fail(new DeckVmError({ message: reply.error }))
    : Schema.decodeUnknownEffect(schema)(reply).pipe(
        Effect.mapError(
          (error) => new DeckVmError({ message: `The solver answered outside its protocol: ${error.message}` })
        )
      )

const vmFailure = (error: VmError | GuestSessionEndedError): DeckVmError => new DeckVmError({ message: error.message })

/** A guest report with the host's wall-clock time added. */
export const timedReport = (report: GuestReport, elapsed: Duration.Duration): SolveReport => {
  const durationMs = Math.round(Duration.toMillis(elapsed) * 10) / 10
  return report.mode === "optimal"
    ? { ...report, stats: { ...report.stats, durationMs } }
    : { ...report, stats: { ...report.stats, durationMs } }
}

/** The cards a step drew: those in the child's hand that weren't in its parent's. */
const drawnBetween = (parent: TurnView, child: TurnView) =>
  child.hand.filter((card) => !parent.hand.some((held) => held.uid === card.uid)).map((card) => card.card)

const specFor = (puzzleId: PuzzleId): PuzzleSpec => specOf(puzzleOf(puzzleId))

// ---------------------------------------------------------------------------------------------------------------
// The inline VM
// ---------------------------------------------------------------------------------------------------------------

/** A registered session: its driver, the timeline the host committed, and the Scope that owns it. */
interface InlineSession {
  readonly session: GuestSession<GuestCommand>
  readonly nodes: Map<NodeId, TurnNode>
  readonly edges: Map<string, NodeId>
  readonly scope: Scope.Closeable
}

/**
 * The ForkDeck VM in this thread, for the Layer's Scope: sessions are child scopes of it, and closing it closes them.
 */
export const makeInlineDeckVm: Effect.Effect<DeckVmApi, never, Scope.Scope> = Effect.gen(function* () {
  const layerScope = yield* Effect.scope
  const sessions = new Map<SessionId, InlineSession>()
  const counter = { sessions: 0 }

  // One-shot runs have no host to answer `cancelled()`: interrupting the run aborts it inside the VM instead.
  const oneShot = makeGuestRuntime({
    timeout: SolveBudget.timeout,
    maxOutputBytes: SolveBudget.maxOutputBytes,
    globals: () => ({ cancelled: Host.fn(() => false) }),
  })

  const sessionOf = (sessionId: SessionId) =>
    Effect.suspend(() => Effect.fromOption(Option.fromNullishOr(sessions.get(sessionId)))).pipe(
      Effect.mapError(() => new DeckVmError({ message: `No session ${sessionId}` }))
    )

  const initial = Effect.fn("DeckVm.initial")(function* (puzzleId: PuzzleId, mode: SolveMode, objective: Objective) {
    const [elapsed, solved] = yield* oneShot
      .execute(solveProgram, { bindings: { puzzle: specFor(puzzleId), mode, objective, maxStates: MaxStates } })
      .pipe(
        Effect.mapError(vmFailure),
        Effect.flatMap((reply) => decodeReply(SolvedPuzzle, reply)),
        Effect.timed
      )
    return { puzzleId, root: solved.root, report: timedReport(solved.report, elapsed) } satisfies InitialState
  })

  const openSession = Effect.fn("DeckVm.openSession")(function* (puzzleId: PuzzleId) {
    // The session's Scope is provisional until it's registered: any failure or interruption before then closes it.
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const scope = yield* Scope.fork(layerScope)
        const session = yield* restore(
          makeGuestSession<GuestCommand>({
            program: driverProgram,
            bindings: { puzzle: specFor(puzzleId) },
            timeout: SessionBudget.timeout,
            maxOutputBytes: SessionBudget.maxOutputBytes,
            closeCommand: { op: "close" },
          }).pipe(Effect.mapError(vmFailure))
        ).pipe(
          Scope.provide(scope),
          Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : Scope.close(scope, exit)))
        )
        const greeting = yield* decodeReply(ViewReply, session.greeting).pipe(
          Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause)))
        )
        const root: TurnNode = {
          id: NodeId.make(0),
          parentId: null,
          choice: null,
          card: null,
          drew: [],
          view: greeting.view,
        }
        const sessionId = SessionId.make(`deck-${++counter.sessions}`)
        sessions.set(sessionId, { session, nodes: new Map([[root.id, root]]), edges: new Map(), scope })
        yield* Scope.addFinalizer(
          scope,
          Effect.sync(() => sessions.delete(sessionId))
        )
        return { sessionId, root } satisfies OpenedSession
      })
    )
  })

  const step = Effect.fn("DeckVm.step")(function* (sessionId: SessionId, from: NodeId, choice: string) {
    const entry = yield* sessionOf(sessionId)
    // Lookup, id allocation, the exchange and the commit hold the session's permit together.
    return yield* entry.session.transaction(({ exchange }) =>
      Effect.gen(function* () {
        const parent = entry.nodes.get(from)
        if (parent === undefined) return yield* new DeckVmError({ message: "Unknown timeline node" })
        const edge = `${from}:${choice}`
        const known = entry.edges.get(edge)
        if (known !== undefined) return entry.nodes.get(known)!
        const child = NodeId.make(entry.nodes.size)
        // Uninterruptible from the guest's write to the host's: once the driver holds `child`, so does the host.
        return yield* Effect.uninterruptible(
          exchange({ op: "step", id: from, child, choice }).pipe(
            Effect.mapError(vmFailure),
            Effect.flatMap((reply) => decodeReply(ViewReply, reply)),
            Effect.map(({ view }) => {
              const card = parent.view.hand.find((held) => held.uid === choice)?.card ?? null
              const node: TurnNode = {
                id: child,
                parentId: from,
                choice,
                card,
                drew: drawnBetween(parent.view, view),
                view,
              }
              entry.nodes.set(child, node)
              entry.edges.set(edge, child)
              return node
            })
          )
        )
      })
    )
  })

  const solve = Effect.fn("DeckVm.solve")(function* (
    sessionId: SessionId,
    nodeId: NodeId,
    mode: SolveMode,
    objective: Objective
  ) {
    const entry = yield* sessionOf(sessionId)
    return yield* entry.session.transaction(({ exchangeCancellable }) =>
      entry.nodes.has(nodeId)
        ? exchangeCancellable({ op: "solve", id: nodeId, mode, objective, maxStates: MaxStates }).pipe(
            Effect.mapError(vmFailure),
            Effect.flatMap((reply) => decodeReply(GuestReport, reply)),
            Effect.timed,
            Effect.map(([elapsed, report]) => timedReport(report, elapsed))
          )
        : Effect.fail(new DeckVmError({ message: "Unknown timeline node" }))
    )
  })

  const closeSession = (sessionId: SessionId) =>
    Effect.suspend(() => {
      const entry = sessions.get(sessionId)
      return entry === undefined ? Effect.void : Scope.close(entry.scope, Exit.void)
    }).pipe(Effect.withSpan("DeckVm.closeSession"))

  return { initial, openSession, step, solve, closeSession } satisfies DeckVmApi
})
