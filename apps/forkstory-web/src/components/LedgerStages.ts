import type { Html } from "@effect/ui/html"
import type * as View from "@effect/ui/View"

import {
  askLineOf,
  endingInfo,
  endingsOf,
  formatLocal,
  hasStoryBug,
  inconclusiveCause,
  isConclusive,
  isReached,
  passageInfo,
  passageReactiveBeat,
  proofEndings,
  returnLinesOf,
  roman,
  type StoryNode,
  type StoryNodeId,
  type StoryProof,
  storySpec,
  type StoryView,
  verdictOf,
} from "#domain/GlassLedger"
import { canonicalStoryTypeScript } from "#domain/Programs"
import type { StoryId } from "#domain/SealToken"

import type { AppModel, LedgerModel } from "../App.ts"
import { AppMessage } from "../AppMessage.ts"
import type { InitialStage } from "../queries/InitialStage.ts"
import { bookmarkOfRoute } from "../routes.ts"
import { CodeLine } from "./Code.ts"
import { ExplainButton, ExplainCallout } from "./Explain.ts"
import { ReachabilityGraph, unverifiedWhy } from "./ReachabilityGraph.ts"
import { RevealPausedLine } from "./reveal-paused-line.ts"

type H = Html.H<AppMessage>

/** The passage on screen: the live session's, or the one the server rendered. */
export const storyViewOf = (model: AppModel, initial: InitialStage | null): StoryView | null => {
  const ledger = model.ledger
  if (ledger !== null && ledger.story === model.story) {
    return ledger.nodes.find((node) => node.id === ledger.activeId)?.view ?? null
  }
  return initial !== null && initial.story === model.story ? initial.view : null
}

const depthOf = (ledger: LedgerModel | null, id: StoryNodeId | null): number => {
  if (ledger === null || id === null) return 0
  let depth = 0
  let at = ledger.nodes.find((node) => node.id === id)
  while (at !== undefined && at.parentId !== null) {
    const parent: StoryNodeId = at.parentId
    at = ledger.nodes.find((node) => node.id === parent)
    depth += 1
  }
  return depth
}

/** Ancestor path from root down to `id`, inclusive. */
const trailTo = (ledger: LedgerModel | null, id: StoryNodeId | null): ReadonlyArray<StoryNode> => {
  if (ledger === null || id === null) return []
  const trail: Array<StoryNode> = []
  let at = ledger.nodes.find((node) => node.id === id)
  while (at !== undefined) {
    trail.push(at)
    if (at.parentId === null) break
    const parentId: StoryNodeId = at.parentId
    at = ledger.nodes.find((node) => node.id === parentId)
  }
  return trail.reverse()
}

/** Whether the canonical script for `story` could have shown `view`. */
const isCanonicalView = (story: StoryId, view: StoryView): boolean => {
  const canonical = canonicalStoryTypeScript(story)
  return view.kind === "ending"
    ? canonical.includes(`return ${JSON.stringify(view.ending)}`)
    : canonical.includes(`story.ask(${JSON.stringify(view.passage)}`) &&
        view.choices.every((choice) => canonical.includes(JSON.stringify(choice)))
}

/** Whether the live session runs an edited script rather than the canonical one. */
export const ledgerIsEdited = (ledger: LedgerModel): boolean =>
  ledger.source !== null || ledger.edited || ledger.nodes.some((node) => !isCanonicalView(ledger.story, node.view))

/** Whether the passage on screen was woken from a saved bookmark without an attached TypeScript source. */
const bookmarkSourceMode = (model: AppModel, initial: InitialStage | null): "none" | "edited" | "bookmarked" => {
  const ledger = model.ledger
  if (ledger !== null && ledger.story === model.story) {
    if (ledger.source !== null || ledger.token === null) return "none"
    return ledgerIsEdited(ledger) ? "edited" : "bookmarked"
  }
  const bookmark = bookmarkOfRoute(model.route)
  if (bookmark === null || bookmark.story !== model.story) return "none"
  const nonCanonical = initial !== null && initial.story === model.story && !isCanonicalView(model.story, initial.view)
  return bookmark.edited === true || nonCanonical ? "edited" : "bookmarked"
}

const childrenOf = (ledger: LedgerModel, id: StoryNodeId): ReadonlyArray<StoryNode> =>
  ledger.nodes.filter((node) => node.parentId === id)

const nodeTitle = (story: StoryId, view: StoryView) =>
  view.kind === "passage" ? passageInfo(story, view.passage).title : view.ending

/** Short state summary for a sibling branch comparison pill. */
const compactStateOf = (story: StoryId, view: StoryView): string => {
  if (view.kind === "ending") return `Ended: ${view.ending}`
  return storySpec(story)
    .stripBadges(view.locals)
    .slice(0, 3)
    .map((b) => `${b.label} ${b.value}`)
    .join(" · ")
}

// ---------------------------------------------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------------------------------------------

