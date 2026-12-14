import { Predicate } from "effect"

import { Puzzles } from "#domain/puzzles"

import { Messages } from "./app-message.ts"
import type { AppMessage } from "./app-message.ts"
import type { AppModel } from "./app-state.ts"

export interface KeyFacts {
  readonly key: string
  readonly shift: boolean
  readonly ctrl: boolean
  readonly alt: boolean
  readonly meta: boolean
  readonly repeat: boolean
  readonly editable: boolean
  readonly composing: boolean
  readonly defaultPrevented: boolean
  readonly modal: boolean
}

const keyMessages = {
  p: Messages.ToggledModeGroup({ value: ["hand"] }),
  o: Messages.ToggledModeGroup({ value: ["optimal"] }),
  x: Messages.ToggledModeGroup({ value: ["expectimax"] }),
  n: Messages.RequestedStepNext(),
  a: Messages.ToggledAutoPlay(),
  r: Messages.RequestedResetTurn(),
  z: Messages.RequestedUndo(),
  Backspace: Messages.RequestedUndo(),
  e: Messages.RequestedEndTurn(),
  l: Messages.RequestedProveLethal(),
  i: Messages.RequestedOpenRules(),
  m: Messages.ToggledSound(),
} satisfies Record<string, AppMessage>

const isShortcut = (key: string): key is keyof typeof keyMessages => Object.hasOwn(keyMessages, key)

const reserved = (event: KeyFacts) =>
  event.ctrl || event.meta || event.alt || event.editable || event.composing || event.defaultPrevented || event.modal

export const keyMessage = (model: AppModel, event: KeyFacts): AppMessage | undefined => {
  if (reserved(event) || model.rulesOpen) {
    return undefined
  }

  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key

  if (key === "Escape" && (model.explainAll || model.explainTopic !== null)) {
    return event.repeat ? undefined : Messages.ClosedExplain()
  }

  if (/^[1-5]$/u.test(key)) {
    const puzzle = Puzzles[Number(key) - 1]

    return puzzle === undefined || event.repeat ? undefined : Messages.RequestedPuzzle({ puzzleId: puzzle.id })
  }

  if (!isShortcut(key)) {
    return undefined
  }

  const message = keyMessages[key]

  if (event.repeat && !Predicate.isTagged(message, "RequestedUndo")) {
    return undefined
  }

  if (
    model.mode === "hand" &&
    (Predicate.isTagged(message, "RequestedStepNext") || Predicate.isTagged(message, "ToggledAutoPlay"))
  ) {
    return undefined
  }

  if (model.mode !== "hand" && Predicate.isTagged(message, "RequestedProveLethal")) {
    return undefined
  }

  return message
}
