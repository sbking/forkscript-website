import { makeGuestRuntime, makeGuestSession } from "@forkscript-website/forkscript-runtime"
import type { GuestSession, GuestSessionEndedError, VmError } from "@forkscript-website/forkscript-runtime"
import { Duration, Effect, Exit, Option, Predicate, Schema, Scope } from "effect"

import { boardOfGuest } from "../domain/board.ts"
import {
  DeathReasonSchema,
  DefaultMaxStates,
  GameVmError,
  GhostTrailSchema,
  GuestBoardSchema,
  InvalidSaveTokenError,
  MoveSchema,
  NodeIdSchema,
  OutcomeSchema,
  SessionIdSchema,
  SessionNotFoundError,
} from "../domain/game-state.ts"
import type {
  ForesightReport,
  InvalidLevelError,
  Move,
  NodeId,
  SearchBounds,
  SessionId,
  TimelineNode,
} from "../domain/game-state.ts"
import { decodeLevel, prepareLevel } from "../domain/level.ts"
import type { Level, PreparedLevel } from "../domain/level.ts"
import { SealTokenSchema } from "../domain/seal-token.ts"
import type { SealToken } from "../domain/seal-token.ts"
import { driverProgram, gameUnitProgram } from "../guest/game.guest.bundle.ts"
import type { GuestCommand } from "../guest/game.guest.ts"
import type { ForkGameVmApi } from "./fork-game-vm.ts"

export const ContinuationKey = "Forkgame / public demo / rules v1"

interface Budget {
  readonly timeout: Duration.Input
  readonly maxOutputBytes: number
}

const PlayBudget: Budget = { timeout: Duration.minutes(10), maxOutputBytes: 4 * 1024 * 1024 }

const ProveBudget: Budget = { timeout: Duration.minutes(2), maxOutputBytes: 4 * 1024 * 1024 }

const PeekBudget: Budget = { timeout: Duration.seconds(10), maxOutputBytes: 256 * 1024 }

const SealRootBudget = Duration.seconds(30)

const NodeReplySchema = Schema.Struct({
  board: GuestBoardSchema,
  status: OutcomeSchema,
  reason: Schema.NullOr(DeathReasonSchema),
  moves: Schema.NullOr(Schema.Array(MoveSchema)),
})

type NodeReply = typeof NodeReplySchema.Type

const SearchReply = Schema.Struct({
  solvable: Schema.Boolean,
  optimalMoves: Schema.NullOr(Schema.Array(MoveSchema)),
  ghostPaths: Schema.Array(GhostTrailSchema),
  stats: Schema.Struct({
    statesExplored: Schema.Int,
    uniqueBoards: Schema.Int,
    prunedDuplicates: Schema.Int,
    deadEndsPruned: Schema.Int,
    truncated: Schema.Boolean,
  }),
})

const SealReply = Schema.Struct({ token: SealTokenSchema })

const ErrorReply = Schema.Struct({ error: Schema.String })

const isErrorReply = Schema.is(ErrorReply)

const decodeReply = <S extends Schema.Decoder<unknown>>(schema: S, reply: typeof Schema.Unknown.Type) =>
  isErrorReply(reply)
    ? Effect.fail(new GameVmError({ message: reply.error }))
    : Schema.decodeUnknownEffect(schema)(reply).pipe(
        Effect.mapError(
          (issue) => new GameVmError({ message: `The game VM answered outside its protocol: ${issue.message}` })
        )
      )

const vmFailure = (error: VmError | GuestSessionEndedError): GameVmError => new GameVmError({ message: error.message })

const toNode = (
  level: PreparedLevel,
  id: NodeId,
  parentId: NodeId | null,
  move: Move | null,
  reply: NodeReply
): Effect.Effect<TimelineNode, GameVmError> =>
  Effect.map(boardOfGuest(level, reply.board), (board) => ({
    id,
    parentId,
    move,
    turn: reply.board.turn,
    board,
    status: reply.status,
    reason: reply.reason,
    moves: reply.moves,
    live: reply.status === "playing",
  }))

interface Driver {
  readonly session: GuestSession<GuestCommand>
  readonly level: PreparedLevel
  readonly maxTurns: number
  readonly root: TimelineNode
}

const sealRoot = (level: PreparedLevel) =>
  makeGuestRuntime({ continuationKey: ContinuationKey, timeout: SealRootBudget })
    .execute(gameUnitProgram, { bindings: { level } })
    .pipe(
      Effect.mapError(vmFailure),
      Effect.flatMap((token) => decodeReply(SealTokenSchema, token))
    )

