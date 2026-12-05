import { assert, describe, it } from "@effect/vitest"
import { Array as Arr, Effect, Exit, Fiber, Option, Predicate, Schema, Scope } from "effect"

import { makeGuestSession } from "../src/guest-session.ts"
import { failureOf } from "./failure-of.ts"

type Command =
  | { readonly op: "echo"; readonly value: number }
  | { readonly op: "spin" }
  | { readonly op: "quit" }
  | { readonly op: "throw" }
  | { readonly op: "close" }

const driver = `
let reply = { hello: greeting }
while (true) {
  const command = await exchange(reply)
  if (command.op === "close") return "closed"
  if (command.op === "quit") return "quit"
  if (command.op === "throw") throw new Error("boom")
  if (command.op === "echo") reply = { echo: command.value }
  else if (command.op === "spin") {
    let turns = 0
    while (!cancelled()) turns++
    reply = { cancelled: true }
  }
}
`

const EchoReply = Schema.Struct({ echo: Schema.Finite })

const decodeEchoReply = Schema.decodeUnknownEffect(EchoReply)

const open = (program = driver) =>
  makeGuestSession<Command>({ program, bindings: { greeting: "hi" }, closeCommand: { op: "close" } })

describe("GuestSession", () => {
  it.live("greets, then pairs every command with its reply", () =>
    Effect.gen(function* greetsThenPairs() {
      const session = yield* open()
      assert.deepStrictEqual(session.greeting, { hello: "hi" })
      assert.deepStrictEqual(yield* session.exchange({ op: "echo", value: 1 }), { echo: 1 })
      assert.deepStrictEqual(yield* session.exchange({ op: "echo", value: 2 }), { echo: 2 })
      assert.isFalse(yield* session.isEnded)
    })
  )

  it.live("a transaction holds the permit across read, exchange, and commit", () =>
    Effect.gen(function* holdsPermitAcrossTransaction() {
      const session = yield* open()
      let next = 0
      const committed: number[] = []
      yield* Effect.forEach(
        Arr.range(1, 24),
        () =>
          session.transaction(({ exchange }) =>
            Effect.gen(function* holdsPermitAcrossTransactionStep() {
              const id = next

              const reply = yield* exchange({ op: "echo", value: id }).pipe(
                Effect.flatMap(decodeEchoReply),
                Effect.orDie
              )

              next = id + 1
              committed.push(reply.echo)
            })
          ),
        { concurrency: "unbounded", discard: true }
      )
      assert.deepStrictEqual(committed, Arr.range(0, 23))
    })
  )

  it.live("every exchange after the program returns fails with the same ended error", () =>
    Effect.gen(function* failsAfterReturn() {
      const session = yield* open()
      const first = yield* failureOf(session.exchange({ op: "quit" }))
      assert.strictEqual(first._tag, "GuestSessionEndedError")
      assert.strictEqual(first.reason, "returned")

      for (const value of Arr.range(0, 2)) {
        const later = yield* failureOf(session.exchange({ op: "echo", value }))

        assert.strictEqual(later.reason, "returned")
      }

      assert.isTrue(yield* session.isEnded)
      assert.strictEqual(yield* session.result, "quit")
    })
  )

  it.live("a program that throws ends the session with its diagnostic", () =>
    Effect.gen(function* endsOnThrow() {
      const session = yield* open()
      const ended = yield* failureOf(session.exchange({ op: "throw" }))
      assert.strictEqual(ended.reason, "failed")
      assert.include(ended.message, "boom")
      const cancellable = yield* failureOf(session.exchangeCancellable({ op: "spin" }))
      assert.strictEqual(cancellable.reason, "failed")
      const result = yield* failureOf(session.result)
      assert.strictEqual(result._tag, "VmExecutionError")
    })
  )

  it.live("a program that fails before its greeting fails the open", () =>
    Effect.gen(function* failsOpenBeforeGreeting() {
      const error = yield* failureOf(open("throw new Error('no greeting')"))
      assert.strictEqual(error._tag, "GuestSessionEndedError")
      assert.strictEqual(error.reason, "failed")
      assert.include(error.message, "no greeting")
    })
  )

  it.live("interrupting a cancellable exchange cancels it in the VM and keeps replies paired", () =>
    Effect.gen(function* interruptsCancellableExchange() {
      const session = yield* open()
      const fiber = yield* Effect.forkChild(session.exchangeCancellable({ op: "spin" }))
      yield* Effect.yieldNow

      const exit = yield* Fiber.interrupt(fiber).pipe(Effect.andThen(Fiber.await(fiber)))
      assert.isTrue(Exit.hasInterrupts(exit))
      assert.deepStrictEqual(yield* session.exchange({ op: "echo", value: 7 }), { echo: 7 })
    })
  )

  it.live("closing the session sends the close command and ends every later exchange", () =>
    Effect.gen(function* closesSession() {
      const session = yield* open()
      yield* session.close
      assert.strictEqual(yield* session.result, "closed")
      const error = yield* failureOf(session.exchange({ op: "echo", value: 1 }))
      assert.strictEqual(error.reason, "closed")
    })
  )

  it.live("closing the outer scope stops a program that ignores the close command", () =>
    Effect.gen(function* stopsIgnoringProgram() {
      const scope = yield* Scope.make()
      const session = yield* open(`await exchange(null); while (true) {}`).pipe(Scope.provide(scope))
      const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void))
      const error = yield* failureOf(session.result)
      assert.strictEqual(error._tag, "GuestSessionEndedError")

      assert.strictEqual(Predicate.isTagged(error, "GuestSessionEndedError") ? error.reason : undefined, "closed")

      yield* Fiber.join(closing)
    })
  )

  it.live("closing the owner scope before the program starts fails a waiting open at once", () =>
    Effect.gen(function* closesBeforeStart() {
      const scope = yield* Scope.make()
      const opener = yield* Effect.forkChild(open().pipe(Scope.provide(scope)), { startImmediately: true })
      yield* Scope.close(scope, Exit.void).pipe(Effect.timeout("1 second"))
      const exit = yield* Fiber.await(opener).pipe(Effect.timeout("1 second"))
      assert.isTrue(Exit.isFailure(exit))
      const error = yield* failureOf(Fiber.join(opener))
      assert.strictEqual(error._tag, "GuestSessionEndedError")
      assert.strictEqual(error.reason, "closed")
    })
  )

  it.live("closing the owner scope while a running program has not greeted fails a waiting open at once", () =>
    Effect.gen(function* closesBeforeGreeting() {
      const scope = yield* Scope.make()
      const opener = yield* Effect.forkChild(open(`while (true) {}`).pipe(Scope.provide(scope)))
      yield* Effect.yieldNow

      assert.isUndefined(opener.pollUnsafe())
      yield* Scope.close(scope, Exit.void).pipe(Effect.timeout("1 second"))
      const error = yield* failureOf(Fiber.join(opener).pipe(Effect.timeout("1 second")))
      assert.strictEqual(error._tag, "GuestSessionEndedError")

      assert.strictEqual(Predicate.isTagged(error, "GuestSessionEndedError") ? error.reason : undefined, "closed")
    })
  )

  it.live("exchanges on an ended session fail without queueing commands for the program", () =>
    Effect.gen(function* failsWithoutQueueing() {
      const session = yield* open()
      yield* failureOf(session.exchange({ op: "quit" }))

      const errors = yield* Effect.forEach(
        Arr.range(1, 16),
        (value) => failureOf(session.exchangeCancellable({ op: "echo", value })),
        { concurrency: "unbounded" }
      ).pipe(Effect.timeout("1 second"))

      assert.isTrue(errors.every((error) => error.reason === "returned"))
    })
  )

  it.live("a transaction builds its effect only once it holds the permit", () =>
    Effect.gen(function* buildsTransactionLazily() {
      const session = yield* open()
      let next = 0
      const seen: number[] = []
      yield* Effect.forEach(
        Arr.range(1, 12),
        () =>
          session.transaction(({ exchange }) => {
            const id = next

            return exchange({ op: "echo", value: id }).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  seen.push(id)
                  next = id + 1
                })
              )
            )
          }),
        { concurrency: "unbounded", discard: true }
      )
      assert.deepStrictEqual(seen, Arr.range(0, 11))
    })
  )

  it.live("giving up on an open stops its program instead of leaving it to the outer scope", () =>
    Effect.gen(function* givesUpOnOpen() {
      const scope = yield* Scope.make()

      const opened = yield* open(`while (true) {}`).pipe(
        Scope.provide(scope),
        Effect.timeoutOption("50 millis"),
        Effect.timeout("1 second")
      )

      assert.isTrue(Option.isNone(opened))
      yield* Scope.close(scope, Exit.void).pipe(Effect.timeout("1 second"))
    })
  )
})
