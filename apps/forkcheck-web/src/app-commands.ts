import { Command, Router } from "@effect/ui"
import { Effect, Schema } from "effect"

import { Messages } from "./app-message.ts"
import { CopyReplay } from "./commands/copy-replay.ts"
import { ExpandPrefix } from "./commands/expand-prefix.ts"
import { InspectPath } from "./commands/inspect-path.ts"
import { ProbePrefix } from "./commands/probe-prefix.ts"
import { RunCheck } from "./commands/run-check.ts"
import { AppRoute } from "./routes.ts"
import type { StudioSearch } from "./routes.ts"

export const navigate = (search: StudioSearch) =>
  Router.push(AppRoute, AppRoute.Studio({ search })).pipe(Command.asNoop)

export { RunCheck, InspectPath, ExpandPrefix, ProbePrefix, CopyReplay }

export const NextTick = Command.make("forkcheck/NextTick", { args: { tick: Schema.Int }, mode: "switch" }, ({ tick }) =>
  Effect.as(Effect.sleep("680 millis"), Messages.PlaybackTick({ tick }))
)

export const ExpireCopy = Command.make("forkcheck/ExpireCopy", { mode: "switch" }, () =>
  Effect.as(Effect.sleep("1800 millis"), Messages.ClearedCopy())
)

export const commandLayers = [
  RunCheck.layer,
  InspectPath.layer,
  ExpandPrefix.layer,
  ProbePrefix.layer,
  CopyReplay.layer,
] as const
