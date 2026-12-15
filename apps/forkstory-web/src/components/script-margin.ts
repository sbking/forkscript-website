import type { Html } from "@effect/ui/html"

import { storyEffect } from "#domain/programs"
import type { StoryId } from "#domain/seal-token"
import { storySpec, askLineOf, returnLinesOf } from "#domain/story-catalog"
import type { StoryView } from "#domain/story-types"

import { AppMessageSchema } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"
import { CodeLine } from "./code.ts"
import { RevealPausedLine } from "./reveal-paused-line.ts"

type H = Html.H<AppMessage>

export const BookmarkedScriptNote = (h: H, story: StoryId, mode: "edited" | "bookmarked") => {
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

const lineStatus = (view: StoryView | null, line: number | null) => {
  const state = view?.kind === "ending" ? "returned" : "paused"

  return line === null ? state : `${state} at line ${line}`
}

export const listingLines = (source: string) => source.split("\n").map((text, index) => ({ text, line: index + 1 }))

export const ScriptMargin = (h: H, model: AppModel, source: string, view: StoryView | null, tracked: number | null) => {
  const spec = storySpec(model.story)
  const handler = model.handlerOpen
  const lines = listingLines(handler ? storyEffect(model.story) : source)
  const paused = view?.kind === "passage"
  const fallback = paused ? askLineOf(source, view.passage) : returnLinesOf(source, view?.ending ?? "")[0]
  const focus = handler ? null : (tracked ?? fallback ?? null)

  const tab = (label: string, selected: boolean) =>
    h.button
      .class("file-tab")
      .attrs({ type: "button", "aria-pressed": selected ? "true" : "false", disabled: model.live ? undefined : "" })
      .on("click", () => (selected ? undefined : AppMessageSchema.ToggledHandler()))
      .children(label)

  return h.section
    .class("source", model.sourceOpen && "is-open")
    .attr("aria-label", "Live Story Script")
    .children(
      h.header
        .class("margin-head")
        .children(
          h.div.class("file-tabs").children(tab(spec.fileName, !handler), tab("story-effect.ts", handler)),
          h.span
            .class(
              "file-meta",
              !handler && paused && focus !== null && "paused",
              !handler && view?.kind === "ending" && "finished"
            )
            .children(handler ? "Read-only" : lineStatus(view, focus))
        ),
      h.ol
        .key(handler ? "effect" : "script")
        .class("listing")
        .attrs({ "data-focus": `${model.story}-${focus}`, tabindex: "0", "aria-label": "Script listing" })
        .onMount(RevealPausedLine())
        .children(
          lines.map(({ line, text }) =>
            h.li
              .key(`line-${line}`)
              .class("src-line", line === focus && paused && "is-ask", line === focus && !paused && "is-return")
              .attr("data-line", String(line))
              .children(h.span.class("gutter").attr("aria-hidden", "true").children(String(line)), CodeLine(h, text))
          )
        ),
      h.button
        .class("fold-toggle")
        .attrs({ type: "button", "aria-expanded": model.sourceOpen ? "true" : "false" })
        .on("click", AppMessageSchema.ToggledSource())
        .children(model.sourceOpen ? "Show focused lines" : "Show full script")
    )
}
