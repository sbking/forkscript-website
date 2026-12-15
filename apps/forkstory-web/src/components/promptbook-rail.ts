import type { Html } from "@effect/ui/html"
import type * as View from "@effect/ui/View"

import type { StoryId } from "#domain/seal-token"
import { storySpec, passageInfo, formatLocal } from "#domain/story-catalog"
import { parameterNames } from "#domain/story-locals"
import { entryFunction, functionAt, lineNumberAt, tokenizeJs } from "#domain/story-tokens"
import type { StoryView, StoryNode, StoryNodeId } from "#domain/story-types"

import { AppMessageSchema } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { AppModel, Timeline } from "../app-state.ts"

type H = Html.H<AppMessage>

const childrenOf = (ledger: Timeline, id: StoryNodeId): readonly StoryNode[] =>
  ledger.nodes.filter((node) => node.parentId === id)

const nodeTitle = (story: StoryId, view: StoryView) =>
  view.kind === "passage" ? passageInfo(story, view.passage).title : view.ending

const compactStateOf = (story: StoryId, view: StoryView): string => {
  if (view.kind === "ending") {
    return `Ended: ${view.ending}`
  }

  return storySpec(story)
    .stripBadges(view.locals)
    .slice(0, 3)
    .map((b) => `${b.label} ${b.value}`)
    .join(" · ")
}

export const enclosingHelperOf = (source: string | null, line: number | null, entryName: string, passage?: string) => {
  if (source === null || (line === null && passage === undefined)) {
    return null
  }

  const tokens = tokenizeJs(source)
  const entry = entryFunction(tokens, entryName)

  if (entry === null) {
    return null
  }

  const passageLiteral = passage === undefined ? null : JSON.stringify(passage)

  const ask = tokens.findIndex(
    (token, index) =>
      index > entry.bodyOpen &&
      index < entry.bodyClose &&
      token.text === "ask" &&
      tokens[index - 1]?.text === "." &&
      tokens[index + 1]?.text === "(" &&
      (line === null
        ? tokens[index - 2]?.text === "story" && tokens[index + 2]?.text === passageLiteral
        : lineNumberAt(source, token.start) === line)
  )

  if (ask === -1) {
    return null
  }

  for (let index = ask - 1; index > entry.bodyOpen; index -= 1) {
    if (tokens[index]?.text !== "function") {
      continue
    }

    const helper = functionAt(tokens, index)

    if (helper !== null && helper.bodyOpen < ask && ask < helper.bodyClose && helper.name !== "(") {
      const args = parameterNames(tokens, helper.paramOpen, helper.paramClose)

      return `${helper.name}(${args.join(", ")})`
    }
  }

  return null
}

export const CallStack = (
  h: H,
  model: AppModel,
  source: string | null,
  view: StoryView | null,
  askLine: number | null
) => {
  const locals = view?.kind === "passage" ? Object.entries(view.locals) : []
  const { entryName } = storySpec(model.story)
  const helper = view?.kind === "passage" ? enclosingHelperOf(source, askLine, entryName, view.passage) : null

  return h.section.class("callstack").children(
    h.h2("Call Stack & Locals"),
    view?.kind === "passage" &&
      h.div
        .class("frames")
        .children(
          h.code(`${entryName}(story)`),
          helper !== null && h.code(helper),
          h.code.class("is-top").children(`story.ask(${JSON.stringify(view.passage)})`)
        ),
    locals.length > 0 &&
      h.dl.class("locals").children(
        locals.map(([key, value]) =>
          h.div
            .key(key)
            .class(Array.isArray(value) && "is-list")
            .children(h.dt(key), h.dd(formatLocal(value)))
        )
      ),
    view?.kind === "ending" && h.p("The story returned. Fork an earlier beat to explore another ending.")
  )
}

export const BranchTree = (
  h: H,
  model: AppModel,
  activeLedger: Timeline | null,
  view: StoryView | null
): View.Content<AppMessage> => {
  if (activeLedger === null) {
    return h.section
      .class("tree")
      .children(
        h.div.class("tree-head").children(h.h2("Timeline & Forks"), h.span("1 beat · 0 forks")),
        view && h.div.class("branch-node", "is-active").children(nodeTitle(model.story, view))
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
          .on("click", AppMessageSchema.PickedPassage({ id: node.id }))
          .children(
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
  const latestFork = forkNodes.at(-1)
  const forkSiblings = latestFork === undefined ? [] : childrenOf(activeLedger, latestFork.id)

  return h.section
    .class("tree")
    .attr("aria-label", "Timeline and branches")
    .children(
      h.div
        .class("tree-head")
        .children(
          h.h2("Timeline & Forks"),
          h.span(
            `${activeLedger.nodes.length} beat${activeLedger.nodes.length === 1 ? "" : "s"} · ${forkNodes.length} fork${forkNodes.length === 1 ? "" : "s"}`
          )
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
                    .on("click", AppMessageSchema.PickedPassage({ id: sib.id }))
                    .children(
                      h.span.class("fork-compare-tag").children(`Branch ${String.fromCodePoint(65 + idx)}`),
                      h.span.class("fork-compare-choice").children(sib.label ?? nodeTitle(model.story, sib.view)),
                      h.span.class("fork-compare-state").children(compactStateOf(model.story, sib.view))
                    )
                )
              )
            )
          )
    )
}
