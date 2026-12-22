import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { BadgeSchema } from "#domain/badges"
import { WorkIdSchema } from "#domain/catalog"
import {
  BranchModeSchema,
  CableIdSchema,
  CodeScreenTabSchema,
  HostStyleSchema,
  HandlerKindSchema,
  InputJackIdSchema,
  OutputJackIdSchema,
  ProgramIdSchema,
  SingleBiasSchema,
} from "#domain/patchbay"

import { Message } from "./alchemy/state.ts"
import { AppRouteSchema } from "./routes.ts"

export const NotePeelDurationMs = 420

export const AudioCueSchema = Schema.Literals(["none", "plug", "unplug", "tick", "toggle", "chime"])

export type AudioCue = typeof AudioCueSchema.Type

export const AudioEventSchema = UiSchema.TaggedEnum({
  None: {},
  JackUnplug: {},
  JackPlug: {},
  KnobTick: { norm: Schema.Finite },
  Toggle: { on: Schema.Boolean },
  ProgramSwitch: {},
  CartridgeLift: { index: Schema.Int },
  CartridgeLaunch: {},
  CartridgeRelease: { index: Schema.Int },
  CartridgeSlot: {},
  CartridgeSeat: {},
  CrtPowerOn: {},
  CartridgeEject: {},
  CartridgeRest: { index: Schema.Int },
  StickerPeel: {},
  StickerStick: {},
  PaperPeel: {},
  PaperHoverRustle: {},
  PaperTap: {},
  SelectBranch: { index: Schema.Int, clipped: Schema.Boolean },
  ClipSpark: {},
})

export type AudioEvent = typeof AudioEventSchema.Type

export const FoleyCueSchema = Schema.Literals([
  "cartridge-release",
  "cartridge-slot",
  "cartridge-seat",
  "crt-power-on",
  "cartridge-eject",
  "cartridge-rest",
  "paper-hover",
  "sticker-stick",
])

export type FoleyCue = typeof FoleyCueSchema.Type

export const ViewportModeSchema = Schema.Literals(["desktop", "mobile"])

export type ViewportMode = typeof ViewportModeSchema.Type

export const CopyTargetSchema = Schema.Literals(["npm", "cargo"])

export type CopyTarget = typeof CopyTargetSchema.Type

export const AppMessage = UiSchema.TaggedEnum({
  OpenedAlchemyChassis: {},
  ClosedAlchemyChassis: {},
  Workbench: { event: Message },
  ChangedRoute: { route: AppRouteSchema },
  ChangedViewport: { isMobile: Schema.Boolean },
  SelectedProgram: { programId: ProgramIdSchema },
  SelectedCodeTab: { tab: CodeScreenTabSchema },
  SelectedHostStyle: { style: HostStyleSchema },
  OpenedBadge: { badge: BadgeSchema },
  ClosedBadge: {},
  InspectedEffectHost: {},
  ToggledGuide: {},
  ClosedGuide: {},
  ToggledMobileCode: {},
  ClosedMobileCode: {},
  ChangedBudgetLimit: { value: Schema.Int },
  ChangedSamples: { value: Schema.Int },
  ReseededMonteCarlo: {},
  RerolledSingleRun: {},
  SelectedBranchMode: { mode: BranchModeSchema },
  ToggledSingleBias: { bias: SingleBiasSchema },
  ChoseStep: { choiceIndex: Schema.Int, expectedDepth: Schema.Int },
  RewoundStep: {},
  RestartedStep: {},
  ToggledTraceScope: {},
  SetTraceScope: { enabled: Schema.Boolean },
  CycledProgram: {},
  ToggledAudio: {},
  GrabbedPlug: {},
  ConnectedCable: { from: OutputJackIdSchema, to: InputJackIdSchema },
  DisconnectedCable: { cableId: CableIdSchema },
  ClickedJack: { jackId: Schema.String },
  QuickPatchedHandler: { handler: HandlerKindSchema },
  AppliedAgentPatch: { handler: HandlerKindSchema, budgetCap: Schema.Boolean },
  ResetDefaultPatch: {},
  HoveredTrace: { traceId: Schema.NullOr(Schema.Int) },
  SelectedTrace: { traceId: Schema.NullOr(Schema.Int), clipped: Schema.Boolean },
  HoveredCartridge: { workId: Schema.NullOr(WorkIdSchema) },
  StartedCartridgeLaunch: { workId: WorkIdSchema },
  StartedCartridgeEject: { workId: WorkIdSchema },
  CompletedCartridgeLaunch: { href: Schema.String },
  ClickedCartridge: { href: Schema.String },
  RequestedCartridgeLaunch: { workId: WorkIdSchema },
  PeeledNote: {},
  PlayedFoley: { cue: FoleyCueSchema, workId: Schema.NullOr(WorkIdSchema) },
  CopiedInstallCommand: { target: CopyTargetSchema },
  ClearedCopyFeedback: {},
})

export type AppMessageType = typeof AppMessage.Type
