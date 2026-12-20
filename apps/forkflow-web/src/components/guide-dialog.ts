import { Dialog } from "@effect/ui-kit"
import { Function } from "effect"

import { AppMessage } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"
import type { H } from "./desk-facts.ts"
import type { ExplainTopic } from "./guide.ts"

export const guideLead =
  "The forkscript/effect host runs each TypeScript workflow in the ForkScript VM. At flow.ask(...), the VM suspends the call stack so it can resume on that line."

export const guideSections = [
  {
    title: "01 · Intake Runs Once",
    body: "Before the first decision gate, the workflow runs intake (loading income, placing a budget hold, or logging a declined invoice) and suspends at flow.ask(...). Every rewind, side-by-side branch, and rule audit resumes from that suspended continuation, so intake stays at Ran 1×.",
  },
  {
    title: "02 · Multi-Shot Branching",
    body: "Switching to Fork & Compare resumes two copies of the same paused continuation with different answers. Copy-on-write state isolation keeps Scenario A and Scenario B completely independent—each with its own local variables, ledger entries, and paused line.",
  },
  {
    title: "03 · Exhaustive Rule Verification",
    body: "Verify Rules swaps the interactive click handler for a backtracking search handler without changing a line of workflow code. It explores every reachable choice, runs every try/finally block, and proves every policy invariant in milliseconds.",
  },
  {
    title: "04 · Freeze & Restore URL",
    body: "Freeze to URL puts the call stack, local bindings and ledger in the #save= part of a shareable link. The browser restores the workflow at the paused line without sending the save to the server or replaying setup.",
  },
] as const

const sectionOf: Readonly<Record<ExplainTopic, number>> = {
  intake: 0,
  "decision-prompt": 0,
  "audit-ledger": 0,
  "workflow-source": 0,
  "frame-locals": 0,
  "compare-branches": 1,
  "dual-inspector": 1,
  "policy-verification": 2,
  "audit-metrics": 2,
  "reachable-paths": 2,
  "freeze-url": 3,
}

export const GuideDialog = (h: H, model: AppModel) =>
  Dialog(h, {
    key: "guide",
    props: { open: model.guideOpen, modal: true },
    onEmit: {
      RequestedOpen: () => AppMessage.OpenedGuide({}),
      RequestedClose: () => AppMessage.ClosedGuide(),
      Settled: Function.constUndefined,
    },
    view: (dialog) =>
      h.div.class("guide-host").children(
        dialog
          .trigger(
            h.button
              .class("tool", "guide-toggle")
              .attrs({ id: "guide-toggle", type: "button", "aria-keyshortcuts": "G ?", title: "Guide (G)" })
          )
          .children(
            h.svg.attrs({ viewBox: "0 0 20 20", "aria-hidden": "true" }).children(
              h.path.attrs({
                d: "M10 5C7.7 3.5 5 3.1 2 3.8V16C5 15.2 7.7 15.6 10 17C12.3 15.6 15 15.2 18 16V3.8C15 3.1 12.3 3.5 10 5V17",
              })
            ),
            "Guide"
          ),
        dialog.portal(h.div.class("dialog-portal"))?.children(
          dialog.backdrop(h.div.class("dialog-backdrop")),
          dialog.viewport(h.div.class("dialog-viewport")).children(
            dialog.popup(h.div.class("dialog-popup", "guide-popup")).children(
              h.header
                .class("dialog-head")
                .children(
                  h.p
                    .class("eyebrow")
                    .children(
                      "Clearing Desk Guide",
                      h.a
                        .class("guide-credit")
                        .attrs({ href: "https://effect.website", target: "_blank", rel: "noopener noreferrer" })
                        .children("Built with Effect v4 & @effect/ui")
                    ),
                  dialog.title(h.h2).children("How ForkFlow Runs Plain TypeScript"),
                  dialog.description(h.p.class("dialog-lead")).children(guideLead),
                  dialog
                    .close(h.button.class("dialog-x").attrs({ type: "button", "aria-label": "Close guide" }))
                    .children("×")
                ),
              h.div.class("guide-sections").children(
                guideSections.map((section, position) =>
                  h.section
                    .key(section.title)
                    .class(
                      "guide-section",
                      model.guideTopic !== null && sectionOf[model.guideTopic] === position && "focused-topic"
                    )
                    .children(h.h3.children(section.title), h.p.children(section.body))
                )
              ),
              h.footer
                .class("guide-keys")
                .children("1–3 Workflows · R / F / V Modes · C Code · G Guide · M Sound · Esc Close")
            )
          )
        )
      ),
  })
