import { Effect, Layer, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"

import { ApiError, ReplySchema, CapabilityEvent } from "../alchemy/protocol.ts"
import type { RequestData } from "../alchemy/protocol.ts"
import { WorkbenchApi } from "../alchemy/workbench-api.ts"

const base = "/alchemy/api"

const Health = Schema.Struct({ ok: Schema.Boolean, backend: Schema.Literal("cloudflare-do-r2") })

const Invoices = Schema.Struct({ objects: Schema.Array(Schema.Struct({ key: Schema.String })) })

const Failure = Schema.Struct({
  trace: Schema.optionalKey(Schema.Array(CapabilityEvent)),
  error: Schema.optionalKey(Schema.String),
  message: Schema.optionalKey(Schema.String),
})

const service = Effect.gen(function* browserService() {
  const http = yield* HttpClient.HttpClient
  const session = crypto.getRandomValues(new Uint32Array(4)).join("-")

  const send = Effect.fn("WorkbenchApi.send")(function* send(path: string, body?: Schema.Json) {
    const req =
      body === undefined
        ? HttpClientRequest.get(path)
        : HttpClientRequest.post(path).pipe(HttpClientRequest.bodyText(JSON.stringify(body), "application/json"))

    const response = yield* http.execute(HttpClientRequest.setHeader(req, "x-alchemy-session", session)).pipe(
      Effect.timeout("15 seconds"),
      Effect.mapError(
        (cause) => new ApiError({ cause, message: "Worker unavailable. Check the connection and try again." })
      )
    )

    const json = yield* response.json.pipe(
      Effect.mapError((cause) => new ApiError({ cause, message: `Expected Worker JSON · HTTP ${response.status}` }))
    )

    if (response.status < 200 || response.status >= 300) {
      const failure = yield* Schema.decodeUnknownEffect(Failure)(json).pipe(
        Effect.orElseSucceed(() => ({ message: "Request rejected", error: "", trace: [] }))
      )

      return yield* new ApiError({
        trace: failure.trace ?? [],
        message: `HTTP ${response.status} · ${failure.message ?? failure.error ?? "Request rejected"}`,
      })
    }

    return json
  })

  const decode =
    <A>(schema: Schema.Decoder<A>) =>
    (path: string, body?: Schema.Json) =>
      send(path, body).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(schema)),
        Effect.catchTag("SchemaError", () => Effect.fail(new ApiError({ message: "Unexpected Worker response" })))
      )

  const receive = decode(ReplySchema)
  const tree = (root: string) => receive(`${base}/roots/${encodeURIComponent(root)}/tree`)

  const request = Effect.fn("WorkbenchApi.request")(function* request({ action, id, root, body }: RequestData) {
    if (action === "tree") {
      return yield* tree(root)
    }

    if (action === "webhook") {
      const url = URL.parse(id, location.origin)

      if (url === null || url.origin !== location.origin || !url.pathname.startsWith(`${base}/webhooks/`)) {
        return yield* new ApiError({ message: "Invalid Worker webhook address" })
      }

      yield* send(url.href, body)

      return yield* tree(root)
    }

    const path = action === "run" ? "run" : `checkpoints/${encodeURIComponent(id)}/${action}`

    return yield* receive(`${base}/${path}`, body)
  })

  return WorkbenchApi.of({
    health: decode(Health)(`${base}/health`).pipe(Effect.map(({ ok }) => ok)),
    invoices: decode(Invoices)(`${base}/invoices`).pipe(Effect.map(({ objects }) => objects.map(({ key }) => key))),
    request,
  })
})

export const layerBrowser = Layer.effect(WorkbenchApi, service).pipe(Layer.provide(FetchHttpClient.layer))
