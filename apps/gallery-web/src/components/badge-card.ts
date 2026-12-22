import { Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect } from "effect"

import type { Badge } from "#domain/badges"
import {
  BadgeSchema,
  badgeTitles,
  badgeArt,
  alchemyTriangle,
  effectBase,
  effectLayers,
  psychoScriptArt,
  stars,
  glints,
} from "#domain/badges"

import { AppMessage } from "../app-message.ts"
import type { AppMessageType } from "../app-message.ts"
import { cardStudios } from "../render/rack3d/card-foil.ts"

type H = Html.H<AppMessageType>

const source = "https://github.com/sbking/forkscript-website/blob/main/"

const inserts = {
  effect: {
    number: "01",
    subtitle: "FIRST-CLASS EFFECT TS HOST BINDINGS",
    rows: [
      [
        "forkscript/effect",
        "First-class Effect v4 host bindings (while base forkscript stays zero-dependency). Host.fn and Host.fx handlers return Effect<A, E, R> directly, with typed requirements, fiber-safe cancellation, and no Promises needed in guest code.",
      ],
      [
        "On this site",
        "This gallery and all 10 live cartridge apps run guest bytecode through forkscript/effect on Effect v4.",
      ],
    ],
    links: [
      ["forkscript/effect", "https://github.com/sbking/forkscript#effect-ts-host-bridge"],
      ["effect.website", "https://effect.website"],
      ["guest-runtime.ts", `${source}packages/forkscript-runtime/src/guest-runtime.ts`],
    ],
  },
  "effect-ui": {
    number: "02",
    subtitle: "effect/ui · All 11 apps",
    rows: [
      [
        "This site",
        "Effect UI renders this 3D Eurorack gallery and all 10 live cartridge apps at build time. Its 12 prerendered routes include the built-in 3D Alchemy PCB.",
      ],
      [
        "Rack & UI kit",
        "Effect UI tracks cables and knobs while a Web Worker runs patch queries. Mount drives the WebGPU/WebGL2 stage, and Effect UI Kit supplies dialogs and tabs.",
      ],
    ],
    links: [
      ["ui.effect.website", "https://ui.effect.website"],
      ["app.ts", `${source}apps/gallery-web/src/app.ts`],
    ],
  },
  psychoscript: {
    number: "03",
    subtitle: "UPSTREAM CONFINED BYTECODE VM (MIT)",
    rows: [
      [
        "Origin",
        "ForkScript is an independent MIT-licensed fork of Anomaly’s PsychoScript, the confined bytecode VM with pause and stack/heap snapshots powering every demo here.",
      ],
      [
        "Built on top",
        "ForkScript adds algebraic effect handlers and multi-shot isolated branching on top of that resumable VM.",
      ],
    ],
    links: [
      ["anomalyco/psychoscript", "https://github.com/anomalyco/psychoscript"],
      ["psychoscript.com", "https://psychoscript.com"],
    ],
  },
  alchemy: {
    number: "04",
    subtitle: "EFFECT-NATIVE INFRASTRUCTURE",
    rows: [
      [
        "Deploy",
        "All 11 apps on forkscript.com deploy to Cloudflare from a single Effect v4 stack in infra/alchemy.run.ts.",
      ],
      [
        "Why Alchemy",
        "Infrastructure is just typed Effect code, with no Terraform HCL, YAML, or separate deploy scripts.",
      ],
    ],
    links: [
      ["alchemy.run", "https://alchemy.run"],
      ["alchemy.run.ts", `${source}infra/alchemy.run.ts`],
    ],
  },
} as const

