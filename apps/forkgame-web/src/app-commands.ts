import { Command, Router } from "@effect/ui"
import { Duration, Effect, Schema } from "effect"

import { ClearSaveLink } from "#commands/clear-save-link"
import { CloseSession } from "#commands/close-session"
import { CopySaveLink } from "#commands/copy-save-link"
import { JumpToNode } from "#commands/jump-to-node"
import { LoadPreferences } from "#commands/load-preferences"
import { OpenSession } from "#commands/open-session"
import { PlaySound } from "#commands/play-sound"
import { ReadSaveLink } from "#commands/read-save-link"
import { RunForesight } from "#commands/run-foresight"
import { SavePreferences } from "#commands/save-preferences"
import { SealSave } from "#commands/seal-save"
import { StepMove } from "#commands/step-move"
import { WakeSave } from "#commands/wake-save"
import { WriteSealLink } from "#commands/write-seal-link"

import { Messages } from "./app-message.ts"
import { AppRoutes } from "./routes.ts"
import type { AppRoute } from "./routes.ts"

export const ToastMs = 3400

export const WaitBeforeDismissal = Command.make(
  "forkgame/WaitBeforeDismissal",
  { args: { seq: Schema.Int }, mode: "switch" },
  ({ seq }) => Effect.as(Effect.sleep(Duration.millis(ToastMs)), Messages.CompletedWaitBeforeDismissal({ seq }))
)

export const navigate = (route: AppRoute) => Router.push(AppRoutes, route).pipe(Command.asNoop)

export const demosHref = "/"

export const loadDemos = Router.Load.make({ href: demosHref }).pipe(Command.asNoop)

export const AppCommandLayers = [
  OpenSession.layer,
  StepMove.layer,
  JumpToNode.layer,
  RunForesight.layer,
  SealSave.layer,
  WriteSealLink.layer,
  WakeSave.layer,
  CloseSession.layer,
  PlaySound.layer,
  LoadPreferences.layer,
  SavePreferences.layer,
  ReadSaveLink.layer,
  ClearSaveLink.layer,
  CopySaveLink.layer,
] as const

export {
  OpenSession,
  StepMove,
  JumpToNode,
  RunForesight,
  SealSave,
  WriteSealLink,
  WakeSave,
  CloseSession,
  PlaySound,
  LoadPreferences,
  SavePreferences,
  ReadSaveLink,
  ClearSaveLink,
  CopySaveLink,
}
