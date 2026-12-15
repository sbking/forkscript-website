import { Mount } from "@effect/ui"
import { Effect, Queue, Stream } from "effect"

import { WorkflowIds } from "#domain/flow"

import { AppMessage } from "../app-message.ts"
import type { DeskMessage } from "../app-message.ts"

export const shortcutFor = (key: string): DeskMessage | undefined => {
  const workflow = WorkflowIds.find((_, position) => String(position + 1) === key)

  if (workflow !== undefined) {
    return AppMessage.SelectedWorkflowTab({ value: workflow })
  }

  switch (key.toLowerCase()) {
    case "r": {
      return AppMessage.ToggledModeGroup({ value: ["run"] })
    }

    case "f": {
      return AppMessage.ToggledModeGroup({ value: ["split"] })
    }

    case "v": {
      return AppMessage.ToggledModeGroup({ value: ["audit"] })
    }

    case "g":
    case "?": {
      return AppMessage.ToggledGuide()
    }

    case "c": {
      return AppMessage.ClickedSourceToggle()
    }

    case "m": {
      return AppMessage.ToggledSound()
    }

    default: {
      return undefined
    }
  }
}

export const ignoresKeys = (event: KeyboardEvent) =>
  event.repeat ||
  event.isComposing ||
  event.metaKey ||
  event.ctrlKey ||
  event.altKey ||
  (event.shiftKey && event.key !== "?") ||
  (event.target instanceof Element &&
    event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])') !== null)

export const DeskKeys = Mount.makeStream("DeskKeys", {}, (node: HTMLElement) =>
  Stream.callback<DeskMessage>(
    Effect.fnUntraced(function* bindDeskKeys(queue) {
      const doc = node.ownerDocument

      const keydown = (event: KeyboardEvent) => {
        if (event.defaultPrevented || ignoresKeys(event)) {
          return
        }

        const message = shortcutFor(event.key)

        if (message === undefined) {
          return
        }

        const popup = doc.querySelector('[role="dialog"]')

        const toggleGuide =
          popup?.classList.contains("guide-popup") === true && (event.key.toLowerCase() === "g" || event.key === "?")

        const toggleSource = popup?.classList.contains("source-popup") === true && event.key.toLowerCase() === "c"

        if (popup !== null && !(toggleGuide || toggleSource)) {
          return
        }

        event.preventDefault()
        Queue.offerUnsafe(queue, message)
      }

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          doc.addEventListener("keydown", keydown)
        }),
        () =>
          Effect.sync(() => {
            doc.removeEventListener("keydown", keydown)
          })
      )
    })
  )
)