const startDriver = Effect.fnUntraced(function* runStartDriver(
  input: Level,
  token: Option.Option<SealToken>,
  budget: Budget
) {
  const level = yield* decodeLevel(input)
  const prepared = prepareLevel(level)
  const rootToken = Option.isSome(token) ? token.value : yield* sealRoot(prepared)

  const session = yield* makeGuestSession<GuestCommand>({
    program: driverProgram,
    bindings: { level: prepared, token: rootToken },
    continuationKey: ContinuationKey,
    timeout: budget.timeout,
    maxOutputBytes: budget.maxOutputBytes,
    closeCommand: { op: "close" },
  }).pipe(Effect.mapError(vmFailure))

  const first = yield* decodeReply(NodeReplySchema, session.greeting)
  const root = yield* toNode(prepared, NodeIdSchema.make(0), null, null, first)

  if (Option.isSome(token) && root.status !== "playing") {
    return yield* new InvalidSaveTokenError({ message: "That save holds no paused turn" })
  }

  return { session, level: prepared, maxTurns: level.maxTurns, root } satisfies Driver
})

const wakeFailure = (message: string) => {
  if (/different level/u.test(message)) {
    return "Save belongs to a different level"
  }

  return /seal|authenticat|snapshot|continuation/iu.test(message)
    ? "The save link is damaged or was not recognized"
    : message
}

const startDriverFor = (input: Level, token: Option.Option<SealToken>, budget: Budget) =>
  startDriver(input, token, budget).pipe(
    Effect.mapError((failure): InvalidLevelError | InvalidSaveTokenError | GameVmError =>
      Option.isSome(token) && Predicate.isTagged(failure, "GameVmError")
        ? new InvalidSaveTokenError({ message: wakeFailure(failure.message) })
        : failure
    )
  )

const searchFrom = (
  exchangeCancellable: (command: GuestCommand) => Effect.Effect<unknown, GuestSessionEndedError>,
  node: NodeId,
  bounds: SearchBounds
) =>
  exchangeCancellable({ op: "search", id: node, maxStates: bounds.maxStates, maxDepth: bounds.maxDepth }).pipe(
    Effect.mapError(vmFailure),
    Effect.flatMap((reply) => decodeReply(SearchReply, reply)),
    Effect.timed,
    Effect.map(([elapsed, report]): ForesightReport => ({
      ...report,
      stats: { ...report.stats, durationMs: Duration.toMillis(elapsed) },
    }))
  )

const boundsOr = (bounds: Option.Option<SearchBounds>, maxTurns: number): SearchBounds =>
  Option.getOrElse(bounds, () => ({ maxStates: DefaultMaxStates, maxDepth: maxTurns }))

interface InlineSession extends Driver {
  readonly nodes: Map<NodeId, TimelineNode>
  readonly edges: Map<string, NodeId>
  readonly scope: Scope.Closeable
}

