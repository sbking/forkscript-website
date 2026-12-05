/** The services the App tests run with, solved plates to load, and helpers that run a story's pending Commands. */
import { Command } from "@effect/ui"
import { type Steps, Story } from "@effect/ui/testing"
import { Effect, Layer, Option } from "effect"
import { AsyncResult } from "effect/reactivity"

import { defaultConstraints, defaultSeed, type SheetId } from "#domain/Sheet"
import { reportKey, requestKey, type SolveReport, type SolveRequest } from "#domain/Solve"

import { AppCommandLayers } from "../src/App.ts"
import { InitialSolve } from "../src/queries/InitialSolve.ts"
import { AppRoute } from "../src/routes.ts"
import { SolverClient } from "../src/services/SolverClient.ts"
import { generatorCode } from "../src/services/SolverEngine.ts"
import {
  defaultViewPrefs,
  SheetWorkspaceNoDeps,
  type SheetWorkspaceProps,
  workspaceSnapshot,
} from "../src/SheetWorkspace.ts"
import { ForkgenWebMcp, ForkgenWebMcpHub } from "../src/webmcp/forkgen-webmcp.ts"

/** Every Command and the query over the inline solver, as `entry.server.ts` runs them. */
export const TestServices = Layer.mergeAll(...AppCommandLayers, InitialSolve.layer, ForkgenWebMcpHub.layer).pipe(
  Layer.provideMerge(SolverClient.layerInline)
)

export const routeAt = (url: string): AppRoute => Option.getOrThrow(AppRoute.parse(url))

export const defaultRequest = (sheet: SheetId, seed = defaultSeed): SolveRequest => ({
  sheet,
  seed,
  constraints: defaultConstraints(sheet),
  code: null,
})

/** A sheet workspace's props at a seed, as the App passes them before any switch or edit. */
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

/** The WebMCP mount a workspace starts with props, while its opening plate is still loading. */
export const webMcpMountAt = (props: SheetWorkspaceProps) =>
  ForkgenWebMcp({
    snapshot: workspaceSnapshot(Story.start(SheetWorkspaceNoDeps, props).model, props, AsyncResult.initial(true)),
  })

/** A sheet's plate at a seed, as the `initial` query loads it. */
export const initialReport = (sheet: SheetId, seed = defaultSeed): Effect.Effect<SolveReport, never, SolverClient> =>
  solveOrDie(defaultRequest(sheet, seed))

const solveOrDie = (request: SolveRequest): Effect.Effect<SolveReport, never, SolverClient> =>
  Effect.gen(function* () {
    const solver = yield* SolverClient
    return yield* Effect.orDie(solver.solve(request))
  })

/** What the test layer provides: every pending Command's work runs against it. */
type TestContext = Layer.Success<typeof TestServices>

/**
 * Runs the oldest running `definition` Command a story or scene holds with its real implementation, against the
 * inline solver, and returns what its body returned, without resolving it.
 */
export const runPending = <S extends Steps.Steps.Any>(steps: S, definition: Command.Definition.Any) =>
  Effect.gen(function* () {
    const name = Command.nameOf(definition)
    const entry = steps.pending.find((pending) => pending.status === "running" && pending.command.name === name)
    if (entry === undefined) {
      return yield* Effect.die(
        new Error(`No running ${name}; pending: ${steps.pending.map((pending) => pending.command.name).join(", ")}`)
      )
    }
    const { command } = entry
    if (command._tag !== "Effect") return yield* Effect.die(new Error(`${name} is a stream Command`))
    const work: Effect.Effect<unknown, never, TestContext> = command.effect
    return yield* work
  })

/** Runs the oldest running `definition` Command with its real implementation and resolves it with the result. */
export const settle = <S extends Steps.Steps.Any>(steps: S, definition: Command.Definition.Any) =>
  Effect.gen(function* () {
    const result = yield* runPending(steps, definition)
    steps.resolve(definition, result)
    return result
  })

/**
 * The inline solver, answering the requests in `reports` at once. `ssr` ends its server phase once the tree is idle
 * on the test clock, but the ForkScript VM yields between slices on real `setImmediate` turns it doesn't wait for; the
 * real server waits on its wall-clock budget instead.
 */
export const presolved = (reports: ReadonlyArray<SolveReport>) =>
  Layer.effect(
    SolverClient,
    Effect.gen(function* () {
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

/**
 * Every Command and the query over an inline solver that never answers the requests `hold` picks, like a worker still
 * searching: a test can leave a workspace while its solve is in flight.
 */
export const holdingServices = (hold: (request: SolveRequest) => boolean) =>
  Layer.mergeAll(...AppCommandLayers, InitialSolve.layer, ForkgenWebMcpHub.layer).pipe(
    Layer.provideMerge(
      Layer.effect(
        SolverClient,
        Effect.gen(function* () {
          const inline = yield* SolverClient
          return SolverClient.of({
            kind: inline.kind,
            solve: (request) => (hold(request) ? Effect.never : inline.solve(request)),
          })
        })
      ).pipe(Layer.provide(SolverClient.layerInline))
    )
  )

/** Solves `requests` once, up front, with an inline solver of its own. */
export const solveAll = (requests: ReadonlyArray<SolveRequest>) =>
  Effect.forEach(requests, solveOrDie).pipe(Effect.provide(SolverClient.layerInline))
