import { Host, makeGuestRuntime, makeGuestSession } from "@forkscript-website/forkscript-runtime"
import type { GuestSession, GuestSessionEndedError, VmError } from "@forkscript-website/forkscript-runtime"
import { Duration, Effect, Exit, Option, Schema, Scope } from "effect"

import { puzzleOf, specOf } from "#domain/puzzles"
import type { PuzzleId } from "#domain/puzzles"
import { DeckVmError, GuestReportSchema, NodeIdSchema, SessionIdSchema, TurnViewSchema } from "#domain/turn"
import type {
  GuestReport,
  InitialState,
  NodeId,
  Objective,
  OpenedSession,
  PuzzleSpec,
  SessionId,
  SolveMode,
  SolveReport,
  TurnNode,
  TurnView,
} from "#domain/turn"

import { driverProgram, solveProgram } from "../guest/deck.guest.bundle.ts"
import type { GuestCommand } from "../guest/deck.guest.ts"
import type { DeckVmApi } from "./deck-vm.ts"

export const MaxStates = 25_000

interface Budget {
  readonly timeout: Duration.Input
  readonly maxOutputBytes: number
}

const SolveBudget: Budget = { timeout: Duration.seconds(20), maxOutputBytes: 4 * 1024 * 1024 }

const SessionBudget: Budget = { timeout: Duration.minutes(30), maxOutputBytes: 4 * 1024 * 1024 }

const ViewReply = Schema.Struct({ view: TurnViewSchema })

const SolvedPuzzle = Schema.Struct({ root: TurnViewSchema, report: GuestReportSchema })

const ErrorReply = Schema.Struct({ error: Schema.String })

const isErrorReply = Schema.is(ErrorReply)

const decodeReply = <S extends Schema.Decoder<unknown>>(schema: S, reply: GuestSession<GuestCommand>["greeting"]) =>
  isErrorReply(reply)
    ? Effect.fail(new DeckVmError({ message: reply.error, cause: reply }))
    : Schema.decodeUnknownEffect(schema)(reply).pipe(
        Effect.mapError(
          (cause) => new DeckVmError({ message: `The solver answered outside its protocol: ${cause.message}`, cause })
        )
      )

const vmFailure = (error: VmError | GuestSessionEndedError): DeckVmError =>
  new DeckVmError({ message: error.message, cause: error })

export const timedReport = (report: GuestReport, elapsed: Duration.Duration): SolveReport => {
  const durationMs = Math.round(Duration.toMillis(elapsed) * 10) / 10

  return report.mode === "optimal"
    ? { ...report, stats: { ...report.stats, durationMs } }
    : { ...report, stats: { ...report.stats, durationMs } }
}

const drawnBetween = (parent: TurnView, child: TurnView) =>
  child.hand.flatMap((card) => (parent.hand.some((held) => held.uid === card.uid) ? [] : [card.card]))

const specFor = (puzzleId: PuzzleId): PuzzleSpec => specOf(puzzleOf(puzzleId))

interface InlineSession {
  readonly session: GuestSession<GuestCommand>
  readonly nodes: Map<NodeId, TurnNode>
  readonly edges: Map<string, NodeId>
  readonly scope: Scope.Closeable
}

export const inlineSession: Effect.Effect<DeckVmApi, never, Scope.Scope> = Effect.gen(function* openInlineSession() {
  const layerScope = yield* Effect.scope
  const sessions = new Map<SessionId, InlineSession>()
  const counter = { sessions: 0 }

  const oneShot = makeGuestRuntime({
    timeout: SolveBudget.timeout,
    maxOutputBytes: SolveBudget.maxOutputBytes,
    globals: () => ({ cancelled: Host.fn(() => false) }),
  })

  const sessionOf = (sessionId: SessionId) =>
    Effect.suspend(() => Effect.fromOption(Option.fromNullishOr(sessions.get(sessionId)))).pipe(
      Effect.mapError((cause) => new DeckVmError({ cause, message: `No session ${sessionId}` }))
    )

  const initial = Effect.fn("DeckVm.initial")(function* runInitial(
    puzzleId: PuzzleId,
    mode: SolveMode,
    objective: Objective
  ) {
    const [elapsed, solved] = yield* oneShot
      .execute(solveProgram, { bindings: { puzzle: specFor(puzzleId), mode, objective, maxStates: MaxStates } })
      .pipe(
        Effect.mapError(vmFailure),
        Effect.flatMap((reply) => decodeReply(SolvedPuzzle, reply)),
        Effect.timed
      )

    return { puzzleId, root: solved.root, report: timedReport(solved.report, elapsed) } satisfies InitialState
  })

  const openSession = Effect.fn("DeckVm.openSession")(function* runOpenSession(puzzleId: PuzzleId) {
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* acquireGuest() {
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
          Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause)))
        )

        const greeting = yield* decodeReply(ViewReply, session.greeting).pipe(
          Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause)))
        )

        const root: TurnNode = {
          id: NodeIdSchema.make(0),
          parentId: null,
          choice: null,
          card: null,
          drew: [],
          view: greeting.view,
        }

        counter.sessions += 1
        const sessionId = SessionIdSchema.make(`deck-${counter.sessions}`)
        sessions.set(sessionId, { session, nodes: new Map([[root.id, root]]), edges: new Map(), scope })
        yield* Scope.addFinalizer(
          scope,
          Effect.sync(() => sessions.delete(sessionId))
        )

        return { sessionId, root } satisfies OpenedSession
      })
    )
  })

  const step = Effect.fn("DeckVm.step")(function* runStep(sessionId: SessionId, from: NodeId, choice: string) {
    const entry = yield* sessionOf(sessionId)

    return yield* entry.session.transaction(({ exchange }) =>
      Effect.gen(function* branchCard() {
        const parent = entry.nodes.get(from)

        if (parent === undefined) {
          return yield* new DeckVmError({ message: "Unknown timeline node", cause: from })
        }

        const edge = `${from}:${choice}`
        const known = entry.edges.get(edge)

        if (known !== undefined) {
          const saved = entry.nodes.get(known)

          if (saved !== undefined) {
            return saved
          }

          return yield* new DeckVmError({ message: "Missing saved continuation", cause: known })
        }

        const child = NodeIdSchema.make(entry.nodes.size)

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

  const solve = Effect.fn("DeckVm.solve")(function* runSolve(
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
            Effect.flatMap((reply) => decodeReply(GuestReportSchema, reply)),
            Effect.timed,
            Effect.map(([elapsed, report]) => timedReport(report, elapsed))
          )
        : Effect.fail(new DeckVmError({ message: "Unknown timeline node", cause: nodeId }))
    )
  })

  const closeSession = (sessionId: SessionId) =>
    Effect.suspend(() => {
      const entry = sessions.get(sessionId)

      return entry === undefined ? Effect.void : Scope.close(entry.scope, Exit.void)
    }).pipe(Effect.withSpan("DeckVm.closeSession"))

  return { initial, openSession, step, solve, closeSession } satisfies DeckVmApi
})
