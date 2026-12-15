import type { Html } from "@effect/ui/html"

import { canonicalStoryTypeScript } from "#domain/programs"
import type { StoryId } from "#domain/seal-token"
import { storySpec, passageInfo, passageReactiveBeat, endingInfo, roman } from "#domain/story-catalog"
import type { StoryView, StoryNode, StoryNodeId } from "#domain/story-types"
import type { InitialStage } from "#queries/initial-stage"

import { AppMessageSchema } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import { activeNode, storyViewOf, timelineOf } from "../app-state.ts"
import type { LedgerModel, AppModel, Timeline } from "../app-state.ts"
import { bookmarkOfRoute } from "../routes.ts"
import { icon } from "./guide-drawer.ts"
import { CallStack, BranchTree } from "./promptbook-rail.ts"
import { ScriptMargin, BookmarkedScriptNote } from "./script-margin.ts"

type H = Html.H<AppMessage>

const trailTo = (ledger: Timeline | null, id: StoryNodeId | null): readonly StoryNode[] => {
  if (ledger === null || id === null) {
    return []
  }

  const trail: StoryNode[] = []
  let at = ledger.nodes.find((node) => node.id === id)

  while (at !== undefined) {
    trail.push(at)

    if (at.parentId === null) {
      break
    }

    const parentId: StoryNodeId = at.parentId
    at = ledger.nodes.find((node) => node.id === parentId)
  }

  return trail.toReversed()
}

const isCanonicalView = (story: StoryId, view: StoryView): boolean => {
  const canonical = canonicalStoryTypeScript(story).replaceAll(/"\s*\+\s*"/gu, "")

  return view.kind === "ending"
    ? canonical.includes(`return ${JSON.stringify(view.ending)}`)
    : canonical.includes(`story.ask(${JSON.stringify(view.passage)}`) &&
        view.choices.every((choice) => canonical.includes(JSON.stringify(choice)))
}

export const ledgerIsEdited = (ledger: LedgerModel): boolean =>
  ledger.source !== null || ledger.edited || ledger.nodes.some((node) => !isCanonicalView(ledger.story, node.view))

const bookmarkSourceMode = (model: AppModel, initial: InitialStage | null): "none" | "edited" | "bookmarked" => {
  const { ledger } = model

  if (ledger !== null && ledger.story === model.story) {
    if (ledger.source !== null || ledger.token === null) {
      return "none"
    }

    return ledgerIsEdited(ledger) ? "edited" : "bookmarked"
  }

  const bookmark = bookmarkOfRoute(model.route)

  if (bookmark === null || bookmark.story !== model.story) {
    return "none"
  }

  const nonCanonical = initial !== null && initial.story === model.story && !isCanonicalView(model.story, initial.view)

  return bookmark.edited === true || nonCanonical ? "edited" : "bookmarked"
}

const verifyLink = (h: H, model: AppModel) =>
  h.button
    .class("verify-link")
    .attr("type", "button")
    .on("click", AppMessageSchema.SelectedModeTab({ value: "prove" }))
    .children(`Verify all ${storySpec(model.story).endings.length} endings →`)

const trailLinks = (h: H, story: StoryId, trail: readonly StoryNode[]) =>
  trail.length > 1 &&
  h.nav
    .class("trail")
    .attr("aria-label", "Fork from")
    .children(
      "Fork from: ",
      trail.slice(0, -1).map((node, index) => {
        const info = node.view.kind === "passage" ? passageInfo(story, node.view.passage) : null

        return h.button
          .key(String(node.id))
          .attrs({ type: "button", "data-testid": `fork-trail-${node.id}` })
          .on("click", AppMessageSchema.PickedPassage({ id: node.id }))
          .children(`${roman(index + 1)}. ${info?.shortTitle ?? info?.title}`)
      })
    )

const Ending = (h: H, model: AppModel, ending: string, trail: readonly StoryNode[]) => {
  const info = endingInfo(model.story, ending)
  const previous = trail.at(-2)
  const [first] = trail

  return h.article
    .class("passage", "ending", info.secret && "is-secret")
    .attr("data-testid", "ending")
    .children(
      h.div.class("kicker").children(info.secret ? "Secret Ending" : "Ending"),
      trailLinks(h, model.story, trail),
      h.div.class("emblem").attr("aria-hidden", "true").children("✦"),
      h.h1.class("folio-title").children(info.name),
      h.p.class("prose").children(info.prose),
      h.div.class("passage-actions").children(
        previous &&
          h.button
            .class("btn", "primary")
            .attrs({ type: "button", "data-testid": "fork-previous-beat" })
            .on("click", AppMessageSchema.PickedPassage({ id: previous.id }))
            .children("← Fork previous beat"),
        first &&
          h.button
            .class("btn")
            .attrs({ type: "button", "data-testid": "restart-from-beat-1" })
            .on("click", AppMessageSchema.PickedPassage({ id: first.id }))
            .children("Rewind to Beat I"),
        verifyLink(h, model)
      )
    )
}

