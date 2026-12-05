import { createHash } from "node:crypto"
import { readFile, stat } from "node:fs/promises"
import { createServer } from "node:http"
import path from "node:path"
import { Readable } from "node:stream"
import { fileURLToPath, pathToFileURL } from "node:url"
import { promisify } from "node:util"
import { brotliCompress, gzip, constants as zlibConstants } from "node:zlib"

import { Predicate, Schema } from "effect"

/** @typedef {import("node:http").IncomingMessage} IncomingRequest */
/** @typedef {import("node:http").ServerResponse<IncomingRequest>} OutgoingResponse */
/** @typedef {import("node:http").OutgoingHttpHeaders} OutgoingHeaders */
/** @typedef {(request: Request) => Promise<Response>} SsrHandler */
/** @typedef {() => Promise<void>} SsrDispose */
/** @typedef {{ readonly handler: SsrHandler, readonly dispose: SsrDispose }} HtmlServerViteBuild */
/** @typedef {{ readonly name: string, readonly base: string, readonly redirects: readonly string[], readonly clientDir: string, readonly serverEntry: string }} MountPoint */
/** @typedef {MountPoint & { readonly ssr: HtmlServerViteBuild }} MountedApp */
/** @typedef {"br" | "gzip" | "identity"} ContentEncoding */
/** @typedef {{ readonly identity: Buffer, br: Buffer | undefined, gzip: Buffer | undefined }} EncodedPayloads */
/** @typedef {{ readonly etag: string, readonly contentType: string, readonly cacheControl: string, readonly compressible: boolean, readonly payloads: EncodedPayloads }} CachedStaticAsset */
/** @typedef {{ readonly status: number, readonly etag: string, readonly headers: Readonly<Record<string, string>>, readonly payloads: EncodedPayloads }} CachedHtmlResponse */

const brotliCompressAsync = promisify(brotliCompress)

const gzipAsync = promisify(gzip)

/**
 * @param {string | undefined} value
 * @param {string} fallback
 * @returns {string}
 */
const nonEmptyOr = (value, fallback) => (value === undefined || value === "" ? fallback : value)

const defaultPublicOrigin = "https://forkscript.dev"

/**
 * @param {string | undefined} raw
 * @returns {string}
 */
const normalizePublicOrigin = (raw) => {
  const trimmed = raw === undefined ? "" : raw.trim().replace(/\/+$/u, "")

  return trimmed === "" ? defaultPublicOrigin : trimmed
}

const repositoryRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)))

const host = nonEmptyOr(process.env.HOST, "127.0.0.1")

const port = Number(nonEmptyOr(process.env.PORT, "4748"))

const publicOrigin = normalizePublicOrigin(process.env.PUBLIC_ORIGIN)

const forkflowSaveLinkRequestLineBytes = 64 * 1024

const maxCachedAssetBytes = 4 * 1024 * 1024

const maxStaticCacheEntries = 256

const maxHtmlCacheEntries = 32

const immutableCacheControl = "public, max-age=31536000, immutable"

const rootStaticCacheControl = "public, max-age=86400"

const rootHtmlCacheControl = "public, max-age=60, s-maxage=3600, stale-while-revalidate=86400"

const staticTitleTagPattern = /<title>[^<]*<\/title>\n?/u

const contentTypeByExtension = new Map([
  [".js", "application/javascript; charset=utf-8"],
  [".mjs", "application/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".txt", "text/plain; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".webp", "image/webp"],
  [".woff2", "font/woff2"],
  [".wasm", "application/wasm"],
  [".ico", "image/x-icon"],
  [".ogg", "audio/ogg"],
  [".m4a", "audio/mp4"],
  [".wav", "audio/wav"],
  [".map", "application/json; charset=utf-8"],
  [".webmanifest", "application/manifest+json; charset=utf-8"],
])

const compressibleExtensions = new Set([".js", ".mjs", ".css", ".html", ".svg", ".json", ".txt", ".webmanifest"])

/**
 * @param {string} name
 * @param {string} base
 * @param {readonly string[]} redirects
 * @returns {MountPoint}
 */
const mountBuiltApp = (name, base, redirects) => ({
  name,
  base,
  redirects,
  clientDir: path.resolve(repositoryRoot, "apps", name, "dist/client"),
  serverEntry: path.resolve(repositoryRoot, "apps", name, "dist/server/index.js"),
})

