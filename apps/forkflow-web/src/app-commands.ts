import { AuditSession } from "./commands/audit-session.ts"
import { ClearSaveLink } from "./commands/clear-save-link.ts"
import { CloseSession } from "./commands/close-session.ts"
import { CopyText } from "./commands/copy-text.ts"
import { OpenSession } from "./commands/open-session.ts"
import { ReadSaveLink } from "./commands/read-save-link.ts"
import { SealNode } from "./commands/seal-node.ts"
import { StepChoice } from "./commands/step-choice.ts"
import { WakeSave } from "./commands/wake-save.ts"
import { WalkPaths } from "./commands/walk-paths.ts"

export {
  OpenSession,
  StepChoice,
  WalkPaths,
  AuditSession,
  SealNode,
  WakeSave,
  CloseSession,
  CopyText,
  ReadSaveLink,
  ClearSaveLink,
}

export const AppCommandLayers = [
  OpenSession.layer,
  AuditSession.layer,
  StepChoice.layer,
  WalkPaths.layer,
  SealNode.layer,
  WakeSave.layer,
  CloseSession.layer,
  CopyText.layer,
  ReadSaveLink.layer,
  ClearSaveLink.layer,
] as const
