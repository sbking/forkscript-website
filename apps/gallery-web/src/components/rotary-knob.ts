import { Mount, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Queue, Schema, Stream } from "effect"

const KnobArgs = {
  value: Schema.Int,
  min: Schema.Int,
  max: Schema.Int,
  step: Schema.Int,
}

const clampValue = (value: number, min: number, max: number, step: number): number => {
  const snapped = Math.round((value - min) / step) * step + min

  return Math.max(min, Math.min(max, snapped))
}

const MountKnobInteraction = Mount.makeStream(
  "MountKnobInteraction",
  { args: KnobArgs },
  (node: HTMLButtonElement, initial, changes) =>
    Stream.callback<number>(
      Effect.fnUntraced(function* attachKnob(queue) {
        let state = initial
        let dragging = false
        let pointerId: number | null = null
        let startY = 0
        let startValue = initial.value

        const emitValue = (raw: number) => {
          const next = clampValue(raw, state.min, state.max, state.step)

          if (next !== state.value) {
            state = { ...state, value: next }
            Queue.offerUnsafe(queue, next)
          }
        }

        const onPointerDown = (event: PointerEvent) => {
          if (event.button !== 0) {
            return
          }

          event.preventDefault()
          dragging = true
          ;({ pointerId, clientY: startY } = event)
          startValue = state.value

          try {
            node.setPointerCapture(event.pointerId)
          } catch {
            ;({ pointerId } = event)
          }

          node.focus()
        }

        const onPointerMove = (event: PointerEvent) => {
          if (!dragging || (pointerId !== null && event.pointerId !== pointerId)) {
            return
          }

          const dy = startY - event.clientY
          const range = Math.max(1, state.max - state.min)
          const delta = (dy / 140) * range
          emitValue(startValue + delta)
        }

        const onPointerUp = (event: PointerEvent) => {
          if (!dragging || (pointerId !== null && event.pointerId !== pointerId)) {
            return
          }

          dragging = false

          try {
            if (node.hasPointerCapture(event.pointerId)) {
              node.releasePointerCapture(event.pointerId)
            }
          } catch {
            pointerId = null
          }

          pointerId = null
        }

        const onWheel = (event: WheelEvent) => {
          event.preventDefault()
          const dir = event.deltaY < 0 ? 1 : -1
          emitValue(state.value + dir * state.step)
        }

        const onKeyDown = (event: KeyboardEvent) => {
          if (event.key === "ArrowUp" || event.key === "ArrowRight") {
            event.preventDefault()
            emitValue(state.value + state.step)
          } else if (event.key === "ArrowDown" || event.key === "ArrowLeft") {
            event.preventDefault()
            emitValue(state.value - state.step)
          } else if (event.key === "PageUp") {
            event.preventDefault()
            emitValue(state.value + state.step * 5)
          } else if (event.key === "PageDown") {
            event.preventDefault()
            emitValue(state.value - state.step * 5)
          } else if (event.key === "Home") {
            event.preventDefault()
            emitValue(state.min)
          } else if (event.key === "End") {
            event.preventDefault()
            emitValue(state.max)
          }
        }

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            node.addEventListener("pointerdown", onPointerDown)
            node.addEventListener("pointermove", onPointerMove)
            node.addEventListener("pointerup", onPointerUp)
            node.addEventListener("pointercancel", onPointerUp)
            node.addEventListener("wheel", onWheel, { passive: false })
            node.addEventListener("keydown", onKeyDown)
          }),
          () =>
            Effect.sync(() => {
              node.removeEventListener("pointerdown", onPointerDown)
              node.removeEventListener("pointermove", onPointerMove)
              node.removeEventListener("pointerup", onPointerUp)
              node.removeEventListener("pointercancel", onPointerUp)
              node.removeEventListener("wheel", onWheel)
              node.removeEventListener("keydown", onKeyDown)
            })
        )

        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            state = next
          })
        ).pipe(Effect.forkScoped)
      })
    )
)

export const RotaryKnobPropsSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  tone: Schema.Literals(["crimson", "silver"]),
  value: Schema.Int,
  min: Schema.Int,
  max: Schema.Int,
  step: Schema.Int,
  unit: Schema.String,
  dimmed: Schema.Boolean,
})

const RotaryKnobMessage = UiSchema.TaggedEnum({
  Dialed: { value: Schema.Int },
})

export const RotaryKnobEvents = UiSchema.TaggedEnum({
  Changed: { value: Schema.Int },
})

const tickMarks = Array.from({ length: 11 }, (_, i) => i)

export const RotaryKnob = Html.component({
  name: "RotaryKnob",
  props: RotaryKnobPropsSchema,
  model: Schema.Struct({}),
  message: RotaryKnobMessage,
  events: RotaryKnobEvents,
  restore: false,
}).make({
  init: () => ({}),
  update: {
    Dialed: ($, { value }) => $.emit(RotaryKnobEvents.Changed({ value })),
  },
  view: (h) => {
    const { props } = h
    const ratio = (props.value - props.min) / Math.max(1, props.max - props.min)
    const angle = -135 + ratio * 270
    const activeTicks = Math.round(ratio * (tickMarks.length - 1))

    return h.div.class("knob-unit", `is-${props.tone}`, props.dimmed && "is-dimmed").children(
      h.span.class("knob-label").children(props.label),
      h.div.class("knob-dial-wrap").children(
        h.svg
          .class("knob-scale")
          .attrs({ viewBox: "0 0 84 84", "aria-hidden": "true" })
          .children(
            tickMarks.map((tick) => {
              const deg = -135 + (tick / (tickMarks.length - 1)) * 270
              const rad = ((deg - 90) * Math.PI) / 180
              const r1 = tick === 0 || tick === 5 || tick === 10 ? 33 : 35
              const r2 = 39
              const x1 = 42 + Math.cos(rad) * r1
              const y1 = 42 + Math.sin(rad) * r1
              const x2 = 42 + Math.cos(rad) * r2
              const y2 = 42 + Math.sin(rad) * r2

              return h.line
                .key(`t-${tick}`)
                .class("knob-tick", tick <= activeTicks && !props.dimmed && "is-lit")
                .attrs({
                  x1: x1.toFixed(1),
                  y1: y1.toFixed(1),
                  x2: x2.toFixed(1),
                  y2: y2.toFixed(1),
                })
            })
          ),
        h.button
          .class("knob-cap", `is-${props.tone}`)
          .attrs({
            type: "button",
            id: props.id,
            role: "slider",
            "aria-label": props.label,
            "aria-valuemin": String(props.min),
            "aria-valuemax": String(props.max),
            "aria-valuenow": String(props.value),
            "aria-valuetext": `${props.value}${props.unit}`,
            style: `--knob-angle: ${angle.toFixed(1)}deg`,
          })
          .onMount(
            MountKnobInteraction({
              value: props.value,
              min: props.min,
              max: props.max,
              step: props.step,
            }).pipe(Mount.map((value) => RotaryKnobMessage.Dialed({ value })))
          )
          .children(
            h.span.class("knob-knurl").attr("aria-hidden", "true"),
            h.span.class("knob-face").attr("aria-hidden", "true").children(h.span.class("knob-pointer"))
          )
      ),
      h.span.class("knob-readout").attrs({ "data-knob-readout": props.id }).children(`${props.value}${props.unit}`)
    )
  },
})