const ScriptMargin = (
  h: H,
  model: AppModel,
  source: string,
  view: StoryView | null,
  askLine: number | null,
  returnLine: number | null
) => {
  const spec = storySpec(model.story)
  const lines = source.split("\n")
  const ask =
    view?.kind === "passage"
      ? askLine !== null && askLine >= 1 && askLine <= lines.length
        ? askLine
        : askLineOf(source, view.passage)
      : null
  const matchedReturns = view?.kind === "ending" ? returnLinesOf(source, view.ending) : []
  const exactReturn =
    view?.kind === "ending"
      ? returnLine !== null && returnLine >= 1 && returnLine <= lines.length
        ? returnLine
        : matchedReturns.length === 1
          ? matchedReturns[0]!
          : null
      : null
  const returns = new Set(exactReturn !== null ? [exactReturn] : matchedReturns)
  const focus = ask ?? exactReturn ?? matchedReturns[0] ?? 1
  const statusMeta =
    view?.kind === "ending"
      ? exactReturn !== null
        ? `returned at line ${exactReturn}`
        : "returned"
      : ask !== null
        ? `paused at line ${ask}`
        : "paused"
  const winFrom = Math.max(1, focus - 2)
  const winTo = Math.min(lines.length, focus + 5)
  const foldedAbove = winFrom > 1
  const foldedBelow = winTo < lines.length
  const aboveLabel = winFrom === 2 ? "··· line 1" : `··· lines 1–${winFrom - 1}`
  const belowLabel = winTo === lines.length - 1 ? `··· line ${lines.length}` : `··· lines ${winTo + 1}–${lines.length}`
  return h.section
    .class("margin", "source", model.sourceOpen && "is-open")
    .attr("aria-label", spec.fileName)
    .children(
      h.header.class("margin-head").children(
        h.span.class("file-name").children(spec.fileName),
        h.span.class("file-meta").children(h.span.class("meta-long").children(`${lines.length} lines · `), statusMeta),
        ExplainButton(h, {
          story: model.story,
          id: "code",
          openId: model.openExplain,
          live: model.live,
          align: "left",
          onToggle: (id) => AppMessage.ToggledExplainPopover({ id }),
          onClose: () => AppMessage.ClosedExplain(),
        }),
        h.button
          .class("btn", "ghost", "fold-toggle")
          .attrs({
            type: "button",
            disabled: !model.live ? "" : undefined,
            "aria-expanded": model.sourceOpen ? "true" : "false",
          })
          .on("click", AppMessage.ToggledSource())
          .children(model.sourceOpen ? "Fold source" : `All ${lines.length} lines`)
      ),
      ExplainCallout(h, {
        story: model.story,
        id: "code",
        visible: model.explainAll,
        live: model.live,
        onInspect: (id) => AppMessage.ToggledExplainPopover({ id }),
      }),
      h.ol
        .key("listing")
        .class("listing")
        .attr("data-focus", `${model.story}:${focus}`)
        .onMount(RevealPausedLine())
        .children(
          foldedAbove && h.li.key("fold-top").class("fold-ellipsis").attr("aria-hidden", "true").children(aboveLabel),
          lines.map((text, index) => {
            const line = index + 1
            return h.li
              .key(`l${line}`)
              .class(
                "src-line",
                line === ask && "is-ask",
                returns.has(line) && "is-return",
                (line < winFrom || line > winTo) && "is-foldable"
              )
              .attr("data-line", String(line))
              .children(
                h.span.class("gutter").attr("aria-hidden", "true").children(String(line).padStart(2, "0")),
                CodeLine(h, text)
              )
          }),
          foldedBelow && h.li.key("fold-bot").class("fold-ellipsis").attr("aria-hidden", "true").children(belowLabel)
        )
    )
}

const BookmarkedScriptNote = (h: H, story: StoryId, mode: "edited" | "bookmarked") => {
  const spec = storySpec(story)
  return h.section
    .class("margin", "source", "is-unattached")
    .attrs({
      "aria-label": spec.fileName,
      "data-testid": "edited-script-note",
    })
    .children(
      h.header
        .class("margin-head")
        .children(
          h.span.class("file-name").children(spec.fileName),
          h.span
            .class("file-meta")
            .children(mode === "edited" ? "saved from an edited script" : "woken from a bookmark")
        ),
      h.p
        .class("unattached-note")
        .children(
          mode === "edited"
            ? `This bookmark was saved from an edited version of ${spec.fileName}. The running code lives inside the bookmark ` +
                "link, so its TypeScript source isn't attached here\u2060—only the paused choices and local variables."
            : "This run woke from a saved bookmark link. Its compiled continuation lives inside the link itself, so no TypeScript " +
                "source is attached here\u2060—only the paused choices and local variables."
        )
    )
}

