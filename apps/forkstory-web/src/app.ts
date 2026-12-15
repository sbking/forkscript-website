import { Component, Head, Router, Subscription } from "@effect/ui"
import { Tabs } from "@effect/ui-kit"
import type { Html } from "@effect/ui/html"
import { HtmlHead, HtmlSubscription } from "@effect/ui/html"
import { Effect, Predicate, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"

import { ReadHash } from "#commands/read-hash"
import { BookmarkDialog } from "#components/bookmark-dialog"
import { GuideDrawer, icon } from "#components/guide-drawer"
import { LedgerReadStage } from "#components/passage-folio"
import { ScriptEditor } from "#components/script-editor"
import { LedgerProveStage } from "#components/verify-stage"
import { canonicalStoryTypeScript } from "#domain/programs"
import type { SessionId } from "#domain/seal-token"
import { secretEndingOf, storySpec } from "#domain/story-catalog"
import { LoadInitialStage } from "#queries/initial-stage"
import type { InitialStage } from "#queries/initial-stage"
import { Bookmarks } from "#services/bookmarks"
import { FolioAudio, FolioInstrument } from "#services/folio-audio"
import { StoryVm } from "#services/story-vm"

import { AppCommandLayers, demosHref } from "./app-commands.ts"
import { AppMessageSchema } from "./app-message.ts"
import type { AppMessage, BookmarkNotice } from "./app-message.ts"
import { storyViewOf, AppDef, seedOf } from "./app-state.ts"
import type { AppModel } from "./app-state.ts"
import { update, noticeOf } from "./app-update.ts"
import { AppRouteSchema, modeOfRoute, storyOfRoute } from "./routes.ts"
import { forkstoryStateOf } from "./webmcp/forkstory-state.ts"
import { ForkStoryWebMcp } from "./webmcp/forkstory-web-mcp.ts"

const initialOf = (model: AppModel, result: AsyncResult.AsyncResult<InitialStage, unknown>): InitialStage | null =>
  model.seed !== null &&
  model.seed.story === model.story &&
  model.seed.mode === model.mode &&
  AsyncResult.isSuccess(result)
    ? result.value
    : null

const storyTabs = [{ value: "glass-ledger" }, { value: "room-4b" }] as const

const modeTabs = [{ value: "read" }, { value: "prove" }] as const

const confirmingSeedProof = (model: AppModel, initial: InitialStage | null): boolean =>
  model.proof === null && initial !== null && initial.story === model.story && initial.proof !== null

export const dialogNoticeOf = (model: AppModel, initial: InitialStage | null): BookmarkNotice | null => {
  if (model.mode !== "read" || storyViewOf(model, initial)?.kind === "ending") {
    return null
  }

  return noticeOf(model, model.story)
}

export const bookmarkHint = (model: AppModel, initial: InitialStage | null): string => {
  if (model.mode !== "read") {
    return "Switch to Read to bookmark a paused beat, or paste a saved bookmark link below."
  }

  if (storyViewOf(model, initial)?.kind === "ending") {
    return (
      "This branch has already finished\u2060—only a paused beat can be bookmarked. Click any earlier beat in " +
      "Timeline & Forks to save a bookmark, or paste a saved link below."
    )
  }

  return model.ledger === null && !model.ledgerSealing
    ? "Opening the story session…"
    : "Saving the paused beat on screen…"
}

const isPlainClick = (click: Html.PointerPayload): boolean =>
  click.button === 0 && !click.shift && !click.ctrl && !click.alt && !click.meta

const enterClicks =
  <M>(message: M) =>
  (key: Html.KeyPayload): M | undefined =>
    key.key === "Enter" && !key.shift && !key.ctrl && !key.alt && !key.meta && !key.composing ? message : undefined

const DemosLink = <M>(h: Html.H<M>, onClick: M) =>
  h.a
    .class("demos-link")
    .attrs({ href: demosHref, id: "demos-link", "aria-label": "All Demos" })
    .on("click", (click) => (isPlainClick(click) ? onClick : undefined), { preventDefault: true })
    .on("keydown", enterClicks(onClick), { preventDefault: true })
    .children(
      h.span.class("demos-arrow").attr("aria-hidden", "true").children("←"),
      h.span.class("demos-long").children("All Demos"),
      h.span.class("demos-short").children("Demos")
    )

const appView = AppDef.view((h, model) => {
  const initial = initialOf(model, h.queries.initial)
  const spec = storySpec(model.story)
  const canSave = model.mode === "read" && storyViewOf(model, initial)?.kind !== "ending"
  const editorInitial = model.editorSource ?? canonicalStoryTypeScript(model.story)
  const disabled = model.live ? undefined : ""
  const iconName = model.muted ? "muted" : "sound"

  return Tabs(h, {
    key: "story",
    props: { value: model.story, tabs: storyTabs },
    onEmit: { Selected: ({ value }) => AppMessageSchema.SelectedStoryTab({ value }) },
    view: (storyParts) =>
      Tabs(h, {
        key: "mode",
        props: { value: model.mode, tabs: modeTabs },
        onEmit: { Selected: ({ value }) => AppMessageSchema.SelectedModeTab({ value }) },
        view: (modeParts) =>
          storyParts
            .root(
              h.div
                .class("app", model.live && "is-live", model.explainAll && "is-explaining")
                .attrs({
                  "data-story": model.story,
                  "data-mode": model.mode,
                  "data-route": model.route._tag,
                })
                .onMount(
                  FolioAudio({
                    muted: model.muted,
                    ending: storyViewOf(model, initial)?.kind === "ending",
                    completions: model.completions,
                  })
                )
            )
            .children(
              GuideDrawer(h, model),
              modeParts.root(h.div.key("shell").class("shell")).children(
                h.header.class("masthead").children(
                  DemosLink(h, AppMessageSchema.ClickedDemosLink()),
                  h.a
                    .class("brand")
                    .attrs({ href: "./", "aria-label": "ForkStory — Interactive Fiction & Narrative QA" })
                    .children(h.span.class("brand-mark").children("ForkStory")),
                  storyParts.list(h.nav.class("story-tabs").attr("aria-label", "Story")).children(
                    storyParts
                      .tab({
                        element: h.button.class("story-tab").attr("data-tab", "glass-ledger"),
                        value: "glass-ledger",
                      })
                      .attr("disabled", disabled)
                      .children(
                        h.span.class("tab-num").children("I."),
                        " ",
                        h.span.class("tab-long").children("The "),
                        "Glass Ledger"
                      ),
                    storyParts
                      .tab({
                        element: h.button.class("story-tab").attr("data-tab", "room-4b"),
                        value: "room-4b",
                      })
                      .attr("disabled", disabled)
                      .children(h.span.class("tab-num").children("II."), " Room 4B")
                  ),
                  modeParts.list(h.div.class("mode-tabs").attr("aria-label", "Mode")).children(
                    modeParts
                      .tab({ element: h.button.class("mode-tab").attr("data-tab", "read"), value: "read" })
                      .attr("disabled", disabled)
                      .children("Read"),
                    modeParts
                      .tab({ element: h.button.class("mode-tab").attr("data-tab", "prove"), value: "prove" })
                      .attr("disabled", disabled)
                      .children("Verify")
                  ),
                  h.button
                    .class("toolbar-button")
                    .attrs({
                      type: "button",
                      id: "sound-toggle",
                      "aria-pressed": model.muted ? "false" : "true",
                      "aria-label": "Sound",
                      disabled,
                    })
                    .on("click", AppMessageSchema.ToggledSound())
                    .children(icon(h, iconName), h.span("Sound")),
                  h.button
                    .class("toolbar-button")
                    .attrs({
                      type: "button",
                      "aria-expanded": model.explainAll ? "true" : "false",
                      "aria-controls": "guide-drawer",
                      "aria-keyshortcuts": "G",
                      "data-testid": "guide",
                      disabled,
                    })
                    .on("click", AppMessageSchema.ToggledExplainAll())
                    .children(icon(h, "guide"), h.span("Guide")),
                  h.button
                    .class("ribbon", !canSave && "is-quiet")
                    .attrs({
                      type: "button",
                      disabled,
                      "aria-haspopup": "dialog",
                      "data-testid": "ribbon",
                    })
                    .on("click", AppMessageSchema.ClickedBookmarkRibbon())
                    .children(
                      h.span.class("ribbon-label").children("Bookmark"),
                      h.span.class("ribbon-sub").children(canSave ? "Save beat" : "Open link")
                    )
                ),
                Predicate.isTagged(model.route, "NotFound")
                  ? h.main
                      .class("missing")
                      .children(
                        h.p.class("kicker").children("404 · No such folio"),
                        h.h1.class("missing-title").children("This page was never written."),
                        h.a.class("btn", "primary").attr("href", "./").children("Back to The Glass Ledger")
                      )
                  : h.div.class("frame").children(
                      model.lost !== null &&
                        model.lost.story === model.story &&
                        h.div
                          .class("session-lost")
                          .attrs({ role: "alert", "data-testid": "session-lost" })
                          .children(
                            h.p
                              .class("session-lost-text")
                              .children(
                                h.strong(`${spec.title}'s session has ended.`),
                                ` ${model.lost.message}. Restart to keep reading.`
                              ),
                            h.button
                              .class("btn", "primary")
                              .attrs({ type: "button", "data-testid": "restart-story" })
                              .on("click", AppMessageSchema.ClickedRestartStory())
                              .children("Restart story")
                          ),
                      storyParts.panel({ element: h.main.class("stage-panel"), value: model.story })?.children(
                        modeParts
                          .panel({ element: h.div.class("mode-panel"), value: "read" })
                          ?.children(LedgerReadStage(h, model, initial)),
                        modeParts.panel({ element: h.div.class("mode-panel"), value: "prove" })?.children(
                          LedgerProveStage(h, model, initial, {
                            editor: ScriptEditor(h, {
                              key: `script-${model.story}-${model.draftNonce}`,
                              props: {
                                story: model.story,
                                initialSource: editorInitial,
                                problem: model.problem,
                                proving: model.proving !== null && !confirmingSeedProof(model, initial),
                                live: model.live,
                              },
                              onEmit: {
                                UpdatedSource: ({ source }) => AppMessageSchema.UpdatedEditorSource({ source }),
                                RequestedProve: ({ source }) => AppMessageSchema.RequestedProveScript({ source }),
                              },
                            }),
                          })
                        )
                      )
                    )
              ),
              BookmarkDialog(h, {
                key: `bookmark-${model.wakes}`,
                props: {
                  open: model.bookmarkOpen,
                  story: model.story,
                  notice: dialogNoticeOf(model, initial),
                  busy: model.ledgerSealing,
                  error: model.wakeError,
                  hint: bookmarkHint(model, initial),
                },
                onEmit: {
                  RequestedClose: () => AppMessageSchema.RequestedCloseBookmark(),
                  RequestedCopy: () => AppMessageSchema.RequestedCopyBookmark(),
                  RequestedWake: ({ text }) => AppMessageSchema.RequestedWakeBookmark({ text }),
                },
              }),
              model.toast !== null &&
                h.div
                  .key(`toast-${model.toast.seq}`)
                  .class("toast")
                  .attrs({ "data-kind": model.toast.kind, role: "status" })
                  .children(model.toast.message),
              ForkStoryWebMcp(h, {
                key: "webmcp",
                props: forkstoryStateOf(model, initial, !Predicate.isTagged(model.route, "NotFound")),
                onEmit: { RequestedMessage: ({ message }) => message },
              })
            ),
      }),
  })
})

const titleOf = (model: AppModel): string =>
  Predicate.isTagged(model.route, "NotFound")
    ? "Not found · ForkStory"
    : `${storySpec(model.story).title}${model.mode === "prove" ? " · Verify" : ""} · ForkStory`

const viewportWatch = Subscription.make(
  "viewport-narrow",
  Stream.suspend(() => {
    if (globalThis.window?.matchMedia === undefined) {
      return Stream.empty
    }

    const media = window.matchMedia("(max-width: 720px)")

    return Stream.concat(
      Stream.make(AppMessageSchema.ChangedViewport({ narrow: media.matches })),
      Stream.fromEventListener(media, "change").pipe(
        Stream.map(() => AppMessageSchema.ChangedViewport({ narrow: media.matches }))
      )
    )
  })
)

const hashChanges = Subscription.make(
  "bookmark-hash",
  Stream.unwrap(
    Effect.gen(function* appStep1() {
      const links = yield* Bookmarks

      return links.watchHash
    })
  ).pipe(Stream.map((hash) => AppMessageSchema.ChangedHash({ hash })))
)

const holdSession = (name: string, sessionId: SessionId | null) =>
  sessionId !== null &&
  Subscription.make(name, sessionId, (id: SessionId) =>
    Stream.unwrap(
      Effect.gen(function* appStep2() {
        const vm = yield* StoryVm

        return Stream.never.pipe(Stream.ensuring(vm.closeSession(id)))
      })
    )
  )

const keyboardShortcuts = (model: AppModel) => {
  if (model.bookmarkOpen) {
    return false
  }

  const bindings: { readonly key: string; readonly message: AppMessage }[] = [
    { key: "g", message: AppMessageSchema.ToggledExplainAll() },
  ]

  if (model.explainAll) {
    bindings.push({ key: "Escape", message: AppMessageSchema.PressedEscape() })
  } else if (model.mode === "read") {
    const view = storyViewOf(model, null)

    if (view?.kind === "passage") {
      for (const index of view.choices.slice(0, 9).keys()) {
        bindings.push({ key: String(index + 1), message: AppMessageSchema.RequestedChoice({ choice: index }) })
      }
    }
  }

  return bindings.length === 0 ? false : HtmlSubscription.shortcuts(bindings)
}

export const AppNoDeps = AppDef.make({
  init: ($) => {
    const { route } = $.props
    const story = storyOfRoute(route)

    return $.set({
      route,
      story,
      mode: modeOfRoute(route),
      live: false,
      narrow: false,
      seed: seedOf(route),
      requestSeq: 0,
      completions: 0,
      sourceOpen: false,
      handlerOpen: false,
      opening: null,
      muted: false,
      explainAll: false,
      openExplain: null,
      ledger: null,
      ledgerOpening: null,
      ledgerBusy: false,
      queuedChoice: null,
      queuedLedgerSeal: false,
      editorSource: null,
      draftNonce: 0,
      proof: null,
      proving: null,
      problem: null,
      ending: secretEndingOf(story),
      bookmarkOpen: false,
      glassBookmark: null,
      roomBookmark: null,
      ledgerSealing: false,
      lost: null,
      wakeError: null,
      wakes: 0,
      toast: null,
      toastSeq: 0,
    }).run(ReadHash.make())
  },
  update,
  subscriptions: ({ model }) => [
    Router.subscription(AppRouteSchema, model.route, (route) => AppMessageSchema.ChangedRoute({ route })),
    hashChanges,
    viewportWatch,
    keyboardShortcuts(model),
    holdSession("ledger-session", model.ledger?.sessionId ?? null),
  ],
  head: ({ model }) => [HtmlHead.lang("en"), Head.title(titleOf(model))],
  view: appView,
})

export const App = AppNoDeps.pipe(
  Component.provide([...AppCommandLayers, LoadInitialStage.layer, FolioInstrument.layer])
)
