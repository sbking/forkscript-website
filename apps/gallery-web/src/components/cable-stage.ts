import { Mount, UiSchema } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Effect, Match, Queue, Schema, Stream } from "effect"

import type { CableId, InputJackId, JackId, OutputJackId } from "#domain/patchbay"
import {
  cableConnectedToInput,
  cableForOutput,
  CableIdSchema,
  InputJackIdSchema,
  isCompatibleConnection,
  isInputJack,
  isOutputJack,
  JackIdSchema,
  OutputJackIdSchema,
  PatchWiringSchema,
} from "#domain/patchbay"

import type { CableDragState, Point2D, VerletRope } from "../render/verlet-cables.ts"
import { createRope, impulseRope, renderCableStage } from "../render/verlet-cables.ts"

const CableGesture = UiSchema.TaggedEnum({
  Connect: { from: OutputJackIdSchema, to: InputJackIdSchema },
  Disconnect: { cableId: CableIdSchema },
  ClickJack: { jackId: JackIdSchema },
})

type CableGestureValue = typeof CableGesture.Type

const isJackId = Schema.is(JackIdSchema)

const inputJackList: readonly InputJackId[] = ["cap-in", "branch-in", "mc-in", "single-in"]

const measureJacks = (stage: HTMLElement): ReadonlyMap<JackId, Point2D> => {
  const stageRect = stage.getBoundingClientRect()
  const positions = new Map<JackId, Point2D>()
  const elements = stage.querySelectorAll("[data-jack]")

  for (const el of elements) {
    const rawId = el instanceof HTMLElement ? el.dataset.jack : undefined

    if (rawId === undefined || !isJackId(rawId)) {
      continue
    }

    const rect = el.getBoundingClientRect()
    positions.set(rawId, {
      x: rect.left - stageRect.left + rect.width * 0.5,
      y: rect.top - stageRect.top + rect.height * 0.5,
    })
  }

  return positions
}

const nearestCompatibleInput = (
  jacks: ReadonlyMap<JackId, Point2D>,
  from: OutputJackId,
  x: number,
  y: number
): InputJackId | null => {
  let best: InputJackId | null = null
  let bestDist = 42

  for (const candidate of inputJackList) {
    if (!isCompatibleConnection(from, candidate)) {
      continue
    }

    const pos = jacks.get(candidate)

    if (pos === undefined) {
      continue
    }

    const dist = Math.hypot(pos.x - x, pos.y - y)

    if (dist < bestDist) {
      bestDist = dist
      best = candidate
    }
  }

  return best
}

