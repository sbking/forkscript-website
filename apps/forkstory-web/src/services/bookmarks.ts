import { Context, Effect, Layer, Stream } from "effect"

export class Bookmarks extends Context.Service<
  Bookmarks,
  {
    readonly readHash: Effect.Effect<string>
    readonly watchHash: Stream.Stream<string>
    readonly hrefOf: (suffix: string) => Effect.Effect<string>
    readonly writeHash: (hash: string) => Effect.Effect<void>
    readonly clearHash: Effect.Effect<void>
    readonly copy: (text: string) => Effect.Effect<boolean>
  }
>()("@forkscript-website/forkstory-web/bookmarks") {
  static readonly layerBrowser: Layer.Layer<Bookmarks> = Layer.succeed(
    Bookmarks,
    Bookmarks.of({
      readHash: Effect.sync(() => (typeof location === "undefined" ? "" : location.hash)),
      watchHash:
        typeof window === "undefined"
          ? Stream.empty
          : Stream.fromEventListener<HashChangeEvent>(window, "hashchange").pipe(Stream.map(() => location.hash)),
      hrefOf: (suffix) =>
        Effect.sync(() =>
          typeof location === "undefined" ? suffix : `${location.origin}${location.pathname}${suffix}`
        ),
      writeHash: (hash) =>
        Effect.sync(() => {
          history.replaceState(history.state, "", `${location.pathname}${location.search}${hash}`)
        }),
      clearHash: Effect.sync(() => {
        if (location.hash !== "") {
          history.replaceState(history.state, "", `${location.pathname}${location.search}`)
        }
      }),
      copy: (text) =>
        Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false)
        ),
    })
  )

  static readonly layerMemory = (initialHash = ""): Layer.Layer<Bookmarks> =>
    Layer.sync(Bookmarks, () => {
      const page = { hash: initialHash }

      return Bookmarks.of({
        readHash: Effect.sync(() => page.hash),
        watchHash: Stream.empty,
        hrefOf: (suffix) => Effect.succeed(`http://localhost/forkstory/${suffix}`),
        writeHash: (hash) =>
          Effect.sync(() => {
            page.hash = hash
          }),
        clearHash: Effect.sync(() => {
          page.hash = ""
        }),
        copy: () => Effect.succeed(true),
      })
    })
}
