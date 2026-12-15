import { Context, Effect, Layer, Stream } from "effect"

export class SaveLinks extends Context.Service<
  SaveLinks,
  {
    readonly readHash: Effect.Effect<string>

    readonly watchHash: Stream.Stream<string>

    readonly pageUrl: Effect.Effect<string>

    readonly clearHash: Effect.Effect<void>

    readonly copy: (text: string) => Effect.Effect<boolean>
  }
>()("@forkscript-website/forkflow-web/SaveLinks") {
  static readonly layerBrowser: Layer.Layer<SaveLinks> = Layer.succeed(
    SaveLinks,
    SaveLinks.of({
      readHash: Effect.sync(() => (typeof location === "undefined" ? "" : location.hash)),
      watchHash:
        typeof window === "undefined"
          ? Stream.empty
          : Stream.fromEventListener<HashChangeEvent>(window, "hashchange").pipe(Stream.map(() => location.hash)),
      pageUrl: Effect.sync(() => (typeof location === "undefined" ? "" : `${location.origin}${location.pathname}`)),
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

  static readonly layerMemory = (initialHash = ""): Layer.Layer<SaveLinks> =>
    Layer.sync(SaveLinks, () => {
      const state = { hash: initialHash }

      return SaveLinks.of({
        readHash: Effect.sync(() => state.hash),
        watchHash: Stream.empty,
        pageUrl: Effect.succeed("http://localhost/forkflow/"),
        clearHash: Effect.sync(() => {
          state.hash = ""
        }),
        copy: () => Effect.succeed(true),
      })
    })
}