/** Detects whether 1-based `askLine` falls inside a nested `function <name>(...)` inside `entryName`. */
const enclosingHelperOf = (
  source: string,
  entryName: string,
  askLine: number
): { readonly name: string; readonly callLine: number | null } | null => {
  const lines = source.split("\n")
  let depth = 0
  let helperName: string | null = null
  let helperDepth = 0
  let helperStart = 0
  let helperEnd = 0
  for (let idx = 0; idx < lines.length; idx++) {
    const lineNo = idx + 1
    const text = lines[idx]!
    const match = /^\s*function\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/.exec(text)
    if (match !== null && match[1] !== entryName && depth >= 1 && helperName === null) {
      helperName = match[1]!
      helperDepth = depth
      helperStart = lineNo
    }
    for (const ch of text) {
      if (ch === "{") depth += 1
      else if (ch === "}") depth = Math.max(0, depth - 1)
    }
    if (helperName !== null && depth <= helperDepth) {
      helperEnd = lineNo
      if (askLine >= helperStart && askLine <= helperEnd) {
        const callPattern = new RegExp(`\\b${helperName}\\s*\\(`)
        let callLine: number | null = null
        for (let k = 0; k < lines.length; k++) {
          const curNo = k + 1
          if (curNo >= helperStart && curNo <= helperEnd) continue
          if (callPattern.test(lines[k]!)) {
            callLine = curNo
            break
          }
        }
        return { name: helperName, callLine }
      }
      helperName = null
    }
  }
  return null
}

const CallStack = (h: H, model: AppModel, source: string | null, view: StoryView | null, askLine: number | null) => {
  const spec = storySpec(model.story)
  const locals = view?.kind === "passage" ? Object.entries(view.locals) : []
  const lineCount = source === null ? 0 : source.split("\n").length
  const ask =
    view?.kind === "passage" && source !== null
      ? askLine !== null && askLine >= 1 && askLine <= lineCount
        ? askLine
        : askLineOf(source, view.passage)
      : null
  const helper =
    view?.kind === "passage" && source !== null && ask !== null ? enclosingHelperOf(source, spec.entryName, ask) : null
  const entryAt = ((): string => {
    if (view?.kind !== "passage") return "returned"
    if (helper !== null) {
      return helper.callLine === null ? "calling helper" : `line ${helper.callLine}`
    }
    return ask === null ? "paused" : `line ${ask}`
  })()
  return h.section
    .class("ledger-card", "callstack")
    .attr("aria-label", "Call stack and locals")
    .children(
      h.div.class("card-head").children(
        h.h2.class("card-title").children("Paused Stack & Locals"),
        ExplainButton(h, {
          story: model.story,
          id: "state",
          openId: model.openExplain,
          live: model.live,
          align: "right",
          onToggle: (id) => AppMessage.ToggledExplainPopover({ id }),
          onClose: () => AppMessage.ClosedExplain(),
        })
      ),
      ExplainCallout(h, {
        story: model.story,
        id: "state",
        visible: model.explainAll,
        live: model.live,
        onInspect: (id) => AppMessage.ToggledExplainPopover({ id }),
      }),
      h.ol
        .class("frames")
        .children(
          h.li
            .class("stack-frame")
            .children(h.code(`${spec.entryName}(story)`), h.span.class("stack-at").children(entryAt)),
          helper !== null &&
            h.li
              .class("stack-frame", "is-helper")
              .children(h.code(`${helper.name}(story, …)`), h.span.class("stack-at").children(`line ${ask}`)),
          view?.kind === "passage" &&
            h.li
              .class("stack-frame", "is-top", helper !== null && "is-deep")
              .children(
                h.code(`story.ask(${JSON.stringify(view.passage)})`),
                h.span.class("stack-at").children("paused here")
              )
        ),
      locals.length > 0
        ? h.table
            .class("locals")
            .children(
              h.thead.children(
                h.tr.children(h.th.attr("scope", "col").children("local"), h.th.attr("scope", "col").children("value"))
              ),
              h.tbody.children(
                locals.map(([name, value]) =>
                  h.tr
                    .key(name)
                    .children(
                      h.th.attr("scope", "row").children(h.code(name)),
                      h.td.children(h.code(formatLocal(value)))
                    )
                )
              )
            )
        : h.p
            .class("card-note")
            .children(view?.kind === "ending" ? "The frame returned. Click any earlier beat to fork again." : "—")
    )
}

