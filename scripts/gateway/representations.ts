// @effect-diagnostics nodeBuiltinImport:off -- This adapter owns the Node compression codecs and HTTP validators.
import { createHash } from "node:crypto"
import { promisify } from "node:util"
import { brotliCompress, gzip, constants as zlib } from "node:zlib"

import { Data, Effect } from "effect"

import { ByteLru } from "./cache.ts"
import { isCompressible, matchesValidator, negotiateEncoding } from "./policy.ts"
import type { Encoding } from "./policy.ts"

export interface Reply {
  readonly status: number
  readonly headers: Headers
  readonly body: Buffer
}

export const plain = (status: number, text: string): Reply => ({
  status,
  headers: new Headers({ "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" }),
  body: Buffer.from(text),
})

const brotli = promisify(brotliCompress)

const gzipAsync = promisify(gzip)

class EncodingError extends Data.TaggedError("EncodingError")<{
  readonly encoding: Encoding
  readonly cause: unknown
}> {}

const compress = (body: Buffer, encoding: "br" | "gzip") =>
  Effect.tryPromise({
    try: () =>
      encoding === "br" ? brotli(body, { params: { [zlib.BROTLI_PARAM_QUALITY]: 5 } }) : gzipAsync(body, { level: 6 }),
    catch: (cause) => new EncodingError({ encoding, cause }),
  })

const etagFor = (body: Buffer) => `"${createHash("sha256").update(body).digest("base64url").slice(0, 22)}"`

interface Entry {
  readonly identity: Reply
  readonly br?: Buffer
  readonly gzip?: Buffer
}

const size = (entry: Entry) =>
  entry.identity.body.byteLength + (entry.br?.byteLength ?? 0) + (entry.gzip?.byteLength ?? 0)

export const representations = (limit: number) => {
  const cache = new ByteLru<Entry>(limit)
  const validators = new WeakMap<Buffer, string>()

  const serve = Effect.fn("Gateway.serve")(function* serve(request: Request, reply: Reply, key?: string) {
    const headers = new Headers(reply.headers)
    const compressible = isCompressible(headers) && !headers.has("content-encoding")
    const encoding = negotiateEncoding(request.headers.get("accept-encoding"), compressible)

    if (encoding === undefined) {
      return plain(406, "No acceptable content encoding")
    }

    if (
      compressible &&
      !(headers.get("vary") ?? "")
        .split(",")
        .some((name) => ["accept-encoding", "*"].includes(name.trim().toLowerCase()))
    ) {
      headers.append("vary", "Accept-Encoding")
    }

    let { body } = reply

    if (encoding !== "identity") {
      const cached = key === undefined ? undefined : cache.get(key)
      const existing = cached?.identity === reply ? cached[encoding] : undefined
      body = existing ?? (yield* compress(body, encoding))
      headers.set("content-encoding", encoding)

      if (key !== undefined && !existing) {
        const current = cache.get(key)

        if (current?.identity === reply) {
          const updated = { ...current, [encoding]: body }

          if (size(updated) <= limit) {
            cache.set(key, updated, size(updated))
          }
        }
      }
    }

    if (key !== undefined) {
      const etag = validators.get(body) ?? etagFor(body)
      validators.set(body, etag)
      headers.set("etag", etag)

      if (matchesValidator(request.headers.get("if-none-match"), etag)) {
        headers.delete("content-length")

        return { status: 304, headers, body: Buffer.alloc(0) }
      }
    }

    headers.set("content-length", String(body.byteLength))

    return { status: reply.status, body, headers }
  })

  return {
    get: (key: string) => cache.get(key)?.identity,
    store: (key: string, reply: Reply) => {
      cache.set(key, { identity: reply }, reply.body.byteLength)
    },
    serve,
  }
}
