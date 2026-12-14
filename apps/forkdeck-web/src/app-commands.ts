import { Command, Router } from "@effect/ui"
import { Duration, Effect, Schema } from "effect"

import { CloseSession } from "#commands/close-session"
import { OpenSession } from "#commands/open-session"
import { SolveNode } from "#commands/solve-node"
import { StepCard } from "#commands/step-card"

import { Messages } from "./app-message.ts"
import { AppRoutes } from "./routes.ts"
import type { TableSearch } from "./routes.ts"

export { OpenSession, StepCard, SolveNode, CloseSession }

export const AppCommandLayers = [OpenSession.layer, StepCard.layer, SolveNode.layer, CloseSession.layer] as const

export const AutoStepMs = 800

export const WaitBeforeAutoStep = Command.make(
  "forkdeck/WaitBeforeAutoStep",
  { args: { seq: Schema.Int }, mode: "switch" },
  ({ seq }) => Effect.as(Effect.sleep(Duration.millis(AutoStepMs)), Messages.CompletedWaitBeforeAutoStep({ seq }))
)

export const navigate = (search: TableSearch) =>
  Router.push(AppRoutes, AppRoutes.Table({ search })).pipe(Command.asNoop)

export const demosHref = "/"