const showcaseWingsInMatchOrder = [
  mountBuiltApp("forkcheck-web", "/forkcheck/web/", ["/forkcheck", "/forkcheck/", "/forkcheck/web"]),
  mountBuiltApp("forkgame-web", "/forkgame/", ["/forkgame"]),
  mountBuiltApp("forkprob-web", "/forkprob/", ["/forkprob"]),
  mountBuiltApp("forkdeck-web", "/forkdeck/", ["/forkdeck"]),
  mountBuiltApp("forkgen-web", "/forkgen/", ["/forkgen"]),
  mountBuiltApp("forkstory-web", "/forkstory/", ["/forkstory"]),
  mountBuiltApp("forkflow-web", "/forkflow/", ["/forkflow"]),
  mountBuiltApp("forkparse-web", "/forkparse/", ["/forkparse"]),
  mountBuiltApp("forkrace-web", "/forkrace/", ["/forkrace"]),
  mountBuiltApp("forksim-web", "/forksim/", ["/forksim"]),
]

const galleryClaimingEveryUnmatchedPath = mountBuiltApp("gallery-web", "/", [])

/**
 * @param {unknown} candidate
 * @returns {candidate is SsrHandler}
 */
const isSsrHandler = (candidate) => Predicate.isFunction(candidate)

/**
 * @param {unknown} candidate
 * @returns {candidate is SsrDispose}
 */
const isSsrDispose = (candidate) => Predicate.isFunction(candidate)

const HtmlServerViteExports = Schema.Struct({
  handler: Schema.declare(isSsrHandler),
  dispose: Schema.declare(isSsrDispose),
})

const decodeHtmlServerViteExports = Schema.decodeUnknownSync(HtmlServerViteExports)

/**
 * @param {MountPoint} app
 * @returns {Promise<MountedApp>}
 */
const importHtmlServerViteBuild = async (app) => {
  /** @type {unknown} */
  const moduleNamespace = await import(pathToFileURL(app.serverEntry).href)

  try {
    return { ...app, ssr: decodeHtmlServerViteExports(moduleNamespace) }
  } catch (error) {
    throw new Error(`[${app.name}] ${app.serverEntry} exports no SSR handler and dispose`, { cause: error })
  }
}

const loadedWings = await Promise.all(showcaseWingsInMatchOrder.map(importHtmlServerViteBuild))

const loadedGallery = await importHtmlServerViteBuild(galleryClaimingEveryUnmatchedPath)

const allApps = [...loadedWings, loadedGallery]

const cacheableRootPaths = new Set(["/", ...loadedWings.map((wing) => wing.base)])

/**
 * @param {Buffer} body
 * @returns {string}
 */
const computeEtag = (body) => `"${createHash("sha256").update(body).digest("base64url").slice(0, 22)}"`

/**
 * @param {string | string[] | undefined} rawHeader
 * @returns {ContentEncoding}
 */
const negotiateEncoding = (rawHeader) => {
  const header = Array.isArray(rawHeader) ? rawHeader.join(",") : (rawHeader ?? "")

  if (header === "") {
    return "identity"
  }

  let brAllowed = false
  let gzipAllowed = false

  for (const rawPart of header.split(",")) {
    const [rawToken, ...params] = rawPart.split(";")
    const token = (rawToken ?? "").trim().toLowerCase()

    if (token !== "br" && token !== "gzip") {
      continue
    }

    const qParam = params.find((param) => param.trim().toLowerCase().startsWith("q="))
    const qValue = qParam === undefined ? 1 : Number(qParam.trim().slice(2))

    if (Number.isNaN(qValue) || qValue <= 0) {
      continue
    }

    if (token === "br") {
      brAllowed = true
    } else {
      gzipAllowed = true
    }
  }

  if (brAllowed) {
    return "br"
  }

  if (gzipAllowed) {
    return "gzip"
  }

  return "identity"
}

/**
 * @param {Buffer} identity
 * @param {ContentEncoding} encoding
 * @returns {Promise<Buffer>}
 */
const compressPayload = async (identity, encoding) => {
  if (encoding === "br") {
    return Buffer.from(
      await brotliCompressAsync(identity, {
        params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 },
      })
    )
  }

  if (encoding === "gzip") {
    return Buffer.from(await gzipAsync(identity, { level: 6 }))
  }

  return identity
}

