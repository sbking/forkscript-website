import { Mount, UiSchema, UiStruct } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Effect, Queue, Schema, Stream } from "effect"

import { moveToward } from "#domain/Board"
import { Move } from "#domain/GameState"
import { StagePointer, StageScene } from "#domain/Stage"

import { createBoardRenderer } from "../canvas/Renderer.ts"

/** The longest frame the stage animates: a tab that comes back from the background sends one long frame. */
const maxFrameMs = 50
/** A press that travels further than this, in CSS pixels, is a swipe. */
const swipePx = 28

/**
 * Hosts the board renderer on the canvas for as long as the element lives. Each render's args reach the renderer
 * through `changes`: a new scene cues its animation, and each new clock draws one frame. A resize re-measures the
 * canvas, which clears it, and draws the last frame again at once, so a still board never goes blank. The stream
 * reports the pointer on the board, with the tile under it.
 */
export const DrawBoard = Mount.makeStream(
  "DrawBoard",
  { args: { scene: StageScene, clock: Schema.Finite, hover: Schema.Int } },
  (node: HTMLCanvasElement, _args, changes) =>
    Stream.callback<StagePointer>(
      Effect.fnUntraced(function* (queue) {
        const renderer = createBoardRenderer(node)
        let last: { readonly scene: StageScene; readonly clock: number; readonly hover: number } | undefined
        const draw = (args: { readonly scene: StageScene; readonly clock: number; readonly hover: number }) => {
          last = args
          renderer.render(args.scene, args.hover, args.clock)
        }
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const observer = new ResizeObserver(() => {
              renderer.resize()
              if (last !== undefined) draw(last)
            })
            observer.observe(node)
            return observer
          }),
          (observer) => Effect.sync(() => observer.disconnect())
        )
        const report = (kind: StagePointer["kind"]) => (event: PointerEvent) => {
          if (kind === "down") {
            try {
              node.setPointerCapture(event.pointerId)
            } catch {
              // A synthetic pointer has nothing to capture.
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
          Effect.sync(() => listeners.forEach(([type, listener]) => node.addEventListener(type, listener))),
          () => Effect.sync(() => listeners.forEach(([type, listener]) => node.removeEventListener(type, listener)))
        )
        yield* Stream.runForEach(changes, (args) => Effect.sync(() => draw(args))).pipe(Effect.forkScoped)
      })
    )
)

export const GameStageMessage = UiSchema.TaggedEnum({
  TickedFrame: { delta: Schema.Finite },
  ChangedMotionPreference: { reduce: Schema.Boolean },
  PressedBoard: { tile: Schema.Int, x: Schema.Finite, y: Schema.Finite },
  MovedPointer: { tile: Schema.Int, pointerType: Schema.String },
  ReleasedBoard: { tile: Schema.Int, x: Schema.Finite, y: Schema.Finite },
  LeftBoard: {},
  CancelledPointer: {},
})
export type GameStageMessage = typeof GameStageMessage.Type

/** What the stage asks of its parent: a move (a tap, a click or a swipe), or a tile painted in the editor. */
export const GameStageEvents = UiSchema.TaggedEnum({
  RequestedMove: { move: Move },
  RequestedPaint: { tile: Schema.Int },
})
export type GameStageEvents = typeof GameStageEvents.Type

/**
 * What the stage draws, whether it takes input, and whether it is paused: a paused stage (behind a dialog) holds
 * its last frame instead of animating.
 */
export const GameStageProps = Schema.Struct({
  scene: StageScene,
  interactive: Schema.Boolean,
  paused: Schema.Boolean,
})
export type GameStageProps = typeof GameStageProps.Type

/** The stage's own clock, the hovered tile, a press in progress, and whether the player asked for less motion. */
export const GameStageModel = Schema.Struct({
  clock: Schema.Finite,
  hover: Schema.Int,
  press: Schema.NullOr(Schema.Struct({ x: Schema.Finite, y: Schema.Finite })),
  reducedMotion: Schema.Boolean,
})
export type GameStageModel = typeof GameStageModel.Type

