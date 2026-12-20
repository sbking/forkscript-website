import { Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect } from "effect"

import type { Badge } from "#domain/badges"
import {
  badgeTitles,
  badgeArt,
  alchemyTriangle,
  effectBase,
  effectLayers,
  psychoScriptMark,
  stars,
  glints,
} from "#domain/badges"

import { AppMessage } from "../app-message.ts"
import type { AppMessageType } from "../app-message.ts"

type H = Html.H<AppMessageType>

const source = "https://github.com/sbking/forkscript-website/blob/main/"

const inserts = {
  effect: {
    number: "01",
    subtitle: "HOST RUNTIME & FIBER ORCHESTRATION",
    rows: [
      [
        "Runtime",
        "All 11 apps run guest bytecode through forkscript/effect. Effect v4 (4.1.7) also handles routing, queries and work in Web Workers.",
      ],
      [
        "Host calls",
        "Context.Service names the service a guest needs. Host.fn exposes a call that returns Effect<A, E, R>, keeping the result, error and requirements typed.",
      ],
      ["Cancellation", "Interrupt the running fiber and the pending host call is interrupted with it."],
    ],
    links: [
      ["effect.website", "https://effect.website"],
      ["guest-runtime.ts", `${source}packages/forkscript-runtime/src/guest-runtime.ts`],
    ],
  },
  "effect-ui": {
    number: "02",
    subtitle: "APPLICATION ENGINE (ALL 11 APPS)",
    rows: [
      [
        "Controls",
        "Every cable, knob, toggle and program selection updates the rack’s @effect/ui model. The PatchExecution query runs the resulting patch.",
      ],
      [
        "Display",
        "The server renders the first view. After hydration, Mount starts the WebGPU or WebGL2 stage and releases its resources when the rack unmounts.",
      ],
      [
        "Cartridges",
        "All ten cartridges use @effect/ui. The @effect/ui-kit controls include ForkFlow’s guide dialog and ForkDeck’s tabs.",
      ],
    ],
    links: [
      ["Effect-TS/ui on GitHub", "https://github.com/Effect-TS/ui"],
      ["Inspect app.ts", `${source}apps/gallery-web/src/app.ts`],
    ],
  },
  psychoscript: {
    number: "03",
    subtitle: "UPSTREAM CONFINED BYTECODE VM (MIT)",
    rows: [
      ["Origin", "ForkScript is an independent MIT-licensed fork of Anomaly’s PsychoScript."],
      [
        "Interpreter",
        "Anomaly built the confined bytecode interpreter at the heart of every demo on this rack. It runs guest code with only the capabilities the host grants it.",
      ],
      [
        "Suspension",
        "PsychoScript can pause a running program and serialize its stack and heap into a portable snapshot. ForkScript builds on that work to explore several futures from the same pause.",
      ],
    ],
    links: [["anomalyco/psychoscript", "https://github.com/anomalyco/psychoscript"]],
  },
  alchemy: {
    number: "04",
    subtitle: "EFFECT-NATIVE CLOUDFLARE DEPLOY",
    rows: [
      ["Build", "The site build packages all 11 apps and their static assets together for Cloudflare."],
      [
        "Stack",
        "A single 25-line Effect v4 stack in infra/alchemy.run.ts tells Alchemy v2 how to provision the Worker and attach the asset directory.",
      ],
      [
        "Routing",
        "Alchemy deploys the Worker and binds the custom domain forkscript.com in production. Preview stages use workers.dev.",
      ],
    ],
    links: [
      ["alchemy.run", "https://alchemy.run"],
      ["alchemy.run.ts", `${source}infra/alchemy.run.ts`],
    ],
  },
} as const

const ShowInsert = Mount.make("ShowInsert", {}, (dialog: HTMLDialogElement) =>
  Effect.callback<AppMessageType>((resume) => {
    const dismiss = () => {
      resume(Effect.succeed(AppMessage.ClosedBadge()))
    }

    const backdrop = (event: MouseEvent) => {
      if (event.target === dialog) {
        dialog.close()
      }
    }

    dialog.addEventListener("click", backdrop)
    dialog.addEventListener("close", dismiss, { once: true })
    dialog.showModal()

    return Effect.sync(() => {
      dialog.removeEventListener("click", backdrop)
      dialog.removeEventListener("close", dismiss)
      dialog.close()
    })
  })
)