/**
 * @param {EncodedPayloads} payloads
 * @param {ContentEncoding} encoding
 * @returns {Promise<Buffer>}
 */
const resolveEncodedPayload = async (payloads, encoding) => {
  if (encoding === "br") {
    payloads.br ??= await compressPayload(payloads.identity, "br")

    return payloads.br
  }

  if (encoding === "gzip") {
    payloads.gzip ??= await compressPayload(payloads.identity, "gzip")

    return payloads.gzip
  }

  return payloads.identity
}

/**
 * @param {string | string[] | undefined} rawIfNoneMatch
 * @param {string} etag
 * @returns {boolean}
 */
const matchesIfNoneMatch = (rawIfNoneMatch, etag) => {
  const header = Array.isArray(rawIfNoneMatch) ? rawIfNoneMatch.join(",") : (rawIfNoneMatch ?? "")

  if (header === "") {
    return false
  }

  for (const rawTag of header.split(",")) {
    const tag = rawTag.trim()

    if (tag === "*" || tag === etag || tag === `W/${etag}`) {
      return true
    }
  }

  return false
}

/**
 * @param {string} html
 * @returns {string}
 */
const rewriteHeadOrigin = (html) => {
  const headClose = html.indexOf("</head>")

  if (headClose === -1) {
    return html
  }

  let head = html.slice(0, headClose)

  if (head.includes("<title data-eui>")) {
    head = head.replace(staticTitleTagPattern, "")
  }

  if (publicOrigin !== defaultPublicOrigin) {
    head = head.replaceAll(defaultPublicOrigin, publicOrigin)
  }

  return head + html.slice(headClose)
}

/**
 * @param {string | undefined} contentType
 * @returns {boolean}
 */
const isHtmlContentType = (contentType) => contentType !== undefined && contentType.toLowerCase().includes("text/html")

/**
 * @param {string | undefined} contentType
 * @returns {boolean}
 */
const isCompressibleContentType = (contentType) => {
  if (contentType === undefined) {
    return false
  }

  const lower = contentType.toLowerCase()

  return (
    lower.includes("text/html") ||
    lower.includes("text/plain") ||
    lower.includes("text/css") ||
    lower.includes("application/javascript") ||
    lower.includes("application/json") ||
    lower.includes("application/manifest+json") ||
    lower.includes("image/svg+xml")
  )
}

/**
 * @param {string} rel
 * @returns {boolean}
 */
const isStaticPath = (rel) =>
  rel.startsWith("assets/") ||
  rel.startsWith("audio/") ||
  rel.startsWith("fonts/") ||
  rel.startsWith("og/") ||
  rel === "favicon.ico" ||
  rel === "apple-touch-icon.png" ||
  rel === "robots.txt" ||
  rel === "site.webmanifest"

/**
 * @param {string} rel
 * @returns {boolean}
 */
const isImmutableStaticPath = (rel) =>
  rel.startsWith("assets/") || rel.startsWith("audio/") || rel.startsWith("fonts/") || rel.startsWith("og/")

/**
 * @param {Map<string, CachedStaticAsset>} cache
 * @param {string} key
 * @param {CachedStaticAsset} value
 * @returns {void}
 */
const setBoundedStaticCache = (cache, key, value) => {
  if (cache.size >= maxStaticCacheEntries && !cache.has(key)) {
    const oldestKey = cache.keys().next().value

    if (oldestKey !== undefined) {
      cache.delete(oldestKey)
    }
  }

  cache.set(key, value)
}

/**
 * @param {Map<string, CachedHtmlResponse>} cache
 * @param {string} key
 * @param {CachedHtmlResponse} value
 * @returns {void}
 */
const setBoundedHtmlCache = (cache, key, value) => {
  if (cache.size >= maxHtmlCacheEntries && !cache.has(key)) {
    const oldestKey = cache.keys().next().value

    if (oldestKey !== undefined) {
      cache.delete(oldestKey)
    }
  }

  cache.set(key, value)
}

/**
 * @param {OutgoingResponse} res
 * @param {number} status
 * @param {Readonly<Record<string, string | boolean>>} body
 * @param {OutgoingHeaders} extraHeaders
 * @returns {void}
 */
const sendJson = (res, status, body, extraHeaders) => {
  const text = JSON.stringify(body)

  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(Buffer.byteLength(text)),
    "cache-control": "no-store",
    ...extraHeaders,
  })
  res.end(text)
}

