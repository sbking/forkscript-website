import { Data, Effect, Predicate, Schema } from "effect"

import type { Route } from "./routes.ts"
import { apps } from "./routes.ts"

export type LoadApp = (route: Route) => Promise<{ readonly handler?: unknown; readonly dispose?: unknown }>

type Handler = (request: Request) => Promise<Response>

type Dispose = () => Promise<void>

const dispose = Schema.declare((value): value is Dispose => Predicate.isFunction(value))

const isDisposable = Schema.is(Schema.Struct({ dispose }))

const decode = Schema.decodeUnknownEffect(
  Schema.Struct({
    handler: Schema.declare((value): value is Handler => Predicate.isFunction(value)),
    dispose,
  })
)

class MountError extends Data.TaggedError("MountError")<{
  readonly app: string
  readonly cause: unknown
}> {}

const loadBuild: LoadApp = ({ name }) =>
  import(new URL(`../../apps/${name}/dist/server/index.js`, import.meta.url).href)

export const acquireMounts = (load: LoadApp = loadBuild) =>
  Effect.forEach(
    apps,
    (route) =>
      Effect.gen(function* mount() {
        const failure = (cause: unknown) => new MountError({ app: route.name, cause })

        const module = yield* Effect.acquireRelease(
          Effect.tryPromise({ try: () => load(route), catch: failure }),
          (build) =>
            isDisposable(build)
              ? Effect.tryPromise({ try: () => build.dispose(), catch: failure }).pipe(
                  Effect.catch((error) => Effect.logError("SSR disposal failed", error))
                )
              : Effect.void
        )

        const { handler } = yield* decode(module).pipe(Effect.mapError(failure))

        return [route.name, handler] as const
      }),
    { concurrency: 1 }
  ).pipe(Effect.map((entries) => new Map(entries)))

export type Mounts = ReadonlyMap<string, Handler>
