import { Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
/**
 * The splitter between the editor and the result pane. Its width snaps to whole 24px columns, so the result pane's
 * left edge, and every control aligned to it, stays on the horizontal Swiss grid at any drag position.
 */
import { Rhythm } from "@forkscript-website/forkscript-runtime"
import { Effect, Number as Num, Queue, Stream } from "effect"

export const SPLIT_MIN_PX = 360
/** Room the result pane keeps to its right. */
export const SPLIT_RESERVE_PX = 432
export const DEFAULT_SPLIT_RATIO = 0.45
/** The editor's width before the workbench is measured: 45% of a 1440px workbench. The stylesheet uses 45%. */
export const DEFAULT_SPLIT_PX = 648
/** At or below this width the panes stack and there is no splitter. */
export const STACKED_MAX_WIDTH = 860

/** The widest the editor can be in a workbench `benchWidth` wide: whole columns, leaving the result pane room. */
export const maxSplit = (benchWidth: number): number => {
  const unit = Rhythm.RHYTHM_COLUMN_UNIT
  return Math.max(SPLIT_MIN_PX, Math.floor((benchWidth - SPLIT_RESERVE_PX) / unit) * unit)
}

/** The editor's width for a raw drag position: a whole number of 24px columns, within its bounds. */
export const snapSplit = (benchWidth: number, raw: number): number => {
  const unit = Rhythm.RHYTHM_COLUMN_UNIT
  return Num.clamp(Math.round(raw / unit) * unit, { minimum: SPLIT_MIN_PX, maximum: maxSplit(benchWidth) })
}

/** The editor's width for a workbench width and the user's ratio, or `null` while it's unmeasured or stacked. */
export const splitPx = (benchWidth: number | null, ratio: number): number | null =>
  benchWidth === null || benchWidth <= STACKED_MAX_WIDTH ? null : snapSplit(benchWidth, benchWidth * ratio)

export type SplitterGesture =
  | { readonly _tag: "Measured"; readonly width: number }
  | { readonly _tag: "Dragged"; readonly x: number; readonly width: number }

/**
 * Reports the workbench's width as it changes, and drags of its `.splitter` as positions within it. A drag still in
 * progress when the workbench unmounts ends with it, so no listener or `is-resizing` cursor outlives the page.
 */
export const TrackSplitter = Mount.makeStream("TrackSplitter", {}, (bench: HTMLElement) =>
  Stream.callback<SplitterGesture>(
    Effect.fnUntraced(function* (queue) {
      const splitter = bench.querySelector<HTMLElement>(":scope > .splitter")
      let endDrag: (() => void) | undefined
      const measure = () => Queue.offerUnsafe(queue, { _tag: "Measured", width: bench.clientWidth })
      const onPointerDown = (event: PointerEvent) => {
        if (splitter === null) return
        event.preventDefault()
        endDrag?.()
        splitter.setPointerCapture(event.pointerId)
        document.body.classList.add("is-resizing")
        const onMove = (moved: PointerEvent) =>
          Queue.offerUnsafe(queue, {
            _tag: "Dragged",
            x: moved.clientX - bench.getBoundingClientRect().left,
            width: bench.clientWidth,
          })
        const onStop = () => {
          endDrag = undefined
          document.body.classList.remove("is-resizing")
          splitter.removeEventListener("pointermove", onMove)
          splitter.removeEventListener("pointerup", onStop)
          splitter.removeEventListener("pointercancel", onStop)
          splitter.removeEventListener("lostpointercapture", onStop)
        }
        endDrag = onStop
        splitter.addEventListener("pointermove", onMove)
        splitter.addEventListener("pointerup", onStop)
        splitter.addEventListener("pointercancel", onStop)
        splitter.addEventListener("lostpointercapture", onStop)
      }
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const observer = new ResizeObserver(measure)
          observer.observe(bench)
          splitter?.addEventListener("pointerdown", onPointerDown)
          measure()
          return observer
        }),
        (observer) =>
          Effect.sync(() => {
            endDrag?.()
            observer.disconnect()
            splitter?.removeEventListener("pointerdown", onPointerDown)
          })
      )
    })
  )
)

export interface ResizeSplitterOptions<M> {
  /** The editor's width in pixels, and the range it can take. */
  readonly value: number
  readonly min: number
  readonly max: number
  /** Nudges the split by a signed number of columns, from the arrow keys. */
  readonly onNudge: (columns: number) => M
}

export const ResizeSplitter = <M>(h: Html.H<M>, options: ResizeSplitterOptions<M>) =>
  h.div
    .class("splitter")
    .attrs({
      id: "splitter",
      role: "separator",
      "aria-orientation": "vertical",
      "aria-label": "Resize panes",
      "aria-valuenow": String(options.value),
      "aria-valuemin": String(options.min),
      "aria-valuemax": String(options.max),
      "aria-valuetext": `Editor ${options.value}px wide`,
      tabindex: "0",
    })
    .on(
      "keydown",
      ({ key }) => (key === "ArrowLeft" ? options.onNudge(-1) : key === "ArrowRight" ? options.onNudge(1) : undefined),
      { preventDefault: true }
    )
