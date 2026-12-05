import { Command, Component, Head, Router, Subscription, UiStruct } from "@effect/ui"
import { Tabs } from "@effect/ui-kit"
import { Html, HtmlHead, HtmlSubscription } from "@effect/ui/html"
import { Duration, Effect, Option, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"

import { BookmarkDialog } from "#components/BookmarkDialog"
import { ExplainId } from "#components/Explain"
import { ledgerIsEdited, LedgerProveStage, LedgerReadStage, storyViewOf } from "#components/LedgerStages"
import { ScriptEditor } from "#components/ScriptEditor"
import {
  inconclusiveCause,
  injectStoryBug,
  isConclusive,
  isReached,
  passageInfo,
  proofEndings,
  reachedEndings,
  roman,
  secretEndingOf,
  StoryNode,
  StoryNodeId,
  StoryProof,
  storySpec,
  type StoryView,
} from "#domain/GlassLedger"
import { canonicalStoryTypeScript } from "#domain/Programs"
import {
  type Bookmark,
  bookmarkQuery,
  formatBookmark,
  parseBookmark,
  SealToken,
  sealInfo,
  SessionId,
  StoryId,
} from "#domain/SealToken"

import { AppMessage, BookmarkNotice, ScriptProblem } from "./AppMessage.ts"
import { type InitialStage, LoadInitialStage } from "./queries/InitialStage.ts"
import { AppRoute, bookmarkOfRoute, Mode, modeOfRoute, routeFor, storyOfRoute } from "./routes.ts"
import { Bookmarks } from "./services/Bookmarks.ts"
import { StoryVm } from "./services/StoryVm.ts"
import { forkstoryStateOf } from "./webmcp/forkstory-state.ts"
import { ForkstoryWebMcp } from "./webmcp/forkstory-web-mcp.ts"

// ---------------------------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------------------------

const isLost = (error: { readonly _tag: string }): boolean => error._tag === "SessionNotFoundError"

export class PublishBookmark extends Command.Service<PublishBookmark>()("forkstory/PublishBookmark", {
  args: {
    story: StoryId,
    token: SealToken,
    title: Schema.String,
    edited: Schema.Boolean,
  },
  success: AppMessage,
  mode: "switch",
  group: ["story"],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const links = yield* Bookmarks
      return ({ edited, story, title, token }) =>
        Effect.gen(function* () {
          const bookmark: Bookmark = { token, story, ...(edited ? { edited: true as const } : {}) }
          const hash = formatBookmark(bookmark)
          const href = yield* links.hrefOf(hash)
          const previewHref = yield* links.hrefOf(bookmarkQuery(bookmark))
          const { bytes, magic } = sealInfo(token)
          const notice: BookmarkNotice = { story, token, title, magic, bytes, href, previewHref, copied: false }
          return AppMessage.CompletedPublishBookmark({ notice, hash })
        })
    })
  )
}

export class OpenStory extends Command.Service<OpenStory>()("forkstory/OpenStory", {
  args: {
    request: Schema.Int,
    story: StoryId,
    source: Schema.NullOr(Schema.String),
    token: Schema.NullOr(SealToken),
    edited: Schema.Boolean,
    path: Schema.Array(Schema.Int),
  },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* StoryVm
      return ({ edited, path, request, source, story, token }) =>
        vm.openStory(story, source, token).pipe(
          Effect.match({
            onSuccess: (opened) =>
              AppMessage.SucceededOpenStory({ request, story, opened, source, token, edited, path }),
            onFailure: (error) => AppMessage.FailedOpenStory({ request, message: error.message }),
          })
        )
    })
  )
}

export class ChooseStory extends Command.Service<ChooseStory>()("forkstory/ChooseStory", {
  args: { sessionId: SessionId, from: StoryNodeId, choices: Schema.Array(Schema.Int) },
  success: AppMessage,
  mode: "queue",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* StoryVm
      return ({ choices, from, sessionId }) =>
        vm.pathStory(sessionId, from, choices).pipe(
          Effect.match({
            onSuccess: (nodes) => AppMessage.SucceededChooseStory({ sessionId, nodes }),
            onFailure: (error) =>
              AppMessage.FailedChooseStory({ sessionId, message: error.message, lost: isLost(error) }),
          })
        )
    })
  )
}

export class SealStory extends Command.Service<SealStory>()("forkstory/SealStory", {
  args: { sessionId: SessionId, story: StoryId, node: StoryNodeId, title: Schema.String },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* StoryVm
      return ({ node, sessionId, story, title }) =>
        vm.sealStory(sessionId, node).pipe(
          Effect.match({
            onSuccess: (seal) => AppMessage.SucceededSealStory({ sessionId, story, token: seal.token, title }),
            onFailure: (error) =>
              AppMessage.FailedSealStory({ sessionId, message: error.message, lost: isLost(error) }),
          })
        )
    })
  )
}

export class ProveStory extends Command.Service<ProveStory>()("forkstory/ProveStory", {
  args: { request: Schema.Int, story: StoryId, source: Schema.NullOr(Schema.String) },
  success: AppMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* StoryVm
      return ({ request, source, story }) =>
        vm.proveStory(story, source).pipe(
          Effect.match({
            onSuccess: (proof) => AppMessage.SucceededProveStory({ request, story, source, proof }),
            onFailure: (error) =>
              AppMessage.FailedProveStory({
                request,
                problem: { message: error.message, line: error._tag === "ScriptCompileError" ? error.line : null },
              }),
          })
        )
    })
  )
}

export class CloseSession extends Command.Service<CloseSession>()("forkstory/CloseSession", {
  args: { sessionId: SessionId },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* StoryVm
      return ({ sessionId }) => vm.closeSession(sessionId)
    })
  )
}

