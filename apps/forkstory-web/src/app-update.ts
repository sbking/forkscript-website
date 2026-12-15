import { UiStruct } from "@effect/ui"
import { Schema, Option, Predicate } from "effect"
import { AsyncResult } from "effect/reactivity"

import { ChooseStory } from "#commands/choose-story"
import { ClearHash } from "#commands/clear-hash"
import { CloseSession } from "#commands/close-session"
import { CopyBookmark } from "#commands/copy-bookmark"
import { OpenStory } from "#commands/open-story"
import { ProveStory } from "#commands/prove-story"
import { PublishBookmark } from "#commands/publish-bookmark"
import { SealStory } from "#commands/seal-story"
import { WriteHash } from "#commands/write-hash"
import { ledgerIsEdited } from "#components/passage-folio"
import { canonicalStoryTypeScript } from "#domain/programs"
import { parseBookmark, StoryIdSchema } from "#domain/seal-token"
import type { Bookmark, SealToken, SessionId, StoryId } from "#domain/seal-token"
import { injectStoryBug, passageInfo, proofEndings, roman, secretEndingOf, storySpec } from "#domain/story-catalog"
import { StoryNodeIdSchema, isConclusive, isReached } from "#domain/story-types"
import type { StoryNode, StoryNodeId, StoryView } from "#domain/story-types"

import { navigate, replaceRoute, WaitBeforeDismissal, loadDemos } from "./app-commands.ts"
import type { BookmarkNotice } from "./app-message.ts"
import { openingNode, activeNode, AppDef } from "./app-state.ts"
import type { AppModel, AppToast, LedgerModel } from "./app-state.ts"
import { AppRouteSchema, bookmarkOfRoute, ModeSchema, modeOfRoute, routeFor, storyOfRoute } from "./routes.ts"
import type { AppRoute } from "./routes.ts"

const toast = (message: string, kind: AppToast["kind"]) =>
  AppDef.update(($) => {
    const seq = $.model.toastSeq + 1

    return $.evolve({ toast: { message, kind, seq }, toastSeq: seq }).run(WaitBeforeDismissal.make({ seq }))
  })

const copiedIn = (href: string, copied: boolean) => (notice: BookmarkNotice | null) =>
  notice === null || notice.href !== href ? notice : UiStruct.evolve(notice, { copied })

const nextRequest = (model: AppModel) => model.requestSeq + 1

export const noticeOf = (model: AppModel, story: StoryId): BookmarkNotice | null =>
  story === "glass-ledger" ? model.glassBookmark : model.roomBookmark

const startOpenStory = (
  story: StoryId,
  source: string | null,
  token: SealToken | null,
  path: readonly number[] = [],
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
  const { model } = $

  if (!model.live || Predicate.isTagged(model.route, "NotFound")) {
    return model
  }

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

    const reset = switchingStory
      ? {
          opening: null,
          seed: null,
          handlerOpen: false,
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
      : undefined

    const wakeStory =
      bookmark !== null &&
      (switchingStory || $.model.ledger?.token !== bookmark.token || $.model.ledger?.story !== nextStory)

    return $.combine(
      (state) =>
        state.evolve({
          route,
          explainAll: false,
          story: nextStory,
          mode: nextMode,
          bookmarkOpen: false,
          openExplain: null,
          toast: null,
          queuedChoice: null,
          queuedLedgerSeal: false,
          ledgerSealing: state.model.queuedLedgerSeal ? false : state.model.ledgerSealing,
          ...reset,
        }),
      ...(wakeStory && bookmark !== null && $.model.live
        ? [startOpenStory(nextStory, null, bookmark.token, [], bookmark.edited === true)]
        : []),
      ensureStage
    )
  })

