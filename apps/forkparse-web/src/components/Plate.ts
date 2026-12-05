/**
 * The atlas's shared drawing vocabulary: the view type, number formats, and the ruled readouts.
 */
import type { Html } from "@effect/ui/html"

import type { AppMessage } from "../AppMessage.ts"

export type H = Html.H<AppMessage>

export const count = (n: number): string => n.toLocaleString("en-US")

/**
 * A computed value as the page prints it: an integer with thousands separators (`10,000`), anything else at full
 * readable precision (`0.0002`, never rounded to `0`), with float noise past 15 significant digits dropped.
 */
export const formatValue = (n: number): string =>
  Number.isInteger(n) ? count(n) : n.toLocaleString("en-US", { maximumSignificantDigits: 15 })

/** `1 parse`, `5 parses`. */
export const plural = (n: number, one: string, many: string): string => `${count(n)} ${n === 1 ? one : many}`

/** The ordinal label of a reading, `01`. */
export const ordinal = (index: number): string => String(index + 1).padStart(2, "0")
