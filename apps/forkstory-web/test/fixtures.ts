/** The services the tests run with, and helpers that answer a story's pending Commands with their real work. */
import { Command, Component, Router } from "@effect/ui"
import type { Steps } from "@effect/ui/testing"
import { Effect, Layer, Option, Schema } from "effect"
import { Base64Url } from "effect/encoding"

import { SealMagic, SealToken } from "#domain/SealToken"

import { AppCommandLayers, ClearHash, CloseSession, WaitBeforeDismissal, WriteHash } from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import { LoadInitialStage } from "../src/queries/InitialStage.ts"
import { AppRoute } from "../src/routes.ts"
import { Bookmarks } from "../src/services/Bookmarks.ts"
import { StoryVmInline } from "../src/services/InlineStoryVm.ts"

/** What `entry.server.ts` provides: the VM in-process, and an in-memory hash and clipboard. */
export const TestPlatform = Layer.mergeAll(StoryVmInline, Bookmarks.layerMemory())

/** Every Command and query implementation over the test platform. */
export const TestServices = Layer.mergeAll(...AppCommandLayers, LoadInitialStage.layer).pipe(
  Layer.provideMerge(TestPlatform)
)

export const routeAt = (url: string): AppRoute => Option.getOrThrow(AppRoute.parse(url))

/** A token shaped like a sealed continuation (`FRKSEAL1`, then bytes no VM can open), for the parsers. */
export const fakeToken = (body: string): SealToken => {
  const bytes = new TextEncoder().encode(`${SealMagic}${body.padEnd(64, ".")}`)
  return SealToken.make(Base64Url.encode(bytes))
}

type TestContext = Layer.Success<typeof TestServices>

/**
 * Runs the oldest running `definition` Command a story or scene holds with its real implementation, against the
 * test layer's VM, and resolves it with what the body returned: the story sees exactly what the app would.
 */
export const settle = <S extends Steps.Steps.Any>(steps: S, definition: Command.Definition.Any) =>
  Effect.gen(function* () {
    const name = Command.nameOf(definition)
    const entry = steps.pending.find((pending) => pending.status === "running" && pending.command.name === name)
    if (entry === undefined) {
      return yield* Effect.die(
        new Error(`No running ${name}; pending: ${steps.pending.map((pending) => pending.command.name).join(", ")}`)
      )
    }
    const { command } = entry
    if (command._tag !== "Effect") return yield* Effect.die(new Error(`${name} is a stream Command`))
    // A Service Command's body already returns the component's message, so its result is its message.
    const work: Effect.Effect<unknown, never, TestContext> = command.effect
    const result = yield* work
    steps.resolve(definition, result)
    return result
  })

const ToastArgs = Schema.Struct({ seq: Schema.Int })

/**
 * Settles what a story leaves running that its test isn't about: a toast's wait (as if it ran out), navigations
 * (which a story has no router for), and hash and session clean-ups.
 */
export const drain = <S extends Steps.Steps.Any>(steps: S) => {
  for (let guard = 0; guard < 32; guard++) {
    const pending = steps.pending.find((entry) => entry.status === "running")
    if (pending === undefined) return steps
    const name = pending.command.name
    if (name === Command.nameOf(WaitBeforeDismissal)) {
      const { seq } = Schema.decodeUnknownSync(ToastArgs)(pending.command.args)
      steps.resolve(WaitBeforeDismissal, AppMessage.CompletedWaitBeforeDismissal({ seq }))
    } else if (name === Command.nameOf(Router.Push)) {
      steps.resolve(Router.Push, "navigated")
    } else if (name === Command.nameOf(Router.Replace)) {
      steps.resolve(Router.Replace, "navigated")
    } else if (name === Command.nameOf(ClearHash)) {
      steps.resolve(ClearHash, Component.noop)
    } else if (name === Command.nameOf(WriteHash)) {
      steps.resolve(WriteHash, Component.noop)
    } else if (name === Command.nameOf(CloseSession)) {
      steps.resolve(CloseSession, Component.noop)
    } else {
      throw new Error(`drain: ${name} is still running; the test should settle it`)
    }
  }
  return steps
}