export class ReadHash extends Command.Service<ReadHash>()("forkstory/ReadHash", { success: AppMessage }) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const links = yield* Bookmarks
      return () => Effect.map(links.readHash, (hash) => AppMessage.CompletedReadHash({ hash }))
    })
  )
}

export class WriteHash extends Command.Service<WriteHash>()("forkstory/WriteHash", {
  args: { hash: Schema.String },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const links = yield* Bookmarks
      return ({ hash }) => links.writeHash(hash)
    })
  )
}

export class ClearHash extends Command.Service<ClearHash>()("forkstory/ClearHash", {}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const links = yield* Bookmarks
      return () => links.clearHash
    })
  )
}

export class CopyBookmark extends Command.Service<CopyBookmark>()("forkstory/CopyBookmark", {
  args: { story: StoryId, text: Schema.String, sealed: Schema.Boolean },
  success: AppMessage,
  mode: "switch",
  group: ["story"],
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const links = yield* Bookmarks
      return ({ sealed, story, text }) =>
        Effect.map(links.copy(text), (copied) =>
          AppMessage.CompletedCopyBookmark({ story, href: text, copied, sealed })
        )
    })
  )
}

export const ToastMs = 3600

export const WaitBeforeDismissal = Command.make(
  "forkstory/WaitBeforeDismissal",
  { args: { seq: Schema.Int }, mode: "switch" },
  ({ seq }) => Effect.as(Effect.sleep(Duration.millis(ToastMs)), AppMessage.CompletedWaitBeforeDismissal({ seq }))
)

const navigate = (route: AppRoute) => Router.push(AppRoute, route).pipe(Command.asNoop)
const replaceRoute = (route: AppRoute) => Router.replace(AppRoute, route).pipe(Command.asNoop)

export const demosHref = "/"
const loadDemos = Router.Load.make({ href: demosHref }).pipe(Command.asNoop)

// ---------------------------------------------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------------------------------------------

export const AppToast = Schema.Struct({
  message: Schema.String,
  kind: Schema.Literals(["good", "bad"]),
  seq: Schema.Int,
})
export type AppToast = typeof AppToast.Type

export const LedgerModel = Schema.Struct({
  sessionId: SessionId,
  story: StoryId,
  source: Schema.NullOr(Schema.String),
  token: Schema.NullOr(SealToken),
  edited: Schema.Boolean,
  nodes: Schema.Array(StoryNode),
  activeId: StoryNodeId,
})
export type LedgerModel = typeof LedgerModel.Type

export const LostSession = Schema.Struct({
  story: StoryId,
  message: Schema.String,
  source: Schema.NullOr(Schema.String),
  token: Schema.NullOr(SealToken),
  edited: Schema.Boolean,
})
export type LostSession = typeof LostSession.Type

export const Seed = Schema.Struct({ story: StoryId, mode: Mode, save: Schema.NullOr(SealToken) })
export type Seed = typeof Seed.Type

export const AppProps = Schema.Struct({ route: AppRoute })
export type AppProps = typeof AppProps.Type

export const AppModel = Schema.Struct({
  route: AppRoute,
  story: StoryId,
  mode: Mode,
  live: Schema.Boolean,
  narrow: Schema.Boolean,
  seed: Schema.NullOr(Seed),
  requestSeq: Schema.Int,
  sourceOpen: Schema.Boolean,
  // Explain-This
  explainAll: Schema.Boolean,
  openExplain: Schema.NullOr(ExplainId),
  // Active story session
  ledger: Schema.NullOr(LedgerModel),
  ledgerOpening: Schema.NullOr(Schema.Int),
  ledgerBusy: Schema.Boolean,
  queuedChoice: Schema.NullOr(Schema.Int),
  queuedLedgerSeal: Schema.Boolean,
  // Verify mode state (reset cleanly when switching stories)
  editorSource: Schema.NullOr(Schema.String),
  draftNonce: Schema.Int,
  proof: Schema.NullOr(Schema.Struct({ story: StoryId, source: Schema.NullOr(Schema.String), report: StoryProof })),
  proving: Schema.NullOr(Schema.Int),
  problem: Schema.NullOr(ScriptProblem),
  ending: Schema.NullOr(Schema.String),
  // Bookmarks (each story keeps its own last seal)
  bookmarkOpen: Schema.Boolean,
  glassBookmark: Schema.NullOr(BookmarkNotice),
  roomBookmark: Schema.NullOr(BookmarkNotice),
  ledgerSealing: Schema.Boolean,
  lost: Schema.NullOr(LostSession),
  wakeError: Schema.NullOr(Schema.String),
  wakes: Schema.Int,
  toast: Schema.NullOr(AppToast),
  toastSeq: Schema.Int,
})
export type AppModel = typeof AppModel.Type

const seedOf = (route: AppRoute): Seed => ({
  story: storyOfRoute(route),
  mode: modeOfRoute(route),
  save: bookmarkOfRoute(route)?.token ?? null,
})

const AppDef = Html.component({
  name: "App",
  props: AppProps,
  model: AppModel,
  message: AppMessage,
  queries: {
    initial: {
      query: LoadInitialStage,
      args: ({ model }: { readonly model: AppModel }) =>
        model.route._tag === "NotFound" ? undefined : (model.seed ?? undefined),
    },
  },
  restore: (model) =>
    UiStruct.evolve(model, {
      seed: null,
      ledger: null,
      ledgerOpening: null,
      ledgerBusy: false,
      queuedChoice: null,
      queuedLedgerSeal: false,
      proving: null,
      bookmarkOpen: false,
      ledgerSealing: false,
      openExplain: null,
      lost: null,
      toast: null,
    }),
})

