import { Mount } from "@effect/ui"
import { Effect, Schema, Stream } from "effect"

const follow = (well: HTMLElement, zoom: number, fit: boolean) => {
  if (well.clientWidth === 0 || well.clientHeight === 0) {
    return
  }

  const diagram = well.querySelector<HTMLElement>(".diagram")

  if (diagram !== null) {
    diagram.style.removeProperty("zoom")

    if (zoom === 1) {
      const scale = Math.min(1, well.clientWidth / diagram.offsetWidth, well.clientHeight / diagram.offsetHeight)

      if (scale < 1 && (fit || scale >= 0.86)) {
        diagram.style.zoom = String(scale)
      }
    }
  }

  const selected = well.querySelector<HTMLElement>('[aria-current="step"]')

  if (selected === null) {
    return
  }

  const pt = selected.getBoundingClientRect()
  const box = well.getBoundingClientRect()
  const pad = diagram === null ? 0 : 12

  if (pt.left < box.left + pad || pt.right > box.right - pad) {
    well.scrollLeft += pt.left - box.left - (box.width - pt.width) / 2
  }

  if (pt.top < box.top + pad || pt.bottom > box.bottom - pad) {
    well.scrollTop += pt.top - box.top - (box.height - pt.height) / 2
  }
}

export const FollowSelection = Mount.makeStream(
  "FollowSelection",
  {
    args: { active: Schema.String, view: Schema.String, total: Schema.Int, zoom: Schema.Finite, fit: Schema.Boolean },
  },
  (well: HTMLElement, initial, changes) =>
    Stream.unwrap(
      Effect.gen(function* trackSelection() {
        let latest = initial

        const reveal = () => {
          follow(well, latest.zoom, latest.fit)
        }

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const observer = new ResizeObserver(reveal)
            observer.observe(well)

            return observer
          }),
          (observer) =>
            Effect.sync(() => {
              observer.disconnect()
            })
        )

        return changes.pipe(
          Stream.mapEffect((next) =>
            Effect.sync(() => {
              latest = next
              reveal()
            })
          ),
          Stream.drain
        )
      })
    )
)
