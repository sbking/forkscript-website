import type { Html } from "@effect/ui/html"
import { Effect } from "effect"

import type { AtlasMessage } from "../app-message.ts"

export type H = Html.H<AtlasMessage>

export const count = (n: number): string => n.toLocaleString("en-US")

export const formatValue = (n: number): string =>
  Number.isInteger(n) ? count(n) : n.toLocaleString("en-US", { maximumSignificantDigits: 15 })

export const plural = (n: number, one: string, many: string): string => `${count(n)} ${n === 1 ? one : many}`

export const ordinal = (index: number): string => String(index + 1).padStart(2, "0")

export const afterPaint = (node: HTMLElement) =>
  Effect.callback<number>((resume) => {
    const win = node.ownerDocument.defaultView

    if (!win) {
      resume(Effect.succeed(0))

      return Effect.void
    }

    const frame = win.requestAnimationFrame((time) => {
      resume(Effect.succeed(time))
    })

    return Effect.sync(() => {
      win.cancelAnimationFrame(frame)
    })
  })
