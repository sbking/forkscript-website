import { Command, Router } from "@effect/ui"
import type { Html } from "@effect/ui/html"

export const demosHref = "/"

export const loadDemos = Router.Load.make({ href: demosHref }).pipe(Command.asNoop)

export const isPlainClick = (click: Html.PointerPayload): boolean =>
  click.button === 0 && !click.shift && !click.ctrl && !click.alt && !click.meta

const CatalogGrid = <M>(h: Html.H<M>) =>
  h.svg
    .class("demos-grid")
    .attrs({ viewBox: "0 0 12 12", width: "12", height: "12", "aria-hidden": "true" })
    .children(
      h.rect.attrs({ x: "0.5", y: "0.5", width: "4.5", height: "4.5", rx: "0.75", fill: "currentColor" }),
      h.rect.attrs({ x: "7", y: "0.5", width: "4.5", height: "4.5", rx: "0.75", fill: "currentColor" }),
      h.rect.attrs({ x: "0.5", y: "7", width: "4.5", height: "4.5", rx: "0.75", fill: "currentColor" }),
      h.rect.attrs({ x: "7", y: "7", width: "4.5", height: "4.5", rx: "0.75", fill: "currentColor" })
    )

export const DemosLink = <M>(h: Html.H<M>, onClick: M) =>
  h.a
    .class("demos-link")
    .attrs({ href: demosHref, id: "demos-link", "aria-label": "All 10 Demos" })
    .on("click", (click) => (isPlainClick(click) ? onClick : undefined), { preventDefault: true })
    .children(
      CatalogGrid(h),
      h.span.class("demos-long").children("All 10 Demos"),
      h.span.class("demos-short").children("10 Demos")
    )
