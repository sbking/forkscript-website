import { Popover } from "@effect/ui-kit"
import type { Html } from "@effect/ui/html"

import {
  type ExplainRow,
  type ExplainTopicContent,
  type ScenarioWalkthrough,
  XRAY_REGIONS,
} from "#domain/ExplainContent"

/**
 * Contextual guidance primitives for forkcheck:
 * - `ExplainPopover`: an inline `?` button backed by `@effect/ui-kit`'s top-layer `Popover`
 *   (collision-aware positioning, outside-click & Escape dismissal, zero rhythm interference).
 * - `WalkthroughPopover`: a 1-click "Walkthrough" trigger showing The Setup → The Bug →
 *   Why normal unit tests miss it → What the Fix changes for the active scenario.
 * - `ExplainOverlay`: the global `? Explain` X-ray guide across all 4 workbench regions.
 */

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

const RowBadge = <M>(h: Html.H<M>, row: ExplainRow) => {
  if (row.glyph !== undefined) {
    const nodeKind =
      row.tone === "blue"
        ? "lg-sched"
        : row.tone === "amber"
          ? "lg-fault"
          : row.tone === "purple"
            ? "lg-async"
            : row.tone === "green"
              ? "lg-ok"
              : row.tone === "red"
                ? "lg-violation"
                : ""
    return h.span
      .class("explain-row-key", "is-glyph")
      .children(
        h.i.class("lg-node", nodeKind).attrs({ "data-glyph": row.glyph, "aria-hidden": "true" }),
        h.span.class("explain-row-code").children(row.badge)
      )
  }
  return h.span.class("explain-row-badge", row.tone !== undefined && `tone-${row.tone}`).children(row.badge)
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
            element: h.button.class("explain-btn", options.compact === true && "is-compact").attrs({
              id: `${options.id}-btn`,
              type: "button",
              "aria-label": options.ariaLabel,
              title: options.ariaLabel,
            }),
          })
          .children("?"),
        popover.portal(h.div.class("explain-portal").attr("data-rhythm-ignore", "true"))?.children(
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
              h.p.class("explain-popup-lead").children(options.content.lead),
              h.ul
                .class("explain-list")
                .children(
                  options.content.rows.map((row, index) =>
                    h.li
                      .key(String(index))
                      .class("explain-item")
                      .children(RowBadge(h, row), h.span.class("explain-item-text").children(row.text))
                  )
                ),
              options.content.note !== undefined && h.p.class("explain-popup-note").children(options.content.note)
            )
          )
        )
      ),
  })

export interface WalkthroughPopoverOptions<M> {
  readonly open: boolean
  readonly walkthrough: ScenarioWalkthrough
  readonly edited: boolean
  readonly onOpen: M
  readonly onClose: M
}