const wakeBookmark = (bookmark: Bookmark, push: boolean) =>
  AppDef.update(($) => {
    const route = AppRouteSchema.Home({
      search: {
        story: bookmark.story === "glass-ledger" ? undefined : bookmark.story,
        save: bookmark.token,
        edited: bookmark.edited ? "1" : undefined,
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
  const { model } = $

  if (model.mode !== "read") {
    return model
  }

  if (model.ledger === null || model.ledger.story !== model.story) {
    if (model.ledgerOpening === null && model.opening === null) {
      return model
    }

    return $.combine((state) => state.evolve({ queuedLedgerSeal: true, ledgerSealing: true }), ensureStage)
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

const isStoryId = Schema.is(StoryIdSchema)

const isMode = Schema.is(ModeSchema)

export const update = {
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
      onNone: () => {
        const { initial } = $.queries
        const { story, mode, route, editorSource } = $.model

        if (
          bookmarkOfRoute(route) === null &&
          AsyncResult.isSuccess(initial) &&
          initial.value.story === story &&
          editorSource === null
        ) {
          const { proof } = initial.value

          if (mode === "read") {
            const opening = openingNode(initial.value)

            return $.evolve({ live: true, opening, seed: null })
          }

          if (proof !== null) {
            return $.evolve({ live: true, proof: { story, source: null, report: proof }, seed: null })
          }
        }

        return $.combine((state) => state.evolve({ live: true }), takeRoute(route))
      },
      onSome: (bookmark) => $.combine((state) => state.evolve({ live: true }), wakeBookmark(bookmark, false)),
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
    $.combine(
      (state) =>
        state.evolve({ bookmarkOpen: true, explainAll: false, openExplain: null, wakeError: null, toast: null }),
      sealCurrent
    )
  ),
  ToggledSound: AppDef.update("ToggledSound", ($) => $.evolve({ muted: (muted) => !muted })),
  ToggledHandler: AppDef.update("ToggledHandler", ($) => $.evolve({ handlerOpen: (open) => !open })),
  ToggledSource: AppDef.update("ToggledSource", ($) => $.evolve({ sourceOpen: (open) => !open })),
  ClickedRestartStory: AppDef.update("ClickedRestartStory", ($) => {
    const { lost } = $.model

    if (lost === null) {
      return $.model
    }

    return $.combine(
      (state) => state.evolve({ lost: null }),
      (state) =>
        state.model.ledgerOpening === null
          ? state.combine(startOpenStory(lost.story, lost.source, lost.token, [], lost.edited))
          : state.model
    )
  }),
  ToggledExplainAll: AppDef.update("ToggledExplainAll", ($) =>
    $.evolve({
      explainAll: (on) => !on || $.model.openExplain !== null,
      openExplain: null,
    })
  ),
  ToggledExplainPopover: AppDef.update("ToggledExplainPopover", ($, { id }) =>
    $.evolve({ explainAll: true, openExplain: id })
  ),
  ClosedExplain: AppDef.update("ClosedExplain", ($) => $.evolve({ explainAll: false, openExplain: null })),
  PressedEscape: AppDef.update("PressedEscape", ($) => $.evolve({ explainAll: false, openExplain: null })),
  RequestedChoice: AppDef.update("RequestedChoice", ($, { choice }) => {
    const { ledger } = $.model

    if ($.model.ledgerBusy || choice < 0) {
      return $.model
    }

    if (ledger === null || ledger.story !== $.model.story) {
      if ($.model.ledgerOpening === null && $.model.opening === null) {
        return $.model
      }

      if ($.model.opening?.view.kind === "passage" && choice >= $.model.opening.view.choices.length) {
        return $.model
      }

      return $.combine(
        (state) => state.evolve({ queuedChoice: choice, ledgerBusy: true, toast: null, openExplain: null }),
        ensureStage
      )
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
      return $.model.proving === null
        ? $.combine(toast(`${ending} is not reachable`, "bad"))
        : $.combine(toast("Still verifying the story — try again in a moment.", "good"))
    }

    const path = proof.report.endings[ending]

    if (path === undefined) {
      return $.combine(toast(`${ending} is not reachable`, "bad"))
    }

    if (!isReached(proof.report, ending)) {
      return $.combine(toast(`${ending}'s path didn't replay to it`, "bad"))
    }

    const reuse =
      proof.source === null &&
      ledger !== null &&
      ledger.story === story &&
      ledger.source === null &&
      ledger.token === null &&
      isConclusive(proof.report)

    return $.combine(
      (state) => state.evolve({ ending, openExplain: null }).run(navigate(routeFor(story, "read"))),
      reuse && ledger !== null
        ? (state) =>
            state
              .evolve({
                ledgerBusy: true,
                ledger: UiStruct.evolve(ledger, { activeId: StoryNodeIdSchema.make(0) }),
              })
              .run(
                ChooseStory.make({ sessionId: ledger.sessionId, from: StoryNodeIdSchema.make(0), choices: path.path })
              )
        : startOpenStory(story, proof.source, null, path.path)
    )
  }),
  SelectedEnding: AppDef.update("SelectedEnding", ($, { ending }) => $.evolve({ ending })),
  SelectedDraftPreset: AppDef.update("SelectedDraftPreset", ($, { preset }) => {
    const { story } = $.model
    const canonical = canonicalStoryTypeScript(story)
    const nextSource = preset === "clean" ? null : Option.getOrElse(injectStoryBug(story, canonical), () => canonical)

    return $.combine(
      (state) =>
        state.evolve({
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
      (state) => state.evolve({ editorSource: normalized, problem: null }),
      startProveStory($.model.story, normalized)
    )
  }),
  ReplacedEditorSource: AppDef.update("ReplacedEditorSource", ($, { source }) => {
    const normalized = canonicalOrNull($.model.story, source)

    return $.combine(
      (state) => state.evolve({ editorSource: normalized, draftNonce: (n) => n + 1, problem: null, openExplain: null }),
      startProveStory($.model.story, normalized)
    )
  }),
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
          wakeError: "That doesn't look like a ForkStory bookmark. Paste the whole link you saved from this page.",
        }),
      onSome: (bookmark) => $.combine(wakeBookmark(bookmark, true)),
    })
  ),
  SucceededOpenStory: AppDef.update(
    "SucceededOpenStory",
    ($, { edited, opened, path, request, source, story, token }) => {
      if ($.model.ledgerOpening !== request || $.model.story !== story) {
        return $.set($.model).run(CloseSession.make({ sessionId: opened.sessionId }))
      }

      const root: StoryNode = {
        id: StoryNodeIdSchema.make(0),
        parentId: null,
        choice: null,
        label: null,
        view: opened.root,
        askLine: opened.rootAskLine,
        returnLine: opened.rootReturnLine,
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

      const { queuedChoice } = $.model
      const queuedSeal = $.model.queuedLedgerSeal

      const validChoice =
        queuedChoice !== null &&
        opened.root.kind === "passage" &&
        queuedChoice >= 0 &&
        queuedChoice < opened.root.choices.length

      const nextPath = validChoice ? [queuedChoice] : []
      const effectivePath = path.length > 0 ? path : nextPath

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
        opening: null,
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
    $.model.ledgerOpening === request
      ? $.combine(
          (state) =>
            state.evolve({
              ledgerOpening: null,
              ledgerBusy: false,
              ledgerSealing: false,
              queuedChoice: null,
              queuedLedgerSeal: false,
            }),
          toast(message, "bad")
        )
      : $.model
  ),
  SucceededChooseStory: AppDef.update("SucceededChooseStory", ($, { nodes, sessionId }) => {
    const { ledger } = $.model

    if (ledger === null || !isCurrentLedger($.model, sessionId)) {
      return $.model
    }

    const known = new Set(ledger.nodes.map((node) => node.id))
    const last = nodes.at(-1)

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
  FailedChooseStory: AppDef.update("FailedChooseStory", ($, { lost, message, sessionId }) => {
    if (!isCurrentLedger($.model, sessionId)) {
      return $.model
    }

    return lost
      ? $.combine(loseLedger(message))
      : $.combine(
          (state) =>
            state.evolve({
              ledgerBusy: false,
              queuedLedgerSeal: false,
              ledgerSealing: state.model.queuedLedgerSeal ? false : state.model.ledgerSealing,
            }),
          toast(message, "bad")
        )
  }),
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
      ? $.evolve({ ledgerSealing: false, glassBookmark: notice, completions: (n) => n + 1 })
      : $.evolve({ ledgerSealing: false, roomBookmark: notice, completions: (n) => n + 1 })
    ).run(
      CopyBookmark.make({ story: notice.story, text: notice.href, sealed: true }),
      ...($.model.story === notice.story ? [WriteHash.make({ hash })] : [])
    )
  ),
  FailedSealStory: AppDef.update("FailedSealStory", ($, { lost, message, sessionId }) => {
    if (!isCurrentLedger($.model, sessionId)) {
      return $.evolve({ ledgerSealing: false })
    }

    return lost
      ? $.combine(loseLedger(message))
      : $.combine((state) => state.evolve({ ledgerSealing: false }), toast(message, "bad"))
  }),
  SucceededProveStory: AppDef.update("SucceededProveStory", ($, { proof, request, source, story }) =>
    $.model.proving !== request || $.model.story !== story
      ? $.model
      : $.evolve({
          proof: { story, source, report: proof },
          completions: (n) => n + 1,
          proving: null,
          problem: null,
          seed: null,
          opening: null,
          ending: (ending) => {
            const names = proofEndings(story, source, proof)
            const secret = secretEndingOf(story)

            if (ending !== null && names.includes(ending) && isReached(proof, ending)) {
              return ending
            }

            if (names.includes(secret)) {
              return secret
            }

            return names[0] ?? null
          },
        })
  ),
  FailedProveStory: AppDef.update("FailedProveStory", ($, { problem, request }) =>
    $.model.proving === request ? $.evolve({ proving: null, problem }) : $.model
  ),
  CompletedCopyBookmark: AppDef.update("CompletedCopyBookmark", ($, { copied, href, sealed, story }) =>
    $.combine(
      (state) =>
        story === "glass-ledger"
          ? state.evolve({ glassBookmark: copiedIn(href, copied) })
          : state.evolve({ roomBookmark: copiedIn(href, copied) }),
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
