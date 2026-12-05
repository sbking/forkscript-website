/**
 * The system clipboard, as a platform service: the browser entry provides `layerBrowser`, the server entry and the
 * tests provide `layerMemory`, so the studio never reads `navigator.clipboard` itself.
 */
import { Context, Effect, Layer, Ref, Schema } from "effect"

/** The clipboard refused the text, or the platform has none. */
export class ClipboardError extends Schema.TaggedError<ClipboardError, { readonly brand: unique symbol }>()(
  "ClipboardError",
  {
    message: Schema.String,
  }
) {}

/** What the memory clipboard holds: the text last written. */
export class ClipboardContents extends Context.Service<ClipboardContents, Ref.Ref<string>>()(
  "@forkscript-website/forkcheck-web/ClipboardContents"
) {}

export class Clipboard extends Context.Service<
  Clipboard,
  {
    readonly writeText: (text: string) => Effect.Effect<void, ClipboardError>
  }
>()("@forkscript-website/forkcheck-web/Clipboard") {
  /** `navigator.clipboard`, where the page has one. */
  static readonly layerBrowser: Layer.Layer<Clipboard> = Layer.succeed(
    Clipboard,
    Clipboard.of({
      writeText: Effect.fn("Clipboard.writeText")(function* (text: string) {
        const clipboard = globalThis.navigator?.clipboard
        if (clipboard === undefined) return yield* new ClipboardError({ message: "This page has no clipboard" })
        yield* Effect.tryPromise({
          try: () => clipboard.writeText(text),
          catch: (cause) => new ClipboardError({ message: String(cause) }),
        })
      }),
    })
  )

  /** A clipboard in memory, for the server and the tests. `ClipboardContents` holds what was written. */
  static readonly layerMemory: Layer.Layer<Clipboard | ClipboardContents> = Layer.effect(
    Clipboard,
    Effect.map(ClipboardContents, (contents) => Clipboard.of({ writeText: (text) => Ref.set(contents, text) }))
  ).pipe(Layer.provideMerge(Layer.effect(ClipboardContents, Ref.make(""))))
}