const pointerMessage = (pointer: StagePointer): GameStageMessage => {
  switch (pointer.kind) {
    case "down":
      return GameStageMessage.PressedBoard({ tile: pointer.tile, x: pointer.x, y: pointer.y })
    case "move":
      return GameStageMessage.MovedPointer({ tile: pointer.tile, pointerType: pointer.pointerType })
    case "up":
      return GameStageMessage.ReleasedBoard({ tile: pointer.tile, x: pointer.x, y: pointer.y })
    case "leave":
      return GameStageMessage.LeftBoard()
    case "cancel":
      return GameStageMessage.CancelledPointer()
  }
}

const swipe = (dx: number, dy: number): Move =>
  Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "E" : "W") : dy > 0 ? "S" : "N"

/** Whether a tile lines up with the player, so a click there moves towards it. */
const reachable = (scene: StageScene, tile: number) => {
  const { board } = scene
  return (
    tile >= 0 &&
    scene.status === "playing" &&
    (tile % board.width === board.player % board.width ||
      Math.floor(tile / board.width) === Math.floor(board.player / board.width))
  )
}

/** The scene as drawn: with reduced motion every cue cuts straight to its board. */
const drawnScene = (scene: StageScene, reducedMotion: boolean): StageScene =>
  reducedMotion && scene.cue.kind !== "snap"
    ? UiStruct.evolve(scene, { cue: UiStruct.evolve({ kind: "snap", from: null }) })
    : scene

/**
 * The board: a canvas the renderer draws from the stage's own clock. A tap beside the pawn moves towards it, a tap
 * on the pawn waits, a swipe moves, and in the editor a press or drag paints.
 *
 * The clock runs on animation frames only while the board can move: never in the editor (whose board changes only
 * when painted), while paused behind a dialog, or when the player prefers reduced motion. Otherwise the stage sends
 * nothing until the scene or the pointer changes. Its state is all pointer, clock and media, so history never saves it.
 */
export const GameStage = Html.component({
  name: "GameStage",
  props: GameStageProps,
  model: GameStageModel,
  message: GameStageMessage,
  events: GameStageEvents,
  restore: false,
}).make({
  init: () => ({ clock: 0, hover: -1, press: null, reducedMotion: false }),
  update: {
    TickedFrame: ($, { delta }) => $.evolve({ clock: (clock) => clock + Math.min(delta, maxFrameMs) }),
    ChangedMotionPreference: ($, { reduce }) => $.evolve({ reducedMotion: reduce }),
    PressedBoard: ($, { tile, x, y }) => {
      const pressed = $.evolve({ press: { x, y } })
      return $.props.interactive && $.props.scene.editing && tile >= 0
        ? pressed.emit(GameStageEvents.RequestedPaint({ tile }))
        : pressed
    },
    MovedPointer: ($, { pointerType, tile }) => {
      const { interactive, scene } = $.props
      if (scene.editing) {
        const hovered = $.evolve({ hover: tile })
        return interactive && $.model.press !== null && tile >= 0
          ? hovered.emit(GameStageEvents.RequestedPaint({ tile }))
          : hovered
      }
      return pointerType === "mouse" ? $.evolve({ hover: interactive && reachable(scene, tile) ? tile : -1 }) : $.model
    },
    ReleasedBoard: ($, { tile, x, y }) => {
      const { press } = $.model
      const released = $.evolve({ press: null })
      if (press === null || !$.props.interactive || $.props.scene.editing) return released
      const dx = x - press.x
      const dy = y - press.y
      if (Math.hypot(dx, dy) > swipePx) return released.emit(GameStageEvents.RequestedMove({ move: swipe(dx, dy) }))
      const move = tile >= 0 ? moveToward($.props.scene.board, tile) : undefined
      return move === undefined ? released : released.emit(GameStageEvents.RequestedMove({ move }))
    },
    LeftBoard: ($) => $.evolve({ hover: -1 }),
    CancelledPointer: ($) => $.evolve({ press: null }),
  },
  subscriptions: ({ model, props }) => [
    HtmlSubscription.onMediaQuery("(prefers-reduced-motion: reduce)", (reduce) =>
      GameStageMessage.ChangedMotionPreference({ reduce })
    ),
    !props.paused &&
      !props.scene.editing &&
      !model.reducedMotion &&
      HtmlSubscription.onAnimationFrame((delta) => GameStageMessage.TickedFrame({ delta })),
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