const ShowInsert = Mount.make("ShowInsert", { args: { badge: BadgeSchema } }, (dialog: HTMLDialogElement, { badge }) =>
  Effect.callback<AppMessageType>((resume) => {
    const backdrop = (event: MouseEvent) => {
      if (event.target === dialog) {
        dialog.close()
      }
    }

    const motion = globalThis.matchMedia("(prefers-reduced-motion: reduce)")
    const rack = document.querySelector<HTMLCanvasElement>("#rack3d-canvas")
    const backend = rack?.dataset.renderer

    if (!motion.matches && (backend === "webgpu" || backend === "webgl2")) {
      dialog.style.setProperty("--arrival", "0")
    }

    dialog.showModal()
    const release = rack === null ? undefined : cardStudios.get(rack)?.(dialog, badge)

    const dismiss = () => {
      release?.()
      dialog.removeEventListener("click", backdrop)
      resume(Effect.succeed(AppMessage.ClosedBadge()))
    }

    dialog.addEventListener("click", backdrop)
    dialog.addEventListener("close", dismiss, { once: true })

    return Effect.sync(() => {
      release?.()
      dialog.removeEventListener("click", backdrop)
      dialog.removeEventListener("close", dismiss)
      dialog.close()
    })
  })
)

export const AlchemyEmblem = (h: H, inline = false) =>
  h.svg
    .attrs({
      x: inline ? "0" : "66",
      y: inline ? "0" : "5",
      width: inline ? "24" : "48",
      height: inline ? "24" : "48",
      viewBox: "0 0 24 24",
      fill: "none",
      "aria-hidden": "true",
      stroke: inline ? "currentColor" : "#a3c473",
      "stroke-width": "1.5",
      "stroke-linejoin": "round",
      "stroke-linecap": "round",
    })
    .children(
      h.circle.attrs({ cx: "12", cy: "12", r: "9.5" }),
      h.path.attrs({ d: alchemyTriangle }),
      h.circle.attrs({ cx: "12", cy: "12", r: "1.3", fill: inline ? "currentColor" : "#d8835a", stroke: "none" })
    )

const logo = (h: H, badge: Badge) => {
  if (badge === "psychoscript") {
    return h.svg
      .attrs({ viewBox: "0 0 180 100" })
      .children(
        psychoScriptArt.flatMap(({ x, y, angle, sx, sy, paths }) =>
          paths.map(({ d, fill }) =>
            h.path.key(d).attrs({ d, fill, transform: `translate(${x} ${y}) rotate(${angle}) scale(${sx} ${sy})` })
          )
        )
      )
  }

  if (badge === "alchemy") {
    return AlchemyEmblem(h)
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
    .class("insert-foil")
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
          h.rect.attrs({
            x: "3",
            y: "2",
            width: "174",
            height: "94",
            rx: "10",
            fill: art.base,
            stroke: art.edge,
            "stroke-width": "3",
          }),
          badge === "effect-ui"
            ? h.rect.attrs({ x: "6", y: "54", width: "168", height: "39", fill: "#b8c2cf" })
            : undefined,
          badge === "effect"
            ? stars.map(([x, y, scale, color]) =>
                h.path
                  .key(String(x))
                  .attrs({ d: glints, transform: `translate(${x} ${y}) scale(${scale})`, fill: color })
              )
            : undefined,
          badge === "alchemy"
            ? h.path.attrs({ d: "M6 54H174V86Q174 93 167 93H13Q6 93 6 86Z", fill: "#171812" })
            : undefined,
          logo(h, badge),
          "wordmark" in art
            ? h.path.attrs({ d: art.wordmark, fill: art.ink })
            : h.svgText
                .attrs({ x: String(art.x), y: String(art.y), fill: art.ink, "font-size": String(art.size) })
                .children(art.name),
          art.caption === ""
            ? undefined
            : h.svgText
                .attrs({
                  x: "90",
                  y: "86",
                  fill: "#dcf6ff",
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
    .onMount(ShowInsert({ badge }))
    .children(
      h.article.class("insert-paper").children(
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
        badge === "alchemy"
          ? h.a
              .class("insert-host")
              .attrs({ id: "open-alchemy-chassis", href: "/alchemy/" })
              .on(
                "click",
                (event) =>
                  event.button === 0 && !event.meta && !event.ctrl && !event.shift && !event.alt
                    ? AppMessage.OpenedAlchemyChassis()
                    : undefined,
                { preventDefault: true }
              )
              .children("OPEN CHASSIS →")
          : undefined,
        h.footer.children(
          insert.links.map(([label, href]) =>
            h.a.key(label).attrs({ href, target: "_blank", rel: "noopener noreferrer" }).children(`${label} ↗`)
          )
        )
      )
    )
}
