import { Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"

import { SoundScoreSchema } from "#domain/sound-score"
import type { SoundScore } from "#domain/sound-score"
import { SoundEngine } from "#services/sound-engine"

const handCardEntered = (event: PointerEvent): boolean => {
  if (event.pointerType !== "mouse" || !(event.target instanceof Element)) {
    return false
  }

  const card = event.target.closest(".hand .tarot")

  return card !== null && !(event.relatedTarget instanceof Node && card.contains(event.relatedTarget))
}

export const TableSound = Mount.makeStream(
  "TableSound",
  { args: { enabled: Schema.Boolean, score: SoundScoreSchema } },
  (node: HTMLElement, initial, changes) =>
    Stream.unwrap(
      Effect.gen(function* tableSound() {
        const engine = yield* SoundEngine
        const stored = yield* engine.loadEnabled
        const held = { enabled: stored, seq: initial.score.seq }
        const runHover = Effect.runForkWith(yield* Effect.context())
        const page: Document | null | undefined = node.ownerDocument

        yield* engine.setEnabled(stored)

        const brush = (event: PointerEvent) => {
          if (handCardEntered(event)) {
            runHover(engine.hover)
          }
        }

        if (page !== null && page !== undefined) {
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              page.addEventListener("pointerover", brush, { passive: true })
            }),
            () =>
              Effect.sync(() => {
                page.removeEventListener("pointerover", brush)
              })
          )
        }

        const follow = changes.pipe(
          Stream.drop(1),
          Stream.mapEffect(({ enabled, score }) =>
            Effect.gen(function* followScore() {
              if (enabled !== held.enabled) {
                held.enabled = enabled
                yield* engine.setEnabled(enabled)
                yield* engine.saveEnabled(enabled)
              }

              if (score.seq !== held.seq) {
                held.seq = score.seq

                if (enabled) {
                  yield* engine.play(score.cues)
                }
              }
            })
          ),
          Stream.drain
        )

        return Stream.merge(stored === initial.enabled ? Stream.empty : Stream.make(stored), follow)
      })
    )
)

export const SoundToggle = <M>(
  h: Html.H<M>,
  options: {
    readonly enabled: boolean
    readonly score: SoundScore
    readonly onToggle: M
    readonly onRemembered: (enabled: boolean) => M
  }
) =>
  h.button
    .class("sound-toggle", !options.enabled && "off")
    .attrs({
      type: "button",
      "aria-pressed": options.enabled ? "true" : "false",
      "aria-label": options.enabled ? "Sound On" : "Muted",
      "aria-keyshortcuts": "M",
      title: options.enabled ? "Sound on (M)" : "Sound off (M)",
    })
    .on("click", options.onToggle)
    .onMount(TableSound({ enabled: options.enabled, score: options.score }).pipe(Mount.map(options.onRemembered)))
    .children(
      h.svg
        .class("sound-glyph")
        .attrs({ viewBox: "0 0 20 20", "aria-hidden": "true" })
        .children(
          h.path.attrs({ d: "M3.5 7.5h3l4-3.5v12l-4-3.5h-3z", fill: "currentColor" }),
          h.path.attrs({
            d: options.enabled ? "M13.2 7.2a4 4 0 0 1 0 5.6M15.4 5a7 7 0 0 1 0 10" : "M13.5 7.5l5 5M18.5 7.5l-5 5",
            fill: "none",
            stroke: "currentColor",
            "stroke-width": "1.6",
            "stroke-linecap": "round",
          })
        ),
      h.span(options.enabled ? "Sound On" : "Muted")
    )
