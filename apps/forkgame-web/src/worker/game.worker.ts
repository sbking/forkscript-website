/**
 * The Forkgame VM's module Web Worker: the inline VM behind a message protocol, so Foresight's search runs off the
 * page's thread and the canvas keeps animating. Each call runs in its own fiber; a `cancel` interrupts it, which
 * stops a search inside the VM and keeps the session.
 */
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Cause, Effect, Exit, Fiber, Option, Stream } from "effect"

import { type ForkGameError, GameVmError } from "../domain/GameState.ts"
import { makeInlineGameVm } from "../services/InlineGameVm.ts"
import { decodeEnvelope, encodeReply, type VmRequest } from "../services/VmWorkerProtocol.ts"

// The VM yields between bytecode slices with `setImmediate`, which a Worker lacks: install it before the VM starts.
installBrowserYieldShim()

const program = Effect.gen(function* () {
  const vm = yield* makeInlineGameVm
  const calls = new Map<number, Fiber.Fiber<unknown, ForkGameError>>()

  const run = (request: VmRequest): Effect.Effect<unknown, ForkGameError> => {
    switch (request._tag) {
      case "Ping":
        return Effect.succeed("ready")
      case "Open":
        return vm.openSession(request.level, Option.fromNullishOr(request.token))
      case "Step":
        return vm.step(request.sessionId, request.from, request.move)
      case "JumpTo":
        return vm.jumpTo(request.sessionId, request.id)
      case "Foresight":
        return vm.foresight(request.sessionId, request.id, Option.fromNullishOr(request.bounds))
      case "Seal":
        return vm.sealSave(request.sessionId, request.id)
      case "Peek":
        return vm.peekSession(request.level, Option.fromNullishOr(request.token))
      case "Prove":
        return vm.proveLevel(request.level, Option.fromNullishOr(request.bounds))
      case "Close":
        return vm.closeSession(request.sessionId).pipe(Effect.as(null))
    }
  }

  /**
   * Answers one call when its fiber ends: its value, its typed failure, or, when the page cancelled it, a failure the
   * page only uses to forget the call (see `VmWorkerConnection.call`'s `release`). Observing the fiber answers even a
   * call cancelled before it started.
   */
  const answer = (id: number) => (exit: Exit.Exit<unknown, ForkGameError>) => {
    calls.delete(id)
    if (Exit.isSuccess(exit)) return self.postMessage(encodeReply({ id, ok: true, value: exit.value }))
    const error = Cause.hasInterruptsOnly(exit.cause)
      ? new GameVmError({ message: "Cancelled by the page" })
      : Option.getOrElse(
          Cause.findErrorOption(exit.cause),
          () => new GameVmError({ message: Cause.pretty(exit.cause) })
        )
    self.postMessage(encodeReply({ id, ok: false, error }))
  }

  yield* Stream.fromEventListener<MessageEvent<unknown>>(self, "message").pipe(
    Stream.runForEach((event) =>
      Option.match(decodeEnvelope(event.data), {
        onNone: () => Effect.void,
        onSome: (envelope) => {
          if (envelope.kind === "cancel") {
            const fiber = calls.get(envelope.id)
            return fiber === undefined ? Effect.void : Effect.forkDetach(Fiber.interrupt(fiber)).pipe(Effect.asVoid)
          }
          return Effect.forkChild(run(envelope.request)).pipe(
            Effect.tap((fiber) =>
              Effect.sync(() => {
                calls.set(envelope.id, fiber)
                fiber.addObserver(answer(envelope.id))
              })
            ),
            Effect.asVoid
          )
        },
      })
    )
  )
})

Effect.runFork(Effect.scoped(program))
