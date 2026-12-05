import { Context, Effect, Layer, Stream } from "effect"

/**
 * The page's save link: the location hash a seal writes (`#save=...`, which never reaches a server), and the
 * clipboard it is copied to.
 */
export class SaveLinks extends Context.Service<
  SaveLinks,
  {
    /** The current location hash, `""` when there is none. */
    readonly readHash: Effect.Effect<string>
    /**
     * The location hash each time it changes while the page is open, such as a save link pasted into the address bar.
     * The page's own writes (`writeHash`, `clearHash`) replace history state and never appear here.
     */
    readonly watchHash: Stream.Stream<string>
    /** The page's full URL with `hash` as its hash: what `writeHash(hash)` returns, without writing anything. */
    readonly hrefOf: (hash: string) => Effect.Effect<string>
    /** Writes the hash without a history entry and returns the page's full URL. */
    readonly writeHash: (hash: string) => Effect.Effect<string>
    /** Removes the hash without a history entry. */
    readonly clearHash: Effect.Effect<void>
    /** Copies text to the clipboard, reporting whether it worked. */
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
