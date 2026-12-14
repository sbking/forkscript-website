import { Command } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import type { Steps } from "@effect/ui/testing"
import { Effect, Layer, Option, Schedule, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"

import { defaultConstraints, defaultSeed } from "#domain/sheet"
import type { SheetId } from "#domain/sheet"
import { reportKey, requestKey } from "#domain/solve"
import type { SolveReport, SolveRequest } from "#domain/solve"

import { AppCommandLayers } from "../src/app.ts"
import { InitialSolve } from "../src/queries/initial-solve.ts"
import type { StudioRoute } from "../src/routes.ts"
import { AppRoute } from "../src/routes.ts"
import { SolverClient } from "../src/services/solver-client.ts"
import { generatorCode } from "../src/services/solver-engine.ts"
import { RunSolve, RunSolveArgs } from "../src/sheet-workspace-commands.ts"
import { defaultViewPrefs, SheetWorkspaceNoDeps, workspaceSnapshot } from "../src/sheet-workspace.ts"
import type { SheetWorkspaceProps } from "../src/sheet-workspace.ts"
import { ForkgenWebMcp, ForkgenWebMcpHub } from "../src/webmcp/forkgen-webmcp.ts"

export const TestServices = Layer.mergeAll(...AppCommandLayers, InitialSolve.layer, ForkgenWebMcpHub.layer).pipe(
  Layer.provideMerge(SolverClient.layerInline)
)

export const routeAt = (url: string): StudioRoute => Option.getOrThrow(AppRoute.parse(url))

export const defaultRequest = (sheet: SheetId, seed = defaultSeed): SolveRequest => ({
  sheet,
  seed,
  constraints: defaultConstraints(sheet),
  code: null,
})

export const workspaceProps = (
  sheet: SheetId,
  seed = defaultSeed,
  overrides: Partial<SheetWorkspaceProps> = {}
): SheetWorkspaceProps => ({
  sheet,
  seed,
  tab: "spec",
  initialConstraints: defaultConstraints(sheet),
  draft: generatorCode(sheet),
  code: null,
  initialView: defaultViewPrefs,
  ...overrides,
})

export const webMcpMountAt = (props: SheetWorkspaceProps) =>
  ForkgenWebMcp({
    snapshot: workspaceSnapshot(Story.start(SheetWorkspaceNoDeps, props).model, props, AsyncResult.initial(true)),
  })

export const initialReport = (sheet: SheetId, seed = defaultSeed): Effect.Effect<SolveReport, never, SolverClient> =>
  solveOrDie(defaultRequest(sheet, seed))

const solveOrDie = (request: SolveRequest): Effect.Effect<SolveReport, never, SolverClient> =>
  Effect.gen(function* runSolveOrDie() {
    const solver = yield* SolverClient

    return yield* Effect.orDie(solver.solve(request))
  })

type WorkspaceSteps = Steps.Steps<typeof SheetWorkspaceNoDeps>

const decodeRun = Schema.decodeUnknownSync(RunSolveArgs)

export const pendingSolve = (steps: WorkspaceSteps) => {
  const entry = steps.pending.findLast(
    ({ status, command }) => status === "running" && command.name === Command.nameOf(RunSolve)
  )

  return decodeRun(entry?.command.args)
}

export const settleSolve = (steps: WorkspaceSteps) =>
  Effect.gen(function* resolvePendingSolve() {
    const result = yield* RunSolve.make(pendingSolve(steps)).effect
    steps.resolve(RunSolve, result)
  })

export const eventually = <E>(assertion: Effect.Effect<void, E>) =>
  assertion.pipe(
    Effect.sandbox,
    Effect.retry({ schedule: Schedule.spaced("20 millis"), times: 500 }),
    Effect.matchEffect({ onFailure: Effect.failCause, onSuccess: Effect.succeed })
  )

export const presolved = (reports: readonly SolveReport[]) =>
  Layer.effect(
    SolverClient,
    Effect.gen(function* runPresolved() {
      const inline = yield* SolverClient
      const known = new Map(reports.map((report) => [reportKey(report, null), report] as const))

      return SolverClient.of({
        kind: inline.kind,
        solve: (request) => {
          const report = known.get(requestKey(request))

          return report === undefined ? inline.solve(request) : Effect.succeed(report)
        },
      })
    })
  ).pipe(Layer.provide(SolverClient.layerInline))

export const holdingServices = (hold: (request: SolveRequest) => boolean) =>
  Layer.mergeAll(...AppCommandLayers, InitialSolve.layer, ForkgenWebMcpHub.layer).pipe(
    Layer.provideMerge(
      Layer.effect(
        SolverClient,
        Effect.gen(function* runHoldingServices() {
          const inline = yield* SolverClient

          return SolverClient.of({
            kind: inline.kind,
            solve: (request) => (hold(request) ? Effect.never : inline.solve(request)),
          })
        })
      ).pipe(Layer.provide(SolverClient.layerInline))
    )
  )

export const solveAll = (requests: readonly SolveRequest[]) =>
  Effect.forEach(solveOrDie)(requests).pipe(Effect.provide(SolverClient.layerInline))
