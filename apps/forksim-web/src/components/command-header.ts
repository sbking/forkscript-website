import { ToggleGroup } from "@effect/ui-kit"
import { Match, Predicate } from "effect"

import type { AutotuneReport, VmEngine } from "#domain/sim"

import { AppMessage } from "../app-message.ts"
import { parityMatched, searchOf } from "../app-state.ts"
import type { AppModel, ParityState } from "../app-state.ts"
import {
  EngineDialog,
  engineIndicatorText,
  offersEngineChoice,
  ranOf,
  rustStatusOf,
  tsSandboxHint,
} from "./engine-dialog.ts"
import { GuideDialog } from "./guide-dialog.ts"
import { gateCaption, gateOf, gateText, gateTone, ms } from "./view-format.ts"
import type { Gate, H, Shown } from "./view-format.ts"

const subtitle =
  "Edit a TypeScript policy, fork 50 isolated test worlds after a single setup pass, and sweep safe thresholds."

export const Annunciator = (h: H, gate: Gate) =>
  h.div
    .class("annunciator")
    .attrs({ "data-gate": gate._tag.toLowerCase(), "data-tone": gateTone(gate) })
    .children(
      h.div
        .class("annunciator-bezel")
        .children(
          h.span.class("annunciator-led").attr("aria-hidden", "true"),
          h.output
            .class("annunciator-text")
            .attrs({ id: "gate", role: "status", "aria-live": "polite" })
            .children(gateText(gate))
        ),
      h.p.class("annunciator-sub").attr("id", "gate-caption").children(gateCaption(gate))
    )

const Mark = (h: H) =>
  h.svg
    .class("brand-glyph")
    .attrs({ viewBox: "0 0 36 28", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M1 14h6c8 0 9-10 16-10h10M7 14h26M7 14c8 0 9 10 16 10h10",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2.2",
      }),
      [4, 14, 24].map((y) => h.circle.attrs({ cx: "32", cy: String(y), r: "3", fill: "currentColor" }))
    )

const soundIcon = (h: H, on: boolean) =>
  h.svg
    .class("sound-icon")
    .attrs({
      viewBox: "0 0 24 24",
      "aria-hidden": "true",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.8",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    })
    .children(
      h.path.attrs({ d: "M3 9h4l5-4v14l-5-4H3z" }),
      h.path.attrs({ d: on ? "M15.5 8a6 6 0 0 1 0 8M18 5a10 10 0 0 1 0 14" : "m16 9 6 6m0-6-6 6" })
    )

const vmItems = [{ value: "rust" }, { value: "ts" }]

const RuntimeSwitch = (h: H, vm: VmEngine, shown: Shown, workerSupported: boolean | null) =>
  ToggleGroup(h, {
    key: "runtime",
    props: { value: [vm], items: vmItems },
    onEmit: ({ value }) => AppMessage.ToggledVmEngine({ value }),
    view: (group) =>
      group
        .root(h.div.class("switch", "switch-engine").attrs({ id: "engine-switch", "aria-label": "VM engine" }))
        .children(
          vmItems.map(({ value }) =>
            group
              .item({
                value,
                element: h.button.key(value).attrs({
                  "data-engine": value,
                  title:
                    value === "rust"
                      ? "Run in an isolated process on the server"
                      : tsSandboxHint(shown, workerSupported),
                }),
              })
              .children(value === "rust" ? "Rust VM" : "TS VM")
          )
        ),
  })

const parityLabel = (state: ParityState) =>
  Match.value(state).pipe(
    Match.tagsExhaustive({
      Idle: () => "Verify Parity",
      Running: () => "Comparing…",
      Unavailable: () => "Unavailable",
      Checked: (checked) => (parityMatched(checked) ? `${checked.identical}/${checked.total} Match` : "Mismatch"),
    })
  )

const Runtime = (h: H, model: AppModel, shown: Shown, parity: ParityState) => {
  const { vm } = searchOf(model.route)
  const status = rustStatusOf(shown, vm)
  const choosing = offersEngineChoice(status, vm)
  const { elapsedMs, kind } = ranOf(shown)
  const runtime = kind === "server-ts" ? "Server TS VM" : "Browser TS VM"
  const idle = Predicate.isTagged(parity, "Idle")
  const ready = idle && parity.available
  const elapsed = elapsedMs === null || shown.waiting ? "—" : `${ms(elapsedMs)} ms`

  return h.div.class("runtime").children(
    choosing
      ? RuntimeSwitch(h, vm, shown, model.workerSupported)
      : h.span
          .class("runtime-badge")
          .attr("title", engineIndicatorText(shown))
          .children(kind === null ? "Awaiting VM" : runtime),
    h.span.class("runtime-time").attr("title", engineIndicatorText(shown)).children(elapsed),
    choosing &&
      h.button
        .class("key", "key-parity", parityMatched(parity) && "is-match")
        .attrs({
          id: "verify-parity",
          type: "button",
          "data-parity": parity._tag.toLowerCase(),
          title: idle
            ? "Compare all 50 cases and telemetry on the Rust and TypeScript VMs"
            : "Inspect the parity result",
          "aria-live": "polite",
        })
        .disabled((idle && !ready) || Predicate.isTagged(parity, "Running"))
        .on("click", idle ? AppMessage.ClickedVerifyParity() : AppMessage.RequestedOpenEngineDialog())
        .children(parityLabel(parity))
  )
}

export const CommandHeader = (h: H, model: AppModel, shown: Shown, parity: ParityState, sweep: AutotuneReport | null) =>
  h.header.class("cmd").children(
    h.div
      .class("brand-block")
      .children(
        h.a.class("back-link").attrs({ href: "/", id: "back-link" }).children("← All 10 Demos"),
        h.h1.class("brand").children(Mark(h), "FORKSIM"),
        h.p.class("subtitle").attr("id", "subtitle").children(subtitle)
      ),
    Annunciator(h, gateOf(shown)),
    Runtime(h, model, shown, parity),
    h.div.class("cmd-right").children(
      h.button
        .class("key", "key-sound")
        .attrs({
          id: "sound-toggle",
          type: "button",
          "aria-label": "Sound",
          "aria-pressed": model.soundEnabled ? "true" : "false",
          title: model.soundEnabled ? "Mute sound" : "Enable sound",
        })
        .on("click", AppMessage.ToggledSound())
        .children(soundIcon(h, model.soundEnabled), h.span.children("Sound")),
      EngineDialog(h, {
        open: model.engineOpen,
        engine: searchOf(model.route).vm,
        shown,
        sweepStats: sweep?.stats ?? null,
        parity,
        excerpt: model.engineExcerpt,
        workerSupported: model.workerSupported,
      }),
      GuideDialog(h, model)
    )
  )
