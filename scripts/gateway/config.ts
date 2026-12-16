import { Config, Schema } from "effect"

export const defaultOrigin = "https://forkscript.com"

const hostName = Schema.NonEmptyString.check(
  Schema.makeFilter((host) => {
    if (host.includes(":")) {
      return (/^[a-f\d:.]+$/iu.test(host) && URL.canParse(`http://[${host}]/`)) || "Expected a bare IPv6 address"
    }

    if (/^[\d.]+$/u.test(host)) {
      const parts = host.split(".")

      return (
        (parts.length === 4 && parts.every((part) => /^(?:0|[1-9]\d{0,2})$/u.test(part) && Number(part) <= 255)) ||
        "Expected a dotted IPv4 address"
      )
    }

    return (
      (host.length <= 253 && host.split(".").every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/iu.test(label))) ||
      "Expected a hostname or IP address without a scheme or port"
    )
  })
)

const publicOrigin = Schema.URL.check(
  Schema.makeFilter(
    (url) =>
      ((url.protocol === "http:" || url.protocol === "https:") && url.href === `${url.origin}/`) ||
      "Expected an HTTP(S) origin without credentials, path, query or fragment"
  )
)

const cacheBytes = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 256 * 1024 * 1024 }))

const timeoutMs = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 300_000 }))

export const gatewayConfig = Config.all({
  host: Config.schema(hostName, "HOST").pipe(Config.withDefault("127.0.0.1")),
  port: Config.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 65_535 })), "PORT").pipe(
    Config.withDefault(4748)
  ),
  publicOrigin: Config.schema(publicOrigin, "PUBLIC_ORIGIN").pipe(
    Config.map((url) => url.origin),
    Config.withDefault(defaultOrigin)
  ),
  htmlCacheBytes: Config.schema(cacheBytes, "HTML_CACHE_BYTES").pipe(Config.withDefault(8 * 1024 * 1024)),
  assetCacheBytes: Config.schema(cacheBytes, "ASSET_CACHE_BYTES").pipe(Config.withDefault(32 * 1024 * 1024)),
  requestTimeoutMs: Config.schema(timeoutMs, "REQUEST_TIMEOUT_MS").pipe(Config.withDefault(15_000)),
  drainTimeoutMs: Config.schema(timeoutMs, "DRAIN_TIMEOUT_MS").pipe(Config.withDefault(5000)),
})

export type GatewayConfig = Config.Success<typeof gatewayConfig>