export const inlineVm: Effect.Effect<ForkGameVmApi, never, Scope.Scope> = Effect.gen(function* buildInlineVm() {
  const layerScope = yield* Effect.scope
  const sessions = new Map<SessionId, InlineSession>()
  let sessionCount = 0

  const sessionOf = (sessionId: SessionId) =>
    Effect.suspend(() => Effect.fromOption(Option.fromNullishOr(sessions.get(sessionId)))).pipe(
      Effect.mapError(() => SessionNotFoundError.of(sessionId))
    )

  const sessionEnded = (sessionId: SessionId) => (error: GameVmError) =>
    Effect.suspend((): Effect.Effect<never, GameVmError | SessionNotFoundError> =>
      sessions.has(sessionId) ? Effect.fail(error) : Effect.fail(SessionNotFoundError.of(sessionId))
    )

  const openSession = Effect.fn("ForkGameVm.openSession")(function* runOpenSession(
    level: Level,
    token: Option.Option<SealToken>
  ) {
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* acquireSession() {
        const scope = yield* Scope.fork(layerScope)

        const driver = yield* restore(startDriverFor(level, token, PlayBudget)).pipe(
          Scope.provide(scope),
          Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause)))
        )

        sessionCount += 1
        const sessionId = SessionIdSchema.make(`session-${sessionCount}`)
        sessions.set(sessionId, {
          ...driver,
          nodes: new Map([[driver.root.id, driver.root]]),
          edges: new Map(),
          scope,
        })
        yield* Scope.addFinalizer(
          scope,
          Effect.sync(() => sessions.delete(sessionId))
        )

        return { sessionId, root: driver.root }
      })
    )
  })

  const step = Effect.fn("ForkGameVm.step")(function* runStep(sessionId: SessionId, from: NodeId, move: Move) {
    const session = yield* sessionOf(sessionId)

    return yield* session.session
      .transaction(({ exchange }) =>
        Effect.gen(function* advanceTurn() {
          const parent = session.nodes.get(from)

          if (parent === undefined) {
            return yield* new GameVmError({ message: "Unknown timeline node" })
          }

          if (parent.status !== "playing") {
            return yield* new GameVmError({ message: "That timeline has ended" })
          }

          const edge = `${from}:${move}`
          const known = session.edges.get(edge)

          if (known !== undefined) {
            return Option.getOrThrow(Option.fromNullishOr(session.nodes.get(known)))
          }

          const child = NodeIdSchema.make(session.nodes.size)

          return yield* Effect.uninterruptible(
            exchange({ op: "step", id: from, child, move }).pipe(
              Effect.mapError(vmFailure),
              Effect.flatMap((reply) => decodeReply(NodeReplySchema, reply)),
              Effect.flatMap((reply) => toNode(session.level, child, from, move, reply)),
              Effect.map((node) => {
                session.nodes.set(child, node)
                session.edges.set(edge, child)

                return node
              })
            )
          )
        })
      )
      .pipe(Effect.catchTag("GameVmError", sessionEnded(sessionId)))
  })

  const jumpTo = Effect.fn("ForkGameVm.jumpTo")(function* runJumpTo(sessionId: SessionId, id: NodeId) {
    const session = yield* sessionOf(sessionId)
    const node = session.nodes.get(id)

    if (node === undefined) {
      return yield* new GameVmError({ message: "Unknown timeline node" })
    }

    return node
  })

  const foresight = Effect.fn("ForkGameVm.foresight")(function* runForesight(
    sessionId: SessionId,
    id: NodeId,
    bounds: Option.Option<SearchBounds>
  ) {
    const session = yield* sessionOf(sessionId)

    return yield* session.session
      .transaction(({ exchangeCancellable }) =>
        session.nodes.has(id)
          ? searchFrom(exchangeCancellable, id, boundsOr(bounds, session.maxTurns))
          : Effect.fail(new GameVmError({ message: "Unknown timeline node" }))
      )
      .pipe(Effect.catchTag("GameVmError", sessionEnded(sessionId)))
  })

  const sealSave = Effect.fn("ForkGameVm.sealSave")(function* runSealSave(sessionId: SessionId, id: NodeId) {
    const session = yield* sessionOf(sessionId)

    return yield* session.session
      .transaction(({ exchange }) => {
        const node = session.nodes.get(id)

        return node === undefined || node.status !== "playing"
          ? Effect.fail(new GameVmError({ message: "Only a paused turn can be sealed" }))
          : exchange({ op: "seal", id }).pipe(
              Effect.mapError(vmFailure),
              Effect.flatMap((reply) => decodeReply(SealReply, reply)),
              Effect.map((reply) => reply.token)
            )
      })
      .pipe(Effect.catchTag("GameVmError", sessionEnded(sessionId)))
  })

  const closeSession = (sessionId: SessionId) =>
    Effect.suspend(() => {
      const session = sessions.get(sessionId)

      return session === undefined ? Effect.void : Scope.close(session.scope, Exit.void)
    }).pipe(Effect.withSpan("ForkGameVm.closeSession"))

  const peekSession = Effect.fn("ForkGameVm.peekSession")(function* runPeekSession(
    level: Level,
    token: Option.Option<SealToken>
  ) {
    return yield* Effect.scoped(Effect.map(startDriverFor(level, token, PeekBudget), (driver) => driver.root))
  })

  const proveLevel = Effect.fn("ForkGameVm.proveLevel")(function* runProveLevel(
    level: Level,
    bounds: Option.Option<SearchBounds>
  ) {
    return yield* Effect.scoped(
      Effect.gen(function* searchInitialTurn() {
        const driver = yield* startDriver(level, Option.none(), ProveBudget)

        return yield* driver.session.transaction(({ exchangeCancellable }) =>
          searchFrom(exchangeCancellable, driver.root.id, boundsOr(bounds, driver.maxTurns))
        )
      })
    ).pipe(
      Effect.catchTag("InvalidSaveTokenError", (error) => Effect.fail(new GameVmError({ message: error.message })))
    )
  })

  return {
    openSession,
    step,
    jumpTo,
    foresight,
    sealSave,
    wakeSave: (level, token) => openSession(level, Option.some(token)),
    peekSession,
    proveLevel,
    closeSession,
  } satisfies ForkGameVmApi
})
