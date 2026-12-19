import { defaultOrigin } from "./config.ts"

export type Encoding = "identity" | "br" | "gzip"

const quality = (parameters: readonly string[]) => {
  const param = parameters.find((item) => /^\s*q\s*=/iu.test(item))

  if (param === undefined) {
    return 1
  }

  const match = /^\s*q\s*=\s*(?<weight>0(?:\.\d{0,3})?|1(?:\.0{0,3})?)\s*$/iu.exec(param)

  return match ? Number(match.groups?.weight) : 0
}

export const negotiateEncoding = (header: string | null, compressible = true): Encoding | undefined => {
  const weights = new Map<string, number>()

  for (const part of header?.split(",") ?? []) {
    const [token = "", ...parameters] = part.split(";")
    const coding = token.trim().toLowerCase()
    weights.set(coding, Math.max(weights.get(coding) ?? 0, quality(parameters)))
  }

  const wildcard = weights.get("*")
  let best: Encoding | undefined
  let score = 0

  if (compressible) {
    for (const coding of ["br", "gzip"] as const) {
      const weight = weights.get(coding) ?? wildcard ?? 0

      if (weight > score) {
        best = coding
        score = weight
      }
    }
  }

  const identity = weights.get("identity")

  if (identity !== undefined) {
    return identity > score ? "identity" : best
  }

  return best ?? (wildcard === 0 ? undefined : "identity")
}

export const matchesValidator = (header: string | null, etag: string) =>
  header?.split(",").some((part) => {
    const tag = part.trim()

    return tag === "*" || tag === etag || tag === `W/${etag}`
  }) ?? false

export const rewriteHead = (html: string, origin: string) => {
  const end = html.indexOf("</head>")

  if (end === -1) {
    return html
  }

  let head = html.slice(0, end)

  if (head.includes("<title data-eui>")) {
    head = head.replace(/<title>[^<]*<\/title>\n?/u, "")
  }

  return head.replaceAll(defaultOrigin, origin) + html.slice(end)
}

export const publicHtml = "public, max-age=60, s-maxage=3600, stale-while-revalidate=86400"

export const isPublicRoot = (request: Request, url: URL, base: string) =>
  (request.method === "GET" || request.method === "HEAD") &&
  url.pathname === base &&
  url.search === "" &&
  !request.headers.has("authorization") &&
  !request.headers.has("cookie")

export const isPublicResponse = (response: Response) => {
  const { headers, status } = response
  const vary = headers.get("vary")
  const cache = headers.get("cache-control")

  return (
    status === 200 &&
    isHtml(headers) &&
    !headers.has("set-cookie") &&
    !headers.has("content-encoding") &&
    (vary === null || vary.trim().toLowerCase() === "accept-encoding") &&
    (cache === null || cache === publicHtml)
  )
}

export const isHtml = (headers: Headers) => /^text\/html(?:;|$)/iu.test(headers.get("content-type") ?? "")

export const isCompressible = (headers: Headers) =>
  /^(?:text\/(?:html|plain|markdown|css)|application\/(?:javascript|json|manifest\+json)|image\/svg\+xml)(?:;|$)/iu.test(
    headers.get("content-type") ?? ""
  )

export const isAsset = (relative: string) =>
  /^(?:assets|audio|fonts|og)\//u.test(relative) ||
  ["favicon.ico", "apple-touch-icon.png", "robots.txt", "site.webmanifest"].includes(relative)

export const assetCacheControl = (relative: string) =>
  /^assets\/(?:.*\/)?[^/]+-[a-z\d_-]{8,}\.[a-z\d]+$/iu.test(relative)
    ? "public, max-age=31536000, immutable"
    : "public, max-age=86400"