// ---------------------------------------------------------------------------------------------------------------
// Update helpers
// ---------------------------------------------------------------------------------------------------------------

const toast = (message: string, kind: AppToast["kind"]) =>
  AppDef.update(($) => {
    const seq = $.model.toastSeq + 1
    return $.evolve({ toast: { message, kind, seq }, toastSeq: seq }).run(WaitBeforeDismissal.make({ seq }))
  })

const nextRequest = (model: AppModel) => model.requestSeq + 1

export const noticeOf = (model: AppModel, story: StoryId): BookmarkNotice | null =>
  story === "glass-ledger" ? model.glassBookmark : model.roomBookmark

const startOpenStory = (
  story: StoryId,
  source: string | null,
  token: SealToken | null,
  path: ReadonlyArray<number> = [],
  edited = false
) =>
  AppDef.update(($) => {
    const request = nextRequest($.model)
    return $.evolve({ requestSeq: request, ledgerOpening: request }).run(
      OpenStory.make({ request, story, source, token, edited: edited || source !== null, path: [...path] })
    )
  })

const startProveStory = (story: StoryId, source: string | null) =>
  AppDef.update(($) => {
    const request = nextRequest($.model)
    return $.evolve({ requestSeq: request, proving: request }).run(ProveStory.make({ request, story, source }))
  })

const ensureStage = AppDef.update(($) => {
  const model = $.model
  if (!model.live || model.route._tag === "NotFound") return model
  if (model.mode === "prove") {
    const needsProof = model.proof === null || model.proof.story !== model.story
    return needsProof && model.proving === null ? $.combine(startProveStory(model.story, model.editorSource)) : model
  }
  const needsSession = model.ledger === null || model.ledger.story !== model.story
  return needsSession && model.ledgerOpening === null ? $.combine(startOpenStory(model.story, null, null)) : model
})

const takeRoute = (route: AppRoute) =>
  AppDef.update(($) => {
    const nextStory = storyOfRoute(route)
    const nextMode = modeOfRoute(route)
    const bookmark = bookmarkOfRoute(route)
    const switchingStory = nextStory !== $.model.story
    const wakeStory =
      bookmark !== null &&
      (switchingStory || $.model.ledger?.token !== bookmark.token || $.model.ledger?.story !== nextStory)
    return $.combine(
      ($) =>
        $.evolve({
          route,
          story: nextStory,
          mode: nextMode,
          bookmarkOpen: false,
          openExplain: null,
          toast: null,
          queuedChoice: null,
          queuedLedgerSeal: false,
          ledgerSealing: $.model.queuedLedgerSeal ? false : $.model.ledgerSealing,
          // Switching between Story I and Story II resets draft mode, editor, proof, and session cleanly.
          ...(switchingStory
            ? {
                ledger: null,
                ledgerOpening: null,
                ledgerBusy: false,
                editorSource: null,
                draftNonce: $.model.draftNonce + 1,
                proof: null,
                proving: null,
                problem: null,
                ending: secretEndingOf(nextStory),
                lost: null,
                sourceOpen: false,
              }
            : {}),
        }),
      ...(wakeStory && bookmark !== null && $.model.live
        ? [startOpenStory(nextStory, null, bookmark.token, [], bookmark.edited === true)]
        : []),
      ensureStage
    )
  })

const wakeBookmark = (bookmark: Bookmark, push: boolean) =>
  AppDef.update(($) => {
    const route = AppRoute.Home({
      search: {
        ...(bookmark.story === "glass-ledger" ? {} : { story: bookmark.story }),
        save: bookmark.token,
        ...(bookmark.edited === true ? { edited: "1" } : {}),
      },
    })
    return $.evolve({ wakeError: null, bookmarkOpen: false, wakes: (wakes) => wakes + 1 }).run(
      push ? navigate(route) : replaceRoute(route),
      ClearHash.make()
    )
  })

const isCurrentLedger = (model: AppModel, sessionId: SessionId) => model.ledger?.sessionId === sessionId

const loseLedger = (message: string) =>
  AppDef.update(($) =>
    $.evolve({
      ledger: null,
      ledgerBusy: false,
      ledgerSealing: false,
      lost: {
        story: $.model.ledger?.story ?? $.model.story,
        message,
        source: $.model.ledger?.source ?? null,
        token: $.model.ledger?.token ?? null,
        edited: $.model.ledger === null ? false : ledgerIsEdited($.model.ledger),
      },
    })
  )

const canonicalOrNull = (story: StoryId, source: string): string | null =>
  source === canonicalStoryTypeScript(story) ? null : source

const activeNode = (ledger: LedgerModel): StoryNode | undefined =>
  ledger.nodes.find((node) => node.id === ledger.activeId)

const passageTitle = (story: StoryId, view: StoryView, depth: number) =>
  view.kind === "passage"
    ? `${storySpec(story).title} · Beat ${roman(depth + 1)} (${passageInfo(story, view.passage).title})`
    : `${storySpec(story).title} · ${view.ending}`

const depthOf = (ledger: LedgerModel, node: StoryNode): number => {
  let depth = 0
  let at: StoryNode | undefined = node
  while (at !== undefined && at.parentId !== null) {
    const parentId: StoryNodeId = at.parentId
    at = ledger.nodes.find((candidate) => candidate.id === parentId)
    depth += 1
  }
  return depth
}

const sealCurrent = AppDef.update(($) => {
  const model = $.model
  if (model.mode !== "read") return model
  if (model.ledger === null || model.ledger.story !== model.story) {
    return model.ledgerOpening !== null ? $.evolve({ queuedLedgerSeal: true, ledgerSealing: true }) : model
  }
  if (model.ledgerBusy) {
    return $.evolve({ queuedLedgerSeal: true, ledgerSealing: true })
  }
  const node = activeNode(model.ledger)
  if (node !== undefined && node.view.kind === "passage") {
    return $.evolve({ ledgerSealing: true }).run(
      SealStory.make({
        sessionId: model.ledger.sessionId,
        story: model.ledger.story,
        node: node.id,
        title: passageTitle(model.ledger.story, node.view, depthOf(model.ledger, node)),
      })
    )
  }
  return model
})

