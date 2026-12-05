/**
 * The stories' VM on this thread, over `@forkscript-website/forkscript-runtime`'s guest runtimes and sessions: the server
 * render, the tests, the browser's fallback, and the Web Worker all run this one implementation.
 */
import {
  type GuestSession,
  type GuestSessionEndedError,
  makeGuestRuntime,
  makeGuestSession,
  TypeScriptStripper,
  type VmError,
} from "@forkscript-website/forkscript-runtime"
import { Context, Duration, Effect, Exit, Fiber, Layer, Schema, Scheduler, Scope } from "effect"

import { InvalidBookmarkError, ScriptCompileError, SessionNotFoundError, StoryVmError } from "../domain/Errors.ts"
import {
  crossBranchReason,
  NondeterministicReason,
  proofBudget,
  SharedStateReason,
  type StoryNode,
  StoryNodeId,
  type StoryProofOptions,
  StoryProofReply,
  StorySeal,
  StoryView,
  witnessMismatchReason,
} from "../domain/GlassLedger.ts"
import {
  canonicalStoryJs,
  ContinuationKeys,
  entryFunctionOf,
  storyBindings,
  storyDiagnoseProgram,
  storyDriverProgram,
  storyReplayProgram,
  storyUnitProgram,
} from "../domain/Programs.ts"
import { type SealToken, SessionId, type StoryId } from "../domain/SealToken.ts"
import type { StoryCommand } from "../guest/story.handler.guest.ts"
import { StoryVm, type StoryVmApi } from "./StoryVm.ts"

const LiveSession = undefined

export const StoryVmCommandTimeout = Context.Reference<Duration.Input>(
  "@forkscript-website/forkstory-web/StoryVmCommandTimeout",
  { defaultValue: () => Duration.seconds(10) }
)

const ShortTimeout = Duration.seconds(20)
const MaxOutputBytes = 4 * 1024 * 1024

const ErrorReply = Schema.Struct({ error: Schema.String })
const isErrorReply = Schema.is(ErrorReply)

const ScriptErrorReply = Schema.Struct({ error: Schema.String, script: Schema.Literal(true) })
const isScriptErrorReply = Schema.is(ScriptErrorReply)

const scriptFailure = (reply: unknown): Effect.Effect<void, ScriptCompileError> =>
  isScriptErrorReply(reply) ? Effect.fail(new ScriptCompileError({ message: reply.error, line: null })) : Effect.void

const decode = <S extends Schema.Decoder<unknown>>(schema: S, reply: unknown, what: string) =>
  isErrorReply(reply)
    ? Effect.fail(new StoryVmError({ message: reply.error }))
    : Schema.decodeUnknownEffect(schema)(reply).pipe(
        Effect.mapError(
          (error) => new StoryVmError({ message: `The VM answered ${what} outside its protocol: ${error.message}` })
        )
      )

const vmFailure = (error: VmError | GuestSessionEndedError): StoryVmError =>
  new StoryVmError({ message: error.message })

const sessionEnded =
  (sessionId: SessionId) =>
  (error: GuestSessionEndedError): SessionNotFoundError =>
    new SessionNotFoundError({
      sessionId,
      message: `The story session ${sessionId} has ended: ${error.message.replace(/\.$/, "")}`,
    })

const StoryViewWire = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("passage"),
    passage: Schema.String,
    choices: Schema.Array(Schema.String),
    locals: Schema.Record(
      Schema.String,
      Schema.Union([
        Schema.Union([Schema.Finite, Schema.String, Schema.Boolean, Schema.Null]),
        Schema.Array(Schema.Union([Schema.Finite, Schema.String, Schema.Boolean, Schema.Null])),
      ])
    ),
    askLine: Schema.optionalKey(Schema.Int),
  }),
  Schema.Struct({ kind: Schema.Literal("ending"), ending: Schema.String, returnLine: Schema.optionalKey(Schema.Int) }),
])

const unpackStoryView = (
  wire: typeof StoryViewWire.Type
): { readonly view: StoryView; readonly askLine?: number; readonly returnLine?: number } =>
  wire.kind === "ending"
    ? wire.returnLine === undefined
      ? { view: { kind: "ending", ending: wire.ending } }
      : { view: { kind: "ending", ending: wire.ending }, returnLine: wire.returnLine }
    : wire.askLine === undefined
      ? { view: { kind: "passage", passage: wire.passage, choices: wire.choices, locals: wire.locals } }
      : {
          view: { kind: "passage", passage: wire.passage, choices: wire.choices, locals: wire.locals },
          askLine: wire.askLine,
        }

