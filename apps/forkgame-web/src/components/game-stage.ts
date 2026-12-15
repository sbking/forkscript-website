import { Mount, UiSchema, UiStruct } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Effect, Queue, Schema, Stream } from "effect"

import { createBoardRenderer } from "#canvas/board-renderer"
import { moveToward } from "#domain/board"
import { MoveSchema } from "#domain/game-state"
import type { Move } from "#domain/game-state"
import { StageSceneSchema } from "#domain/stage"
import type { StagePointer, StageScene } from "#domain/stage"

const maxFrameMs = 50

const swipePx = 28

export const DrawBoard = Mount.makeStream(
  "DrawBoard",
  { args: { scene: StageSceneSchema, clock: Schema.Finite, hover: Schema.Int } },
  (node: HTMLCanvasElement, _args, changes) =>
    Stream.callback<StagePointer>(
      Effect.fnUntraced(function* runDrawBoard(queue) {
        const context = node.getContext("2d")

        if (context === null) {
          return
        }

        const renderer = createBoardRenderer(context)
        let last: { readonly scene: StageScene; readonly clock: number; readonly hover: number } | undefined

        const draw = (args: { readonly scene: StageScene; readonly clock: number; readonly hover: number }) => {
          last = args
          renderer.render(args.scene, args.hover, args.clock)
        }

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const observer = new ResizeObserver(() => {
              renderer.resize()

              if (last !== undefined) {
                draw(last)
              }
            })

            observer.observe(node)

            return observer
          }),
          (observer) =>
            Effect.sync(() => {
              observer.disconnect()
            })
        )

        const report = (kind: StagePointer["kind"]) => (event: PointerEvent) => {
          if (kind === "down") {
            try {
              node.setPointerCapture(event.pointerId)
            } catch (error) {
              if (!(error instanceof DOMException) || error.name !== "NotFoundError") {
                throw error
              }
            }

            event.preventDefault()
          }

          Queue.offerUnsafe(queue, {
            kind,
            tile: renderer.tileAt(event.clientX, event.clientY)?.tile ?? -1,
            x: event.clientX,
            y: event.clientY,
            pointerType: event.pointerType,
          })
        }

        const listeners = [
          ["pointerdown", report("down")],
          ["pointermove", report("move")],
          ["pointerup", report("up")],
          ["pointerleave", report("leave")],
          ["pointercancel", report("cancel")],
        ] as const

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            for (const [type, listener] of listeners) {
              node.addEventListener(type, listener)
            }
          }),
          () =>
            Effect.sync(() => {
              for (const [type, listener] of listeners) {
                node.removeEventListener(type, listener)
              }
            })
        )
        yield* Stream.runForEach(changes, (args) =>
          Effect.sync(() => {
            draw(args)
          })
        ).pipe(Effect.forkScoped)
      })
    )
)

export const GameStageMessageSchema = UiSchema.TaggedEnum({
  TickedFrame: { delta: Schema.Finite },
  ChangedMotionPreference: { reduce: Schema.Boolean },
  PressedBoard: { tile: Schema.Int, x: Schema.Finite, y: Schema.Finite },
  MovedPointer: { tile: Schema.Int, pointerType: Schema.String },
  ReleasedBoard: { tile: Schema.Int, x: Schema.Finite, y: Schema.Finite },
  LeftBoard: {},
  CancelledPointer: {},
})

export type GameStageMessage = typeof GameStageMessageSchema.Type

export const GameStageEventsSchema = UiSchema.TaggedEnum({
  RequestedMove: { move: MoveSchema },
  RequestedPaint: { tile: Schema.Int },
})

export type GameStageEvents = typeof GameStageEventsSchema.Type

export const GameStagePropsSchema = Schema.Struct({
  scene: StageSceneSchema,
  interactive: Schema.Boolean,
  paused: Schema.Boolean,
})

export type GameStageProps = typeof GameStagePropsSchema.Type

export const GameStageModelSchema = Schema.Struct({
  clock: Schema.Finite,
  hover: Schema.Int,
  press: Schema.NullOr(Schema.Struct({ x: Schema.Finite, y: Schema.Finite })),
  reducedMotion: Schema.Boolean,
})

export type GameStageModel = typeof GameStageModelSchema.Type

