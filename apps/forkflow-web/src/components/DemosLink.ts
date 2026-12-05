import { Command, Router } from "@effect/ui"
import type { Html } from "@effect/ui/html"

/**
 * The gallery of all ten demos, at the site's root, outside this app's base. A full document load: the Router would
 * otherwise resolve `/` against ForkFlow's own routes and render its 404 in place.
 */
export const demosHref = "/"

/** The Command a plain click on the link runs: the gallery's whole document. */
export const loadDemos = Router.Load.make({ href: demosHref }).pipe(Command.asNoop)

/** A primary click with no modifier key: the one the page takes over; a new tab or window follows the `href`. */
export const isPlainClick = (click: Html.PointerPayload): boolean =>
  click.button === 0 && !click.shift && !click.ctrl && !click.alt && !click.meta

/**
 * A 2×2 catalog grid: the gallery itself, rather than an arrow that would point back into the page from its far edge.
 */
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

/**
 * The way back to the gallery of all ten demos, at the masthead's far right behind a hairline, marked with a catalog
 * grid. A real link, so a modified or middle click opens a new tab and a page without JavaScript still follows it; a
 * plain click loads the gallery. A narrow screen shows the short label (`styles.css`); the accessible name stays the
 * full one.
 */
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
