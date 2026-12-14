import type { View } from "@effect/ui"
import { Tabs } from "@effect/ui-kit"
import type { Html } from "@effect/ui/html"

import { maxSeed, minSeed, sheetIds, sheets } from "#domain/sheet"

import { PlotterAudio } from "../services/plotter-audio.ts"
import { demosHref } from "../sheet-workspace-commands.ts"
import { SheetWorkspaceMessage } from "../sheet-workspace-message.ts"
import { SheetWorkspaceDef, statusWords, workspaceSnapshot } from "../sheet-workspace-state.ts"
import type { SheetWorkspaceModel, Status } from "../sheet-workspace-state.ts"
import { ForkgenWebMcp } from "../webmcp/forkgen-webmcp.ts"
import { ExplainOverlay } from "./explain-overlay.ts"
import { TopicHelp } from "./topic-help.ts"

type WorkspaceMessage = typeof SheetWorkspaceMessage.Type

type H = Html.H<WorkspaceMessage>

export const Monogram = <M>(h: Html.H<M>) =>
  h.svg
    .class("monogram")
    .attrs({ viewBox: "0 0 32 32", width: "30", height: "30", "aria-hidden": "true" })
    .children(
      h.circle.attrs({ cx: "16", cy: "16", r: "13.5", fill: "none", stroke: "currentColor", "stroke-width": "1.2" }),
      h.circle.attrs({
        cx: "16",
        cy: "16",
        r: "10.5",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "0.6",
        "stroke-dasharray": "1.5 1.8",
      }),
      h.path.attrs({ d: "M16 1.5v5M16 25.5v5M1.5 16h5M25.5 16h5", stroke: "currentColor", "stroke-width": "1" }),
      h.path.attrs({
        d: "M12 23V9.5h8M12 16h6",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.8",
        "stroke-linecap": "square",
      }),
      h.path.attrs({
        d: "M18 16l4 -4M18 16l4 4",
        fill: "none",
        stroke: "#8F5B00",
        "stroke-width": "1.4",
        "stroke-linecap": "round",
      })
    )

export const Brand = <M>(h: Html.H<M>, onClick: M) =>
  h.button
    .class("brand")
    .attrs({ type: "button", id: "brand", "aria-label": "Forkgen, open sheet 01" })
    .on("click", onClick)
    .children(Monogram(h), h.span.class("wordmark").children("FORKGEN"))

const isPlainClick = (click: Html.PointerPayload): boolean =>
  click.button === 0 && !click.shift && !click.ctrl && !click.alt && !click.meta

export const DemosLink = <M>(h: Html.H<M>, onClick: M) =>
  h.a
    .class("demos-link")
    .attrs({ href: demosHref, id: "demos-link", "aria-label": "All Demos" })
    .on("click", (click) => (isPlainClick(click) ? onClick : undefined), { preventDefault: true })
    .children(
      h.span.attr("aria-hidden", "true").children("←"),
      h.span.class("demos-long").children("All Demos"),
      h.span.class("demos-short").children("Demos")
    )

const SeedDial = (h: H, draft: string) =>
  h.div
    .class("seed-dial")
    .attrs({ role: "group", "aria-label": "Seed" })
    .children(
      h.span.class("seed-label", "mono").children("SEED"),
      h.button
        .class("dial-btn")
        .attrs({ type: "button", id: "seed-prev", "aria-label": "Previous seed" })
        .on("click", SheetWorkspaceMessage.ClickedPreviousSeed())
        .children("‹"),
      h.input
        .class("seed-input", "mono")
        .attrs({
          id: "seed-input",
          type: "number",
          inputmode: "numeric",
          min: String(minSeed),
          max: String(maxSeed),
          step: "1",
          "aria-label": "Seed number",
        })
        .value(draft)
        .on("input", ({ value }) => SheetWorkspaceMessage.TypedSeed({ value }))
        .on("keydown", ({ composing, key }) =>
          key === "Enter" && !composing ? SheetWorkspaceMessage.CommittedSeedInput() : undefined
        )
        .on("change", ({ value }) => SheetWorkspaceMessage.ChangedSeedInput({ value }))
        .on("blur", SheetWorkspaceMessage.CommittedSeedInput()),
      h.button
        .class("dial-btn")
        .attrs({ type: "button", id: "seed-next", "aria-label": "Next seed" })
        .on("click", SheetWorkspaceMessage.ClickedNextSeed())
        .children("›")
    )

