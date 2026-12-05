import type { Html } from "@effect/ui/html"

import type { Work, WorkId } from "#domain/catalog"
import { works } from "#domain/catalog"

import type { AppMessageType } from "../app-message.ts"
import { AppMessage } from "../app-message.ts"

type H = Html.H<AppMessageType>

const isPlainClick = (click: Html.PointerPayload): boolean =>
  click.button === 0 && !click.shift && !click.ctrl && !click.alt && !click.meta

const Cartridge = (h: H, work: Work, lifted: boolean) =>
  h.div
    .key(work.id)
    .class("cart-slot", lifted && "is-lifted")
    .attrs({ "data-slot": work.slot })
    .children(
      h.div.class("cart-well").attr("aria-hidden", "true"),
      h.a
        .class("cart-body")
        .attrs({
          href: work.path,
          id: `cart-${work.id}`,
          "data-cartridge": work.id,
          "aria-label": `${work.name} — ${work.preview}`,
          style: `--cart-accent: ${work.accent}; --cart-top: ${work.bandTop}`,
        })
        .on("pointerenter", AppMessage.HoveredCartridge({ workId: work.id }))
        .on("pointerleave", AppMessage.HoveredCartridge({ workId: null }))
        .on("focus", AppMessage.HoveredCartridge({ workId: work.id }))
        .on("blur", AppMessage.HoveredCartridge({ workId: null }))
        .on("click", (click) => (isPlainClick(click) ? AppMessage.ClickedCartridge({ href: work.path }) : undefined), {
          preventDefault: true,
        })
        .children(
          h.span.class("cart-grip").attr("aria-hidden", "true"),
          h.span
            .class("cart-sticker")
            .children(
              h.span.class("cart-title").children(work.label),
              h.span.class("cart-band").attr("aria-hidden", "true"),
              h.span.class("cart-code").children(work.code)
            ),
          h.span.class("cart-pins").attr("aria-hidden", "true")
        )
    )

export const CartridgeTray = (h: H, hoveredWorkId: WorkId | null) =>
  h.section
    .class("cartridge-dock")
    .attrs({ id: "cartridge-tray", "aria-label": "ForkScript interactive ROM cartridges" })
    .children(
      h.div
        .class("dock-rail")
        .children(
          h.div.class("dock-screws").attr("aria-hidden", "true"),
          h.div.class("cart-row").children(works.map((work) => Cartridge(h, work, hoveredWorkId === work.id)))
        )
    )
