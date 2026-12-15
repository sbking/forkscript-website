import type { Html } from "@effect/ui/html"

import type { Message } from "../app-message.ts"

export type H = Html.H<Message>

export const laneClass = (lane: number): string => (lane === 0 ? "lane-a" : "lane-b")

export const laneTag = (lane: number): string => (lane === 0 ? "A" : "B")
