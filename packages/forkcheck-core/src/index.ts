export {
  annotateCounterexample,
  annotateSpine,
  annotateTrace,
  buildPrefixStats,
  compareSnapshotFields,
  decodeLocals,
  diffSnapshots,
  formatEncodedValue,
  formatSnapshotValue,
} from "./domain/annotate.ts"

export type { SnapshotField, SnapshotFieldChange } from "./domain/annotate.ts"

export { CheckConfigError } from "./domain/errors/check-config-error.ts"

export { GuestCompileError } from "./domain/errors/guest-compile-error.ts"

export { GuestExecutionError } from "./domain/errors/guest-execution-error.ts"

export { GuestProtocolError } from "./domain/errors/guest-protocol-error.ts"

export { ModelFileError } from "./domain/errors/model-file-error.ts"

export { RustRunnerError } from "./domain/errors/rust-runner-error.ts"

export { UnknownModelError } from "./domain/errors/unknown-model-error.ts"

export {
  ActorName,
  BranchBudget,
  BranchPath,
  CheckOptions,
  DecisionIndex,
  DepthLimit,
  ModelId,
  Scenario,
  ScenarioDiff,
  ScenarioMeta,
  ScenarioVariant,
  SliceOptions,
  Strategy,
  Variant,
  VmKind,
} from "./domain/model.ts"

export type { CheckOptionsInput, SliceOptionsInput } from "./domain/model.ts"

export {
  CheckMetrics,
  CheckResult,
  CheckStatus,
  GuestExploreReport,
  PathInspection,
  PrefixExpansion,
  ProbeResult,
  StatNode,
  StatNodes,
  TruncationReason,
} from "./domain/result.ts"

export {
  ActorFrame,
  ActorFrameStatus,
  ActorId,
  ActorLocal,
  Counterexample,
  EncodedTree,
  EncodedTreeJson,
  ExpansionNode,
  ExpansionNodeKind,
  ForkKind,
  ForkOption,
  GuestActorFrame,
  GuestCounterexample,
  GuestSnapshot,
  GuestSpineData,
  GuestTraceEvent,
  GuestTreeNode,
  PrefixStat,
  PrefixStats,
  SnapshotDiff,
  SourceLine,
  SpineData,
  SpineFork,
  SpineStep,
  TerminalKind,
  TraceEvent,
  TreeNode,
  TreeNodeKind,
} from "./domain/trace.ts"

export type { CheckAPI, SpawnOptions } from "./guest/CheckAPI.ts"

export { searchGuestSource } from "./guest/search.guest.bundle.ts"

export type {
  ExpandConfig,
  ExploreConfig,
  GuestOperation,
  GuestOperations,
  InspectConfig,
} from "./guest/search.guest.ts"

export { findScenario, scenarios, variantOf } from "./models/index.ts"

export { ForkCheckEngine } from "./services/fork-check-engine.ts"

export { ForkCheckBrowserLayer, modelCallSites, SourceCheckEngine } from "./services/source-check-engine.ts"

export type { CheckError } from "./services/source-check-engine.ts"

export { RustRunner } from "./services/rust-runner.ts"

export type { RustExecuteOptions } from "./services/rust-runner.ts"
