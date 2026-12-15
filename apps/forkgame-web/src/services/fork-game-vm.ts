import type { WorkerPort } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Context, Effect, Layer } from "effect"
import type { Option } from "effect"

import type {
  ForesightReport,
  GameVmError,
  InvalidLevelError,
  InvalidSaveTokenError,
  Move,
  NodeId,
  OpenedSession,
  ProofReport,
  SearchBounds,
  SessionId,
  SessionNotFoundError,
  TimelineNode,
} from "../domain/game-state.ts"
import type { Level } from "../domain/level.ts"
import type { SealToken } from "../domain/seal-token.ts"
import { connectGame } from "./worker-game-vm.ts"

const inline = Effect.promise(() => import("./inline-game-vm.ts")).pipe(Effect.flatMap((module) => module.inlineVm))

export interface ForkGameVmApi {
  readonly openSession: (
    level: Level,
    token: Option.Option<SealToken>
  ) => Effect.Effect<OpenedSession, InvalidLevelError | InvalidSaveTokenError | GameVmError>

  readonly step: (
    sessionId: SessionId,
    from: NodeId,
    move: Move
  ) => Effect.Effect<TimelineNode, SessionNotFoundError | GameVmError>

  readonly jumpTo: (sessionId: SessionId, id: NodeId) => Effect.Effect<TimelineNode, SessionNotFoundError | GameVmError>

  readonly foresight: (
    sessionId: SessionId,
    id: NodeId,
    bounds: Option.Option<SearchBounds>
  ) => Effect.Effect<ForesightReport, SessionNotFoundError | GameVmError>

  readonly sealSave: (sessionId: SessionId, id: NodeId) => Effect.Effect<SealToken, SessionNotFoundError | GameVmError>

  readonly wakeSave: (
    level: Level,
    token: SealToken
  ) => Effect.Effect<OpenedSession, InvalidLevelError | InvalidSaveTokenError | GameVmError>

  readonly peekSession: (
    level: Level,
    token: Option.Option<SealToken>
  ) => Effect.Effect<TimelineNode, InvalidLevelError | InvalidSaveTokenError | GameVmError>

  readonly proveLevel: (
    level: Level,
    bounds: Option.Option<SearchBounds>
  ) => Effect.Effect<ProofReport, InvalidLevelError | GameVmError>

  readonly closeSession: (sessionId: SessionId) => Effect.Effect<void>
}

export class ForkGameVm extends Context.Service<ForkGameVm, ForkGameVmApi>()(
  "@forkscript-website/forkgame-web/ForkGameVm"
) {
  static readonly layerInline: Layer.Layer<ForkGameVm> = Layer.effect(ForkGameVm, inline)

  static readonly layerWorker = (spawn: () => WorkerPort): Layer.Layer<ForkGameVm> =>
    Layer.effect(ForkGameVm, connectGame(spawn).pipe(Effect.catchTag("WorkerChannelError", () => inline)))
}
