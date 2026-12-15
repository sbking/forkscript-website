import { makeGuestRuntime, makeGuestSession, TypeScriptStripper } from "@forkscript-website/forkscript-runtime"
import type { GuestSession, GuestSessionEndedError, VmError } from "@forkscript-website/forkscript-runtime"
import { Context, Duration, Effect, Exit, Fiber, Layer, Match, Predicate, Schema, Scheduler, Scope } from "effect"

import { InvalidBookmarkError } from "#domain/invalid-bookmark-error"
import { ScriptCompileError } from "#domain/script-compile-error"
import { SessionNotFoundError } from "#domain/session-not-found-error"
import {
  crossBranchReason,
  NondeterministicReason,
  proofBudget,
  SharedStateReason,
  StoryNodeIdSchema,
  StoryProofReply,
  StorySealSchema,
  witnessMismatchReason,
} from "#domain/story-types"
import type { StoryNode, StoryNodeId, StoryProofOptions } from "#domain/story-types"
import { StoryVmError } from "#domain/story-vm-error"

import {
  canonicalStoryJs,
  ContinuationKeys,
  entryFunctionOf,
  storyBindings,
  storyDiagnoseProgram,
  storyDriverProgram,
  storyReplayProgram,
  storyUnitProgram,
} from "../domain/programs.ts"
import { SessionIdSchema } from "../domain/seal-token.ts"
import type { SealToken, SessionId, StoryId } from "../domain/seal-token.ts"
import type { StoryCommand } from "../guest/story.handler.guest.ts"
import { StoryVm } from "./story-vm.ts"
import type { StoryVmApi } from "./story-vm.ts"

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

type GuestReply = GuestSession<StoryCommand>["greeting"]

const scriptFailure = (reply: GuestReply): Effect.Effect<void, ScriptCompileError> =>
  isScriptErrorReply(reply) ? Effect.fail(new ScriptCompileError({ message: reply.error, line: null })) : Effect.void

const decode = <S extends Schema.Decoder<unknown>>(schema: S, reply: GuestReply, what: string) =>
  isErrorReply(reply)
    ? Effect.fail(new StoryVmError({ message: reply.error }))
    : Schema.decodeUnknownEffect(schema)(reply).pipe(
        Effect.mapError(
          (failure) => new StoryVmError({ message: `The VM answered ${what} outside its protocol: ${failure.message}` })
        )
      )

const vmFailure = (error: VmError | GuestSessionEndedError): StoryVmError =>
  new StoryVmError({ message: error.message })