const BranchTree = (h: H, model: AppModel, ledger: LedgerModel | null): View.Content<AppMessage> => {
  const activeLedger = ledger !== null && ledger.story === model.story ? ledger : null
  if (activeLedger === null) {
    return h.section
      .class("ledger-card", "tree")
      .attr("aria-label", "Timeline and branches")
      .children(
        h.div.class("card-head").children(
          h.h2.class("card-title").children("Timeline & Forks"),
          ExplainButton(h, {
            story: model.story,
            id: "branches",
            openId: model.openExplain,
            live: model.live,
            align: "right",
            onToggle: (id) => AppMessage.ToggledExplainPopover({ id }),
            onClose: () => AppMessage.ClosedExplain(),
          })
        ),
        ExplainCallout(h, {
          story: model.story,
          id: "branches",
          visible: model.explainAll,
          live: model.live,
          onInspect: (id) => AppMessage.ToggledExplainPopover({ id }),
        }),
        h.p
          .class("card-note")
          .children(
            "Every beat stays live as a paused continuation. Click any past beat to fork a parallel timeline without starting over."
          )
      )
  }

  const forkNodes = activeLedger.nodes.filter((node) => childrenOf(activeLedger, node.id).length > 1)
  const branch = (node: StoryNode): View.Content<AppMessage> => {
    const children = childrenOf(activeLedger, node.id)
    const isActive = node.id === activeLedger.activeId
    return h.li
      .key(`n${node.id}`)
      .class("branch", children.length > 1 && "is-fork")
      .children(
        h.button
          .class("branch-node", isActive && "is-active", node.view.kind === "ending" && "is-ending")
          .attrs({
            type: "button",
            "aria-current": isActive ? "true" : undefined,
            "data-node": String(node.id),
          })
          .on("click", AppMessage.PickedPassage({ id: node.id }))
          .children(
            node.label !== null && h.span.class("branch-choice").children(`${(node.choice ?? 0) + 1}. ${node.label}`),
            h.span
              .class("branch-row")
              .children(
                h.span.class("branch-title").children(nodeTitle(model.story, node.view)),
                !isActive && node.view.kind === "passage" && h.span.class("fork-pill").children("Fork here")
              )
          ),
        children.length > 1 && h.span.class("fork-note").children(`forked ${children.length}× — isolated locals`),
        children.length > 0 && h.ul.class("branches").children(children.map(branch))
      )
  }
  const root = activeLedger.nodes.find((node) => node.parentId === null)
  const latestFork = forkNodes[forkNodes.length - 1]
  const forkSiblings = latestFork !== undefined ? childrenOf(activeLedger, latestFork.id) : []
  return h.section
    .class("ledger-card", "tree")
    .attr("aria-label", "Timeline and branches")
    .children(
      h.div.class("card-head").children(
        h.h2.class("card-title").children("Timeline & Forks"),
        ExplainButton(h, {
          story: model.story,
          id: "branches",
          openId: model.openExplain,
          live: model.live,
          align: "right",
          onToggle: (id) => AppMessage.ToggledExplainPopover({ id }),
          onClose: () => AppMessage.ClosedExplain(),
        })
      ),
      ExplainCallout(h, {
        story: model.story,
        id: "branches",
        visible: model.explainAll,
        live: model.live,
        onInspect: (id) => AppMessage.ToggledExplainPopover({ id }),
      }),
      h.p
        .class("card-note")
        .children(
          `${activeLedger.nodes.length} beat${activeLedger.nodes.length === 1 ? "" : "s"} explored · ${forkNodes.length} fork${forkNodes.length === 1 ? "" : "s"} · click any beat to rewind & fork`
        ),
      root !== undefined && h.ul.class("branches", "is-root").children(branch(root)),
      latestFork !== undefined &&
        forkSiblings.length > 1 &&
        h.div
          .class("fork-compare")
          .attr("data-testid", "fork-compare")
          .children(
            h.div
              .class("fork-compare-head")
              .children(`Parallel branches from ${nodeTitle(model.story, latestFork.view)}`),
            h.ul.class("fork-compare-list").children(
              forkSiblings.map((sib, idx) =>
                h.li.key(`fc-${sib.id}`).children(
                  h.button
                    .class("fork-compare-item", sib.id === activeLedger.activeId && "is-active")
                    .attr("type", "button")
                    .on("click", AppMessage.PickedPassage({ id: sib.id }))
                    .children(
                      h.span.class("fork-compare-tag").children(`Branch ${String.fromCharCode(65 + idx)}`),
                      h.span.class("fork-compare-choice").children(sib.label ?? nodeTitle(model.story, sib.view)),
                      h.span.class("fork-compare-state").children(compactStateOf(model.story, sib.view))
                    )
                )
              )
            )
          )
    )
}