// ---------------------------------------------------------------------------------------------------------------
// Update
// ---------------------------------------------------------------------------------------------------------------

const isStoryId = Schema.is(StoryId)
const isMode = Schema.is(Mode)

const update = {
  ChangedRoute: AppDef.update("ChangedRoute", ($, { route }) => $.combine(takeRoute(route))),
  ChangedHash: AppDef.update("ChangedHash", ($, { hash }) =>
    Option.match(parseBookmark(hash), {
      onNone: () => $.model,
      onSome: (bookmark) => $.combine(wakeBookmark(bookmark, true)),
    })
  ),
  ChangedViewport: AppDef.update("ChangedViewport", ($, { narrow }) =>
    $.model.narrow === narrow ? $.model : $.evolve({ narrow })
  ),
  CompletedReadHash: AppDef.update("CompletedReadHash", ($, { hash }) =>
    Option.match(hash.startsWith("#save=") ? parseBookmark(hash) : Option.none(), {
      onNone: () => $.combine(($) => $.evolve({ live: true }), takeRoute($.model.route)),
      onSome: (bookmark) => $.combine(($) => $.evolve({ live: true }), wakeBookmark(bookmark, false)),
    })
  ),
  SelectedStoryTab: AppDef.update("SelectedStoryTab", ($, { value }) =>
    isStoryId(value) && value !== $.model.story ? $.set($.model).run(navigate(routeFor(value, $.model.mode))) : $.model
  ),
  SelectedModeTab: AppDef.update("SelectedModeTab", ($, { value }) =>
    isMode(value) && value !== $.model.mode ? $.set($.model).run(navigate(routeFor($.model.story, value))) : $.model
  ),
  ClickedDemosLink: AppDef.update("ClickedDemosLink", ($) => $.set($.model).run(loadDemos)),
  ClickedBookmarkRibbon: AppDef.update("ClickedBookmarkRibbon", ($) =>
    $.combine(($) => $.evolve({ bookmarkOpen: true, openExplain: null, wakeError: null, toast: null }), sealCurrent)
  ),
  ToggledSource: AppDef.update("ToggledSource", ($) => $.evolve({ sourceOpen: (open) => !open })),
  ClickedRestartStory: AppDef.update("ClickedRestartStory", ($) => {
    const lost = $.model.lost
    if (lost === null) return $.model
    return $.combine(
      ($) => $.evolve({ lost: null }),
      ($) =>
        $.model.ledgerOpening !== null
          ? $.model
          : $.combine(startOpenStory(lost.story, lost.source, lost.token, [], lost.edited))
    )
  }),
  // Explain-This
  ToggledExplainAll: AppDef.update("ToggledExplainAll", ($) =>
    $.evolve({
      explainAll: (on) => !on,
      openExplain: null,
    })
  ),
  ToggledExplainPopover: AppDef.update("ToggledExplainPopover", ($, { id }) =>
    $.evolve({ openExplain: (current) => (current === id ? null : id) })
  ),
  ClosedExplain: AppDef.update("ClosedExplain", ($) => $.evolve({ openExplain: null })),
  PressedEscape: AppDef.update("PressedEscape", ($) =>
    $.model.openExplain !== null
      ? $.evolve({ openExplain: null })
      : $.model.explainAll
        ? $.evolve({ explainAll: false })
        : $.model
  ),
  // Story Read & Verify
  RequestedChoice: AppDef.update("RequestedChoice", ($, { choice }) => {
    const { ledger } = $.model
    if ($.model.ledgerBusy || choice < 0) return $.model
    if (ledger === null || ledger.story !== $.model.story) {
      return $.model.ledgerOpening !== null
        ? $.evolve({ queuedChoice: choice, ledgerBusy: true, toast: null, openExplain: null })
        : $.model
    }
    const node = activeNode(ledger)
    if (node === undefined || node.view.kind !== "passage" || choice >= node.view.choices.length) {
      return $.model
    }
    return $.evolve({ ledgerBusy: true, toast: null, openExplain: null }).run(
      ChooseStory.make({ sessionId: ledger.sessionId, from: node.id, choices: [choice] })
    )
  }),
  PickedPassage: AppDef.update("PickedPassage", ($, { id }) =>
    $.model.ledger === null ||
    $.model.ledger.story !== $.model.story ||
    !$.model.ledger.nodes.some((node) => node.id === id)
      ? $.model
      : $.evolve({ ledger: UiStruct.evolve($.model.ledger, { activeId: id }), toast: null, openExplain: null })
  ),
  ClickedJumpToEnding: AppDef.update("ClickedJumpToEnding", ($, { ending }) => {
    const { ledger, proof, story } = $.model
    if (
      $.model.problem !== null ||
      (proof !== null && proof.story === story && $.model.editorSource !== proof.source)
    ) {
      return $.combine(toast("Verify your edited script before replaying an ending.", "bad"))
    }
    if (proof === null || proof.story !== story) {
      return $.model.proving !== null
        ? $.combine(toast("Still verifying the story — try again in a moment.", "good"))
        : $.combine(toast(`${ending} is not reachable`, "bad"))
    }
    const path = proof.report.endings[ending]
    if (path === undefined) return $.combine(toast(`${ending} is not reachable`, "bad"))
    if (!isReached(proof.report, ending)) return $.combine(toast(`${ending}'s path didn't replay to it`, "bad"))
    const reuse =
      proof.source === null &&
      ledger !== null &&
      ledger.story === story &&
      ledger.source === null &&
      ledger.token === null &&
      isConclusive(proof.report)
    return $.combine(
      ($) => $.evolve({ ending, openExplain: null }).run(navigate(routeFor(story, "read"))),
      reuse && ledger !== null
        ? ($) =>
            $.evolve({ ledgerBusy: true, ledger: UiStruct.evolve(ledger, { activeId: StoryNodeId.make(0) }) }).run(
              ChooseStory.make({ sessionId: ledger.sessionId, from: StoryNodeId.make(0), choices: path.path })
            )
        : startOpenStory(story, proof.source, null, path.path)
    )
  }),
  SelectedEnding: AppDef.update("SelectedEnding", ($, { ending }) => $.evolve({ ending })),
  SelectedDraftPreset: AppDef.update("SelectedDraftPreset", ($, { preset }) => {
    const story = $.model.story
    const canonical = canonicalStoryTypeScript(story)
    const nextSource = preset === "clean" ? null : Option.getOrElse(injectStoryBug(story, canonical), () => canonical)
    return $.combine(
      ($) =>
        $.evolve({
          editorSource: nextSource,
          draftNonce: (n) => n + 1,
          problem: null,
          openExplain: null,
        }),
      startProveStory(story, nextSource)
    )
  }),
  UpdatedEditorSource: AppDef.update("UpdatedEditorSource", ($, { source }) =>
    $.evolve({ editorSource: canonicalOrNull($.model.story, source) })
  ),
  RequestedProveScript: AppDef.update("RequestedProveScript", ($, { source }) => {
    const normalized = canonicalOrNull($.model.story, source)
    return $.combine(
      ($) => $.evolve({ editorSource: normalized, problem: null }),
      startProveStory($.model.story, normalized)
    )
  }),
  ReplacedEditorSource: AppDef.update("ReplacedEditorSource", ($, { source }) => {
    const normalized = canonicalOrNull($.model.story, source)
    return $.combine(
      ($) => $.evolve({ editorSource: normalized, draftNonce: (n) => n + 1, problem: null, openExplain: null }),
      startProveStory($.model.story, normalized)
    )
  }),
  // Bookmark dialog
  RequestedCloseBookmark: AppDef.update("RequestedCloseBookmark", ($) => $.evolve({ bookmarkOpen: false })),
  RequestedCopyBookmark: AppDef.update("RequestedCopyBookmark", ($) => {
    const notice = noticeOf($.model, $.model.story)
    return notice === null
      ? $.model
      : $.set($.model).run(CopyBookmark.make({ story: notice.story, text: notice.href, sealed: false }))
  }),
  RequestedWakeBookmark: AppDef.update("RequestedWakeBookmark", ($, { text }) =>
    Option.match(parseBookmark(text), {
      onNone: () =>
        $.evolve({
          wakeError: "That doesn't look like a Forkstory bookmark. Paste the whole link you saved from this page.",
        }),
      onSome: (bookmark) => $.combine(wakeBookmark(bookmark, true)),
    })
  ),
  // VM & platform results
  SucceededOpenStory: AppDef.update(
    "SucceededOpenStory",
    ($, { edited, opened, path, request, source, story, token }) => {
      if ($.model.ledgerOpening !== request || $.model.story !== story) {
        return $.set($.model).run(CloseSession.make({ sessionId: opened.sessionId }))
      }
      const root: StoryNode = {
        id: StoryNodeId.make(0),
        parentId: null,
        choice: null,
        label: null,
        view: opened.root,
        ...(opened.rootAskLine === undefined ? {} : { askLine: opened.rootAskLine }),
        ...(opened.rootReturnLine === undefined ? {} : { returnLine: opened.rootReturnLine }),
      }
      const ledger: LedgerModel = {
        sessionId: opened.sessionId,
        story,
        source,
        token,
        edited,
        nodes: [root],
        activeId: root.id,
      }
      const queuedChoice = $.model.queuedChoice
      const queuedSeal = $.model.queuedLedgerSeal
      const effectivePath =
        path.length > 0
          ? path
          : queuedChoice !== null &&
              opened.root.kind === "passage" &&
              queuedChoice >= 0 &&
              queuedChoice < opened.root.choices.length
            ? [queuedChoice]
            : []
      const walking = effectivePath.length > 0
      const sealNow = !walking && queuedSeal && opened.root.kind === "passage"
      const sealAfterWalk = walking && queuedSeal
      return $.evolve({
        ledger,
        ledgerOpening: null,
        ledgerBusy: walking,
        ledgerSealing: sealNow || sealAfterWalk,
        queuedChoice: null,
        queuedLedgerSeal: sealAfterWalk,
        seed: null,
        lost: (lost) => (lost?.story === story ? null : lost),
      }).run(
        ...(walking ? [ChooseStory.make({ sessionId: opened.sessionId, from: root.id, choices: effectivePath })] : []),
        ...(sealNow
          ? [
              SealStory.make({
                sessionId: opened.sessionId,
                story,
                node: root.id,
                title: passageTitle(story, root.view, 0),
              }),
            ]
          : [])
      )
    }
  ),
  FailedOpenStory: AppDef.update("FailedOpenStory", ($, { message, request }) =>
    $.model.ledgerOpening !== request
      ? $.model
      : $.combine(
          ($) =>
            $.evolve({
              ledgerOpening: null,
              ledgerBusy: false,
              ledgerSealing: false,
              queuedChoice: null,
              queuedLedgerSeal: false,
            }),
          toast(message, "bad")
        )
  ),
  SucceededChooseStory: AppDef.update("SucceededChooseStory", ($, { nodes, sessionId }) => {
    const { ledger } = $.model
    if (ledger === null || !isCurrentLedger($.model, sessionId)) return $.model
    const known = new Set(ledger.nodes.map((node) => node.id))
    const last = nodes[nodes.length - 1]
    const nextLedger = UiStruct.evolve(ledger, {
      nodes: (current) => [...current, ...nodes.filter((node) => !known.has(node.id))],
      activeId: (active) => last?.id ?? active,
    })
    const active = activeNode(nextLedger)
    const deferredSeal = $.model.queuedLedgerSeal
    const sealNow = deferredSeal && active !== undefined && active.view.kind === "passage"
    return $.evolve({
      ledgerBusy: false,
      queuedLedgerSeal: false,
      ledgerSealing: sealNow || ($.model.ledgerSealing && !deferredSeal),
      ledger: nextLedger,
    }).run(
      ...(sealNow && active !== undefined
        ? [
            SealStory.make({
              sessionId: nextLedger.sessionId,
              story: nextLedger.story,
              node: active.id,
              title: passageTitle(nextLedger.story, active.view, depthOf(nextLedger, active)),
            }),
          ]
        : [])
    )
  }),
  FailedChooseStory: AppDef.update("FailedChooseStory", ($, { lost, message, sessionId }) =>
    !isCurrentLedger($.model, sessionId)
      ? $.model
      : lost
        ? $.combine(loseLedger(message))
        : $.combine(
            ($) =>
              $.evolve({
                ledgerBusy: false,
                queuedLedgerSeal: false,
                ledgerSealing: $.model.queuedLedgerSeal ? false : $.model.ledgerSealing,
              }),
            toast(message, "bad")
          )
  ),
  SucceededSealStory: AppDef.update("SucceededSealStory", ($, { sessionId, story, title, token }) =>
    !isCurrentLedger($.model, sessionId) || $.model.ledger === null
      ? $.evolve({ ledgerSealing: false })
      : $.set($.model).run(
          PublishBookmark.make({
            story,
            token,
            title,
            edited: ledgerIsEdited($.model.ledger),
          })
        )
  ),
  CompletedPublishBookmark: AppDef.update("CompletedPublishBookmark", ($, { hash, notice }) =>
    (notice.story === "glass-ledger"
      ? $.evolve({ ledgerSealing: false, glassBookmark: notice })
      : $.evolve({ ledgerSealing: false, roomBookmark: notice })
    ).run(
      CopyBookmark.make({ story: notice.story, text: notice.href, sealed: true }),
      ...($.model.story === notice.story ? [WriteHash.make({ hash })] : [])
    )
  ),
  FailedSealStory: AppDef.update("FailedSealStory", ($, { lost, message, sessionId }) =>
    !isCurrentLedger($.model, sessionId)
      ? $.evolve({ ledgerSealing: false })
      : lost
        ? $.combine(loseLedger(message))
        : $.combine(($) => $.evolve({ ledgerSealing: false }), toast(message, "bad"))
  ),
  SucceededProveStory: AppDef.update("SucceededProveStory", ($, { proof, request, source, story }) =>
    $.model.proving !== request || $.model.story !== story
      ? $.model
      : $.evolve({
          proof: { story, source, report: proof },
          proving: null,
          problem: null,
          seed: null,
          ending: (ending) => {
            const names = proofEndings(story, source, proof)
            const secret = secretEndingOf(story)
            if (ending !== null && names.includes(ending) && isReached(proof, ending)) return ending
            if (names.includes(secret)) return secret
            return names[0] ?? null
          },
        })
  ),
  FailedProveStory: AppDef.update("FailedProveStory", ($, { problem, request }) =>
    $.model.proving !== request ? $.model : $.evolve({ proving: null, problem })
  ),
  CompletedCopyBookmark: AppDef.update("CompletedCopyBookmark", ($, { copied, href, sealed, story }) =>
    $.combine(
      ($) => {
        const copiedIn = (notice: BookmarkNotice | null) =>
          notice === null || notice.href !== href ? notice : UiStruct.evolve(notice, { copied })
        return story === "glass-ledger" ? $.evolve({ glassBookmark: copiedIn }) : $.evolve({ roomBookmark: copiedIn })
      },
      sealed
        ? toast(copied ? "Bookmark sealed and copied" : "Bookmark sealed · the link is in the address bar", "good")
        : toast(
            copied ? "Bookmark link copied" : "Copy failed · the link is in the address bar",
            copied ? "good" : "bad"
          )
    )
  ),
  CompletedWaitBeforeDismissal: AppDef.update("CompletedWaitBeforeDismissal", ($, { seq }) =>
    $.model.toast?.seq === seq ? $.evolve({ toast: null }) : $.model
  ),
}