const sessionEnded =
  (sessionId: SessionId) =>
  (error: GuestSessionEndedError): SessionNotFoundError =>
    new SessionNotFoundError({
      sessionId,
      message: `The story session ${sessionId} has ended: ${error.message.replace(/\.$/u, "")}`,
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

const unpackStoryView = (wire: typeof StoryViewWire.Type) => {
  if (wire.kind === "ending") {
    const { returnLine, ...view } = wire

    return { view, returnLine, askLine: undefined }
  }

  const { askLine, ...view } = wire

  return { view, askLine, returnLine: undefined }
}

const UnitSeal = Schema.Struct({ token: Schema.String, sharedState: Schema.Boolean, nondeterministic: Schema.Boolean })

const DidNotEnd = Schema.TaggedStruct("DidNotEnd", {})

const ReplayResultSchema = Schema.Union([
  Schema.TaggedStruct("Ended", { ending: Schema.String }),
  Schema.TaggedStruct("UnavailableChoice", { choice: Schema.Int }),
  DidNotEnd,
])

type ReplayResult = typeof ReplayResultSchema.Type

const replayedInstead = (result: ReplayResult) =>
  Match.value(result).pipe(
    Match.tagsExhaustive({
      Ended: ({ ending }) => ending,
      UnavailableChoice: ({ choice }) => `a passage without choice ${choice + 1}`,
      DidNotEnd: () => "no ending",
    })
  )

const wakeFailure = (message: string): InvalidBookmarkError =>
  new InvalidBookmarkError({
    message: /authenticat|tamper|continuation key/iu.test(message)
      ? "This bookmark is damaged, or was sealed for the other story"
      : `This bookmark didn't wake: ${message.replace(/^The guest program stopped: /u, "")}`,
  })

interface StoryLive {
  readonly story: StoryId
  readonly session: GuestSession<StoryCommand>
  readonly scope: Scope.Closeable
  readonly nodes: Map<StoryNodeId, StoryNode>
  readonly edges: Map<string, StoryNodeId>
}

const inconclusiveReason = (
  seal: typeof UnitSeal.Type,
  report: typeof StoryProofReply.Type,
  disproved: Readonly<Record<string, string>>
): string | null => {
  if (seal.sharedState || report.sharedState) {
    return SharedStateReason
  }

  if (seal.nondeterministic || report.nondeterministic) {
    return NondeterministicReason
  }

  if (report.crossBranch !== null) {
    return crossBranchReason(report.crossBranch)
  }

  const [first] = Object.entries(disproved)

  return first === undefined ? null : witnessMismatchReason(first[0], first[1])
}

export const makeInlineStoryVm: Effect.Effect<StoryVmApi, never, Scope.Scope | TypeScriptStripper> = Effect.gen(
  function* inlineStoryVmStep1() {
    const layerScope = yield* Effect.scope
    const scheduler = Layer.succeed(Scheduler.Scheduler, yield* Scheduler.Scheduler)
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

        return live === undefined ? Effect.fail(SessionNotFoundError.of(sessionId)) : Effect.succeed(live)
      })

    const register = <S, E>(
      start: Effect.Effect<S, E, Scope.Scope>,
      live: (started: S, scope: Scope.Closeable) => StoryLive
    ) =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* inlineStoryVmStep2() {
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
            Effect.provide(scheduler),
            Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause)))
          )

          sessionCount += 1
          const sessionId = SessionIdSchema.make(`session-${sessionCount}`)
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
      Effect.gen(function* inlineStoryVmStep3() {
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
          ).pipe(Effect.provide(scheduler)),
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
      if (source === null) {
        return Effect.succeed(canonicalStoryJs(story))
      }

      const entry = entryFunctionOf(story)
      const pattern = new RegExp(`^function ${entry}\\(`, "mu")

      return stripper.strip(source).pipe(
        Effect.mapError(
          (failure) => new ScriptCompileError({ message: failure.message, line: failure.location?.line ?? null })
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
      Effect.gen(function* inlineStoryVmStep4() {
        const js = yield* compileStory(story, source)
        const lines = js.split("\n").length

        const raw = yield* runtimeFor(story)
          .execute(storyUnitProgram(story, js))
          .pipe(
            Effect.mapError((error): ScriptCompileError | StoryVmError =>
              Predicate.isTagged(error, "VmExecutionError") &&
              error.location !== undefined &&
              error.location.line <= lines
                ? new ScriptCompileError({ message: `${error.kind}: ${error.message}`, line: error.location.line })
                : new StoryVmError({ message: error.message })
            )
          )

        const seal = yield* Schema.decodeUnknownEffect(UnitSeal)(raw).pipe(
          Effect.mapError(
            (failure) => new StoryVmError({ message: `The story could not seal its opening. ${failure.message}` })
          )
        )

        return { ...seal, js, lines }
      })

    const diagnoseOpening = (
      story: StoryId,
      js: string,
      lines: number,
      fallback: StoryVmError
    ): Effect.Effect<never, ScriptCompileError | StoryVmError> =>
      /timeout|budget|ran longer/iu.test(fallback.message)
        ? Effect.fail(fallback)
        : runtimeFor(story)
            .execute(storyDiagnoseProgram(story, js))
            .pipe(
              Effect.matchEffect({
                onSuccess: () => Effect.fail(fallback),
                onFailure: (error) =>
                  Effect.fail(
                    Predicate.isTagged(error, "VmExecutionError") &&
                      error.location !== undefined &&
                      error.location.line <= lines
                      ? new ScriptCompileError({
                          message: `${error.kind}: ${error.message}`,
                          line: error.location.line,
                        })
                      : fallback
                  ),
              })
            )

    const startStoryAt = (story: StoryId, rootToken: string, bookmark: boolean, timeout: Duration.Input | undefined) =>
      Effect.gen(function* inlineStoryVmStep5() {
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
          askLine: unpacked.askLine,
          returnLine: unpacked.returnLine,
        }
      })

    const startStory = (
      story: StoryId,
      source: string | null,
      token: SealToken | null,
      timeout: Duration.Input | undefined
    ) =>
      token === null
        ? Effect.flatMap(sealOpening(story, source), (seal) =>
            startStoryAt(story, seal.token, false, timeout).pipe(
              Effect.catchTag("StoryVmError", (failure) =>
                source === null ? Effect.fail(failure) : diagnoseOpening(story, seal.js, seal.lines, failure)
              )
            )
          )
        : startStoryAt(story, token, true, timeout)

    const openStory = Effect.fn("StoryVm.openStory")(function* inlineStoryVmStep6(
      story: StoryId,
      source: string | null,
      token: SealToken | null
    ) {
      const { sessionId, started } = yield* register(
        startStory(story, source, token, LiveSession),
        (opening, scope): StoryLive => {
          const root: StoryNode = {
            id: StoryNodeIdSchema.make(0),
            parentId: null,
            choice: null,
            label: null,
            view: opening.root,
            askLine: opening.askLine,
            returnLine: opening.returnLine,
          }

          return { story, session: opening.session, scope, nodes: new Map([[root.id, root]]), edges: new Map() }
        }
      )

      return {
        sessionId,
        root: started.root,
        rootAskLine: started.askLine,
        rootReturnLine: started.returnLine,
      }
    })

    const peekStory = Effect.fn("StoryVm.peekStory")(function* inlineStoryVmStep7(
      story: StoryId,
      token: SealToken | null
    ) {
      return yield* Effect.scoped(
        Effect.map(startStory(story, null, token, ShortTimeout), ({ root, askLine, returnLine }) => ({
          view: root,
          askLine: askLine ?? null,
          returnLine: returnLine ?? null,
        }))
      ).pipe(
        Effect.catchTag("ScriptCompileError", (error) => Effect.fail(new StoryVmError({ message: error.message })))
      )
    })

    const chooseStory = Effect.fn("StoryVm.chooseStory")(function* inlineStoryVmStep8(
      sessionId: SessionId,
      from: StoryNodeId,
      choice: number
    ) {
      const live = yield* sessionOf(sessionId)

      return yield* live.session.transaction(({ exchange }) =>
        Effect.gen(function* inlineStoryVmStep9() {
          const parent = live.nodes.get(from)

          if (parent === undefined) {
            return yield* new StoryVmError({ message: "There is no such passage" })
          }

          if (parent.view.kind !== "passage") {
            return yield* new StoryVmError({ message: "That branch has ended" })
          }

          const label = parent.view.choices[choice]

          if (label === undefined) {
            return yield* new StoryVmError({ message: "There is no such choice" })
          }

          const edge = `${from}:${choice}`
          const known = live.edges.get(edge)

          if (known !== undefined) {
            const existing = live.nodes.get(known)

            if (existing === undefined) {
              return yield* new StoryVmError({ message: "The selected branch is no longer available" })
            }

            return existing
          }

          const child = StoryNodeIdSchema.make(live.nodes.size)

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
                  askLine,
                  returnLine,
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

    const pathStory = Effect.fn("StoryVm.pathStory")(function* inlineStoryVmStep10(
      sessionId: SessionId,
      from: StoryNodeId,
      choices: readonly number[]
    ) {
      const out: StoryNode[] = []
      let at = from

      for (const choice of choices) {
        const node = yield* chooseStory(sessionId, at, choice)
        out.push(node)
        at = node.id
      }

      return out
    })

    const sealStory = Effect.fn("StoryVm.sealStory")(function* inlineStoryVmStep11(
      sessionId: SessionId,
      node: StoryNodeId
    ) {
      const live = yield* sessionOf(sessionId)

      return yield* live.session.transaction(({ exchange }) =>
        live.nodes.get(node)?.view.kind === "passage"
          ? bounded(sessionId, live.scope, exchange({ op: "seal", id: node })).pipe(
              Effect.flatMap((reply) => decode(StorySealSchema, reply, "a seal"))
            )
          : Effect.fail(new StoryVmError({ message: "Only a passage that is waiting for a choice can be sealed" }))
      )
    })

    const replayWitness = (story: StoryId, rootToken: string, path: readonly number[]) =>
      runtimeFor(story)
        .execute(storyReplayProgram, { bindings: storyBindings({ rootToken, path: [...path] }) })
        .pipe(
          Effect.mapError(vmFailure),
          Effect.flatMap((raw) => decode(ReplayResultSchema, raw, "a witness replay")),
          Effect.catchTag("StoryVmError", () => Effect.succeed<ReplayResult>(DidNotEnd.make({})))
        )

    const disprovedWitnesses = Effect.fnUntraced(function* inlineStoryVmStep12(
      story: StoryId,
      rootToken: string,
      report: typeof StoryProofReply.Type
    ) {
      const disproved: Record<string, string> = {}

      for (const [ending, witness] of Object.entries(report.endings)) {
        const replayed = yield* replayWitness(story, rootToken, witness.path)

        if (!Predicate.isTagged(replayed, "Ended") || replayed.ending !== ending) {
          disproved[ending] = replayedInstead(replayed)
        }
      }

      return disproved
    })

    const proveStory = Effect.fn("StoryVm.proveStory")(function* inlineStoryVmStep13(
      story: StoryId,
      source: string | null,
      options?: StoryProofOptions
    ) {
      return yield* Effect.scoped(
        Effect.gen(function* inlineStoryVmStep14() {
          const [elapsed, { disproved, inconclusive, nondeterministic, report, sharedState }] = yield* Effect.timed(
            Effect.gen(function* inlineStoryVmStep15() {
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
              const results = yield* decode(StoryProofReply, reply, "the proof")
              const mismatches = yield* disprovedWitnesses(story, seal.token, results)

              return {
                disproved: mismatches,
                inconclusive: inconclusiveReason(seal, results, mismatches),
                report: results,
                sharedState: seal.sharedState || results.sharedState,
                nondeterministic: seal.nondeterministic || results.nondeterministic,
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