/**
 * @param {OutgoingResponse} res
 * @param {string} allow
 * @returns {void}
 */
const rejectMethod = (res, allow) => {
  sendJson(res, 405, { error: "method not allowed" }, { allow })
}

/**
 * @param {IncomingRequest} req
 * @returns {void}
 */
const discardRequestBody = (req) => {
  req.resume()
}

/**
 * @param {IncomingRequest} req
 * @param {OutgoingResponse} res
 * @param {string} pathname
 * @returns {boolean}
 */
const answerForksimApiWithoutRustRunner = (req, res, pathname) => {
  if (pathname === "/forksim/api/health") {
    if (req.method === "GET" || req.method === "HEAD") {
      sendJson(res, 200, { ok: true, rustAvailable: false }, {})
    } else {
      rejectMethod(res, "GET, HEAD")
    }

    return true
  }

  if (pathname === "/forksim/api/run") {
    discardRequestBody(req)

    if (req.method === "POST") {
      sendJson(res, 503, { error: "rust runner unavailable on gateway" }, {})
    } else {
      rejectMethod(res, "POST")
    }

    return true
  }

  return false
}

/**
 * @param {IncomingRequest} req
 * @returns {Headers}
 */
const webHeadersOf = (req) => {
  const headers = new Headers()

  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) {
      continue
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(name, item)
      }
    } else {
      headers.set(name, value)
    }
  }

  return headers
}

/**
 * @param {Response} webRes
 * @returns {Record<string, string>}
 */
const copyFilteredHeaders = (webRes) => {
  /** @type {Record<string, string>} */
  const outHeaders = {}

  for (const [name, value] of webRes.headers.entries()) {
    const lower = name.toLowerCase()

    if (lower === "content-length" || lower === "content-encoding") {
      continue
    }

    outHeaders[lower] = value
  }

  return outHeaders
}

/**
 * @param {OutgoingResponse} res
 * @param {string} location
 * @returns {void}
 */
const redirectTo = (res, location) => {
  res.writeHead(302, { location })
  res.end()
}

/**
 * @param {CachedHtmlResponse} cached
 * @param {string} method
 * @param {IncomingRequest} req
 * @param {OutgoingResponse} res
 * @returns {Promise<void>}
 */
const sendCachedHtml = async (cached, method, req, res) => {
  if (matchesIfNoneMatch(req.headers["if-none-match"], cached.etag)) {
    res.writeHead(304, {
      "cache-control": rootHtmlCacheControl,
      etag: cached.etag,
      vary: "Accept-Encoding",
    })
    res.end()

    return
  }

  const encoding = negotiateEncoding(req.headers["accept-encoding"])
  const payload = await resolveEncodedPayload(cached.payloads, encoding)

  /** @type {OutgoingHeaders} */
  const headers = {
    ...cached.headers,
    "cache-control": rootHtmlCacheControl,
    etag: cached.etag,
    vary: "Accept-Encoding",
    "content-length": String(payload.byteLength),
  }

  if (encoding !== "identity") {
    headers["content-encoding"] = encoding
  }

  if (!res.writableEnded && !res.destroyed) {
    res.writeHead(cached.status, headers)
    res.end(method === "HEAD" ? undefined : payload)
  }
}

/**
 * @param {number} status
 * @param {Record<string, string>} outHeaders
 * @param {Buffer} body
 * @param {string} method
 * @param {IncomingRequest} req
 * @param {OutgoingResponse} res
 * @returns {Promise<void>}
 */
const sendDynamicResponse = async (status, outHeaders, body, method, req, res) => {
  const compressible = isCompressibleContentType(outHeaders["content-type"])
  const encoding = compressible ? negotiateEncoding(req.headers["accept-encoding"]) : "identity"
  const payload = compressible ? await compressPayload(body, encoding) : body

  if (compressible) {
    outHeaders.vary = outHeaders.vary === undefined ? "Accept-Encoding" : `${outHeaders.vary}, Accept-Encoding`

    if (encoding !== "identity") {
      outHeaders["content-encoding"] = encoding
    }
  }

  outHeaders["content-length"] = String(payload.byteLength)

  if (!res.writableEnded && !res.destroyed) {
    res.writeHead(status, outHeaders)
    res.end(method === "HEAD" ? undefined : payload)
  }
}