const Passage = (h: H, model: AppModel, view: StoryView | null, ledger: Timeline | null) => {
  const spec = storySpec(model.story)

  if (view === null) {
    return h.p.class("loading").children(`Opening ${spec.title}…`)
  }

  const trail = trailTo(ledger, ledger?.activeId ?? null)

  if (view.kind === "ending") {
    return Ending(h, model, view.ending, trail)
  }

  const info = passageInfo(model.story, view.passage)
  const reactiveBeat = passageReactiveBeat(model.story, view.passage, view.locals)
  const taken = new Set(ledger?.nodes.flatMap((node) => (node.parentId === ledger.activeId ? [node.choice] : [])))
  const badges = spec.stripBadges(view.locals)

  return h.article
    .class("passage")
    .attr("data-testid", "passage")
    .children(
      h.div.class("kicker").children(`${info.beatLabel} · Step ${roman(trail.length || 1)}`),
      h.ul
        .class("state-pills")
        .attrs({ "aria-label": "Current story state", "data-testid": "state-pills" })
        .children(
          badges.map((badge) =>
            h.li
              .key(badge.label)
              .class("state-pill", badge.tone !== undefined && `is-${badge.tone}`)
              .children(
                h.span.class("state-pill-label").children(badge.label),
                h.span.class("state-pill-value").children(badge.value)
              )
          )
        ),
      trailLinks(h, model.story, trail),
      h.h1.class("folio-title").children(info.title),
      info.prose.map((paragraph) => h.p.key(paragraph).class("prose").children(paragraph)),
      reactiveBeat !== null &&
        h.p.key("p-reactive").class("prose", "is-reactive").attr("data-testid", "reactive-beat").children(reactiveBeat),
      h.ol
        .class("choices")
        .attr("aria-label", "Choices")
        .children(
          view.choices.map((choice, index) =>
            h.li.key(choice).children(
              h.button
                .class("choice", taken.has(index) && "is-taken")
                .attrs({
                  type: "button",
                  disabled: !model.live || model.ledgerBusy ? "" : undefined,
                  "aria-keyshortcuts": String(index + 1),
                  "data-choice": String(index),
                })
                .on("click", AppMessageSchema.RequestedChoice({ choice: index }))
                .children(
                  h.kbd.class("choice-key").children(String(index + 1)),
                  h.span.class("choice-label").children(choice),
                  taken.has(index) && h.span.class("choice-note").children("explored")
                )
            )
          )
        ),
      h.div.class("passage-actions").children(
        h.button
          .class("btn", "ghost")
          .attrs({
            type: "button",
            disabled: model.live ? undefined : "",
            "data-testid": "bookmark-passage",
          })
          .on("click", AppMessageSchema.ClickedBookmarkRibbon())
          .children(icon(h, "bookmark"), "Bookmark this beat"),
        h.span
          .class("passage-note")
          .children(
            view.choices.length === 1 ? "Press 1 to choose" : `Press 1–${Math.min(view.choices.length, 9)} to choose`
          ),
        verifyLink(h, model)
      )
    )
}

export const LedgerReadStage = (h: H, model: AppModel, initial: InitialStage | null) => {
  const ledger = timelineOf(model, initial)
  const active = ledger === null ? null : activeNode(ledger)
  const view = storyViewOf(model, initial)
  const mode = bookmarkSourceMode(model, initial)
  const source = model.ledger?.source ?? canonicalStoryTypeScript(model.story)
  const line = active?.askLine ?? active?.returnLine ?? initial?.askLine ?? initial?.returnLine ?? null

  return h.div
    .class("ledger-read")
    .attr("aria-busy", model.ledgerBusy ? "true" : "false")
    .children(
      h.div.class("folio").children(Passage(h, model, view, ledger)),
      h.aside
        .class("rail")
        .children(
          mode === "none" ? ScriptMargin(h, model, source, view, line) : BookmarkedScriptNote(h, model.story, mode),
          CallStack(h, model, mode === "edited" ? null : source, view, line),
          BranchTree(h, model, ledger, view)
        )
    )
}
