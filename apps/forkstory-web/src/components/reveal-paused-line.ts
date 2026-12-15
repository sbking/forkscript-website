import type { Component } from "@effect/ui"
import { Mount } from "@effect/ui"
import { Effect } from "effect"

const scrollPausedLineIntoView = (listing: HTMLElement, line: HTMLElement, maxScroll: number) => {
  const lineTop = line.getBoundingClientRect().top - listing.getBoundingClientRect().top + listing.scrollTop
  const target = lineTop - Math.round((listing.clientHeight - line.offsetHeight) * 0.35)

  listing.scrollTop = Math.max(0, Math.min(maxScroll, Math.round(target / 19) * 19))
}

export const RevealPausedLine = Mount.make("RevealPausedLine", {}, (listing: HTMLElement) =>
  Effect.callback<typeof Component.noop>(() => {
    let lastFocus: string | null = null
    let lastScrollable = false

    const reveal = (force: boolean) => {
      const maxScroll = listing.scrollHeight - listing.clientHeight
      const scrollable = maxScroll > 1

      if (!scrollable) {
        lastScrollable = false

        return
      }

      const line = listing.querySelector<HTMLElement>(
        ".src-line.is-ask, .src-line.is-return, .hl-line.is-error, .hl-line.is-bug"
      )

      if (line === null) {
        return
      }

      const key = `${listing.dataset.focus ?? ""}:${line.dataset.line ?? ""}:${line.className}`

      if (!force && lastScrollable && key === lastFocus) {
        return
      }

      lastFocus = key
      lastScrollable = true
      scrollPausedLineIntoView(listing, line, maxScroll)
    }

    const onUpdate = () => {
      reveal(false)
    }

    const raf = globalThis.requestAnimationFrame

    const frame =
      raf === undefined
        ? 0
        : raf(() => {
            reveal(true)
          })

    if (raf === undefined) {
      reveal(true)
    }

    const observer = globalThis.MutationObserver === undefined ? null : new globalThis.MutationObserver(onUpdate)

    observer?.observe(listing, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["class", "data-focus"],
    })

    const resized = globalThis.ResizeObserver === undefined ? null : new globalThis.ResizeObserver(onUpdate)

    resized?.observe(listing)

    return Effect.sync(() => {
      if (frame !== 0 && globalThis.cancelAnimationFrame !== undefined) {
        globalThis.cancelAnimationFrame(frame)
      }

      observer?.disconnect()
      resized?.disconnect()
    })
  })
)
