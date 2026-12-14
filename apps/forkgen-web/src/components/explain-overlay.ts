import type { View } from "@effect/ui"
import { Popover } from "@effect/ui-kit"
import type { Html } from "@effect/ui/html"
import { constUndefined } from "effect/Function"

import { XRAY_REGIONS } from "#domain/explain-content"
import type { ExplainTopicContent } from "#domain/explain-content"

import type { WorkspaceExplainTopic } from "../sheet-workspace-message.ts"

export interface ExplainPopoverOptions<M> {
  readonly key: string
  readonly id: string
  readonly open: boolean
  readonly ariaLabel: string
  readonly content: ExplainTopicContent
  readonly side?: "top" | "bottom" | "left" | "right"
  readonly align?: "start" | "center" | "end"
  readonly label: string
  readonly onOpen: M
  readonly onClose: M
}

export const ExplainPopover = <M>(h: Html.H<M>, options: ExplainPopoverOptions<M>) =>
  Popover(h, {
    key: options.key,
    props: {
      open: options.open,
      id: options.id,
      side: options.side ?? "bottom",
      align: options.align ?? "end",
      sideOffset: 8,
      collisionPadding: 12,
    },
    onEmit: {
      RequestedOpen: () => options.onOpen,
      RequestedClose: () => options.onClose,
      Settled: constUndefined,
    },
    view: (popover) =>
      h.span.class("explain-anchor").children(
        popover
          .trigger({
            element: h.button.class("text-button", "explain-btn").attrs({
              id: `${options.id}-btn`,
              type: "button",
              "aria-label": options.ariaLabel,
              title: options.ariaLabel,
            }),
          })
          .children(options.label),
        popover.portal(h.div.class("explain-portal"))?.children(
          popover.positioner(h.div.class("explain-positioner")).children(
            popover.popup(h.div.class("explain-popup").attr("data-explain-topic", options.id)).children(
              h.div.class("explain-popup-head").children(
                popover.title(h.h2.class("explain-popup-title")).children(options.content.title),
                popover
                  .close(
                    h.button.class("explain-close").attrs({
                      id: `${options.id}-close`,
                      type: "button",
                      "aria-label": "Close explanation",
                    })
                  )
                  .children("×")
              ),
              h.div
                .class("explain-section")
                .children(
                  h.span.class("explain-section-label", "mono").children("WHAT YOU'RE LOOKING AT"),
                  h.p.class("explain-section-text").children(options.content.lookingAt)
                ),
              options.content.symbols !== undefined &&
                options.content.symbols.length > 0 &&
                h.ul.class("explain-symbols").children(
                  options.content.symbols.map((item) =>
                    h.li
                      .key(item.badge)
                      .class("explain-symbol-item")
                      .children(
                        h.span.class("explain-symbol-badge", "mono", `is-${item.tone}`).children(item.badge),
                        h.span.class("explain-symbol-text").children(item.text)
                      )
                  )
                ),
              h.div
                .class("explain-section", "is-forkscript")
                .children(
                  h.span.class("explain-section-label", "mono").children("WHAT FORKSCRIPT IS DOING HERE"),
                  h.p.class("explain-section-text").children(options.content.forkscript)
                ),
              h.div
                .class("explain-section", "is-try")
                .children(
                  h.span.class("explain-section-label", "mono").children("TRY THIS"),
                  h.p.class("explain-section-text").children(options.content.tryThis)
                )
            )
          )
        )
      ),
  })

export interface ExplainOverlayOptions<M> {
  readonly open: boolean
  readonly topic: (topic: typeof WorkspaceExplainTopic.Type, label: string) => View.Input<M>
  readonly onClose: M
}

export const ExplainOverlay = <M>(h: Html.H<M>, options: ExplainOverlayOptions<M>) => {
  if (!options.open) {
    return false
  }

  const [plateCard, replayCard, controlsCard, summaryCard] = XRAY_REGIONS

  if (plateCard === undefined || replayCard === undefined || controlsCard === undefined || summaryCard === undefined) {
    return false
  }

  const Card = (region: (typeof XRAY_REGIONS)[number], ...links: readonly View.Input<M>[]) =>
    h.div
      .key(region.area)
      .class("xray-card", `xray-area-${region.area}`)
      .attr("data-xray-area", region.area)
      .children(
        h.div
          .class("xray-card-head")
          .children(
            h.span.class("xray-num", "mono").children(region.number),
            h.h3.class("xray-title").children(region.title)
          ),
        h.p.class("xray-summary").children(region.summary),
        h.p.class("xray-tip").children(region.tip),
        h.div.class("xray-links").children(...links)
      )

  return h.div
    .class("explain-overlay")
    .attrs({
      id: "explain-overlay",
      role: "region",
      "aria-label": "Screen guide",
    })
    .children(
      h.button
        .class("xray-backdrop")
        .attrs({ type: "button", tabindex: "-1", "aria-label": "Close guide" })
        .on("click", options.onClose),
      h.div
        .class("xray-banner")
        .children(
          h.span.class("xray-banner-text", "mono").children("DRAFTING TABLE GUIDE · PRESS ESC TO CLOSE"),
          h.button
            .class("btn", "primary", "xray-dismiss")
            .attrs({ id: "explain-overlay-close", type: "button", autofocus: "" })
            .on("click", options.onClose)
            .children("Done")
        ),
      h.div
        .class("xray-grid")
        .children(
          h.div
            .class("xray-col-left")
            .children(
              Card(plateCard, options.topic("overview", "Sheet overview"), options.topic("plate", "Symbol key")),
              Card(replayCard, options.topic("replay", "Replay controls"))
            ),
          h.div
            .class("xray-col-right")
            .children(
              Card(
                controlsCard,
                options.topic("seed", "Seed and verification"),
                options.topic("constraints", "Hard constraints")
              ),
              Card(summaryCard, options.topic("summary", "Reading the summary"))
            )
        )
    )
}