const SoundToggle = (h: H, muted: boolean, status: Status, trace: string, position: number) =>
  h.button
    .class("sound-control")
    .attrs({
      type: "button",
      id: "plotter-sound",
      "aria-label": muted ? "Enable plotter sound" : "Mute plotter sound",
      "aria-pressed": muted ? "false" : "true",
      title: muted ? "Enable plotter sound" : "Mute plotter sound",
    })
    .onMount(PlotterAudio({ muted, status, trace, position }))
    .on("click", SheetWorkspaceMessage.ToggledSound())
    .children(
      h.svg
        .attrs({
          width: "18",
          height: "18",
          viewBox: "0 0 20 20",
          "aria-hidden": "true",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "1.6",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
        .children(
          h.path.attrs({ d: "M2 7h4l5-4v14l-5-4H2z" }),
          h.path.attrs({ d: muted ? "M14 7l5 6m-5 0l5-6" : "M14 7q2 3 0 6m2-9q5 6 0 12" })
        ),
      h.span.class("sound-label").children(muted ? "Muted" : "Sound")
    )

const sheetTabs = sheetIds.map((value) => ({ value }))

export const HeaderBar = SheetWorkspaceDef.fragment(
  (h, model: SheetWorkspaceModel, status: Status, trace: string, renderDesk: () => View.Input<WorkspaceMessage>) => {
    const { props } = h
    const snapshot = workspaceSnapshot(model, props, h.queries.initial)

    return Tabs(h, {
      key: "sheets",
      props: { value: props.sheet, tabs: sheetTabs },
      onEmit: { Selected: ({ value }) => SheetWorkspaceMessage.SelectedSheetTabs({ value }) },
      view: (sheetTabsParts) =>
        sheetTabsParts.root(h.div.class("app").attrs({ "data-route": "Studio", "data-sheet": props.sheet })).children(
          h.header
            .class("topbar")
            .onMount(ForkgenWebMcp({ snapshot }))
            .children(
              DemosLink(h, SheetWorkspaceMessage.ClickedDemosLink()),
              Brand(h, SheetWorkspaceMessage.ClickedHome()),
              h.span
                .class("status-badge", `is-${status}`)
                .attrs({
                  id: "status-badge",
                  role: "status",
                  "data-status": status,
                  title:
                    status === "sample"
                      ? "No solution in this sample. The search did not prove impossibility."
                      : statusWords[status],
                })
                .children(statusWords[status]),
              h.nav
                .class("sheet-tabs")
                .attr("aria-label", "Generator sheets")
                .children(
                  sheetTabsParts.list(h.div.class("sheet-tablist")).children(
                    sheetIds.map((id) =>
                      sheetTabsParts
                        .tab({
                          element: h.button
                            .key(id)
                            .class("sheet-tab")
                            .attrs({
                              "data-sheet": id,
                              "aria-label": `${sheets[id].number} ${sheets[id].tab}`,
                              title: sheets[id].title,
                            }),
                          value: id,
                        })
                        .children(
                          h.span.class("tab-num", "mono").children(sheets[id].number),
                          h.span.class("tab-name").children(sheets[id].tab),
                          h.span.class("tab-short").children(sheets[id].short)
                        )
                    )
                  )
                ),
              h.div.class("top-controls").children(
                SeedDial(h, model.seedDraft),
                h.button
                  .class("btn", "new-seed")
                  .attrs({
                    type: "button",
                    id: "seed-random",
                    "aria-label": "New Seed",
                    title: "Draw a random seed and solve it",
                  })
                  .on("click", SheetWorkspaceMessage.ClickedRandomSeed())
                  .children(h.span.class("new-seed-label").children("New Seed"))
              ),
              SoundToggle(h, props.muted === true, status, trace, snapshot.replay?.step ?? -1),
              h.button
                .class("btn", "explain-toggle-btn", model.explainOverlay && "is-active")
                .attrs({
                  type: "button",
                  id: "explain-toggle-btn",
                  "aria-pressed": model.explainOverlay ? "true" : "false",
                  title: "Explain the drafting table (?)",
                  "aria-keyshortcuts": "?",
                  "aria-label": "Explain the drafting table",
                })
                .on("click", SheetWorkspaceMessage.ToggledExplainOverlay())
                .children(h.span.class("explain-toggle-q", "mono").attr("aria-hidden", "true").children("?"))
            ),
          sheetIds.map((id) =>
            sheetTabsParts
              .panel({ element: h.main.key(id).class("sheet-panel"), value: id })
              ?.children(id === props.sheet ? renderDesk() : null)
          ),
          ExplainOverlay(h, {
            open: model.explainOverlay,
            topic: (topic, label) => TopicHelp(h, model, props.sheet, topic, label),
            onClose: SheetWorkspaceMessage.ClosedExplainOverlay(),
          })
        ),
    })
  }
)
