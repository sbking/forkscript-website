import { Context, Effect, Layer, Ref } from "effect"

import { ClipboardError } from "./clipboard-error.ts"

export class Clipboard extends Context.Service<
  Clipboard,
  {
    readonly writeText: (text: string) => Effect.Effect<void, ClipboardError>
  }
>()("@forkscript-website/forkcheck-web/Clipboard") {
  static readonly layerBrowser: Layer.Layer<Clipboard> = Layer.succeed(
    Clipboard,
    Clipboard.of({
      writeText: Effect.fn("Clipboard.writeText")(function* writeText(text: string) {
        const clipboard = globalThis.navigator?.clipboard

        if (clipboard === undefined) {
          return yield* new ClipboardError({ message: "This page has no clipboard" })
        }

        return yield* Effect.tryPromise({
          try: () => clipboard.writeText(text),
          catch: (cause) => new ClipboardError({ message: String(cause) }),
        })
      }),
    })
  )

  static readonly layerMemory = Layer.effect(
    Clipboard,
    Effect.gen(function* memoryClipboard() {
      const contents = yield* Ref.make("")

      return Clipboard.of({ writeText: (text) => Ref.set(contents, text) })
    })
  )
}
