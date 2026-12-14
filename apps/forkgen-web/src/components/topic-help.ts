import type { Html } from "@effect/ui/html"

import { explainTopicContent } from "#domain/explain-content"
import type { SheetId } from "#domain/sheet"

import { SheetWorkspaceMessage } from "../sheet-workspace-message.ts"
import type { WorkspaceExplainTopic } from "../sheet-workspace-message.ts"
import type { SheetWorkspaceModel } from "../sheet-workspace-state.ts"
import { ExplainPopover } from "./explain-overlay.ts"

type H = Html.H<typeof SheetWorkspaceMessage.Type>

export const TopicHelp = (
  h: H,
  model: SheetWorkspaceModel,
  sheet: SheetId,
  topic: typeof WorkspaceExplainTopic.Type,
  label: string
) =>
  ExplainPopover(h, {
    key: `explain-${topic}`,
    id: `explain-${topic}`,
    open: model.explainTopic === topic,
    label,
    ariaLabel: label,
    content: explainTopicContent(topic, sheet),
    onOpen: SheetWorkspaceMessage.OpenedExplainTopic({ topic }),
    onClose: SheetWorkspaceMessage.ClosedExplainTopic({ topic }),
  })
