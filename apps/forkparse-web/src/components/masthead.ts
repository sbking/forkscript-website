import { Mount } from "@effect/ui"
import { Tabs } from "@effect/ui-kit"
import { Effect, Queue, Stream } from "effect"

import { specimenIds } from "#domain/parse"
import { specimenMeta } from "#domain/specimens"

import { AppMessage } from "../app-message.ts"
import type { AtlasMessage } from "../app-message.ts"
import { AppDef, searchOf, shownOf } from "../app-state.ts"
import type { AppModel, AppQueries } from "../app-state.ts"
import { GuideDialog } from "./guide-dialog.ts"
import { ThesisBand, Ledger } from "./ledger.ts"
import type { H } from "./plate-format.ts"
import { PlateHead, PrimaryPlate } from "./plates.ts"

export const shortcutFor = (key: string) => {
  if (key === "[") {
    return AppMessage.ClickedPreviousReading()
  }

  if (key === "]") {
    return AppMessage.ClickedNextReading()
  }

  const id = specimenIds.find((_, index) => String(index + 1) === key)

  return id === undefined ? null : AppMessage.SelectedSpecimenTab({ value: id })
}

export const AtlasKeys = Mount.makeStream("AtlasKeys", {}, (node: HTMLElement) =>
  Stream.callback<AtlasMessage>(
    Effect.fnUntraced(function* shortcuts(queue) {
      const doc = node.ownerDocument

      const keydown = (event: KeyboardEvent) => {
        if (
          event.defaultPrevented ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.isComposing ||
          doc.querySelector("[role=dialog]")
        ) {
          return
        }

        const { target } = event

        if (target instanceof Element && target.closest("input,textarea,select,[contenteditable=true]")) {
          return
        }

        const message = shortcutFor(event.key)

        if (message !== null) {
          event.preventDefault()
          Queue.offerUnsafe(queue, message)
        }
      }

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          doc.addEventListener("keydown", keydown)
        }),
        () =>
          Effect.sync(() => {
            doc.removeEventListener("keydown", keydown)
          })
      )
    })
  )
)

const Wordmark = (h: H) =>
  h.div.class("brand").children(
    h.a.class("back-demos").attr("href", "/").children("← All 10 Demos"),
    h.h1.class("wordmark").children(
      h.svg
        .class("mark")
        .attrs({ viewBox: "0 0 32 32", "aria-hidden": "true" })
        .children(
          h.path.attrs({ d: "M16 6V15H5V26M16 15H27V26", stroke: "currentColor", "stroke-width": "3", fill: "none" }),
          h.rect.attrs({ x: "11", y: "0", width: "10", height: "10", fill: "currentColor" }),
          h.rect.class("mark-left").attrs({ x: "0", y: "21", width: "10", height: "10" }),
          h.rect.class("mark-right").attrs({ x: "22", y: "21", width: "10", height: "10" })
        ),
      "FORKPARSE"
    )
  )

const SoundToggle = (h: H, muted: boolean) =>
  h.button
    .class("btn", "sound-btn")
    .attrs({
      id: "sound-toggle",
      type: "button",
      "aria-pressed": muted ? "false" : "true",
      title: muted ? "Turn sound on" : "Mute sound",
    })
    .on("click", AppMessage.ToggledSound())
    .children(
      h.svg.attrs({ viewBox: "0 0 20 20", "aria-hidden": "true", width: "18", height: "18" }).children(
        h.path.attrs({ d: "M2 7H5L10 3V17L5 13H2Z", fill: "currentColor" }),
        h.path.attrs({
          d: muted ? "M13 7L19 13M19 7L13 13" : "M13 6Q17 10 13 14M16 3Q23 10 16 17",
          stroke: "currentColor",
          fill: "none",
          "stroke-width": "1.6",
        })
      ),
      muted ? "Muted" : "Sound"
    )

const specimenTabs = specimenIds.map((value) => ({ value }))

export const Atlas = AppDef.fragment((h, model: AppModel, queries: AppQueries) => {
  const { specimen } = searchOf(model.route)
  const shown = shownOf(queries, specimen)
  const view = { model, specimen, shown, report: shown.run?.report ?? null }

  return Tabs(h, {
    key: "specimens",
    props: { value: specimen, tabs: specimenTabs },
    onEmit: { Selected: ({ value }) => AppMessage.SelectedSpecimenTab({ value }) },
    view: (specimenTabsParts) =>
      specimenTabsParts.root(h.main.class("atlas").attrs({ id: "atlas", "data-specimen": specimen })).children(
        h.header
          .class("masthead")
          .onMount(AtlasKeys({}))
          .children(
            Wordmark(h),
            specimenTabsParts.list(h.div.class("specimen-tabs").attr("aria-label", "Specimens")).children(
              specimenIds.map((id, index) =>
                specimenTabsParts
                  .tab({
                    element: h.button.key(id).attrs({
                      "data-specimen": id,
                      "aria-keyshortcuts": String(index + 1),
                      title: `${specimenMeta[id].tab.slice(3)} (${index + 1})`,
                    }),
                    value: id,
                  })
                  .children(
                    h.span.class("tab-num").children(specimenMeta[id].tab.slice(0, 2)),
                    " ",
                    h.span.class("tab-name").children(specimenMeta[id].tab.slice(3))
                  )
              ),
              specimenTabsParts.indicator(h.span.class("specimen-tab-indicator"))
            ),
            h.div
              .class("masthead-actions")
              .children(SoundToggle(h, model.muted), GuideDialog(h, model.engineOpen, shown.run, specimen))
          ),
        specimenIds.map((id) =>
          specimenTabsParts.panel({ element: h.div.class("sheet").key(id), value: id })?.children(
            id === specimen && [
              PlateHead(h, specimen),
              ThesisBand(h, specimen),
              h.section
                .class("plate-primary")
                .attrs({
                  "aria-label": specimenMeta[specimen].title,
                  "data-waiting": String(shown.waiting),
                })
                .children(PrimaryPlate(h, view)),
              Ledger(h, model, shown),
            ]
          )
        )
      ),
  })
})
