import type { Html } from "@effect/ui/html"

import { ForkScriptRepository } from "#domain/install"

import type { AppMessageType } from "../app-message.ts"

export const GitHubCorner = (h: Html.H<AppMessageType>) =>
  h.a
    .class("github-corner")
    .attrs({
      id: "github-corner",
      href: ForkScriptRepository,
      target: "_blank",
      rel: "noopener noreferrer",
      "aria-label": "View ForkScript on GitHub",
    })
    .children(
      h.svg
        .attrs({ viewBox: "0 0 250 250", fill: "currentColor", "aria-hidden": "true" })
        .children(
          h.path.attrs({ d: "M0 0H250V250Z", fill: "#e8dfd0" }),
          h.path
            .class("octo-arm")
            .attr("d", "M128 109c-15-9-9-19-9-19 3-7 2-11 2-11-1-7 3-2 3-2 4 5 2 11 2 11-3 10 5 15 9 16"),
          h.path.attr(
            "d",
            "M115 115s4 2 5 0l14-14c3-2 6-3 8-3-8-11-15-24 2-41 5-5 10-7 16-7 1-2 3-7 12-11 0 0 5 3 7 16 4 2 8 5 12 9s7 8 9 12c14 3 17 7 17 7-4 8-9 11-11 11 0 6-2 11-7 16-16 16-30 10-41 2 0 3-1 7-5 11l-12 11c-1 1 1 5 1 5z"
          )
        )
    )