const MountCableOverlay = Mount.makeStream(
  "MountCableOverlay",
  {
    args: {
      wiring: PatchWiringSchema,
      selectedOutput: Schema.NullOr(OutputJackIdSchema),
      clock: Schema.Finite,
    },
  },
  (canvas: HTMLCanvasElement, initial, changes) =>
    Stream.callback<CableGestureValue>(
      Effect.fnUntraced(function* attachCables(queue) {
        const ctx = canvas.getContext("2d")
        const stage = canvas.parentElement

        if (ctx === null || stage === null) {
          return
        }

        const ropes = new Map<CableId, VerletRope>([
          ["orange", createRope("orange")],
          ["cyan", createRope("cyan")],
        ])

        let cssWidth = 680
        let cssHeight = 480
        let dpr = 1
        let jacks: ReadonlyMap<JackId, Point2D> = new Map()
        let { wiring } = initial
        let { selectedOutput } = initial
        let lastClock = initial.clock
        let drag: CableDragState | null = null
        let activePointerId: number | null = null
        let downX = 0
        let downY = 0
        let downJack: JackId | null = null
        let movedEnough = false

        const syncSize = () => {
          const rect = stage.getBoundingClientRect()
          cssWidth = Math.max(240, Math.round(rect.width))
          cssHeight = Math.max(200, Math.round(rect.height))
          dpr = Math.min(2, globalThis.devicePixelRatio || 1)
          const pixelW = Math.round(cssWidth * dpr)
          const pixelH = Math.round(cssHeight * dpr)

          if (canvas.width !== pixelW || canvas.height !== pixelH) {
            canvas.width = pixelW
            canvas.height = pixelH
          }

          jacks = measureJacks(stage)
        }

        const draw = (clock: number) => {
          const dtSec = Math.min(0.033, Math.max(0.008, (clock - lastClock) * 0.001 || 0.016))
          lastClock = clock
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
          renderCableStage(
            ctx,
            ropes,
            {
              wiring,
              jacks,
              drag,
              selectedOutput,
              clock,
              width: cssWidth,
              height: cssHeight,
            },
            dtSec
          )
        }

        syncSize()
        draw(initial.clock)

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const observer = new ResizeObserver(() => {
              syncSize()
              draw(lastClock)
            })

            observer.observe(stage)

            return observer
          }),
          (observer) =>
            Effect.sync(() => {
              observer.disconnect()
            })
        )

        const toStageCoords = (event: PointerEvent): Point2D => {
          const rect = stage.getBoundingClientRect()

          return {
            x: event.clientX - rect.left,
            y: event.clientY - rect.top,
          }
        }

        const startDragForJack = (rawId: JackId, pt: Point2D): CableDragState | null => {
          if (isOutputJack(rawId)) {
            return {
              cableId: cableForOutput(rawId),
              from: rawId,
              pointerX: pt.x,
              pointerY: pt.y,
              hoveredTarget: nearestCompatibleInput(jacks, rawId, pt.x, pt.y),
            }
          }

          const plugged = cableConnectedToInput(wiring, rawId)

          if (plugged === undefined) {
            return null
          }

          const from: OutputJackId = plugged === "orange" ? "code-out" : "cap-thru"

          return {
            cableId: plugged,
            from,
            pointerX: pt.x,
            pointerY: pt.y,
            hoveredTarget: rawId,
          }
        }

        const onPointerDown = (event: PointerEvent) => {
          if (event.button !== 0 || !(event.target instanceof Element)) {
            return
          }

          const jackEl = event.target.closest("[data-jack]")
          const rawId = jackEl instanceof HTMLElement ? jackEl.dataset.jack : undefined

          if (rawId === undefined || !isJackId(rawId)) {
            return
          }

          syncSize()
          const pt = toStageCoords(event)
          downX = pt.x
          downY = pt.y
          downJack = rawId
          movedEnough = false
          activePointerId = event.pointerId
          drag = startDragForJack(rawId, pt)

          if (drag !== null) {
            event.preventDefault()

            try {
              stage.setPointerCapture(event.pointerId)
            } catch {
              activePointerId = event.pointerId
            }
          }
        }

        const onPointerMove = (event: PointerEvent) => {
          if (drag === null || (activePointerId !== null && event.pointerId !== activePointerId)) {
            return
          }

          const pt = toStageCoords(event)

          if (Math.hypot(pt.x - downX, pt.y - downY) > 7) {
            movedEnough = true
          }

          drag = {
            ...drag,
            pointerX: pt.x,
            pointerY: pt.y,
            hoveredTarget: nearestCompatibleInput(jacks, drag.from, pt.x, pt.y),
          }
          draw(lastClock + 16)
        }

        const finishDrag = (event: PointerEvent, cancelled: boolean) => {
          if (activePointerId !== null && event.pointerId !== activePointerId) {
            return
          }

          if (activePointerId !== null) {
            try {
              if (stage.hasPointerCapture(activePointerId)) {
                stage.releasePointerCapture(activePointerId)
              }
            } catch {
              activePointerId = null
            }
          }

          const finishedDrag = drag
          const pressedJack = downJack
          const wasDrag = movedEnough
          drag = null
          activePointerId = null
          downJack = null
          movedEnough = false

          if (cancelled) {
            return
          }

          if (!wasDrag && pressedJack !== null) {
            Queue.offerUnsafe(queue, CableGesture.ClickJack({ jackId: pressedJack }))

            return
          }

          if (finishedDrag === null) {
            return
          }

          const pt = toStageCoords(event)
          const dropTarget = nearestCompatibleInput(jacks, finishedDrag.from, pt.x, pt.y)

          if (dropTarget !== null) {
            const rope = ropes.get(finishedDrag.cableId)

            if (rope !== undefined) {
              impulseRope(rope, 14)
            }

            Queue.offerUnsafe(queue, CableGesture.Connect({ from: finishedDrag.from, to: dropTarget }))

            return
          }

          if (pressedJack !== null && isInputJack(pressedJack)) {
            Queue.offerUnsafe(queue, CableGesture.Disconnect({ cableId: finishedDrag.cableId }))
          }
        }

        const onPointerUp = (event: PointerEvent) => {
          finishDrag(event, false)
        }

        const onPointerCancel = (event: PointerEvent) => {
          finishDrag(event, true)
        }

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            stage.addEventListener("pointerdown", onPointerDown)
            globalThis.addEventListener("pointermove", onPointerMove)
            globalThis.addEventListener("pointerup", onPointerUp)
            globalThis.addEventListener("pointercancel", onPointerCancel)
          }),
          () =>
            Effect.sync(() => {
              stage.removeEventListener("pointerdown", onPointerDown)
              globalThis.removeEventListener("pointermove", onPointerMove)
              globalThis.removeEventListener("pointerup", onPointerUp)
              globalThis.removeEventListener("pointercancel", onPointerCancel)
            })
        )

        yield* Stream.runForEach(changes, (nextArgs) =>
          Effect.sync(() => {
            const wiringChanged = nextArgs.wiring.orange !== wiring.orange || nextArgs.wiring.cyan !== wiring.cyan

            ;({ wiring, selectedOutput } = nextArgs)

            if (wiringChanged) {
              syncSize()
              const orangeRope = ropes.get("orange")
              const cyanRope = ropes.get("cyan")

              if (orangeRope !== undefined) {
                impulseRope(orangeRope, 11)
              }

              if (cyanRope !== undefined) {
                impulseRope(cyanRope, 11)
              }
            }

            draw(nextArgs.clock)
          })
        ).pipe(Effect.forkScoped)
      })
    )
)

