import { Command, Mount, Router } from "@effect/ui"
import { Effect, Queue, Random, Schema, Stream } from "effect"

import { maxSeed, minSeed, wrapSeed } from "#domain/sheet"
import { SolveRequestSchema } from "#domain/solve"

import { AppRoute } from "./routes.ts"
import type { StudioRoute } from "./routes.ts"
import { SolverClient } from "./services/solver-client.ts"
import type { ReplayKey } from "./sheet-workspace-message.ts"
import { SheetWorkspaceMessage } from "./sheet-workspace-message.ts"

export const RunSolveArgs = Schema.Struct({ request: Schema.Int, solve: SolveRequestSchema })

export class RunSolve extends Command.Service<RunSolve>()("forkgen/RunSolve", {
  args: RunSolveArgs,
  success: SheetWorkspaceMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* setup() {
      const solver = yield* SolverClient

      return ({ request, solve }) =>
        solver.solve(solve).pipe(
          Effect.match({
            onSuccess: (report) => SheetWorkspaceMessage.SucceededRunSolve({ request, report }),
            onFailure: (error) =>
              SheetWorkspaceMessage.FailedRunSolve({
                request,
                failure: { kind: error.kind, message: error.message, line: error.line },
              }),
          })
        )
    })
  )
}

export const DrawSeed = Command.make("forkgen/DrawSeed", { args: { current: Schema.Int } }, ({ current }) =>
  Effect.map(Random.nextIntBetween(minSeed, maxSeed), (drawn) =>
    SheetWorkspaceMessage.CompletedDrawSeed({ seed: wrapSeed(drawn === current ? drawn + 1 : drawn) })
  )
)

export const navigate = (route: StudioRoute) => Router.push(AppRoute, route).pipe(Command.asNoop)

export const replaceRoute = (route: StudioRoute) => Router.replace(AppRoute, route).pipe(Command.asNoop)

export const demosHref = "/"

export const loadDemos = Router.Load.make({ href: demosHref }).pipe(Command.asNoop)

const controlSelector = [
  "input",
  "textarea",
  "select",
  "button",
  "summary",
  "a[href]",
  "[contenteditable]",
  "[role='button']",
  "[role='tablist']",
  "[role='radiogroup']",
  "[role='toolbar']",
  "[role='slider']",
].join(",")

export const ReplayKeys = Mount.makeStream("ReplayKeys", { args: {} }, (node: HTMLElement) =>
  Stream.callback<typeof ReplayKey.Type>(
    Effect.fnUntraced(function* runReplayKeys(queue) {
      const document = node.ownerDocument

      const onKeyDown = (event: KeyboardEvent) => {
        if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) {
          return
        }

        if (event.key === "Escape") {
          Queue.offerUnsafe(queue, "Escape")

          return
        }

        if (
          event.key === "?" &&
          !(event.target instanceof Element && event.target.closest("input, textarea, [contenteditable]"))
        ) {
          event.preventDefault()
          Queue.offerUnsafe(queue, "?")

          return
        }

        const key = event.key === "ArrowLeft" || event.key === "ArrowRight" || event.key === " " ? event.key : null

        if (key === null) {
          return
        }

        const { target } = event

        if (target instanceof Element && target.closest(controlSelector) !== null) {
          return
        }

        event.preventDefault()
        Queue.offerUnsafe(queue, key)
      }

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          document.addEventListener("keydown", onKeyDown)
        }),
        () =>
          Effect.sync(() => {
            document.removeEventListener("keydown", onKeyDown)
          })
      )
    })
  )
)