const logo = (h: H, badge: Badge) => {
  if (badge === "psychoscript") {
    return h.svg.attrs({ x: "2", y: "12", width: "48", height: "72", viewBox: "-94.6 -367.5 317.4 453.8" }).children(
      h.path.attrs({
        d: psychoScriptMark,
        fill: "#f26a21",
        stroke: "#f26a21",
        "stroke-width": "14",
        "stroke-linejoin": "round",
      })
    )
  }

  if (badge === "alchemy") {
    return h.svg
      .attrs({
        x: "60",
        y: "3",
        width: "60",
        height: "60",
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "#a3c473",
        "stroke-width": "1.5",
        "stroke-linejoin": "round",
        "stroke-linecap": "round",
      })
      .children(
        h.circle.attrs({ cx: "12", cy: "12", r: "9.5" }),
        h.path.attrs({ d: alchemyTriangle }),
        h.circle.attrs({ cx: "12", cy: "12", r: "1.3", fill: "#d8835a", stroke: "none" })
      )
  }

  return h.svg
    .attrs({
      x: badge === "effect" ? "9" : "63",
      y: badge === "effect" ? "10" : "2",
      width: badge === "effect" ? "46" : "54",
      height: badge === "effect" ? "46" : "54",
      viewBox: "0 0 180 180",
      fill: "white",
    })
    .children(h.path.attrs({ d: effectLayers, "fill-rule": "evenodd" }), h.path.attrs({ d: effectBase }))
}

const foil = (h: H, badge: Badge) => {
  const art = badgeArt[badge]

  return h.div
    .class("insert-foil", `foil-${badge}`)
    .attr("aria-hidden", "true")
    .children(
      h.svg
        .attrs({
          viewBox: "0 0 180 100",
          "text-anchor": "middle",
          "font-family": "Arial, sans-serif",
          "font-weight": "700",
        })
        .children(
          badge === "effect"
            ? stars.map(([x, y, scale, color]) =>
                h.path
                  .key(String(x))
                  .attrs({ d: glints, transform: `translate(${x} ${y}) scale(${scale})`, fill: color })
              )
            : undefined,
          logo(h, badge),
          h.svgText
            .attrs({ x: String(art.x), y: String(art.y), fill: art.ink, "font-size": String(art.size) })
            .children(art.name),
          art.caption === ""
            ? undefined
            : h.svgText
                .attrs({
                  x: badge === "effect" ? "90" : "108",
                  y: "86",
                  fill: badge === "effect" ? "#dcf6ff" : "#f9ab71",
                  "font-size": "24",
                })
                .children(art.caption)
        )
    )
}

export const BadgeCard = (h: H, badge: Badge) => {
  const insert = inserts[badge]

  return h.dialog
    .class("component-insert")
    .attrs({
      id: "badge-card",
      "aria-modal": "true",
      "aria-labelledby": "insert-title",
      "aria-describedby": "insert-subtitle",
    })
    .onMount(ShowInsert())
    .children(
      h.article
        .class("insert-paper")
        .children(
          h.header
            .class("insert-index")
            .children(
              h.span.children("FORKSCRIPT"),
              h.span.children(`COMPONENT SPEC  /  ${insert.number}`),
              h.button
                .attrs({ id: "close-badge", type: "button", "aria-label": "Close component specifications" })
                .on("click", AppMessage.ClosedBadge())
                .children("×")
            ),
          h.div
            .class("insert-head")
            .children(
              h.div.children(
                h.h2.attr("id", "insert-title").children(badgeTitles[badge]),
                h.p.attr("id", "insert-subtitle").children(insert.subtitle)
              ),
              foil(h, badge)
            ),
          h.dl.children(
            insert.rows.map(([term, detail]) => h.div.key(term).children(h.dt.children(term), h.dd.children(detail)))
          ),
          badge === "effect"
            ? h.button
                .class("insert-host")
                .attrs({ id: "inspect-effect", type: "button" })
                .on("click", AppMessage.InspectedEffectHost())
                .children("VIEW LIVE EFFECT HOST CODE →")
            : undefined,
          h.footer.children(
            insert.links.map(([label, href]) =>
              h.a.key(label).attrs({ href, target: "_blank", rel: "noopener noreferrer" }).children(`${label} ↗`)
            )
          )
        )
    )
}
