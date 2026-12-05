/**
 * The Forkgame VM in this thread, over `@forkscript-website/forkscript-runtime`'s guest sessions: the server render, the
 * tests, the browser's fallback, and the Web Worker all run this one implementation.
 *
 * A session is one run of the driver program (`driverProgram`) holding a level's paused continuations. The host keeps
 * the timeline (nodes and edges) beside it, and every operation that reads host state, exchanges with the driver and
 * commits the reply does so inside one `GuestSession.transaction`, so concurrent callers never interleave: two steps
 * can never allocate the same node id.
 */
import {
  type GuestSession,
  type GuestSessionEndedError,
  makeGuestRuntime,
  makeGuestSession,
  type VmError,
} from "@forkscript-website/forkscript-runtime"
import { Duration, Effect, Exit, Option, Schema, Scope } from "effect"

import { boardOfGuest } from "../domain/Board.ts"
import {
  DeathReason,
  DefaultMaxStates,
  type ForesightReport,
  GameVmError,
  GhostTrail,
  GuestBoard,
  type InvalidLevelError,
  InvalidSaveTokenError,
  Move,
  NodeId,
  Outcome,
  type SearchBounds,
  SessionId,
  SessionNotFoundError,
  type TimelineNode,
} from "../domain/GameState.ts"
import { decodeLevel, type Level, type PreparedLevel, prepareLevel } from "../domain/Level.ts"
import { SealToken } from "../domain/SealToken.ts"
import { driverProgram, gameUnitProgram } from "../guest/game.guest.bundle.ts"
import type { GuestCommand } from "../guest/game.guest.ts"
import type { ForkGameVmApi } from "./ForkGameVm.ts"

/**
 * The secret that seals Forkgame's continuations. It is public on purpose: any Forkgame VM can wake any save link,
 * so a sealed envelope proves only that a Forkgame VM wrote it, never that this game authored the program inside.
 * Keep privileged host APIs out of the game VM: its only host functions are `exchange` and `cancelled`.
 */
export const ContinuationKey = "Forkgame / public demo / rules v1"

/** How long and how much one driver run may take. */
interface Budget {
  readonly timeout: Duration.Input
  readonly maxOutputBytes: number
}

/** A live session the page plays: long, since a player may leave a tab open. */
const PlayBudget: Budget = { timeout: Duration.minutes(10), maxOutputBytes: 4 * 1024 * 1024 }
/** A proof: one exhaustive search from the opening board. */
const ProveBudget: Budget = { timeout: Duration.minutes(2), maxOutputBytes: 4 * 1024 * 1024 }
/** A peek (the server render's first board, or a `?save=` it wakes): one greeting, and nothing more. */
const PeekBudget: Budget = { timeout: Duration.seconds(10), maxOutputBytes: 256 * 1024 }
/** Sealing a level's root continuation: the rules up to their first pause. */
const SealRootBudget = Duration.seconds(30)

// ---------------------------------------------------------------------------------------------------------------
// Guest replies
// ---------------------------------------------------------------------------------------------------------------

/** A node as the driver describes it: the rules' compact board, whatever version of the rules sealed it. */
const NodeReply = Schema.Struct({
  board: GuestBoard,
  status: Outcome,
  reason: Schema.NullOr(DeathReason),
  moves: Schema.NullOr(Schema.Array(Move)),
})
type NodeReply = typeof NodeReply.Type

const SearchReply = Schema.Struct({
  solvable: Schema.Boolean,
  optimalMoves: Schema.NullOr(Schema.Array(Move)),
  ghostPaths: Schema.Array(GhostTrail),
  stats: Schema.Struct({
    statesExplored: Schema.Int,
    uniqueBoards: Schema.Int,
    prunedDuplicates: Schema.Int,
    deadEndsPruned: Schema.Int,
    truncated: Schema.Boolean,
  }),
})
const SealReply = Schema.Struct({ token: SealToken })
const ErrorReply = Schema.Struct({ error: Schema.String })
const isErrorReply = Schema.is(ErrorReply)

const decodeReply = <S extends Schema.Decoder<unknown>>(schema: S, reply: unknown) =>
  isErrorReply(reply)
    ? Effect.fail(new GameVmError({ message: reply.error }))
    : Schema.decodeUnknownEffect(schema)(reply).pipe(
        Effect.mapError(
          (error) => new GameVmError({ message: `The game VM answered outside its protocol: ${error.message}` })
        )
      )

const vmFailure = (error: VmError | GuestSessionEndedError): GameVmError => new GameVmError({ message: error.message })

/** A node from the driver's reply; fails when its board names a tile off the level (see `boardOfGuest`). */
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

// ---------------------------------------------------------------------------------------------------------------
// Drivers
// ---------------------------------------------------------------------------------------------------------------

/** One running driver: its guest session, the level it plays and its root node. */
interface Driver {
  readonly session: GuestSession<GuestCommand>
  readonly level: PreparedLevel
  readonly maxTurns: number
  readonly root: TimelineNode
}

/** Runs the rules unit once to its first pause and seals that root continuation. */
const sealRoot = (level: PreparedLevel) =>
  makeGuestRuntime({ continuationKey: ContinuationKey, timeout: SealRootBudget })
    .execute(gameUnitProgram, { bindings: { level } })
    .pipe(
      Effect.mapError(vmFailure),
      Effect.flatMap((token) => decodeReply(SealToken, token))
    )

/**
 * Starts a driver in the current Scope: the level's root continuation, or the sealed one `token` names, woken and
 * checked against the level. The driver runs until the Scope closes; if starting fails, it never outlives the call.
 */