const Passage = (h: H, model: AppModel, view: StoryView | null) => {
  const spec = storySpec(model.story)
  if (view === null) return h.p.class("loading").children(`Opening ${spec.title}…`)
  const ledger = model.ledger !== null && model.ledger.story === model.story ? model.ledger : null
  const depth = depthOf(ledger, ledger?.activeId ?? null)
  const trail = trailTo(ledger, ledger?.activeId ?? null)
  const ancestors = trail.slice(0, -1)

  const breadcrumbTrail =
    ancestors.length > 0 &&
    h.nav
      .class("fork-trail")
      .attr("aria-label", "Fork from an earlier beat")
      .children(
        h.span.class("fork-trail-label").children("Fork from:"),
        ancestors.map((step, idx) =>
          h.button
            .key(`trail-${step.id}`)
            .class("fork-trail-step")
            .attrs({ type: "button", "data-testid": `fork-trail-${idx}` })
            .on("click", AppMessage.PickedPassage({ id: step.id }))
            .children(`${roman(idx + 1)}. ${nodeTitle(model.story, step.view)}`)
        )
      )

  if (view.kind === "ending") {
    const info = endingInfo(model.story, view.ending)
    const active = ledger?.nodes.find((node) => node.id === ledger.activeId)
    return h.article
      .class("passage", "ending", info.secret && "is-secret")
      .attr("data-testid", "ending")
      .children(
        h.div.class("stage-top-bar").children(
          h.div.class("kicker").children(info.secret ? "Secret Ending" : "Ending"),
          ExplainButton(h, {
            story: model.story,
            id: "stage",
            openId: model.openExplain,
            live: model.live,
            align: "right",
            onToggle: (id) => AppMessage.ToggledExplainPopover({ id }),
            onClose: () => AppMessage.ClosedExplain(),
          })
        ),
        ExplainCallout(h, {
          story: model.story,
          id: "stage",
          visible: model.explainAll,
          live: model.live,
          onInspect: (id) => AppMessage.ToggledExplainPopover({ id }),
        }),
        breadcrumbTrail,
        h.h1.class("folio-title").children(info.name),
        h.p.class("prose").children(info.prose),
        h.div.class("passage-actions").children(
          active?.parentId != null &&
            h.button
              .class("btn", "primary")
              .attrs({ type: "button", "data-testid": "fork-previous-beat" })
              .on("click", AppMessage.PickedPassage({ id: active.parentId }))
              .children("← Fork from the previous beat"),
          h.button
            .class("btn", "ghost")
            .attrs({ type: "button", "data-testid": "restart-from-beat-1" })
            .on("click", AppMessage.PickedPassage({ id: ledger!.nodes[0]!.id }))
            .children("Rewind to Beat I"),
          h.button
            .class("btn", "link")
            .attr("type", "button")
            .on("click", AppMessage.SelectedModeTab({ value: "prove" }))
            .children(`See all ${spec.endings.length} endings in Verify →`)
        )
      )
  }

  const info = passageInfo(model.story, view.passage)
  const reactiveBeat = passageReactiveBeat(model.story, view.passage, view.locals)
  const taken = new Set(ledger === null ? [] : childrenOf(ledger, ledger.activeId).map((node) => node.choice))
  const badges = spec.stripBadges(view.locals)

  return h.article
    .class("passage")
    .attr("data-testid", "passage")
    .children(
      h.div.class("ledger-bridge-row").children(
        h.div.class("ledger-bridge").children(spec.bridgeCopy),
        ExplainButton(h, {
          story: model.story,
          id: "stage",
          openId: model.openExplain,
          live: model.live,
          align: "right",
          onToggle: (id) => AppMessage.ToggledExplainPopover({ id }),
          onClose: () => AppMessage.ClosedExplain(),
        })
      ),
      ExplainCallout(h, {
        story: model.story,
        id: "stage",
        visible: model.explainAll,
        live: model.live,
        onInspect: (id) => AppMessage.ToggledExplainPopover({ id }),
      }),
      breadcrumbTrail,
      h.div.class("kicker").children(`${info.beatLabel} · Step ${roman(depth + 1)}`),
      h.h1.class("folio-title").children(info.title),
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
      info.prose.map((paragraph, index) => h.p.key(`p${index}`).class("prose").children(paragraph)),
      reactiveBeat !== null &&
        h.p.key("p-reactive").class("prose", "is-reactive").attr("data-testid", "reactive-beat").children(reactiveBeat),
      h.ol
        .class("choices")
        .attr("aria-label", "Choices")
        .children(
          view.choices.map((choice, index) =>
            h.li.key(`c${index}`).children(
              h.button
                .class("choice", taken.has(index) && "is-taken")
                .attrs({
                  type: "button",
                  disabled: !model.live || model.ledgerBusy ? "" : undefined,
                  "aria-keyshortcuts": String(index + 1),
                  "data-choice": String(index),
                })
                .on("click", AppMessage.RequestedChoice({ choice: index }))
                .children(
                  h.kbd.class("choice-key").children(String(index + 1)),
                  h.span.class("choice-label").children(choice),
                  taken.has(index) && h.span.class("choice-note").children("explored · revisit")
                )
            )
          )
        ),
      h.div.class("passage-actions").children(
        h.button
          .class("btn", "ghost")
          .attrs({
            type: "button",
            disabled: !model.live ? "" : undefined,
            "data-testid": "bookmark-passage",
          })
          .on("click", AppMessage.ClickedBookmarkRibbon())
          .children("Bookmark this beat"),
        h.span
          .class("passage-note")
          .children(view.choices.length === 1 ? "Key 1 chooses." : `Keys 1–${Math.min(view.choices.length, 9)} choose.`)
      )
    )
}

/** Read stage: live TypeScript margin, atmospheric narrative folio, and right rail (Paused Stack + Timeline & Forks). */
export const LedgerReadStage = (h: H, model: AppModel, initial: InitialStage | null) => {
  const activeLedger = model.ledger !== null && model.ledger.story === model.story ? model.ledger : null
  const active = activeLedger?.nodes.find((node) => node.id === activeLedger.activeId) ?? null
  const view = storyViewOf(model, initial)
  const mode = bookmarkSourceMode(model, initial)
  const source = mode !== "none" ? null : (activeLedger?.source ?? canonicalStoryTypeScript(model.story))
  return h.div
    .class("stage", "ledger-read")
    .attr("aria-busy", model.ledgerBusy ? "true" : "false")
    .children(
      source === null
        ? BookmarkedScriptNote(h, model.story, mode === "none" ? "bookmarked" : mode)
        : ScriptMargin(h, model, source, view, active?.askLine ?? null, active?.returnLine ?? null),
      h.div.class("folio").children(Passage(h, model, view)),
      h.aside
        .class("rail")
        .children(CallStack(h, model, source, view, active?.askLine ?? null), BranchTree(h, model, activeLedger))
    )
}