const createGateway = () => {
  /** @type {Map<string, CachedStaticAsset>} */
  const staticCache = new Map()

  /** @type {Map<string, CachedHtmlResponse>} */
  const htmlCache = new Map()

  /**
   * @param {string} clientDir
   * @param {string} assetRelPath
   * @param {IncomingRequest} req
   * @param {OutgoingResponse} res
   * @returns {Promise<boolean>}
   */
  const tryServeAsset = async (clientDir, assetRelPath, req, res) => {
    const safePath = path.resolve(clientDir, assetRelPath)

    if (!safePath.startsWith(clientDir + path.sep)) {
      return false
    }

    let entry = staticCache.get(safePath)

    if (entry === undefined) {
      try {
        const info = await stat(safePath)

        if (!info.isFile()) {
          return false
        }

        const body = await readFile(safePath)
        const extension = path.extname(safePath).toLowerCase()

        const nextEntry = {
          etag: computeEtag(body),
          contentType: contentTypeByExtension.get(extension) ?? "application/octet-stream",
          cacheControl: isImmutableStaticPath(assetRelPath) ? immutableCacheControl : rootStaticCacheControl,
          compressible: compressibleExtensions.has(extension),
          payloads: { identity: body, br: undefined, gzip: undefined },
        }

        if (body.byteLength <= maxCachedAssetBytes) {
          setBoundedStaticCache(staticCache, safePath, nextEntry)
        }

        entry = nextEntry
      } catch {
        return false
      }
    }

    if (matchesIfNoneMatch(req.headers["if-none-match"], entry.etag)) {
      /** @type {OutgoingHeaders} */
      const notModifiedHeaders = {
        "cache-control": entry.cacheControl,
        etag: entry.etag,
      }

      if (entry.compressible) {
        notModifiedHeaders.vary = "Accept-Encoding"
      }

      res.writeHead(304, notModifiedHeaders)
      res.end()

      return true
    }

    const encoding = entry.compressible ? negotiateEncoding(req.headers["accept-encoding"]) : "identity"
    const payload = await resolveEncodedPayload(entry.payloads, encoding)

    /** @type {OutgoingHeaders} */
    const headers = {
      "content-type": entry.contentType,
      "content-length": String(payload.byteLength),
      "cache-control": entry.cacheControl,
      etag: entry.etag,
    }

    if (entry.compressible) {
      headers.vary = "Accept-Encoding"

      if (encoding !== "identity") {
        headers["content-encoding"] = encoding
      }
    }

    res.writeHead(200, headers)
    res.end(req.method === "HEAD" ? undefined : payload)

    return true
  }

  /**
   * @param {MountedApp} app
   * @param {URL} url
   * @param {IncomingRequest} req
   * @param {OutgoingResponse} res
   * @returns {Promise<void>}
   */
  const renderWithSsrAbortingOnDisconnect = async (app, url, req, res) => {
    const method = nonEmptyOr(req.method, "GET")

    const isCleanRootGet =
      (method === "GET" || method === "HEAD") && url.search === "" && cacheableRootPaths.has(url.pathname)

    const htmlCacheKey = `${url.pathname}|${publicOrigin}`

    if (isCleanRootGet) {
      const cached = htmlCache.get(htmlCacheKey)

      if (cached !== undefined) {
        await sendCachedHtml(cached, method, req, res)

        return
      }
    }

    const controller = new AbortController()

    const abortUnlessFinished = () => {
      if (!res.writableEnded) {
        controller.abort()
      }
    }

    res.on("close", abortUnlessFinished)

    try {
      const bodyless = { method, headers: webHeadersOf(req), signal: controller.signal }
      const carriesBody = method !== "GET" && method !== "HEAD"

      const webReq = new Request(
        url.toString(),
        carriesBody ? { ...bodyless, body: Readable.toWeb(req), duplex: "half" } : bodyless
      )

      const webRes = await app.ssr.handler(webReq)
      const outHeaders = copyFilteredHeaders(webRes)
      const contentType = outHeaders["content-type"]
      const rawBody = Buffer.from(await webRes.arrayBuffer())

      const body = isHtmlContentType(contentType)
        ? Buffer.from(rewriteHeadOrigin(rawBody.toString("utf-8")), "utf-8")
        : rawBody

      if (isCleanRootGet && webRes.status === 200 && isHtmlContentType(contentType)) {
        const cachedEntry = {
          status: webRes.status,
          etag: computeEtag(body),
          headers: outHeaders,
          payloads: { identity: body, br: undefined, gzip: undefined },
        }

        setBoundedHtmlCache(htmlCache, htmlCacheKey, cachedEntry)
        await sendCachedHtml(cachedEntry, method, req, res)

        return
      }

      outHeaders["cache-control"] = url.search === "" ? (outHeaders["cache-control"] ?? "no-store") : "no-store"

      await sendDynamicResponse(webRes.status, outHeaders, body, method, req, res)
    } catch (error) {
      if (!controller.signal.aborted && !res.writableEnded && !res.headersSent) {
        console.error(`[${app.name}] SSR error:`, error)
        res.writeHead(500, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" })
        res.end("SSR rendering failed")
      }
    } finally {
      res.off("close", abortUnlessFinished)
    }
  }

  /**
   * @param {URL} url
   * @param {IncomingRequest} req
   * @param {OutgoingResponse} res
   * @returns {Promise<void>}
   */
  const serveGalleryAtRoot = async (url, req, res) => {
    if (url.pathname === "/index.html") {
      redirectTo(res, `/${url.search}`)

      return
    }

    const rel = url.pathname.slice(1)

    if (isStaticPath(rel) && (await tryServeAsset(loadedGallery.clientDir, rel, req, res))) {
      return
    }

    await renderWithSsrAbortingOnDisconnect(loadedGallery, url, req, res)
  }

  /**
   * @param {MountedApp} wing
   * @param {URL} url
   * @param {IncomingRequest} req
   * @param {OutgoingResponse} res
   * @returns {Promise<void>}
   */
  const serveWing = async (wing, url, req, res) => {
    if (wing.redirects.includes(url.pathname)) {
      redirectTo(res, `${wing.base}${url.search}`)

      return
    }

    if (wing.name === "forksim-web" && answerForksimApiWithoutRustRunner(req, res, url.pathname)) {
      return
    }

    const rel = url.pathname.slice(wing.base.length)

    if (isStaticPath(rel) && (await tryServeAsset(wing.clientDir, rel, req, res))) {
      return
    }

    await renderWithSsrAbortingOnDisconnect(wing, url, req, res)
  }

  /**
   * @param {IncomingRequest} req
   * @param {OutgoingResponse} res
   * @returns {Promise<void>}
   */
  const routeRequest = async (req, res) => {
    const url = new URL(nonEmptyOr(req.url, "/"), `http://${nonEmptyOr(req.headers.host, `${host}:${port}`)}`)

    const claimingWing = loadedWings.find(
      (wing) => wing.redirects.includes(url.pathname) || url.pathname.startsWith(wing.base)
    )

    await (claimingWing === undefined ? serveGalleryAtRoot(url, req, res) : serveWing(claimingWing, url, req, res))
  }

  return { routeRequest }
}

const gateway = createGateway()

const server = createServer({ maxHeaderSize: forkflowSaveLinkRequestLineBytes }, (req, res) => {
  void gateway.routeRequest(req, res)
})

/**
 * @param {MountedApp} app
 * @returns {Promise<void>}
 */
const disposeReportingFailure = async (app) => {
  try {
    await app.ssr.dispose()
  } catch (error) {
    console.error(`[${app.name}] dispose failed:`, error)
  }
}

const isTcpAddress = Schema.is(Schema.Struct({ port: Schema.Number }))

const shutdownStarted = new AbortController()

const shutdownOnce = async () => {
  if (shutdownStarted.signal.aborted) {
    return
  }

  shutdownStarted.abort()
  server.close()
  server.closeAllConnections()
  await Promise.all(allApps.map(disposeReportingFailure))
  process.exit(0)
}

const startShutdown = () => {
  void shutdownOnce()
}

process.on("SIGINT", startShutdown)

process.on("SIGTERM", startShutdown)

server.listen(port, host, () => {
  const address = server.address()
  const bound = isTcpAddress(address) ? address.port : port
  const wingBases = loadedWings.map((app) => app.base).join(" ")

  console.log(
    `forkscript-website SSR gateway listening on http://${host}:${bound} (origin ${publicOrigin}; / gallery + ${loadedWings.length} wings: ${wingBases})`
  )
})