const startDriver = Effect.fnUntraced(function* (input: Level, token: Option.Option<SealToken>, budget: Budget) {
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
  const first = yield* decodeReply(NodeReply, session.greeting)
  const root = yield* toNode(prepared, NodeId.make(0), null, null, first)
  if (Option.isSome(token) && root.status !== "playing") {
    return yield* new InvalidSaveTokenError({ message: "That save holds no paused turn" })
  }
  return { session, level: prepared, maxTurns: level.maxTurns, root } satisfies Driver
})

/** A wake's VM failure, in the words a player reads. */
const wakeFailure = (message: string) =>
  /different level/.test(message)
    ? "Save belongs to a different level"
    : /seal|authenticat|snapshot|continuation/i.test(message)
      ? "The save link is damaged or was not recognized"
      : message

/** Starts a driver, reporting a VM failure to wake `token` as a damaged save. */
const startDriverFor = (input: Level, token: Option.Option<SealToken>, budget: Budget) =>
  startDriver(input, token, budget).pipe(
    Effect.mapError((error): InvalidLevelError | InvalidSaveTokenError | GameVmError =>
      Option.isSome(token) && error._tag === "GameVmError"
        ? new InvalidSaveTokenError({ message: wakeFailure(error.message) })
        : error
    )
  )

/** Searches from `node` inside a transaction; interrupting it stops the search inside the VM. */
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

// ---------------------------------------------------------------------------------------------------------------
// Inline VM
// ---------------------------------------------------------------------------------------------------------------

/** A registered session: its driver, the timeline the host committed, and the Scope that owns it. */
interface InlineSession extends Driver {
  readonly nodes: Map<NodeId, TimelineNode>
  readonly edges: Map<string, NodeId>
  readonly scope: Scope.Closeable
}

/**
 * The Forkgame VM in this thread, for the Layer's Scope: sessions are child scopes of it, and closing it closes them.
 * The Web Worker runs this same implementation.
 */
export const makeInlineGameVm: Effect.Effect<ForkGameVmApi, never, Scope.Scope> = Effect.gen(function* () {
  const layerScope = yield* Effect.scope
  const sessions = new Map<SessionId, InlineSession>()
  let sessionCount = 0

  const sessionOf = (sessionId: SessionId) =>
    Effect.suspend(() => Effect.fromOption(Option.fromNullishOr(sessions.get(sessionId)))).pipe(
      Effect.mapError(() => SessionNotFoundError.of(sessionId))
    )

  /** A message for an exchange with a session that has ended: closed by the page, or stopped by its budget. */
  const sessionEnded = (sessionId: SessionId) => (error: GameVmError) =>
    Effect.suspend((): Effect.Effect<never, GameVmError | SessionNotFoundError> =>
      sessions.has(sessionId) ? Effect.fail(error) : Effect.fail(SessionNotFoundError.of(sessionId))
    )

  const openSession = Effect.fn("ForkGameVm.openSession")(function* (level: Level, token: Option.Option<SealToken>) {
    // The session's Scope is provisional until it's registered: any failure or interruption before then closes it,
    // so an open superseded mid-start never leaves a driver running that nobody holds an id for.
    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const scope = yield* Scope.fork(layerScope)
        const driver = yield* restore(startDriverFor(level, token, PlayBudget)).pipe(
          Scope.provide(scope),
          Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : Scope.close(scope, exit)))
        )
        const sessionId = SessionId.make(`session-${++sessionCount}`)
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

  const step = Effect.fn("ForkGameVm.step")(function* (sessionId: SessionId, from: NodeId, move: Move) {
    const session = yield* sessionOf(sessionId)
    // Lookup, id allocation, the exchange and the commit hold the session's permit together.
    return yield* session.session
      .transaction(({ exchange }) =>
        Effect.gen(function* () {
          const parent = session.nodes.get(from)
          if (parent === undefined) return yield* new GameVmError({ message: "Unknown timeline node" })
          if (parent.status !== "playing") return yield* new GameVmError({ message: "That timeline has ended" })
          const edge = `${from}:${move}`
          const known = session.edges.get(edge)
          if (known !== undefined) return session.nodes.get(known)!
          const child = NodeId.make(session.nodes.size)
          // Uninterruptible from the guest's write to the host's: once the driver holds `child`, so does the host.
          return yield* Effect.uninterruptible(
            exchange({ op: "step", id: from, child, move }).pipe(
              Effect.mapError(vmFailure),
              Effect.flatMap((reply) => decodeReply(NodeReply, reply)),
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

  const jumpTo = Effect.fn("ForkGameVm.jumpTo")(function* (sessionId: SessionId, id: NodeId) {
    const session = yield* sessionOf(sessionId)
    const node = session.nodes.get(id)
    if (node === undefined) return yield* new GameVmError({ message: "Unknown timeline node" })
    return node
  })

  const foresight = Effect.fn("ForkGameVm.foresight")(function* (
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

  const sealSave = Effect.fn("ForkGameVm.sealSave")(function* (sessionId: SessionId, id: NodeId) {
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

  // A temporary driver lives exactly as long as the call: `Effect.scoped` closes it on success, failure and
  // interruption alike, and it's never registered, so nothing else can reach it.
  const peekSession = Effect.fn("ForkGameVm.peekSession")(function* (level: Level, token: Option.Option<SealToken>) {
    return yield* Effect.scoped(Effect.map(startDriverFor(level, token, PeekBudget), (driver) => driver.root))
  })

  const proveLevel = Effect.fn("ForkGameVm.proveLevel")(function* (level: Level, bounds: Option.Option<SearchBounds>) {
    return yield* Effect.scoped(
      Effect.gen(function* () {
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
