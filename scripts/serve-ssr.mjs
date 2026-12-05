import { readFile, stat } from "node:fs/promises"
import { createServer } from "node:http"
import path from "node:path"
import { Readable } from "node:stream"
import { fileURLToPath, pathToFileURL } from "node:url"

import { Predicate, Schema } from "effect"

/** @typedef {import("node:http").IncomingMessage} IncomingRequest */
/** @typedef {import("node:http").ServerResponse<IncomingRequest>} OutgoingResponse */
/** @typedef {import("node:http").OutgoingHttpHeaders} OutgoingHeaders */
/** @typedef {(request: Request) => Promise<Response>} SsrHandler */
/** @typedef {() => Promise<void>} SsrDispose */
/** @typedef {{ readonly handler: SsrHandler, readonly dispose: SsrDispose }} HtmlServerViteBuild */
/** @typedef {{ readonly name: string, readonly base: string, readonly redirects: readonly string[], readonly clientDir: string, readonly serverEntry: string }} MountPoint */
/** @typedef {MountPoint & { readonly ssr: HtmlServerViteBuild }} MountedApp */

/**
 * @param {string | undefined} value
 * @param {string} fallback
 * @returns {string}
 */
const nonEmptyOr = (value, fallback) => (value === undefined || value === "" ? fallback : value)

const repositoryRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)))

const host = nonEmptyOr(process.env.HOST, "127.0.0.1")

const port = Number(nonEmptyOr(process.env.PORT, "4748"))

const forkflowSaveLinkRequestLineBytes = 64 * 1024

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
])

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

  try {
    const info = await stat(safePath)

    if (!info.isFile()) {
      return false
    }

    const body = await readFile(safePath)
    const hashedViteAsset = assetRelPath.startsWith("assets/")

    res.writeHead(200, {
      "content-type": contentTypeByExtension.get(path.extname(safePath)) ?? "application/octet-stream",
      "content-length": String(body.byteLength),
      "cache-control": hashedViteAsset ? "public, max-age=31536000, immutable" : "no-cache, must-revalidate",
    })
    res.end(req.method === "HEAD" ? undefined : body)

    return true
  } catch {
    return false
  }
}

/**
 * @param {string} rel
 * @returns {boolean}
 */
const isStaticPath = (rel) =>
  rel.startsWith("assets/") ||
  rel.startsWith("audio/") ||
  rel.startsWith("fonts/") ||
  rel === "favicon.ico" ||
  rel === "robots.txt"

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
 * @param {MountedApp} app
 * @param {URL} url
 * @param {IncomingRequest} req
 * @param {OutgoingResponse} res
 * @returns {Promise<void>}
 */
const renderWithSsrAbortingOnDisconnect = async (app, url, req, res) => {
  const controller = new AbortController()

  const abortUnlessFinished = () => {
    if (!res.writableEnded) {
      controller.abort()
    }
  }

  res.on("close", abortUnlessFinished)

  try {
    const method = nonEmptyOr(req.method, "GET")
    const bodyless = { method, headers: webHeadersOf(req), signal: controller.signal }
    const carriesBody = method !== "GET" && method !== "HEAD"

    const webReq = new Request(
      url.toString(),
      carriesBody ? { ...bodyless, body: Readable.toWeb(req), duplex: "half" } : bodyless
    )

    const webRes = await app.ssr.handler(webReq)
    const outHeaders = Object.fromEntries(webRes.headers)

    outHeaders["cache-control"] ??= "no-store"

    const body = Buffer.from(await webRes.arrayBuffer())

    if (!res.writableEnded && !res.destroyed) {
      res.writeHead(webRes.status, outHeaders)
      res.end(method === "HEAD" ? undefined : body)
    }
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
 * @param {OutgoingResponse} res
 * @param {string} location
 * @returns {void}
 */
const redirectTo = (res, location) => {
  res.writeHead(302, { location })
  res.end()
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

const server = createServer({ maxHeaderSize: forkflowSaveLinkRequestLineBytes }, (req, res) => {
  void routeRequest(req, res)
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
    `forkscript-website SSR gateway listening on http://${host}:${bound} (/ gallery + ${loadedWings.length} wings: ${wingBases})`
  )
})