// ---------------------------------------------------------------------------------------------------------------
// Verify (Exhaustive Narrative QA)
// ---------------------------------------------------------------------------------------------------------------

const storyProofOf = (model: AppModel, initial: InitialStage | null): StoryProof | null =>
  model.proof !== null && model.proof.story === model.story
    ? model.proof.report
    : initial !== null && initial.story === model.story
      ? initial.proof
      : null

const EndingsLedger = (h: H, model: AppModel, proof: StoryProof, names: ReadonlyArray<string>, stale: boolean) => {
  return h.table
    .class("endings")
    .attr("aria-label", "Endings ledger")
    .children(
      h.thead.children(
        h.tr.children(
          h.th.attr("scope", "col").children("Ending"),
          h.th.attr("scope", "col").children("Steps"),
          h.th.attr("scope", "col").children("Shortest path"),
          h.th.attr("scope", "col").children(h.span.class("sr-only").children("Replay"))
        )
      ),
      h.tbody.children(
        names.map((name) => {
          const verdict = verdictOf(proof, name)
          const path = verdict.kind === "reached" ? verdict.path : undefined
          const info = endingInfo(model.story, name)
          const badge =
            verdict.kind === "unverified"
              ? h.span
                  .class("verdict-badge", "is-unverified")
                  .children(`unverified · ${inconclusiveCause(proof) ?? "budget"}`)
              : verdict.kind === "unreachable"
                ? h.span.class("verdict-badge", "is-unreachable").children("UNREACHABLE")
                : verdict.kind === "disproved"
                  ? h.span
                      .class("verdict-badge", "is-disproved")
                      .attr("title", `Replayed from a fresh start, it reached ${verdict.instead}`)
                      .children(`disproved · replay reached ${verdict.instead}`)
                  : null
          const actionLabel =
            path !== undefined ? "Replay path →" : verdict.kind === "unreachable" ? "Unreachable" : "—"
          return h.tr
            .key(name)
            .class(
              verdict.kind === "unreachable" && "is-unreachable",
              verdict.kind === "unverified" && "is-unverified",
              verdict.kind === "disproved" && "is-disproved",
              model.ending === name && "is-selected"
            )
            .attrs({ "data-ending": name, "data-verdict": verdict.kind })
            .children(
              h.th.attr("scope", "row").children(
                h.button
                  .class("ending-name")
                  .attrs({
                    type: "button",
                    disabled: !model.live ? "" : undefined,
                  })
                  .on("click", AppMessage.SelectedEnding({ ending: name }))
                  .children(name, info.secret && h.span.class("secret-mark").children("secret")),
                badge !== null && h.span.class("verdict-inline").children(badge)
              ),
              h.td
                .class("num")
                .children(
                  path === undefined
                    ? "—"
                    : [String(path.steps), h.span.class("step-unit").children(path.steps === 1 ? " step" : " steps")]
                ),
              h.td.class("path").children(path !== undefined ? path.labels.join(" → ") : badge),
              h.td.children(
                h.button
                  .class("btn", "link")
                  .attrs({
                    type: "button",
                    disabled: path === undefined || stale || !model.live || model.proof === null ? "" : undefined,
                    "data-testid": `jump-${name}`,
                  })
                  .on("click", AppMessage.ClickedJumpToEnding({ ending: name }))
                  .children(actionLabel)
              )
            )
        })
      )
    )
}

const WitnessCaption = (h: H, story: StoryId, ending: string | null, proof: StoryProof) => {
  if (ending === null) {
    return h.figcaption.class("graph-caption").children("Click any ending to illuminate its shortest witness path.")
  }
  const verdict = verdictOf(proof, ending)
  if (verdict.kind === "reached") {
    const { labels, passages, steps } = verdict.path
    return h.figcaption
      .class("graph-caption", "witness-ribbon")
      .attr("data-testid", "witness-ribbon")
      .children(
        h.div
          .class("witness-head")
          .children(
            h.span.class("witness-kicker").children("Shortest Witness"),
            h.strong.class("witness-target").children(ending),
            h.span.class("witness-steps-count").children(`${steps} ${steps === 1 ? "step" : "steps"}`)
          ),
        h.ol.class("witness-steps").children(
          labels.map((choiceLabel, idx) => {
            const scene = passages[idx]
            const sceneTitle =
              scene === undefined ? "" : (passageInfo(story, scene).shortTitle ?? passageInfo(story, scene).title)
            return h.li
              .key(`ws-${idx}`)
              .class("witness-step")
              .children(
                h.span
                  .class("witness-step-num")
                  .attr("aria-hidden", "true")
                  .children(String(idx + 1)),
                h.span
                  .class("witness-step-body")
                  .children(
                    sceneTitle !== "" && h.span.class("witness-step-scene").children(`${sceneTitle}: `),
                    h.span.class("witness-step-choice").children(choiceLabel)
                  )
              )
          })
        )
      )
  }
  if (verdict.kind === "unreachable") {
    return h.figcaption
      .class("graph-caption", "is-unreachable")
      .attr("data-testid", "witness-ribbon")
      .children(`${ending} is unreachable — no combination of choices can reach it.`)
  }
  if (verdict.kind === "disproved") {
    return h.figcaption
      .class("graph-caption", "is-warn")
      .children(
        `${ending}'s shortest path, replayed from a fresh start, reached ${verdict.instead} instead: disproved.`
      )
  }
  const why = proof.truncated ? "before the search budget ran out" : `and ${unverifiedWhy(proof)}`
  return h.figcaption.class("graph-caption", "is-warn").children(`${ending} was not reached ${why}: unverified.`)
}