// ---------------------------------------------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------------------------------------------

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
  if (model.mode !== "read" || storyViewOf(model, initial)?.kind === "ending") return null
  return noticeOf(model, model.story)
}

export const bookmarkHint = (model: AppModel, initial: InitialStage | null): string => {
  if (model.mode !== "read") return "Switch to Read to bookmark a paused beat, or paste a saved bookmark link below."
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
    .attrs({ href: demosHref, id: "demos-link", "aria-label": "All 10 Demos" })
    .on("click", (click) => (isPlainClick(click) ? onClick : undefined), { preventDefault: true })
    .on("keydown", enterClicks(onClick), { preventDefault: true })
    .children(
      h.span.class("demos-arrow").attr("aria-hidden", "true").children("←"),
      h.span.class("demos-long").children("All 10 Demos"),
      h.span.class("demos-short").children("Demos")
    )

const searchStopped = (proof: StoryProof): string => {
  const cause = inconclusiveCause(proof)
  return cause === "budget" ? "budget reached" : cause === "cancelled" ? "cancelled" : "inconclusive"
}

/** The status strip under the masthead: live story state in Read mode, or QA summary in Verify mode. */
const LedgerStrip = (h: Html.H<AppMessage>, model: AppModel, initial: InitialStage | null) => {
  const spec = storySpec(model.story)
  const entry = (label: string, value: string, tone?: "bad" | "good" | "accent") =>
    h.li
      .key(label)
      .class("strip-entry", tone !== undefined && `is-${tone}`)
      .children(h.span.class("strip-label").children(label), h.span.class("strip-value").children(value))

  const entries = (() => {
    if (model.mode === "prove") {
      const proof =
        model.proof !== null && model.proof.story === model.story
          ? model.proof.report
          : initial !== null && initial.story === model.story
            ? initial.proof
            : null
      const draftLabel = model.editorSource === null ? "clean draft" : "edited / broken draft"
      const total =
        proof === null ? spec.endings.length : proofEndings(model.story, model.proof?.source ?? null, proof).length

      const reached = proof === null ? 0 : reachedEndings(proof).length
      return [
        entry("draft", draftLabel, model.editorSource !== null ? "bad" : undefined),
        entry(
          "endings reachable",
          proof === null ? "…" : `${reached}/${total}`,
          proof !== null && reached < total ? "bad" : proof !== null ? "good" : undefined
        ),
        entry("paths explored", proof === null ? "…" : String(proof.explored)),
        entry(
          "softlocks",
          proof === null ? "…" : String(proof.deadEnds),
          proof !== null && proof.deadEnds > 0 ? "bad" : proof !== null ? "good" : undefined
        ),
        entry(
          "search",
          proof === null ? "…" : isConclusive(proof) ? "exhaustive" : searchStopped(proof),
          proof !== null && !isConclusive(proof) ? "bad" : undefined
        ),
      ]
    }
    const view = storyViewOf(model, initial)
    const locals = view?.kind === "passage" ? view.locals : {}
    const activeLedger = model.ledger !== null && model.ledger.story === model.story ? model.ledger : null
    const forks =
      activeLedger === null
        ? 0
        : activeLedger.nodes.filter((n) => activeLedger.nodes.filter((c) => c.parentId === n.id).length > 1).length
    return [
      entry("beats explored", String(activeLedger?.nodes.length ?? 1)),
      entry("forks", String(forks)),
      ...spec.stripBadges(locals).map((b) => entry(b.label, b.value, b.tone)),
    ]
  })()

  return h.ul.class("strip").attrs({ "aria-label": "Story status", "data-testid": "ledger-strip" }).children(entries)
}

const appView = AppDef.view((h, model) => {
  const initial = initialOf(model, h.queries.initial)
  const spec = storySpec(model.story)
  const canSave = model.mode === "read" && storyViewOf(model, initial)?.kind !== "ending"
  const editorInitial = model.editorSource ?? canonicalStoryTypeScript(model.story)

  return Tabs(h, {
    key: "story",
    props: { value: model.story, tabs: storyTabs },
    onEmit: { Selected: ({ value }) => AppMessage.SelectedStoryTab({ value }) },
    view: (storyParts) =>
      Tabs(h, {
        key: "mode",
        props: { value: model.mode, tabs: modeTabs },
        onEmit: { Selected: ({ value }) => AppMessage.SelectedModeTab({ value }) },
        view: (modeParts) =>
          storyParts
            .root(
              h.div.class("app", model.live && "is-live", model.explainAll && "is-explaining").attrs({
                "data-story": model.story,
                "data-mode": model.mode,
                "data-route": model.route._tag,
              })
            )
            .children(
              model.openExplain !== null &&
                h.div
                  .key("explain-backdrop")
                  .class("explain-backdrop")
                  .attrs({ "aria-hidden": "true", "data-testid": "explain-backdrop" })
                  .on("click", AppMessage.ClosedExplain()),
              modeParts.root(h.div.key("shell").class("shell")).children(
                h.header.class("masthead").children(
                  DemosLink(h, AppMessage.ClickedDemosLink()),
                  h.a
                    .class("brand")
                    .attrs({ href: "./", "aria-label": "Forkstory — Interactive Fiction & Narrative QA" })
                    .children(
                      h.span.class("brand-mark").children("Forkstory"),
                      h.span.class("brand-sub").children("Interactive Fiction & Narrative QA")
                    ),
                  storyParts.list(h.nav.class("story-tabs").attr("aria-label", "Story")).children(
                    storyParts
                      .tab({
                        element: h.button.class("story-tab").attr("data-tab", "glass-ledger"),
                        value: "glass-ledger",
                      })
                      .attr("disabled", !model.live ? "" : undefined)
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
                      .attr("disabled", !model.live ? "" : undefined)
                      .children(h.span.class("tab-num").children("II."), " Room 4B")
                  ),
                  modeParts.list(h.div.class("mode-tabs").attr("aria-label", "Mode")).children(
                    modeParts
                      .tab({ element: h.button.class("mode-tab").attr("data-tab", "read"), value: "read" })
                      .attr("disabled", !model.live ? "" : undefined)
                      .children("Read"),
                    modeParts
                      .tab({ element: h.button.class("mode-tab").attr("data-tab", "prove"), value: "prove" })
                      .attr("disabled", !model.live ? "" : undefined)
                      .children("Verify")
                  ),
                  h.button
                    .class("explain-global", model.explainAll && "is-on")
                    .attrs({
                      type: "button",
                      disabled: !model.live ? "" : undefined,
                      "aria-label": model.explainAll ? "Turn off explanations" : "Explain this page",
                      "aria-pressed": model.explainAll ? "true" : "false",
                      "data-testid": "explain-global",
                    })
                    .on("click", AppMessage.ToggledExplainAll())
                    .children(
                      h.span.class("explain-global-q").attr("aria-hidden", "true").children("?"),
                      h.span.class("explain-global-label").children(model.explainAll ? "Explain · On" : "Explain")
                    ),
                  h.button
                    .class("ribbon", !canSave && "is-quiet")
                    .attrs({
                      type: "button",
                      disabled: !model.live ? "" : undefined,
                      "aria-haspopup": "dialog",
                      "data-testid": "ribbon",
                    })
                    .on("click", AppMessage.ClickedBookmarkRibbon())
                    .children(
                      h.span.class("ribbon-label").children("Bookmark"),
                      h.span.class("ribbon-sub").children(canSave ? "Save link" : "Open link")
                    )
                ),
                model.route._tag === "NotFound"
                  ? h.main
                      .class("missing")
                      .children(
                        h.p.class("kicker").children("404 · No such folio"),
                        h.h1.class("missing-title").children("This page was never written."),
                        h.a.class("btn", "primary").attr("href", "./").children("Back to The Glass Ledger")
                      )
                  : h.div.class("frame").children(
                      LedgerStrip(h, model, initial),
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
                              .on("click", AppMessage.ClickedRestartStory())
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
                                explainAll: model.explainAll,
                                openExplain: model.openExplain,
                              },
                              onEmit: {
                                UpdatedSource: ({ source }) => AppMessage.UpdatedEditorSource({ source }),
                                RequestedProve: ({ source }) => AppMessage.RequestedProveScript({ source }),
                                RequestedToggleExplain: ({ id }) => AppMessage.ToggledExplainPopover({ id }),
                                RequestedCloseExplain: () => AppMessage.ClosedExplain(),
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
                  RequestedClose: () => AppMessage.RequestedCloseBookmark(),
                  RequestedCopy: () => AppMessage.RequestedCopyBookmark(),
                  RequestedWake: ({ text }) => AppMessage.RequestedWakeBookmark({ text }),
                },
              }),
              model.toast !== null &&
                h.div
                  .key(`toast-${model.toast.seq}`)
                  .class("toast")
                  .attrs({ "data-kind": model.toast.kind, role: "status" })
                  .children(model.toast.message),
              ForkstoryWebMcp(h, {
                key: "webmcp",
                props: forkstoryStateOf(model, initial, model.route._tag !== "NotFound"),
                onEmit: { RequestedMessage: ({ message }) => message },
              })
            ),
      }),
  })
})

