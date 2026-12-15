import { Dialog } from "@effect/ui-kit"
import type { Html } from "@effect/ui/html"
import { constUndefined } from "effect/Function"

import type { StoryId } from "#domain/seal-token"
import { storySpec } from "#domain/story-catalog"

import { AppMessageSchema } from "../app-message.ts"
import type { AppMessage, ExplainId } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"

const paths = {
  sound: "M3 9h4l5-4v14l-5-4H3z M16 8a6 6 0 0 1 0 8 M19 5a10 10 0 0 1 0 14",
  muted: "M3 9h4l5-4v14l-5-4H3z M16 9l6 6 M22 9l-6 6",
  guide: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5Q17 3 12 6v14",
  bookmark: "M6 3h12v18l-6-4-6 4z",
}

export const icon = <M>(h: Html.H<M>, name: keyof typeof paths) =>
  h.svg
    .attrs({
      viewBox: "0 0 24 24",
      width: "18",
      height: "18",
      "aria-hidden": "true",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.65",
      "stroke-linejoin": "round",
      "stroke-linecap": "round",
    })
    .children(h.path.attr("d", paths[name]))

export const explainEntry = (story: StoryId, id: ExplainId) => {
  const spec = storySpec(story)

  return {
    code: {
      title: "Live Story Script",
      lookingAt: spec.bridgeCopy,
      forkScript:
        "The gold line marks the call to story.ask that is waiting for you. Green marks the return that ended this branch.",
      tryThis: "Open story-effect.ts to see how the handler keeps the pause.",
    },
    stage: {
      title: "Choices & Rewindable Beats",
      lookingAt: "Choose a line or press its number. Each choice takes you to a new beat.",
      forkScript: "Every earlier pause stays available in the timeline.",
      tryThis: "Return to Beat I and choose a different opening to compare both paths.",
    },
    state: {
      title: "Copy-on-Write Stack & Locals",
      lookingAt:
        "The stack lists the functions still in progress. Their variables record what happened in this branch.",
      forkScript: "A fork shares unchanged values until one branch writes to them.",
      tryThis: "Compare two branches to see which clues followed you.",
    },
    branches: {
      title: "Signed Bookmark Links",
      lookingAt: "The ribbon saves the current pause, including its stack and local variables.",
      forkScript: "The link carries the continuation itself. Anyone with the link can resume this beat.",
      tryThis: "Open your bookmark in a fresh tab and play a different choice.",
    },
    verify: {
      title: "Exhaustive Reachability Proof",
      lookingAt:
        "The verifier follows every offered choice in breadth-first order. A pause without choices is a softlock.",
      forkScript:
        "It replays each shortest witness from a fresh start. An interrupted search leaves unvisited endings unverified.",
      tryThis: "Select an ending to trace the numbered route, then replay it in Read.",
    },
    editor: {
      title: "Live Story Script & Bug Catch",
      lookingAt: `Broken Draft adds a condition that makes ${spec.secretEnding} impossible to reach.`,
      forkScript:
        "Verify Story tests the edited script. The red line shows the changed condition or an error in your edit.",
      tryThis: "Repair the condition and verify the story again.",
    },
  }[id]
}

const readTopics: readonly ExplainId[] = ["code", "stage", "state", "branches"]

const verifyTopics: readonly ExplainId[] = ["verify", "editor"]

export const GuideDrawer = (h: Html.H<AppMessage>, model: AppModel) => {
  const topics = model.mode === "read" ? readTopics : verifyTopics

  return Dialog(h, {
    key: "guide",
    props: { open: model.explainAll },
    onEmit: {
      RequestedOpen: constUndefined,
      RequestedClose: () => AppMessageSchema.ClosedExplain(),
      Settled: constUndefined,
    },
    view: (dialog) =>
      h.div.class("guide-host").children(
        dialog.portal(h.div)?.children(
          dialog.backdrop(h.div.class("guide-backdrop")),
          dialog.viewport(h.div.class("guide-viewport")).children(
            dialog
              .popup(h.div.class("guide-panel"))
              .attrs({ id: "guide-drawer", "data-testid": "guide-drawer" })
              .children(
                h.div
                  .class("guide-head")
                  .children(
                    dialog.title(h.h2).children("ForkStory Guide"),
                    dialog
                      .close(h.button)
                      .attrs({ type: "button", "aria-label": "Close guide", "data-testid": "close-guide" })
                      .children("×")
                  ),
                dialog
                  .description(h.p.class("kicker"))
                  .children(model.mode === "read" ? "Reading & branching" : "Verifying a story"),
                topics.map((id) => {
                  const entry = explainEntry(model.story, id)

                  return h.section
                    .key(id)
                    .class("guide-topic", model.openExplain === id && "highlighted")
                    .attr("data-testid", `guide-${id}`)
                    .children(
                      h.h3(entry.title),
                      h.p(entry.lookingAt, " ", entry.forkScript),
                      h.p.class("try").children(entry.tryThis)
                    )
                }),
                h.footer.children(
                  "Powered by ForkScript — an independent, MIT-licensed fork of ",
                  h.a.attr("href", "https://github.com/anomalyco/psychoscript").children("PsychoScript"),
                  " with algebraic effect handlers and multi-shot branching."
                )
              )
          )
        )
      ),
  })
}
