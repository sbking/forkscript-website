import { Context, Effect, Layer, Stream } from "effect"

/**
 * The page's bookmark links: the location hash a seal writes (`#save=...`, which never reaches a server), links built
 * from it, and the clipboard they are copied to. Only this service touches `location`, `history` and `navigator`.
 */
export class Bookmarks extends Context.Service<
  Bookmarks,
  {
    /** The current location hash, `""` when there is none. */
    readonly readHash: Effect.Effect<string>
    /** The hash each time it changes while the page is open, such as a bookmark pasted into the address bar. */
    readonly watchHash: Stream.Stream<string>
    /** The page's full URL with `suffix` (`#save=...` or `?save=...`) in place of its search and hash. */
    readonly hrefOf: (suffix: string) => Effect.Effect<string>
    /** Writes the hash without a history entry. */
    readonly writeHash: (hash: string) => Effect.Effect<void>
    /** Removes the hash without a history entry. */
    readonly clearHash: Effect.Effect<void>
    /** Copies text to the clipboard, reporting whether it worked. */
    readonly copy: (text: string) => Effect.Effect<boolean>
  }
>()("@forkscript-website/forkstory-web/Bookmarks") {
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
        if (location.hash !== "") history.replaceState(history.state, "", `${location.pathname}${location.search}`)
      }),
      copy: (text) =>
        Effect.tryPromise(() => navigator.clipboard.writeText(text)).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false)
        ),
    })
  )

  /** An in-memory page, for tests and the server: the hash changes only when the page writes it. */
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