const UnitSeal = Schema.Struct({ token: Schema.String, sharedState: Schema.Boolean, nondeterministic: Schema.Boolean })

const ReplayResult = Schema.Union([
  Schema.TaggedStruct("Ended", { ending: Schema.String }),
  Schema.TaggedStruct("UnavailableChoice", { choice: Schema.Int }),
  Schema.TaggedStruct("DidNotEnd", {}),
])
type ReplayResult = typeof ReplayResult.Type

const replayedInstead = (result: ReplayResult): string =>
  result._tag === "Ended"
    ? result.ending
    : result._tag === "UnavailableChoice"
      ? `a passage without choice ${result.choice + 1}`
      : "no ending"

const wakeFailure = (message: string): InvalidBookmarkError =>
  new InvalidBookmarkError({
    message: /authenticat|tamper|continuation key/i.test(message)
      ? "This bookmark is damaged, or was sealed for the other story"
      : `This bookmark didn't wake: ${message.replace(/^The guest program stopped: /, "")}`,
  })

interface StoryLive {
  readonly story: StoryId
  readonly session: GuestSession<StoryCommand>
  readonly scope: Scope.Closeable
  readonly nodes: Map<StoryNodeId, StoryNode>
  readonly edges: Map<string, StoryNodeId>
}

/** The stories' VM in this thread, for the Layer's Scope. The Web Worker runs this same implementation. */
export const makeInlineStoryVm: Effect.Effect<StoryVmApi, never, Scope.Scope | TypeScriptStripper> = Effect.gen(
  function* () {
    const layerScope = yield* Effect.scope
    const layerScheduler = yield* Scheduler.Scheduler
    const stripper = yield* TypeScriptStripper
    const sessions = new Map<SessionId, StoryLive>()
    let sessionCount = 0
    const commandTimeout = Duration.fromInputUnsafe(yield* StoryVmCommandTimeout)
    const commandSeconds = Duration.toSeconds(commandTimeout)
    const overran = `ran longer than ${commandSeconds} ${commandSeconds === 1 ? "second" : "seconds"}`

    const runtimes = {
      "glass-ledger": makeGuestRuntime({
        continuationKey: ContinuationKeys["glass-ledger"],
        timeout: ShortTimeout,
        maxOutputBytes: MaxOutputBytes,
      }),
      "room-4b": makeGuestRuntime({
        continuationKey: ContinuationKeys["room-4b"],
        timeout: ShortTimeout,
        maxOutputBytes: MaxOutputBytes,
      }),
    }

    const runtimeFor = (story: StoryId) => runtimes[story]

    const sessionOf = (sessionId: SessionId) =>
      Effect.suspend(() => {
        const live = sessions.get(sessionId)
        return live !== undefined ? Effect.succeed(live) : Effect.fail(SessionNotFoundError.of(sessionId))
      })

    const register = <S, E>(
      start: Effect.Effect<S, E, Scope.Scope>,
      live: (started: S, scope: Scope.Closeable) => StoryLive
    ) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const scope = yield* Scope.fork(layerScope)
          const timed = start.pipe(
            Effect.timeoutOrElse({
              duration: commandTimeout,
              orElse: () =>
                Effect.fail(
                  new StoryVmError({ message: `The story never reached its first passage: opening it ${overran}` })
                ),
            })
          )
          const started = yield* restore(timed).pipe(
            Scope.provide(scope),
            Effect.provideService(Scheduler.Scheduler, layerScheduler),
            Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause)))
          )
          const sessionId = SessionId.make(`session-${++sessionCount}`)
          sessions.set(sessionId, live(started, scope))
          yield* Scope.addFinalizer(
            scope,
            Effect.sync(() => sessions.delete(sessionId))
          )
          return { sessionId, started }
        })
      )

    const bounded = <A>(
      sessionId: SessionId,
      scope: Scope.Closeable,
      exchange: Effect.Effect<A, GuestSessionEndedError>
    ) =>
      Effect.gen(function* () {
        let hung = false
        const watchdog = yield* Effect.forkIn(
          Effect.interruptible(
            Effect.sleep(commandTimeout).pipe(
              Effect.andThen(
                Effect.sync(() => {
                  hung = true
                })
              ),
              Effect.andThen(Scope.close(scope, Exit.void))
            )
          ).pipe(Effect.provideService(Scheduler.Scheduler, layerScheduler)),
          layerScope
        )
        return yield* exchange.pipe(
          Effect.onExit(() => (hung ? Effect.asVoid(Fiber.await(watchdog)) : Fiber.interrupt(watchdog))),
          Effect.mapError((error) =>
            hung
              ? new SessionNotFoundError({
                  sessionId,
                  message: `The story session ${sessionId} was closed: a command ${overran} in the VM`,
                })
              : sessionEnded(sessionId)(error)
          )
        )
      })

    const closeSession = (sessionId: SessionId) =>
      Effect.suspend(() => {
        const live = sessions.get(sessionId)
        return live === undefined ? Effect.void : Scope.close(live.scope, Exit.void)
      }).pipe(Effect.withSpan("StoryVm.closeSession"))

    const compileStory = (story: StoryId, source: string | null): Effect.Effect<string, ScriptCompileError> => {
      if (source === null) return Effect.succeed(canonicalStoryJs(story))
      const entry = entryFunctionOf(story)
      const pattern = new RegExp(`^function ${entry}\\(`, "m")
      return stripper.strip(source).pipe(
        Effect.mapError(
          (error) => new ScriptCompileError({ message: error.message, line: error.location?.line ?? null })
        ),
        Effect.filterOrFail(
          (js) => pattern.test(js),
          () =>
            new ScriptCompileError({
              message: `The story must declare \`function ${entry}(story)\` at the top level`,
              line: null,
            })
        )
      )
    }

    const sealOpening = (story: StoryId, source: string | null) =>
      Effect.gen(function* () {
        const js = yield* compileStory(story, source)
        const lines = js.split("\n").length
        const raw = yield* runtimeFor(story)
          .execute(storyUnitProgram(story, js))
          .pipe(
            Effect.mapError((error): ScriptCompileError | StoryVmError =>
              error._tag === "VmExecutionError" && error.location !== undefined && error.location.line <= lines
                ? new ScriptCompileError({ message: `${error.kind}: ${error.message}`, line: error.location.line })
                : new StoryVmError({ message: error.message })
            )
          )
        const seal = yield* Schema.decodeUnknownEffect(UnitSeal)(raw).pipe(
          Effect.mapError(() => new StoryVmError({ message: "The story's unit didn't seal its opening" }))
        )
        return { ...seal, js, lines }
      })

    const diagnoseOpening = (
      story: StoryId,
      js: string,
      lines: number,
      fallback: StoryVmError
    ): Effect.Effect<never, ScriptCompileError | StoryVmError> =>
      /timeout|budget|ran longer/i.test(fallback.message)
        ? Effect.fail(fallback)
        : runtimeFor(story)
            .execute(storyDiagnoseProgram(story, js))
            .pipe(
              Effect.matchEffect({
                onSuccess: () => Effect.fail(fallback),
                onFailure: (error) =>
                  Effect.fail(
                    error._tag === "VmExecutionError" && error.location !== undefined && error.location.line <= lines
                      ? new ScriptCompileError({
                          message: `${error.kind}: ${error.message}`,
                          line: error.location.line,
                        })
                      : fallback
                  ),
              })
            )

    const startStoryAt = (story: StoryId, rootToken: string, bookmark: boolean, timeout: Duration.Input | undefined) =>
      Effect.gen(function* () {
        const session = yield* makeGuestSession<StoryCommand>({
          program: storyDriverProgram,
          bindings: storyBindings({ rootToken }),
          continuationKey: ContinuationKeys[story],
          timeout,
          maxOutputBytes: MaxOutputBytes,
          closeCommand: { op: "close" },
        }).pipe(
          Effect.mapError((error): StoryVmError | InvalidBookmarkError =>
            bookmark ? wakeFailure(error.message) : vmFailure(error)
          )
        )
        yield* scriptFailure(session.greeting)
        const unpacked = unpackStoryView(yield* decode(StoryViewWire, session.greeting, "the story's first passage"))
        return {
          session,
          root: unpacked.view,
          ...(unpacked.askLine === undefined ? {} : { askLine: unpacked.askLine }),
          ...(unpacked.returnLine === undefined ? {} : { returnLine: unpacked.returnLine }),
        }
      })

    const startStory = (
      story: StoryId,
      source: string | null,
      token: SealToken | null,
      timeout: Duration.Input | undefined
    ) =>
      token !== null
        ? startStoryAt(story, token, true, timeout)
        : Effect.flatMap(sealOpening(story, source), (seal) =>
            startStoryAt(story, seal.token, false, timeout).pipe(
              Effect.catchTag("StoryVmError", (error) =>
                source === null ? Effect.fail(error) : diagnoseOpening(story, seal.js, seal.lines, error)
              )
            )
          )

    const openStory = Effect.fn("StoryVm.openStory")(function* (
      story: StoryId,
      source: string | null,
      token: SealToken | null
    ) {
      const { sessionId, started } = yield* register(
        startStory(story, source, token, LiveSession),
        (started, scope): StoryLive => {
          const root: StoryNode = {
            id: StoryNodeId.make(0),
            parentId: null,
            choice: null,
            label: null,
            view: started.root,
            ...(started.askLine === undefined ? {} : { askLine: started.askLine }),
            ...(started.returnLine === undefined ? {} : { returnLine: started.returnLine }),
          }
          return { story, session: started.session, scope, nodes: new Map([[root.id, root]]), edges: new Map() }
        }
      )
      return {
        sessionId,
        root: started.root,
        ...(started.askLine === undefined ? {} : { rootAskLine: started.askLine }),
        ...(started.returnLine === undefined ? {} : { rootReturnLine: started.returnLine }),
      }
    })

    const peekStory = Effect.fn("StoryVm.peekStory")(function* (story: StoryId, token: SealToken | null) {
      return yield* Effect.scoped(Effect.map(startStory(story, null, token, ShortTimeout), ({ root }) => root)).pipe(
        Effect.catchTag("ScriptCompileError", (error) => Effect.fail(new StoryVmError({ message: error.message })))
      )
    })

    const chooseStory = Effect.fn("StoryVm.chooseStory")(function* (
      sessionId: SessionId,
      from: StoryNodeId,
      choice: number
    ) {
      const live = yield* sessionOf(sessionId)
      return yield* live.session.transaction(({ exchange }) =>
        Effect.gen(function* () {
          const parent = live.nodes.get(from)
          if (parent === undefined) return yield* new StoryVmError({ message: "There is no such passage" })
          if (parent.view.kind !== "passage") return yield* new StoryVmError({ message: "That branch has ended" })
          const label = parent.view.choices[choice]
          if (label === undefined) return yield* new StoryVmError({ message: "There is no such choice" })
          const edge = `${from}:${choice}`
          const known = live.edges.get(edge)
          if (known !== undefined) return live.nodes.get(known)!
          const child = StoryNodeId.make(live.nodes.size)
          return yield* Effect.uninterruptible(
            bounded(sessionId, live.scope, exchange({ op: "choose", id: from, child, choice })).pipe(
              Effect.flatMap((reply) => decode(StoryViewWire, reply, "a choice")),
              Effect.map((wire) => {
                const { askLine, returnLine, view } = unpackStoryView(wire)
                const node: StoryNode = {
                  id: child,
                  parentId: from,
                  choice,
                  label,
                  view,
                  ...(askLine === undefined ? {} : { askLine }),
                  ...(returnLine === undefined ? {} : { returnLine }),
                }
                live.nodes.set(child, node)
                live.edges.set(edge, child)
                return node
              })
            )
          )
        })
      )
    })

    const pathStory = Effect.fn("StoryVm.pathStory")(function* (
      sessionId: SessionId,
      from: StoryNodeId,
      choices: ReadonlyArray<number>
    ) {
      const out: Array<StoryNode> = []
      let at = from
      for (const choice of choices) {
        const node = yield* chooseStory(sessionId, at, choice)
        out.push(node)
        at = node.id
      }
      return out
    })

    const sealStory = Effect.fn("StoryVm.sealStory")(function* (sessionId: SessionId, node: StoryNodeId) {
      const live = yield* sessionOf(sessionId)
      return yield* live.session.transaction(({ exchange }) =>
        live.nodes.get(node)?.view.kind !== "passage"
          ? Effect.fail(new StoryVmError({ message: "Only a passage that is waiting for a choice can be sealed" }))
          : bounded(sessionId, live.scope, exchange({ op: "seal", id: node })).pipe(
              Effect.flatMap((reply) => decode(StorySeal, reply, "a seal"))
            )
      )
    })

    const replayWitness = (story: StoryId, rootToken: string, path: ReadonlyArray<number>) =>
      runtimeFor(story)
        .execute(storyReplayProgram, { bindings: storyBindings({ rootToken, path: [...path] }) })
        .pipe(
          Effect.mapError(vmFailure),
          Effect.flatMap((raw) => decode(ReplayResult, raw, "a witness replay")),
          Effect.catchTag("StoryVmError", () => Effect.succeed<ReplayResult>({ _tag: "DidNotEnd" }))
        )

    const disprovedWitnesses = Effect.fnUntraced(function* (
      story: StoryId,
      rootToken: string,
      report: typeof StoryProofReply.Type
    ) {
      const disproved: Record<string, string> = {}
      for (const [ending, witness] of Object.entries(report.endings)) {
        const replayed = yield* replayWitness(story, rootToken, witness.path)
        if (replayed._tag !== "Ended" || replayed.ending !== ending) disproved[ending] = replayedInstead(replayed)
      }
      return disproved
    })

    const inconclusiveReason = (
      seal: typeof UnitSeal.Type,
      report: typeof StoryProofReply.Type,
      disproved: Readonly<Record<string, string>>
    ): string | null => {
      if (seal.sharedState || report.sharedState) return SharedStateReason
      if (seal.nondeterministic || report.nondeterministic) return NondeterministicReason
      if (report.crossBranch !== null) return crossBranchReason(report.crossBranch)
      const [first] = Object.entries(disproved)
      return first === undefined ? null : witnessMismatchReason(first[0], first[1])
    }

    const proveStory = Effect.fn("StoryVm.proveStory")(function* (
      story: StoryId,
      source: string | null,
      options?: StoryProofOptions
    ) {
      return yield* Effect.scoped(
        Effect.gen(function* () {
          const [elapsed, { disproved, inconclusive, nondeterministic, report, sharedState }] = yield* Effect.timed(
            Effect.gen(function* () {
              const seal = yield* sealOpening(story, source)
              const { session } = yield* startStoryAt(story, seal.token, false, ShortTimeout).pipe(
                Effect.catchTag("InvalidBookmarkError", (error) =>
                  Effect.fail(new StoryVmError({ message: error.message }))
                ),
                Effect.catchTag("StoryVmError", (error) =>
                  source === null ? Effect.fail(error) : diagnoseOpening(story, seal.js, seal.lines, error)
                )
              )
              const reply = yield* session
                .transaction(({ exchangeCancellable }) =>
                  exchangeCancellable({ op: "prove", maxStates: proofBudget(options) })
                )
                .pipe(Effect.mapError(vmFailure))
              yield* scriptFailure(reply)
              const report = yield* decode(StoryProofReply, reply, "the proof")
              const disproved = yield* disprovedWitnesses(story, seal.token, report)
              const inconclusive = inconclusiveReason(seal, report, disproved)
              return {
                disproved,
                inconclusive,
                report,
                sharedState: seal.sharedState || report.sharedState,
                nondeterministic: seal.nondeterministic || report.nondeterministic,
              }
            })
          )
          return {
            ...report,
            sharedState,
            nondeterministic,
            inconclusive,
            disproved,
            durationMs: Duration.toMillis(elapsed),
          }
        })
      )
    })

    return {
      openStory,
      peekStory,
      chooseStory,
      pathStory,
      sealStory,
      proveStory,
      closeSession,
    } satisfies StoryVmApi
  }
)

export const makeInlineStoryVmWithStripper: Effect.Effect<StoryVmApi, never, Scope.Scope> = makeInlineStoryVm.pipe(
  Effect.provide(TypeScriptStripper.layer)
)

export const StoryVmInline: Layer.Layer<StoryVm> = Layer.effect(StoryVm, makeInlineStoryVmWithStripper)
