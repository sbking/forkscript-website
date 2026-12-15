import { Component, Head, Router, Subscription } from "@effect/ui"
import { HtmlHead, HtmlSubscription } from "@effect/ui/html"
import { Effect, Predicate, Stream } from "effect"

import { BuiltinLevels } from "#domain/level"
import { activeNode } from "#domain/timeline"
import { InitialLevelSession } from "#queries/initial-level-session"
import { SaveLinks } from "#services/save-links"

import { LoadPreferences, ReadSaveLink, AppCommandLayers } from "./app-commands.ts"
import { Messages } from "./app-message.ts"
import type { AppMessage } from "./app-message.ts"
import { AppDef, editing, onPlay, initialCue, nextLevel } from "./app-state.ts"
import type { AppModel } from "./app-state.ts"
import { update } from "./app-update.ts"
import { appView } from "./app-view.ts"
import { AppRoutes, levelKeyOf, levelOfRoute, saveTokenOf } from "./routes.ts"

const keyMessages = new Map<string, AppMessage>(
  Object.entries({
    ArrowUp: Messages.RequestedMove({ move: "N" }),
    w: Messages.RequestedMove({ move: "N" }),
    ArrowDown: Messages.RequestedMove({ move: "S" }),
    s: Messages.RequestedMove({ move: "S" }),
    ArrowLeft: Messages.RequestedMove({ move: "W" }),
    a: Messages.RequestedMove({ move: "W" }),
    ArrowRight: Messages.RequestedMove({ move: "E" }),
    d: Messages.RequestedMove({ move: "E" }),
    " ": Messages.RequestedMove({ move: "WAIT" }),
    z: Messages.RequestedUndo(),
    u: Messages.RequestedUndo(),
    Backspace: Messages.RequestedUndo(),
    y: Messages.RequestedRedo(),
    r: Messages.RequestedRestart(),
    f: Messages.RequestedForesight(),
    h: Messages.RequestedHint(),
    g: Messages.ToggledGhosts(),
    c: Messages.RequestedSeal(),
    l: Messages.RequestedOpenSealModal(),
    i: Messages.RequestedOpenCodeModal(),
    m: Messages.ToggledSound(),
    e: Messages.ToggledEditor(),
  })
)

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

const modifiedEvent = (event: KeyFacts) =>
  event.ctrl || event.meta || event.alt || event.editable || event.composing || event.defaultPrevented

const playKey = (model: AppModel, event: KeyFacts, key: string): AppMessage | undefined => {
  const won = model.timeline !== null && activeNode(model.timeline).status === "win"

  if (event.shift && key === "s") {
    return event.repeat ? undefined : Messages.RequestedSeal()
  }

  if (key === "Enter" && won && nextLevel(model) !== undefined) {
    return event.repeat ? undefined : Messages.RequestedNextLevel()
  }

  const message = event.shift && key === "z" ? Messages.RequestedRedo() : keyMessages.get(key)

  const repeats = Predicate.isTagged(message, "RequestedUndo") || Predicate.isTagged(message, "RequestedRedo")

  return event.repeat && !repeats ? undefined : message
}

const guideKey = (open: boolean, event: KeyFacts): AppMessage | undefined => {
  if (event.repeat) {
    return undefined
  }

  if (!open) {
    return Messages.ToggledGuide()
  }

  if (event.key === "Escape" || event.key === "?") {
    return Messages.ClosedGuide()
  }

  return event.key.toLowerCase() === "i" ? Messages.RequestedOpenCodeModal() : undefined
}

const toolKey = (event: KeyFacts, key: string, editor: boolean) => {
  const enabled = key === "m" || key === "l" || key === "i" || (key === "e" && !editor)

  return enabled && !event.shift && !event.repeat ? keyMessages.get(key) : undefined
}

export const keyMessage = (model: AppModel, event: KeyFacts): AppMessage | undefined => {
  if (modifiedEvent(event) || model.sealModal || model.codeModal || (event.modal && !model.guide)) {
    return undefined
  }

  if (model.guide || event.key === "?") {
    return guideKey(model.guide, event)
  }

  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key

  if (editing(model)) {
    return toolKey(event, key, true)
  }

  if (/^[1-9]$/u.test(key)) {
    const index = Number(key) - 1

    return index < BuiltinLevels.length && !event.repeat ? Messages.RequestedLevel({ index }) : undefined
  }

  if (!onPlay(model)) {
    return toolKey(event, key, false)
  }

  return playKey(model, event, key)
}

const titleOf = (model: AppModel): string =>
  AppRoutes.match(model.route, {
    NotFound: () => "Not Found · ForkGame",
    Editor: () => "Level Editor · ForkGame",
    Play: ({ search }) =>
      search.level === undefined && search.custom === undefined && search.save === undefined && model.saveToken === null
        ? "ForkGame — Branching Timeline Vault · ForkScript"
        : `${model.level.name} · ForkGame`,
  })

const saveHashChanges = Subscription.make(
  "save-hash",
  Stream.unwrap(
    Effect.gen(function* runSaveHash() {
      const links = yield* SaveLinks

      return links.watchHash
    })
  ).pipe(Stream.map((hash) => Messages.ChangedSaveHash({ hash })))
)

export const AppNoDeps = AppDef.make({
  init: ($) => {
    const level = levelOfRoute($.props.route)

    return $.set({
      route: $.props.route,
      live: false,
      sound: true,
      progress: {},
      level,
      levelKey: levelKeyOf(level),
      saveToken: saveTokenOf($.props.route),
      timeline: null,
      requestSeq: 0,
      opening: null,
      busy: false,
      queued: [],
      insight: {},
      showInsight: false,
      ghosts: false,
      searching: null,
      redo: {},
      cue: initialCue,
      seal: null,
      sealModal: false,
      codeModal: false,
      guide: false,

      sealBusy: false,
      wakes: 0,
      editorDraft: null,
      toast: null,
      toastSeq: 0,
      nudges: 0,
    }).run(LoadPreferences.make(), ReadSaveLink.make())
  },
  update,
  subscriptions: ({ model }) => [
    Router.subscription(AppRoutes, model.route, (route) => Messages.ChangedRoute({ route })),
    saveHashChanges,
    HtmlSubscription.onDocument("keydown", (event) => keyMessage(model, event), { preventDefault: true }),
  ],
  head: ({ model }) => [HtmlHead.lang("en"), Head.title(titleOf(model))],
  view: appView,
})

export const App = AppNoDeps.pipe(Component.provide([...AppCommandLayers, InitialLevelSession.layer]))
