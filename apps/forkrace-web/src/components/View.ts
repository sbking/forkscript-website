/**
 * The console's shared view vocabulary: the builder type every view function takes, and the lane colours the PR
 * desk, the packet bus and the monitors agree on.
 */
import type { Html } from "@effect/ui/html"

import type { AppMessage } from "../AppMessage.ts"

export type H = Html.H<AppMessage>

/** `lane-a` or `lane-b`: the class that colours a lane's packets, tags and active line. */
export const laneClass = (lane: number): string => (lane === 0 ? "lane-a" : "lane-b")

/** `A` or `B`: a lane's short tag. */
export const laneTag = (lane: number): string => (lane === 0 ? "A" : "B")
