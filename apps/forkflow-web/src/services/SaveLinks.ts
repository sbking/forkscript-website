import { Context, Effect, Layer, Stream } from "effect"

/**
 * The page's save links: the location hash a `#save=` link carries (which never reaches a server), the page's own
 * address to build links from, and the clipboard they are copied to.
 */
export class SaveLinks extends Context.Service<
  SaveLinks,
  {
    /** The current location hash, `""` when there is none. */
    readonly readHash: Effect.Effect<string>
    /** The location hash each time it changes while the page is open, such as a save link pasted into the address bar. */
    readonly watchHash: Stream.Stream<string>
    /** The page's address without search or hash, such as `https://example.com/forkflow/`. */
    readonly pageUrl: Effect.Effect<string>
    /** Removes the hash without a history entry. */
    readonly clearHash: Effect.Effect<void>
    /** Copies text to the clipboard, reporting whether it worked. */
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
        if (location.hash !== "") history.replaceState(history.state, "", `${location.pathname}${location.search}`)
      }),
      copy: (text) =>
        Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false)
        ),
    })
  )

  /** An in-memory page, for tests and the server: the hash never changes on its own. */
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
