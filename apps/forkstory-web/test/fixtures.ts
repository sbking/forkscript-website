import { Command, Component, Router } from "@effect/ui"
import type { Steps } from "@effect/ui/testing"
import { Effect, Layer, Option, Schema, Predicate } from "effect"
import { Base64Url } from "effect/encoding"

import type { ChooseStory } from "#commands/choose-story"
import { ClearHash } from "#commands/clear-hash"
import { CloseSession } from "#commands/close-session"
import type { CopyBookmark } from "#commands/copy-bookmark"
import type { OpenStory } from "#commands/open-story"
import type { ProveStory } from "#commands/prove-story"
import type { PublishBookmark } from "#commands/publish-bookmark"
import type { SealStory } from "#commands/seal-story"
import { WriteHash } from "#commands/write-hash"
import { SealMagic, SealTokenSchema } from "#domain/seal-token"
import type { SealToken } from "#domain/seal-token"
import { StoryVm } from "#services/story-vm"

import { AppCommandLayers, WaitBeforeDismissal } from "../src/app-commands.ts"
import type { AppMessage } from "../src/app-message.ts"
import { AppMessageSchema } from "../src/app-message.ts"
import type { AppNoDeps } from "../src/app.ts"
import { LoadInitialStage } from "../src/queries/initial-stage.ts"
import { AppRouteSchema } from "../src/routes.ts"
import type { AppRoute } from "../src/routes.ts"
import { Bookmarks } from "../src/services/bookmarks.ts"
import { StoryVmInline } from "../src/services/inline-story-vm.ts"

export const TestPlatform = Layer.mergeAll(StoryVmInline, Bookmarks.layerMemory())

const verifiedStories = Layer.effect(
  StoryVm,
  Effect.gen(function* verifyStories() {
    const vm = yield* StoryVm
    const glass = yield* Effect.orDie(vm.proveStory("glass-ledger", null))
    const room = yield* Effect.orDie(vm.proveStory("room-4b", null))

    return StoryVm.of({
      ...vm,
      proveStory: (story, source, options) => {
        if (source === null && options === undefined) {
          return Effect.succeed(story === "glass-ledger" ? glass : room)
        }

        return vm.proveStory(story, source, options)
      },
    })
  })
).pipe(Layer.provide(StoryVmInline))

export const PreparedPlatform = Layer.mergeAll(verifiedStories, Bookmarks.layerMemory())

export const TestServices = Layer.mergeAll(...AppCommandLayers, LoadInitialStage.layer).pipe(
  Layer.provideMerge(PreparedPlatform)
)

export const routeAt = (url: string): AppRoute => Option.getOrThrow(AppRouteSchema.parse(url))

export const fakeToken = (body: string): SealToken => {
  const bytes = new TextEncoder().encode(`${SealMagic}${body.padEnd(64, ".")}`)

  return SealTokenSchema.make(Base64Url.encode(bytes))
}

type TestContext = Layer.Success<typeof TestServices>

type StoryCommand =
  | typeof ChooseStory
  | typeof CopyBookmark
  | typeof OpenStory
  | typeof ProveStory
  | typeof PublishBookmark
  | typeof SealStory
  | typeof WriteHash

const isStoryCommand = (
  command: Steps.Pending<AppMessage>["command"],
  definition: StoryCommand
): command is Command.Issued<AppMessage | Component.Noop, TestContext, never, "Effect"> =>
  Predicate.isTagged(command, "Effect") && command.name === Command.nameOf(definition)

export const settle = (steps: Steps.Steps<typeof AppNoDeps>, definition: StoryCommand) =>
  Effect.gen(function* fixturesStep1() {
    const name = Command.nameOf(definition)
    const entry = steps.pending.find((pending) => pending.status === "running" && pending.command.name === name)

    if (entry === undefined) {
      return yield* Effect.die(
        new Error(`No running ${name}; pending: ${steps.pending.map((pending) => pending.command.name).join(", ")}`)
      )
    }

    const { command } = entry

    if (!isStoryCommand(command, definition)) {
      return yield* Effect.die(new Error(`${name} is not the expected story command`))
    }

    const result = yield* command.effect
    steps.resolve(definition, result)

    return result
  })

const ToastArgs = Schema.Struct({ seq: Schema.Int })

export const drain = <S extends Steps.Steps.Any>(steps: S) => {
  for (let guard = 0; guard < 32; guard += 1) {
    const pending = steps.pending.find((entry) => entry.status === "running")

    if (pending === undefined) {
      return steps
    }

    const { name } = pending.command

    if (name === Command.nameOf(WaitBeforeDismissal)) {
      const { seq } = Schema.decodeUnknownSync(ToastArgs)(pending.command.args)
      steps.resolve(WaitBeforeDismissal, AppMessageSchema.CompletedWaitBeforeDismissal({ seq }))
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

export const present = <T>(value: T | null | undefined): T => {
  if (value === null || value === undefined) {
    throw new Error("Expected a value")
  }

  return value
}
