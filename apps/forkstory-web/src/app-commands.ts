import { Command, Router } from "@effect/ui"
import { Duration, Effect, Schema } from "effect"

import { ChooseStory } from "#commands/choose-story"
import { ClearHash } from "#commands/clear-hash"
import { CloseSession } from "#commands/close-session"
import { CopyBookmark } from "#commands/copy-bookmark"
import { OpenStory } from "#commands/open-story"
import { ProveStory } from "#commands/prove-story"
import { PublishBookmark } from "#commands/publish-bookmark"
import { ReadHash } from "#commands/read-hash"
import { SealStory } from "#commands/seal-story"
import { WriteHash } from "#commands/write-hash"

import { AppMessageSchema } from "./app-message.ts"
import { AppRouteSchema } from "./routes.ts"
import type { AppRoute } from "./routes.ts"

export const ToastMs = 3600

export const WaitBeforeDismissal = Command.make(
  "forkstory/WaitBeforeDismissal",
  { args: { seq: Schema.Int }, mode: "switch" },
  ({ seq }) => Effect.as(Effect.sleep(Duration.millis(ToastMs)), AppMessageSchema.CompletedWaitBeforeDismissal({ seq }))
)

export const navigate = (route: AppRoute) => Router.push(AppRouteSchema, route).pipe(Command.asNoop)

export const replaceRoute = (route: AppRoute) => Router.replace(AppRouteSchema, route).pipe(Command.asNoop)

export const demosHref = "/"

export const loadDemos = Router.Load.make({ href: demosHref }).pipe(Command.asNoop)

export const AppCommandLayers = [
  OpenStory.layer,
  ChooseStory.layer,
  SealStory.layer,
  ProveStory.layer,
  CloseSession.layer,
  PublishBookmark.layer,
  ReadHash.layer,
  WriteHash.layer,
  ClearHash.layer,
  CopyBookmark.layer,
] as const