export const CableStagePropsSchema = Schema.Struct({
  wiring: PatchWiringSchema,
  selectedOutput: Schema.NullOr(OutputJackIdSchema),
})

const CableStageModelSchema = Schema.Struct({
  clock: Schema.Finite,
  reducedMotion: Schema.Boolean,
})

const CableStageMessage = UiSchema.TaggedEnum({
  Ticked: { delta: Schema.Finite },
  ChangedMotion: { reduce: Schema.Boolean },
  Gesture: { gesture: CableGesture },
})

export const CableStageEvents = UiSchema.TaggedEnum({
  Connected: { from: OutputJackIdSchema, to: InputJackIdSchema },
  Disconnected: { cableId: CableIdSchema },
  ClickedJack: { jackId: JackIdSchema },
})

export const CableStage = Html.component({
  name: "CableStage",
  props: CableStagePropsSchema,
  model: CableStageModelSchema,
  message: CableStageMessage,
  events: CableStageEvents,
  restore: false,
}).make({
  init: () => ({ clock: 0, reducedMotion: false }),
  update: {
    Ticked: ($, { delta }) => $.evolve({ clock: (clock) => clock + Math.min(delta, 40) }),
    ChangedMotion: ($, { reduce }) => $.evolve({ reducedMotion: reduce }),
    Gesture: ($, { gesture }) =>
      Match.value(gesture).pipe(
        Match.tag("Connect", ({ from, to }) => $.emit(CableStageEvents.Connected({ from, to }))),
        Match.tag("Disconnect", ({ cableId }) => $.emit(CableStageEvents.Disconnected({ cableId }))),
        Match.tag("ClickJack", ({ jackId }) => $.emit(CableStageEvents.ClickedJack({ jackId }))),
        Match.exhaustive
      ),
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.onMediaQuery("(prefers-reduced-motion: reduce)", (reduce) =>
      CableStageMessage.ChangedMotion({ reduce })
    ),
    !model.reducedMotion && HtmlSubscription.onAnimationFrame((delta) => CableStageMessage.Ticked({ delta })),
  ],
  view: (h, model) =>
    h.canvas
      .class("cable-canvas")
      .attrs({ id: "cable-canvas", "aria-hidden": "true" })
      .onMount(
        MountCableOverlay({
          wiring: h.props.wiring,
          selectedOutput: h.props.selectedOutput,
          clock: model.clock,
        }).pipe(Mount.map((gesture) => CableStageMessage.Gesture({ gesture })))
      ),
})