export const WalkthroughPopover = <M>(h: Html.H<M>, options: WalkthroughPopoverOptions<M>) =>
  Popover(h, {
    key: "explain-walkthrough",
    props: {
      open: options.open,
      id: "explain-walkthrough",
      side: "bottom",
      align: "start",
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
            element: h.button.class("walkthrough-btn").attrs({
              id: "walkthrough-btn",
              type: "button",
              "aria-label": `Walkthrough for ${options.walkthrough.name}`,
              title: "Walk me through this scenario: Setup, Bug, Why unit tests miss it, and Fix",
            }),
          })
          .children(h.span.class("walkthrough-q").attr("aria-hidden", "true").children("?"), "Walkthrough"),
        popover.portal(h.div.class("explain-portal").attr("data-rhythm-ignore", "true"))?.children(
          popover.positioner(h.div.class("explain-positioner")).children(
            popover
              .popup(h.div.class("explain-popup", "walkthrough-popup").attr("data-explain-topic", "walkthrough"))
              .children(
                h.div.class("explain-popup-head").children(
                  popover
                    .title(h.h2.class("explain-popup-title"))
                    .children(`${options.walkthrough.name} — Walkthrough`),
                  popover
                    .close(
                      h.button.class("explain-close").attrs({
                        id: "walkthrough-close",
                        type: "button",
                        "aria-label": "Close walkthrough",
                      })
                    )
                    .children("×")
                ),
                options.edited &&
                  h.p
                    .class("explain-popup-note", "is-top")
                    .children(
                      `You edited this code. Steps below describe the bundled ${options.walkthrough.name} model.`
                    ),
                h.ol
                  .class("walkthrough-steps")
                  .children(
                    h.li
                      .key("setup")
                      .class("walkthrough-step", "tone-blue")
                      .children(
                        h.span.class("walkthrough-step-label").children("1. The Setup"),
                        h.p.class("walkthrough-step-text").children(options.walkthrough.setup)
                      ),
                    h.li
                      .key("bug")
                      .class("walkthrough-step", "tone-red")
                      .children(
                        h.span.class("walkthrough-step-label").children("2. The Bug"),
                        h.p.class("walkthrough-step-text").children(options.walkthrough.bug)
                      ),
                    h.li
                      .key("missed")
                      .class("walkthrough-step", "tone-amber")
                      .children(
                        h.span.class("walkthrough-step-label").children("3. Why normal unit tests miss it"),
                        h.p.class("walkthrough-step-text").children(options.walkthrough.whyMissed)
                      ),
                    h.li
                      .key("fix")
                      .class("walkthrough-step", "tone-green")
                      .children(
                        h.span.class("walkthrough-step-label").children("4. What the Fix changes"),
                        h.p.class("walkthrough-step-text").children(options.walkthrough.fix)
                      )
                  )
              )
          )
        )
      ),
  })

export interface ExplainOverlayOptions<M> {
  readonly open: boolean
  readonly splitPx: number | null
  readonly onClose: M
}

/**
 * Global X-ray guide overlay toggled from the top bar's `? Explain` button.
 * Mirrors the workbench's 2-column split on desktop so its 4 callout cards sit cleanly
 * over each major region with zero overlap, and stacks into a readable sheet on mobile.
 */
export const ExplainOverlay = <M>(h: Html.H<M>, options: ExplainOverlayOptions<M>) => {
  if (!options.open) return false
  const editorCard = XRAY_REGIONS[0]!
  const verdictCard = XRAY_REGIONS[1]!
  const treeCard = XRAY_REGIONS[2]!
  const inspectorCard = XRAY_REGIONS[3]!
  const Card = (region: (typeof XRAY_REGIONS)[number]) =>
    h.div
      .key(region.area)
      .class("xray-card", `xray-area-${region.area}`)
      .attr("data-xray-area", region.area)
      .children(
        h.div
          .class("xray-card-head")
          .children(h.span.class("xray-num").children(region.number), h.h3.class("xray-title").children(region.title)),
        h.p.class("xray-summary").children(region.summary),
        h.p.class("xray-tip").children(region.tip)
      )

  return h.div
    .class("explain-overlay")
    .attrs({
      id: "explain-overlay",
      role: "region",
      "aria-label": "Screen guide",
      "data-rhythm-ignore": "true",
    })
    .style(options.splitPx === null ? {} : { "--split": `${options.splitPx}px` })
    .on("click", options.onClose)
    .children(
      h.div
        .class("xray-banner")
        .children(
          h.span.class("xray-banner-text").children("Quick guide to the screen · click anywhere or press Esc to close"),
          h.button
            .class("xray-dismiss")
            .attrs({ id: "explain-overlay-close", type: "button" })
            .on("click", options.onClose)
            .children("Done")
        ),
      h.div
        .class("xray-grid")
        .children(
          h.div.class("xray-col-left").children(Card(editorCard)),
          h.div.class("xray-col-right").children(Card(verdictCard), Card(treeCard), Card(inspectorCard))
        )
    )
}