const titleOf = (model: AppModel): string =>
  model.route._tag === "NotFound"
    ? "Not found · Forkstory"
    : `${storySpec(model.story).title}${model.mode === "prove" ? " · Verify" : ""} · Forkstory`

const viewportWatch = Subscription.make(
  "viewport-narrow",
  Stream.suspend(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return Stream.empty
    const media = window.matchMedia("(max-width: 720px)")
    return Stream.concat(
      Stream.make(AppMessage.ChangedViewport({ narrow: media.matches })),
      Stream.fromEventListener(media, "change").pipe(
        Stream.map(() => AppMessage.ChangedViewport({ narrow: media.matches }))
      )
    )
  })
)

const hashChanges = Subscription.make(
  "bookmark-hash",
  Stream.unwrap(
    Effect.gen(function* () {
      const links = yield* Bookmarks
      return links.watchHash
    })
  ).pipe(Stream.map((hash) => AppMessage.ChangedHash({ hash })))
)

const holdSession = (name: string, sessionId: SessionId | null) =>
  sessionId !== null &&
  Subscription.make(name, sessionId, (id: SessionId) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const vm = yield* StoryVm
        return Stream.never.pipe(Stream.ensuring(vm.closeSession(id)))
      })
    )
  )

const keyboardShortcuts = (model: AppModel) => {
  if (model.bookmarkOpen) return false
  const bindings: Array<{ readonly key: string; readonly message: AppMessage }> = []
  if (model.openExplain !== null || model.explainAll) {
    bindings.push({ key: "Escape", message: AppMessage.PressedEscape() })
  }
  if (
    model.mode === "read" &&
    model.ledger !== null &&
    model.ledger.story === model.story &&
    model.openExplain === null
  ) {
    const node = activeNode(model.ledger)
    if (node !== undefined && node.view.kind === "passage") {
      node.view.choices.slice(0, 9).forEach((_, index) => {
        bindings.push({ key: String(index + 1), message: AppMessage.RequestedChoice({ choice: index }) })
      })
    }
  }
  return bindings.length === 0 ? false : HtmlSubscription.shortcuts(bindings)
}

export const AppNoDeps = AppDef.make({
  init: ($) => {
    const route = $.props.route
    const story = storyOfRoute(route)
    return $.set({
      route,
      story,
      mode: modeOfRoute(route),
      live: false,
      narrow: false,
      seed: seedOf(route),
      requestSeq: 0,
      sourceOpen: false,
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
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
    hashChanges,
    viewportWatch,
    keyboardShortcuts(model),
    holdSession("ledger-session", model.ledger?.sessionId ?? null),
  ],
  head: ({ model }) => [HtmlHead.lang("en"), Head.title(titleOf(model))],
  view: appView,
})

export const AppCommandLayers = [
  OpenStory.layer,
  ChooseStory.layer,
  SealStory.layer,
  ProveStory.layer,
  CloseSession.layer,
  PublishBookmark.layer,
  ReadHash.layer,
  WriteHash.layer,
  ClearHash.layer,
  CopyBookmark.layer,
] as const

export const App = AppNoDeps.pipe(Component.provide([...AppCommandLayers, LoadInitialStage.layer]))
