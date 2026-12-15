import { Context, Effect, Layer, Stream } from "effect"

export class SaveLinks extends Context.Service<
  SaveLinks,
  {
    readonly readHash: Effect.Effect<string>

    readonly watchHash: Stream.Stream<string>

    readonly hrefOf: (hash: string) => Effect.Effect<string>

    readonly writeHash: (hash: string) => Effect.Effect<string>

    readonly clearHash: Effect.Effect<void>

    readonly copy: (text: string) => Effect.Effect<boolean>
  }
>()("@forkscript-website/forkgame-web/SaveLinks") {
  static readonly layerBrowser: Layer.Layer<SaveLinks> = Layer.succeed(
    SaveLinks,
    SaveLinks.of({
      readHash: Effect.sync(() => (typeof location === "undefined" ? "" : location.hash)),
      watchHash:
        typeof window === "undefined"
          ? Stream.empty
          : Stream.fromEventListener<HashChangeEvent>(window, "hashchange").pipe(Stream.map(() => location.hash)),
      hrefOf: (hash) =>
        Effect.sync(() =>
          typeof location === "undefined" ? hash : `${location.origin}${location.pathname}${location.search}${hash}`
        ),
      writeHash: (hash) =>
        Effect.sync(() => {
          history.replaceState(history.state, "", `${location.pathname}${location.search}${hash}`)

          return location.href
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

  static readonly layerMemory = (initialHash = ""): Layer.Layer<SaveLinks> =>
    Layer.sync(SaveLinks, () => {
      let hash = initialHash

      return SaveLinks.of({
        readHash: Effect.sync(() => hash),
        watchHash: Stream.empty,
        hrefOf: (next) => Effect.succeed(`http://localhost/forkgame/${next}`),
        writeHash: (next) =>
          Effect.sync(() => {
            hash = next

            return `http://localhost/forkgame/${next}`
          }),
        clearHash: Effect.sync(() => {
          hash = ""
        }),
        copy: () => Effect.succeed(true),
      })
    })
}