const pointerMessage = (pointer: StagePointer): GameStageMessage => {
  const { kind, tile, pointerType, x, y } = pointer

  if (kind === "down") {
    return GameStageMessageSchema.PressedBoard({ tile, x, y })
  }

  if (kind === "move") {
    return GameStageMessageSchema.MovedPointer({ tile, pointerType })
  }

  if (kind === "up") {
    return GameStageMessageSchema.ReleasedBoard({ tile, x, y })
  }

  return kind === "leave" ? GameStageMessageSchema.LeftBoard() : GameStageMessageSchema.CancelledPointer()
}

const swipe = (dx: number, dy: number): Move => {
  if (Math.abs(dx) > Math.abs(dy)) {
    return dx > 0 ? "E" : "W"
  }

  return dy > 0 ? "S" : "N"
}

const reachable = (scene: StageScene, tile: number) => {
  const { board } = scene

  return (
    tile >= 0 &&
    scene.status === "playing" &&
    (tile % board.width === board.player % board.width ||
      Math.floor(tile / board.width) === Math.floor(board.player / board.width))
  )
}

const drawnScene = (scene: StageScene, reducedMotion: boolean): StageScene =>
  reducedMotion && scene.cue.kind !== "snap"
    ? UiStruct.evolve(scene, { cue: UiStruct.evolve({ kind: "snap", from: null }) })
    : scene

export const GameStage = Html.component({
  name: "GameStage",
  props: GameStagePropsSchema,
  model: GameStageModelSchema,
  message: GameStageMessageSchema,
  events: GameStageEventsSchema,
  restore: false,
}).make({
  init: () => ({ clock: 0, hover: -1, press: null, reducedMotion: false }),
  update: {
    TickedFrame: ($, { delta }) => $.evolve({ clock: (clock) => clock + Math.min(delta, maxFrameMs) }),
    ChangedMotionPreference: ($, { reduce }) => $.evolve({ reducedMotion: reduce }),
    PressedBoard: ($, { tile, x, y }) => {
      const pressed = $.evolve({ press: { x, y } })

      return $.props.interactive && $.props.scene.editing && tile >= 0
        ? pressed.emit(GameStageEventsSchema.RequestedPaint({ tile }))
        : pressed
    },
    MovedPointer: ($, { pointerType, tile }) => {
      const { interactive, scene } = $.props

      if (scene.editing) {
        const hovered = $.evolve({ hover: tile })

        return interactive && $.model.press !== null && tile >= 0
          ? hovered.emit(GameStageEventsSchema.RequestedPaint({ tile }))
          : hovered
      }

      return pointerType === "mouse" ? $.evolve({ hover: interactive && reachable(scene, tile) ? tile : -1 }) : $.model
    },
    ReleasedBoard: ($, { tile, x, y }) => {
      const { press } = $.model
      const released = $.evolve({ press: null })

      if (press === null || !$.props.interactive || $.props.scene.editing) {
        return released
      }

      const dx = x - press.x
      const dy = y - press.y

      if (Math.hypot(dx, dy) > swipePx) {
        return released.emit(GameStageEventsSchema.RequestedMove({ move: swipe(dx, dy) }))
      }

      const move = tile >= 0 ? moveToward($.props.scene.board, tile) : undefined

      return move === undefined ? released : released.emit(GameStageEventsSchema.RequestedMove({ move }))
    },
    LeftBoard: ($) => $.evolve({ hover: -1 }),
    CancelledPointer: ($) => $.evolve({ press: null }),
  },
  subscriptions: ({ model, props }) => [
    HtmlSubscription.onMediaQuery("(prefers-reduced-motion: reduce)", (reduce) =>
      GameStageMessageSchema.ChangedMotionPreference({ reduce })
    ),
    !props.paused &&
      !props.scene.editing &&
      !model.reducedMotion &&
      HtmlSubscription.onAnimationFrame((delta) => GameStageMessageSchema.TickedFrame({ delta })),
  ],
  view: (h, model) =>
    h.canvas
      .class("board-canvas", h.props.scene.editing && "editing")
      .attrs({ "aria-label": "Game board", role: "img" })
      .onMount(
        DrawBoard({
          scene: drawnScene(h.props.scene, model.reducedMotion),
          clock: model.clock,
          hover: model.hover,
        }).pipe(Mount.map(pointerMessage))
      )
      .children(
        `${h.props.scene.level.name}: turn ${h.props.scene.board.turn} of ${h.props.scene.level.maxTurns}, ${
          h.props.scene.status === "playing" ? "playing" : h.props.scene.status
        }`
      ),
})
