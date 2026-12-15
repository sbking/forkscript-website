import { Effect, Option } from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"

import { audioUrl, BankVersion, BankLoadOrder } from "#services/sound-engine"
import type { SampleStore } from "#services/sound-engine"

const loadSample = Effect.fn("SoundEngine.loadSample")(function* loadSample(ctx: AudioContext, url: string) {
  const client = yield* HttpClient.HttpClient
  const response = yield* client.get(url)

  if (response.status < 200 || response.status >= 300) {
    return Option.none<AudioBuffer>()
  }

  const data = yield* response.arrayBuffer

  return yield* Effect.option(Effect.tryPromise(() => ctx.decodeAudioData(data)))
})

const loadBank = Effect.fn("SoundEngine.loadBank")(function* loadBank(
  ctx: AudioContext,
  base: string,
  store: SampleStore
) {
  yield* Effect.forEach(
    BankLoadOrder,
    (sample) =>
      loadSample(ctx, `${audioUrl(base, sample)}?v=${BankVersion}`).pipe(
        Effect.option,
        Effect.map(Option.flatten),
        Effect.tap((decoded) =>
          Effect.sync(() => {
            if (Option.isSome(decoded)) {
              store(sample, decoded.value)
            }
          })
        )
      ),
    { concurrency: 4, discard: true }
  )
})

export const loadAudioBank = (ctx: AudioContext, store: SampleStore) =>
  loadBank(ctx, import.meta.env.BASE_URL, store).pipe(Effect.provide(FetchHttpClient.layer))
