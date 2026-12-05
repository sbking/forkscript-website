/**
 * Contextual guidance primitives for Forkgen, styled as cyanotype blueprint annotations:
 * - `ExplainPopover`: an inline `?` button backed by `@effect/ui-kit`'s top-layer `Popover`
 *   (collision-aware viewport clamping, outside-click & Escape dismissal, zero clipping).
 * - `ExplainOverlay`: the global `? Explain` blueprint guide toggled from the top bar,
 *   illuminating four non-overlapping callout panels across the drafting table.
 */
import { Popover } from "@effect/ui-kit"
import type { Html } from "@effect/ui/html"

import { type ExplainTopicContent, XRAY_REGIONS } from "#domain/ExplainContent"

export interface ExplainPopoverOptions<M> {
  readonly key: string
  readonly id: string
  readonly open: boolean
  readonly ariaLabel: string
  readonly content: ExplainTopicContent
  readonly side?: "top" | "bottom" | "left" | "right"
  readonly align?: "start" | "center" | "end"
  readonly compact?: boolean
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
      Settled: () => undefined,
    },
    view: (popover) =>
      h.span.class("explain-anchor").children(
        popover
          .trigger({
            element: h.button.class("explain-btn", "mono", options.compact === true && "is-compact").attrs({
              id: `${options.id}-btn`,
              type: "button",
              "aria-label": options.ariaLabel,
              title: options.ariaLabel,
            }),
          })
          .children("?"),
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
                  options.content.symbols.map((item, index) =>
                    h.li
                      .key(String(index))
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
  readonly onClose: M
}

/**
 * Global cyanotype guide overlay toggled from the top bar's `? Explain` button.
 * Mirrors `.desk`'s 2-column drafting table layout on desktop so its 4 numbered callouts sit over
 * each major region with zero overlap, and stacks cleanly on narrow screens.
 */
export const ExplainOverlay = <M>(h: Html.H<M>, options: ExplainOverlayOptions<M>) => {
  if (!options.open) return false
  const [plateCard, replayCard, controlsCard, summaryCard] = XRAY_REGIONS
  if (plateCard === undefined || replayCard === undefined || controlsCard === undefined || summaryCard === undefined) {
    return false
  }
  const Card = (region: (typeof XRAY_REGIONS)[number]) =>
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
        h.p.class("xray-tip").children(region.tip)
      )

  return h.div
    .class("explain-overlay")
    .attrs({
      id: "explain-overlay",
      role: "region",
      "aria-label": "Screen guide",
    })
    .on("click", options.onClose)
    .children(
      h.div
        .class("xray-banner")
        .children(
          h.span
            .class("xray-banner-text", "mono")
            .children("DRAFTING TABLE GUIDE · CLICK ANYWHERE OR PRESS ESC TO CLOSE"),
          h.button
            .class("btn", "primary", "xray-dismiss")
            .attrs({ id: "explain-overlay-close", type: "button" })
            .on("click", options.onClose)
            .children("Done")
        ),
      h.div
        .class("xray-grid")
        .children(
          h.div.class("xray-col-left").children(Card(plateCard), Card(replayCard)),
          h.div.class("xray-col-right").children(Card(controlsCard), Card(summaryCard))
        )
    )
}