const GraphLegend = (h: H, story: StoryId, proof: StoryProof) => {
  const hasLoops = proof.transitions.some((t) => !t.ending && t.to === proof.passages[0])
  const topologyTag =
    story === "glass-ledger"
      ? "Hub & Loop · while (hoursLeft > 0) + crackVaultLatch()"
      : "Branch & Reconverge · Divergent Act II + pressContradiction()"
  return h.div.class("graph-legend").children(
    h.span.class("graph-topology-tag").children(topologyTag),
    h.ul
      .class("graph-legend-keys")
      .attr("aria-hidden", "true")
      .children(
        h.li.class("legend-key").children(h.span.class("legend-swatch", "is-scene"), "Scene"),
        h.li.class("legend-key").children(h.span.class("legend-swatch", "is-helper"), "Nested fn"),
        hasLoops && h.li.class("legend-key").children(h.span.class("legend-swatch", "is-loop"), "Loop return"),
        h.li.class("legend-key").children(h.span.class("legend-swatch", "is-witness"), "Witness path")
      )
  )
}

const inconclusiveHeadline = (proof: StoryProof): string => {
  switch (inconclusiveCause(proof)) {
    case "budget":
      return "Search budget reached — inconclusive"
    case "cancelled":
      return "Search cancelled — inconclusive"
    case "shared state":
      return "Shared state — inconclusive"
    case "clock or randomness":
      return "Clock or randomness — inconclusive"
    case "cross-branch state":
      return "State crosses branches — inconclusive"
    default:
      return "A witness didn't replay — inconclusive"
  }
}

/** Verify stage: exhaustive multi-shot narrative QA, Clean/Broken draft switcher, reachability map, and live editor. */
export const LedgerProveStage = (
  h: H,
  model: AppModel,
  initial: InitialStage | null,
  slots: { readonly editor: View.Content<AppMessage> }
) => {
  const spec = storySpec(model.story)
  const proof = storyProofOf(model, initial)
  const provedSource = model.proof !== null && model.proof.story === model.story ? model.proof.source : null
  const expected =
    proof === null
      ? endingsOf(model.story).map((ending) => ending.name)
      : proofEndings(model.story, provedSource, proof)
  const reached = proof === null ? 0 : expected.filter((name) => isReached(proof, name)).length
  const total = expected.length
  const whole = total > 0 && reached === total
  const conclusive = proof === null || isConclusive(proof)
  const missing = total - reached
  const tone = !conclusive ? "is-warn" : whole ? "is-good" : "is-bad"
  const dirty = proof !== null && model.editorSource !== provedSource
  const stale = proof !== null && (model.problem !== null || dirty)
  const activeSource = model.editorSource ?? canonicalStoryTypeScript(model.story)
  const isCleanDraft = model.editorSource === null
  const isBrokenDraft = !isCleanDraft && hasStoryBug(model.story, activeSource)

  const headline =
    model.problem !== null
      ? "Script has a compile or runtime error"
      : proof === null
        ? `Verifying every path in ${spec.title}…`
        : dirty && model.proving !== null
          ? "Verifying your edit…"
          : dirty
            ? "Script edited — click Verify Story"
            : !conclusive
              ? "Verification stopped early"
              : total === 0
                ? "No endings declared"
                : whole
                  ? `All ${total} endings verified reachable`
                  : `${missing} ${missing === 1 ? "UNREACHABLE ENDING" : "UNREACHABLE ENDINGS"} caught`

  const staleMessage =
    model.problem !== null
      ? "Showing the last valid run — fix the error below to verify your edit."
      : model.proving !== null
        ? "Showing the last valid run — verifying your edit…"
        : "Showing the last valid run — click Verify Story below to check your edit."

  const label = !conclusive
    ? "endings reached before the search stopped"
    : total === 0
      ? "endings found"
      : whole
        ? "endings reachable"
        : `endings reachable · ${missing} unreachable`

  return h.div
    .class("stage", "ledger-prove")
    .attr("aria-busy", model.proving !== null ? "true" : "false")
    .children(
      h.div.class("folio", "prove-folio").children(
        h.header.class("folio-head", "verify-head").children(
          h.div.class("verify-head-copy").children(
            h.div.class("verify-kicker-row").children(
              h.p.class("kicker").children(`${spec.romanNum} ${spec.title} · Exhaustive Narrative QA`),
              ExplainButton(h, {
                story: model.story,
                id: "verify",
                openId: model.openExplain,
                live: model.live,
                align: "left",
                onToggle: (id) => AppMessage.ToggledExplainPopover({ id }),
                onClose: () => AppMessage.ClosedExplain(),
              })
            ),
            h.h1.class("folio-title").attr("data-testid", "verify-headline").children(headline),
            h.p
              .class("lede")
              .children(
                `ForkScript's multi-shot handler explores every possible player choice sequence through ${spec.fileName} in milliseconds, proving zero softlocks and verifying every ending.`
              )
          ),
          h.div
            .class("bug-toggle-box")
            .attrs({ role: "group", "aria-label": "Test a story bug", "data-testid": "draft-toggle" })
            .children(
              h.span.class("bug-toggle-label").children("Test a Story Bug"),
              h.div.class("bug-toggle-pills").children(
                h.button
                  .class("bug-pill", isCleanDraft && "is-selected")
                  .attrs({
                    type: "button",
                    disabled: !model.live ? "" : undefined,
                    "aria-pressed": isCleanDraft ? "true" : "false",
                    "data-testid": "draft-clean",
                  })
                  .on("click", AppMessage.SelectedDraftPreset({ preset: "clean" }))
                  .children("Clean Draft"),
                h.button
                  .class("bug-pill", "is-broken-pill", isBrokenDraft && "is-selected")
                  .attrs({
                    type: "button",
                    disabled: !model.live ? "" : undefined,
                    "aria-pressed": isBrokenDraft ? "true" : "false",
                    "data-testid": "draft-broken",
                  })
                  .on("click", AppMessage.SelectedDraftPreset({ preset: "broken" }))
                  .children("Broken Draft")
              )
            )
        ),
        ExplainCallout(h, {
          story: model.story,
          id: "verify",
          visible: model.explainAll,
          live: model.live,
          onInspect: (id) => AppMessage.ToggledExplainPopover({ id }),
        }),
        proof === null
          ? h.p.class("loading").children(`Verifying ${spec.title}…`)
          : h.section
              .class("certificate", tone, stale && "is-stale")
              .attrs({
                "aria-live": "polite",
                "data-testid": "certificate",
              })
              .children(
                stale &&
                  h.p
                    .class("stale-banner")
                    .attrs({ role: "status", "data-testid": "stale-proof" })
                    .children(staleMessage),
                !conclusive &&
                  h.p.class("cert-headline").attr("data-testid", "cert-headline").children(inconclusiveHeadline(proof)),
                h.div.class("cert-score").children(
                  h.span.class("cert-big").attr("data-testid", "story-score").children(`${reached}/${total}`),
                  h.span.class("cert-label").children(label),
                  h.div.class("qa-badges").children(
                    h.span
                      .class("qa-badge", proof.deadEnds === 0 ? "is-good" : "is-bad")
                      .attr("data-testid", "softlock-badge")
                      .children(
                        proof.deadEnds === 0
                          ? "0 softlocks · 0 dead ends"
                          : `${proof.deadEnds} dead ${proof.deadEnds === 1 ? "end" : "ends"}`
                      ),
                    conclusive &&
                      missing > 0 &&
                      h.span
                        .class("qa-badge", "is-bad", "is-alert")
                        .attr("data-testid", "unreachable-badge")
                        .children(`${missing} ${missing === 1 ? "UNREACHABLE ENDING" : "UNREACHABLE ENDINGS"}`)
                  )
                ),
                h.dl
                  .class("cert-stats")
                  .children(
                    h.div.class("stat").children(h.dt("paths & pauses"), h.dd(String(proof.explored))),
                    h.div.class("stat").children(h.dt("k.resume() calls"), h.dd(String(proof.resumes))),
                    h.div.class("stat").children(h.dt("unique states"), h.dd(String(proof.uniqueStates))),
                    h.div.class("stat").children(h.dt("story scenes"), h.dd(String(proof.passages.length))),
                    h.div.class("stat").children(h.dt("softlocks"), h.dd(String(proof.deadEnds))),
                    h.div.class("stat").children(h.dt("verified in"), h.dd(`${Math.round(proof.durationMs)} ms`))
                  ),
                (proof.failures.length > 0 || proof.truncated || proof.inconclusive !== null) &&
                  h.ul.class("failures").children(
                    proof.truncated &&
                      h.li
                        .class("is-warn")
                        .children(
                          `The verifier stopped at its budget of ${proof.explored} passages. An ending it did not reach is unverified, not unreachable.`
                        ),
                    proof.inconclusive !== null &&
                      h.li
                        .class("is-warn")
                        .attr("data-testid", "inconclusive-reason")
                        .children(`${proof.inconclusive}. An ending it did not reach is unverified, not unreachable.`),
                    proof.failures.map((failure, index) => h.li.key(`f${index}`).children(failure))
                  )
              ),
        proof !== null &&
          h.div.class("prove-grid").children(
            h.figure.class("graph-frame").children(
              GraphLegend(h, model.story, proof),
              h.div.class("graph-scroll").children(
                ReachabilityGraph(h, {
                  story: model.story,
                  proof,
                  selected: model.ending,
                  endings: expected,
                  narrow: model.narrow,
                  live: model.live,
                  onSelect: (ending) => AppMessage.SelectedEnding({ ending }),
                })
              ),
              WitnessCaption(h, model.story, model.ending, proof)
            ),
            EndingsLedger(h, model, proof, expected, stale)
          ),
        slots.editor
      )
    )
}
