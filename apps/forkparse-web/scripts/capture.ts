/**
 * Screenshots and a cold-start probe of forkparse as it ships: `src/server.ts` serving `dist/`, every page rendered on
 * the server and hydrated in Chromium, the ForkScript VM running in its module Worker.
 *
 *     BASE_PATH=/forkparse/ pnpm run build
 *     BASE_PATH=/forkparse/ PLAYWRIGHT_PATH=/path/to/node_modules/playwright OUT_DIR=/abs/or/relative/dir node scripts/capture.ts
 *
 * Writes to `OUT_DIR` (absolute, or relative to the app; default `.tmp-shots/`): eighteen screenshots, the page's
 * visible text at 1440 and 390 pixels (`visible-text-desktop.txt`, `visible-text-mobile.txt`, for a blind read), and
 * `cold-start-probe.json`, which records:
 *
 * - the raw HTML the server sends, fetched before any browser runs a line of script, holding the real tree and parses;
 * - that each primary figure (the whole syntax tree with its leaves and key, or the whole flame strip) sits above the
 *   fold at 1440×900 and 1280×800 on every specimen, the 14-reading telescope and the layered grammar included, and
 *   how much of it a 390×844 phone shows before scrolling;
 * - a fresh page using every primary control (the telescope's phrases to 42 parses, each specimen tab, the time-flies
 *   presets, every grammar variant, an edited grammar run in the VM, the ReDoS lengths, presets, Fix, scrubber and
 *   trace, the companion plates, the engine dialog, Back), with a post-hydration parse proven to run in a live Web
 *   Worker;
 * - the worker RPC itself: every `postMessage` to a Worker and every reply it sends, observed in the page, so the
 *   probe pairs each post-hydration `Parse` call with the worker's `Success` under the same id;
 * - horizontal overflow at 1440, 1280 and 390 pixels, and touch targets under 40 pixels on the phone;
 * - on a 390×844 phone, the default sentence shown whole above its phrase chips, the reading toolbar on one row, and
 *   the whole seven-word tree (with "telescope") inside the first screen, uncropped and unscrolled;
 * - that no page names the toolchain or the platform plumbing (`effscript`, Web Worker, SSR, rendered on the server,
 *   algebraic effect handler) and the code the page shows is highlighted.
 *
 * Any console error, uncaught page error or failed step fails the run.
 *
 * Playwright isn't a dependency of the app; `PLAYWRIGHT_PATH` points at an installed copy. The script starts the
 * server on a free port, then the browser, and releases both in reverse order whatever fails.
 */
import { type ChildProcess, spawn } from "node:child_process"
import { once } from "node:events"
import { mkdirSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { createServer } from "node:net"
import { isAbsolute, resolve } from "node:path"
import { fileURLToPath } from "node:url"

// ---------------------------------------------------------------------------------------------------------------
// The slice of Playwright this script uses
// ---------------------------------------------------------------------------------------------------------------

interface Locator {
  click(): Promise<void>
  fill(value: string): Promise<void>
  press(key: string): Promise<void>
  count(): Promise<number>
  textContent(): Promise<string | null>
  getAttribute(name: string): Promise<string | null>
  waitFor(options?: { state?: "attached" | "detached" | "visible" | "hidden"; timeout?: number }): Promise<void>
  first(): Locator
}
interface Page {
  goto(url: string, options?: { waitUntil?: "load" | "domcontentloaded" }): Promise<unknown>
  goBack(options?: { waitUntil?: "load" | "commit" }): Promise<unknown>
  url(): string
  waitForFunction<A>(fn: (arg: A) => boolean, arg: A, options?: { timeout?: number }): Promise<unknown>
  evaluate<R>(fn: () => R): Promise<R>
  evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<R>
  locator(selector: string): Locator
  screenshot(options: { path: string; fullPage?: boolean }): Promise<unknown>
  readonly mouse: { move(x: number, y: number): Promise<void> }
  on(event: "console", listener: (message: { type(): string; text(): string }) => void): void
  on(event: "pageerror", listener: (error: Error) => void): void
  on(event: "worker", listener: (worker: { url(): string }) => void): void
}
interface BrowserContext {
  newPage(): Promise<Page>
  addInitScript(script: () => void): Promise<void>
  close(): Promise<void>
}
interface Browser {
  newContext(options: {
    viewport: { width: number; height: number }
    deviceScaleFactor?: number
    isMobile?: boolean
    hasTouch?: boolean
    colorScheme?: "dark" | "light"
  }): Promise<BrowserContext>
  close(): Promise<void>
}
interface Playwright {
  readonly chromium: { launch(options: { headless: boolean }): Promise<Browser> }
}

// ---------------------------------------------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------------------------------------------

const basePath = (raw: string | undefined): string => {
  const trimmed = (raw ?? "/").trim().replace(/^\/+|\/+$/g, "")
  return trimmed === "" ? "/" : `/${trimmed}/`
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer()
    server.on("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      server.close(() => (typeof address === "object" && address !== null ? resolve(address.port) : reject()))
    })
  })

const READY_DEADLINE_MS = 30_000
const STOP_GRACE_MS = 5_000

interface Server {
  readonly url: string
  readonly process: ChildProcess
}

/** Stops the server and waits for it to exit, killing it if it outlives the grace period. Never throws. */
const stopServer = async (child: ChildProcess): Promise<void> => {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = once(child, "exit").then(
    () => true,
    () => true
  )
  child.kill("SIGTERM")
  const timer = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), STOP_GRACE_MS).unref())
  if (!(await Promise.race([exited, timer]))) {
    child.kill("SIGKILL")
    await exited
  }
}

/** Starts `src/server.ts` on a free port and waits until it answers. A server that never answers is stopped. */
const startServer = async (base: string): Promise<Server> => {
  const port = await freePort()
  const child = spawn(process.execPath, [fileURLToPath(new URL("../src/server.ts", import.meta.url))], {
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", BASE_PATH: base },
    stdio: ["ignore", "inherit", "inherit"],
  })
  const url = `http://127.0.0.1:${port}${base}`
  try {
    const deadline = Date.now() + READY_DEADLINE_MS
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`The server exited with ${child.exitCode}`)
      const ok = await fetch(url, { signal: AbortSignal.timeout(5_000) }).then(
        (response) => response.ok,
        () => false
      )
      if (ok) return { url, process: child }
      await new Promise((resolve) => setTimeout(resolve, 250))
    }
    throw new Error(`The server didn't answer at ${url}`)
  } catch (error) {
    await stopServer(child)
    throw error
  }
}

const loadPlaywright = (): Playwright => {
  const where = process.env["PLAYWRIGHT_PATH"]
  if (where === undefined) throw new Error("Set PLAYWRIGHT_PATH to an installed playwright package")
  return createRequire(import.meta.url)(where) as Playwright
}

// ---------------------------------------------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------------------------------------------

interface Problem {
  readonly page: string
  readonly kind: "console" | "pageerror"
  readonly text: string
}

interface Opened {
  readonly page: Page
  readonly hydrateMs: number
  readonly workers: Array<string>
}

const WAIT_MS = 30_000

/** Opens `path` in a fresh page, recording its errors, and waits for hydration. */
const open = async (
  context: BrowserContext,
  server: Server,
  path: string,
  problems: Array<Problem>
): Promise<Opened> => {
  const page = await context.newPage()
  const workers: Array<string> = []
  page.on("console", (message) => {
    if (message.type() === "error") problems.push({ page: path, kind: "console", text: message.text() })
  })
  page.on("pageerror", (error) => problems.push({ page: path, kind: "pageerror", text: String(error) }))
  page.on("worker", (worker) => workers.push(worker.url()))
  const started = Date.now()
  await page.goto(`${server.url}${path}`, { waitUntil: "load" })
  await page.waitForFunction(() => document.documentElement.dataset["hydrated"] === "true", null, { timeout: WAIT_MS })
  return { page, hydrateMs: Date.now() - started, workers }
}

const textOf = async (page: Page, selector: string) =>
  ((await page.locator(selector).first().textContent()) ?? "").trim()

/** Waits until `selector`'s text matches `pattern`. */
const waitText = (page: Page, selector: string, pattern: string) =>
  page.waitForFunction(
    ([sel, source]) => new RegExp(source).test(document.querySelector(sel)?.textContent ?? ""),
    [selector, pattern] as const,
    { timeout: WAIT_MS }
  )

/** Waits until the run on screen is settled (or capped), not running. */
const settled = async (page: Page) => {
  await page.waitForFunction(
    () =>
      /^(settled|capped|depth-limit|failed)$/.test(
        document.querySelector("#run-status")?.getAttribute("data-status") ?? ""
      ),
    null,
    { timeout: WAIT_MS }
  )
  await page.evaluate(() => window.scrollTo(0, 0))
}

/** A parse count as the page prints it: `5 valid parses`, `1 valid parse`. */
const parses = (n: number) => `^${n} valid parses?$`

/** Fails if the page names the toolchain or the plumbing behind the parse. Returns what it checked. */
const assertNoPlumbing = async (page: Page): Promise<string> => {
  const found = await page.evaluate(() => {
    const html = document.documentElement.outerHTML
    const text = document.body.innerText
    return {
      effscript: /effscript/i.test(html),
      plumbing: (text.match(/Web Worker|rendered on the server|\bSSR\b|algebraic effect handler/gi) ?? []).slice(0, 4),
      jargon: (text.match(/p\.choose\(\)|k\.abort\(\)/g) ?? []).length,
      dashes: (text.match(/[^\s]\s?[—–]\s?[^\s]/g) ?? []).slice(0, 4),
    }
  })
  if (found.effscript || found.plumbing.length > 0)
    throw new Error(`the page names its plumbing: ${JSON.stringify(found)}`)
  return JSON.stringify(found)
}

const overflowOf = (page: Page) =>
  page.evaluate(() => {
    const clientWidth = document.documentElement.clientWidth
    const offenders = [...document.querySelectorAll("body *")]
      .filter((element) => element.getBoundingClientRect().right > clientWidth + 0.5)
      .filter(
        (element) =>
          element.closest(
            ".tree-scroll, .flame-scroll, .matrix-scroll, .code-pre, .plate-tabs, .editor-scroll, .ledger"
          ) === null
      )
      .slice(0, 6)
      .map((element) => `${element.tagName.toLowerCase()}.${[...element.classList].join(".")}`)
    return { scrollWidth: document.documentElement.scrollWidth, clientWidth, offenders }
  })

/** Touch targets under 40 pixels tall, among the page's visible buttons and inputs. */
const smallTargets = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("button, input, [role=tab]")]
      .filter((element) => {
        const box = element.getBoundingClientRect()
        return box.width > 0 && box.height > 0 && box.height < 40
      })
      .map((element) => `${element.tagName.toLowerCase()}#${element.id || [...element.classList].join(".")}`)
      .slice(0, 8)
  )

/**
 * The readings list and the parser beneath it, measured against the screen: never cut inside their own boxes, and
 * reported with the step between them. On a screenshot (`shot`), no code line is sliced by the screen's bottom edge.
 */
const assertReadingsPane = async (page: Page, shot: boolean): Promise<string> => {
  const pane = await page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect()
    const list = document.querySelector<HTMLElement>("#readings-ledger")
    const code = document.querySelector<HTMLElement>("#parser-code-lines")
    const viewport = window.innerHeight
    const sliced = [...document.querySelectorAll("#parser-code-lines .code-line")].filter((line) => {
      const at = line.getBoundingClientRect()
      return at.top < viewport && at.bottom > viewport
    }).length
    return {
      ledgerScrolls: list === null ? null : list.scrollHeight > list.clientHeight + 1,
      codeScrolls: code === null ? null : code.scrollHeight > code.clientHeight + 1,
      gap: Math.round((box("#parser-code")?.top ?? -1) - (box("#readings-ledger")?.bottom ?? 0)),
      codeBottom: Math.round(box("#parser-code")?.bottom ?? -1),
      sliced,
      viewport,
    }
  })
  if (pane.ledgerScrolls !== false || pane.codeScrolls !== false || (shot && pane.sliced > 0)) {
    throw new Error(`the readings or the parser are cut: ${JSON.stringify(pane)}`)
  }
  return `readings whole · parser ${pane.gap}px below them, whole, ends at ${pane.codeBottom}px of ${pane.viewport}px`
}

/**
 * Fails unless the parser excerpt shows every line whole, with no line scrolling sideways or crowding the frame's right
 * edge (at least 16px clear), and ends above `limit` pixels of the first screen.
 */
const assertParserExcerpt = async (page: Page, limit: number): Promise<string> => {
  const fit = await page.evaluate(() => {
    const frame = document.querySelector("#parser-code")?.getBoundingClientRect()
    const block = document.querySelector<HTMLElement>("#parser-code-lines")
    if (frame === undefined || block === null) return null
    let textRight = 0
    let widest = ""
    for (const line of document.querySelectorAll("#parser-code-lines .code-line")) {
      const range = document.createRange()
      range.selectNodeContents(line)
      const right = range.getBoundingClientRect().right
      if (right > textRight) {
        textRight = right
        widest = (line.textContent ?? "").trim()
      }
    }
    return {
      clear: Math.round(frame.right - textRight),
      sideways: block.scrollWidth > block.clientWidth + 1,
      bottom: Math.round(frame.bottom + window.scrollY),
      widest,
    }
  })
  if (fit === null) throw new Error("#parser-code missing")
  if (fit.sideways || fit.clear < 16 || fit.bottom >= limit) {
    throw new Error(`the parser excerpt crowds its edge or runs past ${limit}px: ${JSON.stringify(fit)}`)
  }
  return `parser excerpt ends at ${fit.bottom}px (< ${limit}px), widest line ${fit.clear}px clear of the right edge: ${fit.widest}`
}

/**
 * Fails unless the rewind trace's frame tells the truth: `data-overflow` is "true" exactly when rows remain below the
 * box's bottom edge, `data-scrolls` exactly when its rows run past the box at all, and the bottom fade and the
 * "scroll for more" cue show exactly while rows remain below.
 */
const traceOverflow = (page: Page) =>
  page.evaluate(() => {
    const list = document.querySelector<HTMLElement>("#rewind-trace")
    const wrap = document.querySelector<HTMLElement>(".trace-wrap")
    if (list === null || wrap === null) return null
    const cue = document.querySelector<HTMLElement>("#trace-cue")
    const after = getComputedStyle(wrap, "::after")
    return {
      rows: list.querySelectorAll(".trace-row").length,
      scrollHeight: list.scrollHeight,
      clientHeight: list.clientHeight,
      scrollTop: Math.round(list.scrollTop),
      overflows: list.scrollHeight > list.clientHeight + 2,
      moreBelow: list.scrollTop + list.clientHeight < list.scrollHeight - 2,
      marked: wrap.dataset["overflow"] ?? null,
      scrolls: wrap.dataset["scrolls"] ?? null,
      fade: after.content !== "none" && after.content !== "normal",
      cue:
        cue !== null && cue.offsetParent !== null && getComputedStyle(cue).visibility === "visible"
          ? (cue.textContent ?? "")
          : null,
      wrapHeight: Math.round(wrap.getBoundingClientRect().height),
    }
  })

const assertTraceTruth = (trace: Awaited<ReturnType<typeof traceOverflow>>): string => {
  if (
    trace === null ||
    trace.marked !== String(trace.moreBelow) ||
    trace.scrolls !== String(trace.overflows) ||
    trace.fade !== trace.moreBelow ||
    (trace.cue !== null) !== trace.moreBelow
  ) {
    throw new Error(`the trace's overflow fade or cue doesn't match its rows: ${JSON.stringify(trace)}`)
  }
  return (
    `${trace.rows} rows, ${trace.scrollHeight}px in a ${trace.clientHeight}px box at scrollTop ${trace.scrollTop}: ` +
    `data-overflow ${trace.marked}, data-scrolls ${trace.scrolls}, fade ${trace.fade ? "on" : "off"}, ${trace.cue ?? "no cue"}`
  )
}

/** The readings list's scroll state as the page marked it, with the fade over its bottom and the cue beneath it. */
const ledgerOverflow = (page: Page) =>
  page.evaluate(() => {
    const list = document.querySelector<HTMLElement>("#readings-ledger")
    const frame = document.querySelector<HTMLElement>(".ledger-frame")
    const cue = document.querySelector<HTMLElement>("#ledger-cue")
    if (list === null || frame === null || cue === null) return null
    const rows = list.querySelectorAll(".ledger-row")
    const last = rows[rows.length - 1]
    const box = list.getBoundingClientRect()
    const shown = cue.offsetParent !== null && getComputedStyle(cue).visibility === "visible"
    const before = getComputedStyle(cue, "::before")
    return {
      rows: rows.length,
      scrollHeight: list.scrollHeight,
      clientHeight: list.clientHeight,
      scrollTop: Math.round(list.scrollTop),
      overflows: list.scrollHeight > list.clientHeight + 2,
      moreBelow: list.scrollTop + list.clientHeight < list.scrollHeight - 2,
      marked: frame.dataset["overflow"] ?? null,
      scrolls: frame.dataset["scrolls"] ?? null,
      fade: shown && before.content !== "none" && before.content !== "normal",
      cue: shown ? (cue.textContent ?? "") : null,
      lastNum: last?.querySelector(".ledger-num")?.textContent ?? null,
      lastTop: Math.round(last?.getBoundingClientRect().top ?? -1),
      lastBottom: Math.round(last?.getBoundingClientRect().bottom ?? -1),
      listBottom: Math.round(box.bottom),
      frameHeight: Math.round(frame.getBoundingClientRect().height),
    }
  })

const assertLedgerTruth = (ledger: Awaited<ReturnType<typeof ledgerOverflow>>): string => {
  if (
    ledger === null ||
    ledger.marked !== String(ledger.moreBelow) ||
    ledger.scrolls !== String(ledger.overflows) ||
    ledger.fade !== ledger.moreBelow ||
    (ledger.cue !== null) !== ledger.moreBelow
  ) {
    throw new Error(`the readings' overflow fade or cue doesn't match the list: ${JSON.stringify(ledger)}`)
  }
  return (
    `${ledger.rows} readings, ${ledger.scrollHeight}px in a ${ledger.clientHeight}px box at scrollTop ${ledger.scrollTop}: ` +
    `data-overflow ${ledger.marked}, data-scrolls ${ledger.scrolls}, fade ${ledger.fade ? "on" : "off"}, ${ledger.cue ?? "no cue"}`
  )
}

/** Fails unless the element's bottom edge sits strictly above `limit` pixels of the first screen; says where it ends. */
const assertBottomAbove = async (page: Page, selector: string, limit: number): Promise<string> => {
  const at = await page.evaluate((sel: string) => {
    const box = document.querySelector(sel)?.getBoundingClientRect()
    return box === undefined
      ? null
      : { top: Math.round(box.top + window.scrollY), bottom: Math.round(box.bottom + window.scrollY) }
  }, selector)
  if (at === null) throw new Error(`${selector} missing`)
  const where = `${selector} ${at.top}–${at.bottom}px, above ${limit}px`
  if (at.bottom >= limit) throw new Error(`${selector} ends at ${at.bottom}px, not above ${limit}px`)
  return where
}

/** The primary figure of a specimen: the whole syntax tree with its key, or the whole flame strip with its legend. */
const figureOf = (specimen: string): ReadonlyArray<string> =>
  specimen === "redos" ? ["#flame-strip", ".flame .legend"] : ["#syntax-tree", ".tree-key"]

interface Fold {
  readonly top: number
  readonly bottom: number
  readonly viewport: number
  readonly found: number
}

/** Where the primary figure sits in the first screen, measured from the top of the page. */
const foldOf = (page: Page, selectors: ReadonlyArray<string>) =>
  page.evaluate((sels: ReadonlyArray<string>): Fold => {
    const boxes = sels.flatMap((sel) => {
      const element = document.querySelector(sel)
      return element === null ? [] : [element.getBoundingClientRect()]
    })
    return {
      top: Math.round(Math.min(...boxes.map((box) => box.top + window.scrollY))),
      bottom: Math.round(Math.max(...boxes.map((box) => box.bottom + window.scrollY))),
      viewport: window.innerHeight,
      found: boxes.length,
    }
  }, selectors)

/** Fails unless the whole figure is above the fold. */
const assertAboveFold = async (page: Page, specimen: string): Promise<string> => {
  const fold = await foldOf(page, figureOf(specimen))
  const where = `figure ${fold.top}–${fold.bottom}px of a ${fold.viewport}px screen`
  if (fold.found !== figureOf(specimen).length) throw new Error(`figure missing: ${JSON.stringify(fold)}`)
  if (fold.bottom > fold.viewport) throw new Error(`below the fold: ${where}`)
  return where
}

/** On a phone: how much of the figure the first screen shows. Fails unless at least 200px of it (or all) is visible. */
const phoneFold = async (page: Page, specimen: string): Promise<string> => {
  const fold = await foldOf(page, figureOf(specimen.replace(/-.*/, "")).slice(0, 1))
  const visible = Math.max(0, Math.min(fold.bottom, fold.viewport) - fold.top)
  const where = `figure starts at ${fold.top}px, ${visible}px of ${fold.bottom - fold.top}px visible in the first ${fold.viewport}px`
  if (fold.found === 0 || visible < Math.min(200, fold.bottom - fold.top)) throw new Error(`not prominent: ${where}`)
  return where
}

/**
 * The default telescope on a phone: the thesis (once) above the sentence, the sentence whole and above the chips, the
 * reading toolbar on one row, and the whole seven-word tree, "telescope" included, inside the first screen without
 * scrolling. Fails otherwise.
 */
const defaultTelescopeOnPhone = (page: Page) =>
  page
    .evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect() ?? null
      const input = document.querySelector<HTMLInputElement>("#sentence-input")
      const sentence = box("#sentence-input")
      const chips = box(".chip-row")
      const tree = box("#syntax-tree")
      const scroller = document.querySelector<HTMLElement>(".tree-scroll")
      const toolbar = ["#prev-reading", "#reading-index", "#next-reading", "#compare-readings"].map(box)
      const lastLeaf = [...document.querySelectorAll("#syntax-tree .leaf")].pop()?.getBoundingClientRect() ?? null
      const problems: Array<string> = []
      if (
        input === null ||
        sentence === null ||
        chips === null ||
        tree === null ||
        scroller === null ||
        lastLeaf === null
      ) {
        return { ok: false, problems: ["missing parts"] }
      }
      const theses = [...document.querySelectorAll(".thesis")]
      const thesis = box("#thesis")
      if (theses.length !== 1 || thesis === null) problems.push(`${theses.length} theses on the page`)
      else if (thesis.bottom > sentence.top + 1)
        problems.push(`thesis (${thesis.bottom}) not above the sentence (${sentence.top})`)
      if (input.scrollWidth > input.clientWidth + 1)
        problems.push(`sentence clipped: ${input.scrollWidth} > ${input.clientWidth}`)
      if (sentence.bottom > chips.top + 1) problems.push(`sentence (${sentence.bottom}) not above chips (${chips.top})`)
      const tops = toolbar.map((b) => (b === null ? -1 : Math.round(b.top + b.height / 2)))
      if (tops.includes(-1) || Math.max(...tops) - Math.min(...tops) > 4)
        problems.push(`toolbar not one row: ${tops.join(",")}`)
      const heights = toolbar.filter((b) => b !== null).map((b) => Math.round(b!.height))
      if (scroller.scrollWidth > scroller.clientWidth + 1)
        problems.push(`tree scrolls: ${scroller.scrollWidth} > ${scroller.clientWidth}`)
      if (
        tree.right > document.documentElement.clientWidth + 0.5 ||
        lastLeaf.right > document.documentElement.clientWidth
      ) {
        problems.push(`tree cropped at ${Math.round(Math.max(tree.right, lastLeaf.right))}`)
      }
      if (tree.bottom > window.innerHeight)
        problems.push(`tree ends at ${Math.round(tree.bottom)} of ${window.innerHeight}`)
      const hint = document.querySelector(".scroll-hint")
      if (hint !== null && hint.getBoundingClientRect().width > 0)
        problems.push("scroll hint shown on the default sentence")
      return {
        ok: problems.length === 0,
        problems,
        sentenceBottom: Math.round(sentence.bottom),
        chipsTop: Math.round(chips.top),
        toolbarHeights: heights,
        treeBottom: Math.round(tree.bottom),
        treeRight: Math.round(tree.right),
        viewport: `${window.innerWidth}x${window.innerHeight}`,
      }
    })
    .then((result) => {
      if (!result.ok) throw new Error(`default telescope on a phone: ${JSON.stringify(result)}`)
      return `thesis above the sentence, sentence above chips, toolbar one row ${JSON.stringify(result.toolbarHeights)}px, tree whole to ${
        result.treeRight
      }px wide and ${result.treeBottom}px down of ${result.viewport}`
    })

/**
 * A desktop sheet's geometry: the plate head's and the thesis band's bottom hairlines (they must sit on one line), and
 * how close the longest visible code line comes to its pane's right edge (it must keep at least 8px clear). Fails
 * otherwise.
 */
const sheetGeometry = (page: Page) =>
  page
    .evaluate(() => {
      const bottom = (selector: string) =>
        document.querySelector(selector)?.getBoundingClientRect().bottom ?? Number.NaN
      const hairlineDelta = Math.abs(bottom(".plate-head") - bottom(".thesis-band"))
      let clearance = Number.POSITIVE_INFINITY
      for (const pre of document.querySelectorAll<HTMLElement>(".reading-code .code-pre")) {
        const edge = pre.getBoundingClientRect().right
        for (const line of pre.querySelectorAll(".code-line")) {
          const range = document.createRange()
          range.selectNodeContents(line)
          const rects = [...range.getClientRects()].filter((rect) => rect.width > 0)
          for (const rect of rects) clearance = Math.min(clearance, edge - rect.right)
        }
      }
      return { hairlineDelta, clearance }
    })
    .then(({ clearance, hairlineDelta }) => {
      const code = Number.isFinite(clearance) ? `code clears its pane by ${clearance.toFixed(1)}px` : "no code pane"
      if (!(hairlineDelta <= 0.05)) throw new Error(`the head hairlines are ${hairlineDelta}px apart across the spine`)
      if (clearance < 8) throw new Error(`a code line reaches its pane's right edge: ${code}`)
      return `hairlines ${hairlineDelta.toFixed(1)}px apart · ${code}`
    })

// ---------------------------------------------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------------------------------------------

interface Step {
  readonly name: string
  readonly ok: boolean
  readonly ms: number
  readonly detail: string
}

// ---------------------------------------------------------------------------------------------------------------
// The worker RPC, as the page sees it
// ---------------------------------------------------------------------------------------------------------------

/** One message the page posted to a worker, or a worker posted back. */
interface RpcEvent {
  readonly direction: "call" | "reply"
  readonly worker: string
  readonly tag: string
  readonly id: number | null
  readonly operation: string | null
  /** The parsed sentence, for a telescope call. */
  readonly sentence: string | null
  readonly hydrated: boolean
  readonly at: number
}

/**
 * Runs in every page before its scripts: names each Worker by its URL, wraps `Worker.prototype.postMessage` to log
 * each `Call`, and listens on each worker it posts to for the replies. The log is `window.__forkparseRpc`.
 */
const recordWorkerRpc = () => {
  type Log = Array<Record<string, unknown>>
  const scope = window as unknown as { __forkparseRpc?: Log; Worker: typeof Worker }
  const log: Log = (scope.__forkparseRpc = [])
  const urls = new WeakMap<Worker, string>()
  const listening = new WeakSet<Worker>()
  const Native = scope.Worker
  const hydrated = () => document.documentElement.dataset["hydrated"] === "true"
  const entry = (direction: string, worker: Worker, data: unknown) => {
    const message = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>
    const payload = message["payload"] as { input?: { sentence?: unknown } } | undefined
    log.push({
      direction,
      worker: urls.get(worker) ?? "",
      tag: typeof message["_tag"] === "string" ? message["_tag"] : "",
      id: typeof message["id"] === "number" ? message["id"] : null,
      operation: typeof message["operation"] === "string" ? message["operation"] : null,
      sentence: typeof payload?.input?.sentence === "string" ? payload.input.sentence : null,
      hydrated: hydrated(),
      at: performance.now(),
    })
  }
  scope.Worker = class extends Native {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options)
      urls.set(this, String(url))
    }
  }
  const post = Native.prototype.postMessage
  Native.prototype.postMessage = function (this: Worker, ...args: Parameters<Worker["postMessage"]>) {
    if (!listening.has(this)) {
      listening.add(this)
      this.addEventListener("message", (event) => entry("reply", this, event.data))
    }
    entry("call", this, args[0])
    return post.apply(this, args)
  } as Worker["postMessage"]
}

const rpcLog = (page: Page) =>
  page.evaluate(() => (window as unknown as { __forkparseRpc?: Array<RpcEvent> }).__forkparseRpc ?? [])

const main = async () => {
  const base = basePath(process.env["BASE_PATH"] ?? "/forkparse/")
  const appDir = fileURLToPath(new URL("../", import.meta.url))
  const outDir = process.env["OUT_DIR"] ?? ".tmp-shots"
  const out = `${isAbsolute(outDir) ? outDir : resolve(appDir, outDir)}/`
  mkdirSync(out, { recursive: true })
  const playwright = loadPlaywright()
  const server = await startServer(base)
  const problems: Array<Problem> = []
  const steps: Array<Step> = []
  const shots: Array<string> = []
  const folds: Record<string, string> = {}
  const step = async (name: string, body: () => Promise<string>) => {
    const started = Date.now()
    try {
      const detail = await body()
      steps.push({ name, ok: true, ms: Date.now() - started, detail })
    } catch (error) {
      steps.push({ name, ok: false, ms: Date.now() - started, detail: String(error).slice(0, 600) })
    }
  }
  const shot = async (page: Page, name: string, fullPage = false) => {
    await page.mouse.move(0, 0)
    await page.screenshot({ path: `${out}${name}`, fullPage })
    shots.push(name)
  }
  /**
   * A screenshot of a desktop page, after checking its figure is wholly above the fold, the hairlines under the plate
   * head and the thesis are one line across the spine, and no shown code line reaches its pane's right edge.
   */
  const desktopShot = async (page: Page, name: string, specimen: string) => {
    const where = await assertAboveFold(page, specimen).catch((error: unknown) => {
      folds[name] = `FAIL ${String(error)}`
      throw error
    })
    const sheet = await sheetGeometry(page)
    folds[name] = `${where} · ${sheet}`
    await shot(page, name)
    return where
  }
  let report: Record<string, unknown> = {}
  let hydrateMs = 0
  let workers: Array<string> = []
  let rawSsr: Record<string, unknown> = {}
  let workerRpc: Record<string, unknown> = {}
  try {
    // -- The raw server HTML, before any browser: genuine SSR, not a client render ----------------------------------
    await step("raw server HTML holds the tree and the parses before any script runs", async () => {
      const root = await (await fetch(server.url)).text()
      const redos = await (await fetch(`${server.url}?specimen=redos`)).text()
      rawSsr = {
        bytes: root.length,
        syntaxTree: root.includes('id="syntax-tree"'),
        twoValidParses: /<span class="parse-num">2<\/span> <span class="parse-label">valid parses<\/span>/.test(root),
        leaves: (root.match(/class="leaf[" ]/g) ?? []).length,
        highlightedParserLines: (root.match(/class="code-line is-fork"/g) ?? []).length,
        redosFlameStrip: redos.includes('id="flame-strip"'),
        redosCapped:
          /id="run-status"[^>]*data-status="capped"|data-status="capped"[^>]*id="run-status"/.test(redos) &&
          redos.includes("No match before 2,048-path cap"),
        namesEffscript: /effscript/i.test(root) || /effscript/i.test(redos),
        colophon: root.includes("colophon"),
      }
      if (rawSsr["namesEffscript"] !== false || rawSsr["colophon"] !== false) {
        throw new Error(`the server's HTML names the toolchain or keeps the colophon: ${JSON.stringify(rawSsr)}`)
      }
      if (rawSsr["syntaxTree"] !== true || rawSsr["twoValidParses"] !== true) {
        throw new Error(`the server's HTML lacks the parse: ${JSON.stringify(rawSsr)}`)
      }
      if (rawSsr["redosFlameStrip"] !== true || rawSsr["redosCapped"] !== true) {
        throw new Error(`the server's ReDoS HTML lacks the flame strip: ${JSON.stringify(rawSsr)}`)
      }
      return JSON.stringify(rawSsr)
    })
    const browser = await playwright.chromium.launch({ headless: true })
    try {
      // -- Desktop screenshots, each figure checked above the fold ----------------------------------------------
      for (const viewport of [
        { width: 1440, height: 900 },
        { width: 1280, height: 800 },
      ]) {
        const w = viewport.width
        const context = await browser.newContext({ viewport, colorScheme: "light" })
        try {
          await step(`shot 01-telescope-${w} and catalan`, async () => {
            const { page } = await open(context, server, "", problems)
            await settled(page)
            await desktopShot(page, `01-telescope-${w}.png`, "telescope")
            folds[`01-telescope-${w}.parser`] = await assertReadingsPane(page, true)
            await page.locator('[data-phrase="in the park"]').click()
            await waitText(page, "#parse-count", parses(5))
            await page.locator('[data-phrase="with a hat"]').click()
            await waitText(page, "#parse-count", parses(14))
            await settled(page)
            const name = w === 1440 ? "01-telescope-catalan-1440.png" : "01-telescope-catalan-1280.fold"
            const where =
              w === 1440 ? await desktopShot(page, name, "telescope") : await assertAboveFold(page, "telescope")
            folds[name] = where
            // At 14 readings the list scrolls in a short window, so the whole parser excerpt still ends above the fold.
            if (w === 1440) folds[`${name}.parser`] = await assertBottomAbove(page, "#parser-code", 900)
            if (w === 1440) {
              // Scrolled to reading 14, the last reading is whole and uncovered: no fade, no cue, and the frame keeps
              // its height. Scrolled back to the top, the fade and the cue return.
              const atScroll = async (to: number | "end") => {
                await page.evaluate((where) => {
                  const list = document.querySelector<HTMLElement>("#readings-ledger")
                  if (list !== null) list.scrollTop = where === "end" ? list.scrollHeight : where
                }, to)
                await new Promise((resolve) => setTimeout(resolve, 150))
                return ledgerOverflow(page)
              }
              const resting = await ledgerOverflow(page)
              const restingTruth = assertLedgerTruth(resting)
              const end = await atScroll("end")
              if (
                resting === null ||
                resting.marked !== "true" ||
                end === null ||
                end.marked !== "false" ||
                end.scrolls !== "true" ||
                end.fade ||
                end.cue !== null ||
                end.frameHeight !== resting.frameHeight ||
                end.lastNum !== "14" ||
                end.lastBottom > end.listBottom
              ) {
                throw new Error(
                  `reading 14 is still covered at the list's end, or its frame moved: ${JSON.stringify({ end, resting })}`
                )
              }
              await shot(page, "01-telescope-catalan-end-1440.png")
              const start = await atScroll(0)
              if (start === null || start.marked !== "true" || !start.fade || start.cue === null) {
                throw new Error(`the readings' fade and cue don't return when scrolled back: ${JSON.stringify(start)}`)
              }
              folds[`${name}.ledger-end`] =
                `at rest: ${restingTruth} · at the end: ${assertLedgerTruth(end)}, reading ` +
                `${end.lastNum} ${end.lastTop}–${end.lastBottom}px in a box ending at ${end.listBottom}px, frame ` +
                `${end.frameHeight}px as at rest · scrolled back: ${assertLedgerTruth(start)}`
            }
            return `${await textOf(page, "#parse-count")} · ${where}`
          })
          await step(`shot 02-timeflies-${w}`, async () => {
            const { page } = await open(context, server, "?specimen=timeflies", problems)
            await settled(page)
            const where = await desktopShot(page, `02-timeflies-${w}.png`, "timeflies")
            // Every row of the reading matrix whole above the fold, none sliced by the screen's edge.
            if (w === 1440) folds["02-timeflies-1440.matrix"] = await assertBottomAbove(page, "#pos-matrix", 892)
            return `${await textOf(page, "#parse-count")} · ${where}`
          })
          await step(`shot 03-precedence-${w} and fixed`, async () => {
            const { page } = await open(context, server, "?specimen=precedence", problems)
            await settled(page)
            const ambiguous =
              w === 1440
                ? await desktopShot(page, "03-precedence-1440.png", "precedence")
                : await assertAboveFold(page, "precedence")
            folds[`03-precedence-${w}.parser`] = await assertReadingsPane(page, w === 1440)
            if (w === 1440) folds["03-precedence-1440.excerpt"] = await assertParserExcerpt(page, 900)
            const values = await textOf(page, "#value-strip")
            await page.locator('[data-variant="fixed"]').click()
            await waitText(page, "#parse-count", parses(1))
            await settled(page)
            const fixed =
              w === 1440
                ? await desktopShot(page, "03-precedence-fixed-1440.png", "precedence")
                : await assertAboveFold(page, "precedence")
            if (w !== 1440)
              Object.assign(folds, { "03-precedence-1280.fold": ambiguous, "03-precedence-fixed-1280.fold": fixed })
            return `${values} → ${await textOf(page, "#gloss")} · ambiguous ${ambiguous} · fixed ${fixed}`
          })
          await step(`shot 04-redos-${w}, fixed and scaling`, async () => {
            const { page } = await open(context, server, "?specimen=redos", problems)
            await settled(page)
            const evil = await textOf(page, "#verdict")
            const action = await textOf(page, "#frame-inspector")
            const where = await desktopShot(page, `04-redos-${w}.png`, "redos")
            // The trace keeps its current row in view, whole and clear of the bottom fade, and the trace with its
            // scroll cue ends above the screen's bottom edge.
            const row = await page.evaluate(() => {
              const current = document.querySelector("#rewind-trace .is-current")?.getBoundingClientRect()
              const list = document.querySelector("#rewind-trace")?.getBoundingClientRect()
              const wrap = document.querySelector(".trace-wrap")
              const fade = wrap === null ? 0 : parseFloat(getComputedStyle(wrap, "::after").height) || 0
              return current === undefined || list === undefined || wrap === null
                ? null
                : {
                    step: document.querySelector("#rewind-trace .is-current .trace-step")?.textContent ?? "",
                    top: Math.round(current.top),
                    bottom: Math.round(current.bottom),
                    listTop: Math.round(list.top),
                    listBottom: Math.round(list.bottom),
                    fade: Math.round(fade),
                    wrapBottom: Math.round(wrap.getBoundingClientRect().bottom + window.scrollY),
                    cue: document.querySelector("#trace-cue")?.textContent ?? null,
                    viewport: window.innerHeight,
                  }
            })
            if (
              row === null ||
              row.top < row.listTop ||
              row.bottom > row.listBottom - row.fade ||
              row.bottom > row.viewport
            ) {
              throw new Error(`the trace's current row is cut: ${JSON.stringify(row)}`)
            }
            if (w === 1440 && (row.wrapBottom >= 892 || row.step !== "0013" || row.cue === null)) {
              throw new Error(
                `the trace doesn't end cleanly above 892px on row 0013 with its cue: ${JSON.stringify(row)}`
              )
            }
            folds[`04-redos-${w}.trace`] =
              `current row ${row.step} ${row.top}–${row.bottom}px in a trace ending at ${row.listBottom}px ` +
              `(fade ${row.fade}px), wrap ending at ${row.wrapBottom}px of ${row.viewport}px · ${row.cue ?? "no cue"}`
            // The matcher's 11-line excerpt is pinned whole under Rewind Trace | Live Regex, inside the first screen.
            const matcher = await page.evaluate(() => {
              const figure = document.querySelector("#matcher-code")
              const tabs = document.querySelector(".plate-tabs")
              const trace = document.querySelector(".trace-wrap")
              if (figure === null || tabs === null || trace === null) return null
              const box = figure.getBoundingClientRect()
              return {
                lines: figure.querySelectorAll(".code-line").length,
                caption: figure.querySelector(".code-title-text")?.textContent ?? "",
                tabs: tabs.textContent ?? "",
                top: Math.round(box.top + window.scrollY),
                bottom: Math.round(box.bottom + window.scrollY),
                belowTrace: box.top >= trace.getBoundingClientRect().bottom,
                lit: figure.querySelectorAll(".code-line.is-active").length,
              }
            })
            if (
              matcher === null ||
              matcher.caption !== "Matcher excerpt" ||
              matcher.tabs !== "Rewind TraceLive Regex" ||
              !matcher.belowTrace ||
              matcher.lit !== 1 ||
              (w === 1440 && (matcher.lines !== 11 || matcher.bottom >= 900))
            ) {
              throw new Error(
                `the matcher excerpt isn't pinned whole under the trace above the fold: ${JSON.stringify(matcher)}`
              )
            }
            folds[`04-redos-${w}.matcher`] =
              `${matcher.caption}: ${matcher.lines} lines, ${matcher.lit} lit, ` +
              `${matcher.top}–${matcher.bottom}px under ${matcher.tabs.replace("Trace", "Trace | ")}`
            const resting = await traceOverflow(page)
            folds[`04-redos-${w}.overflow`] = assertTraceTruth(resting)
            if (w === 1440) {
              // Scrolled to the very end, the last row is whole and uncovered: no fade, no cue, and the frame keeps
              // its height. Scrolled back to where it rested, the fade and the cue return.
              const atScroll = async (to: number | "end") => {
                await page.evaluate((where) => {
                  const list = document.querySelector<HTMLElement>("#rewind-trace")
                  if (list !== null) list.scrollTop = where === "end" ? list.scrollHeight : where
                }, to)
                await new Promise((resolve) => setTimeout(resolve, 150))
                return traceOverflow(page)
              }
              const end = await atScroll("end")
              const lastRow = await page.evaluate(() => {
                const list = document.querySelector("#rewind-trace")?.getBoundingClientRect()
                const rows = document.querySelectorAll("#rewind-trace .trace-row")
                const last = rows[rows.length - 1]?.getBoundingClientRect()
                return list === undefined || last === undefined
                  ? null
                  : { top: Math.round(last.top), bottom: Math.round(last.bottom), listBottom: Math.round(list.bottom) }
              })
              if (
                end === null ||
                resting === null ||
                end.marked !== "false" ||
                end.fade ||
                end.cue !== null ||
                end.wrapHeight !== resting.wrapHeight ||
                lastRow === null ||
                lastRow.bottom > lastRow.listBottom
              ) {
                throw new Error(
                  `the trace's end is still covered, or its frame moved: ${JSON.stringify({ end, lastRow, resting })}`
                )
              }
              const start = await atScroll(resting?.scrollTop ?? 0)
              if (start === null || start.marked !== "true" || !start.fade || start.cue === null) {
                throw new Error(`the trace's fade and cue don't return when scrolled back: ${JSON.stringify(start)}`)
              }
              folds["04-redos-1440.trace-end"] =
                `at the end: ${assertTraceTruth(end)}, last row ${lastRow.top}–${lastRow.bottom}px ` +
                `in a box ending at ${lastRow.listBottom}px, frame ${end.wrapHeight}px as at rest · scrolled back: ${assertTraceTruth(start)}`
              await page.evaluate(() => document.querySelector("#scaling")?.scrollIntoView({ block: "end" }))
              await page.evaluate(() => window.scrollBy(0, 24))
              await shot(page, "04-redos-scaling-1440.png")
              await page.evaluate(() => window.scrollTo(0, 0))
              await page.locator("#fix-regex").click()
              await waitText(page, "#pattern-display", "^/a\\+\\$/$")
              await waitText(page, "#verdict", "13 branches")
              await settled(page)
              await desktopShot(page, "04-redos-fixed-1440.png", "redos")
              // An old ?plate=code link lands on Rewind Trace, the matcher pinned below it as on any Plate 04 load.
              const code = await open(context, server, "?specimen=redos&plate=code", problems)
              await settled(code.page)
              await code.page.locator("#matcher-code").waitFor({ state: "visible", timeout: WAIT_MS })
              await code.page.locator("#rewind-trace").waitFor({ state: "visible", timeout: WAIT_MS })
              const selected = await code.page.locator('.plate-tabs [aria-selected="true"]').getAttribute("data-plate")
              if (selected !== "readings") throw new Error(`?plate=code selects ${selected}, not Rewind Trace`)
              folds["04-redos-1440.old-code-link"] =
                "?plate=code lands on Rewind Trace with the matcher excerpt pinned below"
            }
            return `${evil} · inspector lands on: ${action} · ${where}`
          })
          if (w === 1440) {
            await step(
              "trace 04: a ten-row trace, /b|c|d|e|f/ on ab, claims overflow only when its rows run past the box",
              async () => {
                const { page } = await open(context, server, "?specimen=redos&plate=grammar", problems)
                await settled(page)
                await page.locator("#grammar-source").waitFor({ state: "visible", timeout: WAIT_MS })
                await page.locator("#grammar-source").fill("b|c|d|e|f")
                await page.locator("#run-grammar").click()
                await waitText(page, "#pattern-display", "^/b\\|c\\|d\\|e\\|f/$")
                await settled(page)
                await page.locator("#subject-input").fill("ab")
                await page.locator("#subject-input").press("Enter")
                await waitText(page, "#subject-display", "^ab")
                await settled(page)
                await page.locator('[data-plate="readings"]').click()
                await page.locator("#rewind-trace").waitFor({ state: "visible", timeout: WAIT_MS })
                await new Promise((resolve) => setTimeout(resolve, 300))
                const short = await traceOverflow(page)
                folds["04-redos-1440.ten-row-trace"] = assertTraceTruth(short)
                await page.evaluate(() => document.querySelector(".trace-wrap")?.scrollIntoView({ block: "center" }))
                await shot(page, "04-redos-ten-row-trace-1440.png")
                return folds["04-redos-1440.ten-row-trace"]
              }
            )
            /** Runs `pattern` on `subject` through the editor and the subject bar, and waits for the run to show. */
            const runRegex = async (pattern: string, subject: string) => {
              const quote = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
              const { page } = await open(context, server, "?specimen=redos&plate=grammar", problems)
              await settled(page)
              await page.locator("#grammar-source").waitFor({ state: "visible", timeout: WAIT_MS })
              await page.locator("#grammar-source").fill(pattern)
              await page.locator("#run-grammar").click()
              await waitText(page, "#pattern-display", `^/${quote(pattern)}/$`)
              await settled(page)
              await page.locator("#subject-input").fill(subject)
              await page.locator("#subject-input").press("Enter")
              await waitText(page, "#subject-display", `^${quote(subject)} n = `)
              await settled(page)
              return page
            }
            /** The partition the inspector and the trace print for the run's match frame, as rendered. */
            const matchPartition = async (page: Page) => {
              await page.locator('[data-plate="readings"]').click()
              await page.locator("#rewind-trace .trace-match .trace-pick").first().click()
              await page.waitForFunction(
                () => document.querySelector("#frame-inspector .action-match") !== null,
                null,
                { timeout: WAIT_MS }
              )
              return page.evaluate(() => {
                const dd = document.querySelector<HTMLElement>("#frame-inspector .partition-text")!
                const note = document.querySelector<HTMLElement>("#rewind-trace .trace-match .trace-note")!
                // The text as laid out, against styled copies of it that keep (pre) and collapse (normal) its spaces.
                const widths = (element: HTMLElement) => {
                  const measure = (target: Node) => {
                    const range = document.createRange()
                    range.selectNodeContents(target)
                    return range.getBoundingClientRect().width
                  }
                  const probe = (whiteSpace: string) => {
                    const copy = element.cloneNode(true) as HTMLElement
                    copy.removeAttribute("id")
                    copy.style.cssText = `position:absolute;visibility:hidden;white-space:${whiteSpace}`
                    element.after(copy)
                    const width = measure(copy)
                    copy.remove()
                    return width
                  }
                  return { laid: measure(element), kept: probe("pre"), collapsed: probe("normal") }
                }
                return {
                  inspector: dd.innerText,
                  inspectorWhiteSpace: getComputedStyle(dd).whiteSpace,
                  inspectorWidths: widths(dd),
                  note: note.innerText,
                  noteWhiteSpace: getComputedStyle(note).whiteSpace,
                  noteWidths: widths(note),
                }
              })
            }
            await step('truth 04: (......) on a", "b prints one escaped capture, never two', async () => {
              const page = await runRegex("(......)", 'a", "b')
              const seen = await matchPartition(page)
              const want = String.raw`group 1: "a\", \"b"`
              if (seen.inspector !== want)
                throw new Error(`inspector reads ${JSON.stringify(seen.inspector)}, not ${want}`)
              if (!seen.note.endsWith(want)) throw new Error(`trace note reads ${JSON.stringify(seen.note)}`)
              return `inspector ${seen.inspector} · trace ${seen.note}`
            })
            await step("truth 04: (.+) on a  b keeps both spaces in the inspector and the trace", async () => {
              const page = await runRegex("(.+)", "a  b")
              const seen = await matchPartition(page)
              const want = 'group 1: "a  b"'
              const kept = (w: { laid: number; kept: number; collapsed: number }) =>
                Math.abs(w.laid - w.kept) < 0.5 && w.laid - w.collapsed > 3
              if (seen.inspector !== want || !kept(seen.inspectorWidths)) {
                throw new Error(`inspector collapses: ${JSON.stringify(seen)}`)
              }
              if (!seen.note.endsWith(want) || !kept(seen.noteWidths))
                throw new Error(`trace note collapses: ${JSON.stringify(seen)}`)
              return `inspector ${JSON.stringify(seen.inspector)} white-space ${seen.inspectorWhiteSpace}, ${seen.inspectorWidths.laid.toFixed(
                1
              )}px laid = ${seen.inspectorWidths.kept.toFixed(1)}px kept vs ${seen.inspectorWidths.collapsed.toFixed(1)}px collapsed · trace ${JSON.stringify(seen.note)} white-space ${seen.noteWhiteSpace}, ${seen.noteWidths.laid.toFixed(
                1
              )}px laid = ${seen.noteWidths.kept.toFixed(1)}px kept vs ${seen.noteWidths.collapsed.toFixed(1)}px collapsed`
            })
            await step("truth 04: a sampled run that kept its match says so in the flame-strip caption", async () => {
              const page = await runRegex("a?a?a?a?a?a?b|aaaaaaa?$", "aaaaaa")
              const note = await textOf(page, "#flame-note")
              const want =
                /^Showing [\d,]+ of [\d,]+ paths \(buckets of up to [\d,]+\): each bucket shows the match if it contains one, otherwise its deepest rewind\. Grey prefixes are inherited through forks without re-running; green marks the match and red marks work down to a mismatch\.$/
              if (!want.test(note)) throw new Error(`flame note reads ${JSON.stringify(note)}`)
              const matches = await page.locator("#flame-strip .flame-path.is-match").count()
              if (matches < 1) throw new Error("no matched path drawn")
              return `${note} · ${matches} matched bar drawn`
            })
            await step(
              "truth 04: a valid regex on a 33-character subject is a run error, never a syntax error",
              async () => {
                const { page } = await open(context, server, "?specimen=redos&plate=grammar", problems)
                await settled(page)
                await page.locator("#subject-input").fill("a".repeat(33))
                await page.locator("#subject-input").press("Enter")
                await waitText(page, "#editor-error", "At most 32 input characters")
                const badge = await textOf(page, "#dirty-badge")
                const chip = await textOf(page, "#editor-error .editor-error-line")
                if (/syntax/i.test(badge) || /syntax/i.test(chip)) throw new Error(`badge ${badge} · chip ${chip}`)
                const error = await textOf(page, "#editor-error")
                return `badge "${badge}" · alert "${error}"`
              }
            )
            await step("shot 05-engine-dialog-1440: How it works", async () => {
              const { page } = await open(context, server, "", problems)
              await settled(page)
              await page.locator("#inspect-engine").click()
              await page.locator(".dialog-popup").waitFor({ state: "visible", timeout: WAIT_MS })
              await new Promise((resolve) => setTimeout(resolve, 400))
              await shot(page, "05-engine-dialog-1440.png")
              // The whole handler, both continuation calls included, sits in the dialog's first screen, unscrolled and
              // above the body's 16px bottom fade: no line sliced at the border.
              const calls = await page.evaluate(() => {
                const body = document.querySelector(".dialog-body")?.getBoundingClientRect()
                const lines = [...document.querySelectorAll("#engine-0-code .code-line")]
                const lineOf = (text: string) =>
                  lines.find((line) => line.textContent?.includes(text))?.getBoundingClientRect()
                const resume = lineOf("k.resume(alt)")
                const abort = lineOf("k.abort(reason)")
                return {
                  lines: lines.length,
                  resume: Math.round(resume?.bottom ?? -1),
                  abort: Math.round(abort?.bottom ?? -1),
                  last: Math.round(lines[lines.length - 1]?.getBoundingClientRect().bottom ?? -1),
                  clear: Math.round((body?.bottom ?? -1) - 16),
                  popupBottom: Math.round(
                    document.querySelector(".dialog-popup")?.getBoundingClientRect().bottom ?? -1
                  ),
                }
              })
              if (calls.resume < 0 || calls.abort < 0 || calls.last < 0 || calls.last > calls.clear) {
                throw new Error(`the handler isn't whole in the dialog's first screen: ${JSON.stringify(calls)}`)
              }
              const plumbing = await assertNoPlumbing(page)
              return `${await page.locator(".dialog-popup .code").count()} code blocks · ${await page
                .locator(".dialog-jump")
                .count()} jump links · ${await page.locator(".dialog-popup .tok-abort").count()} crimson tokens · ${await page
                .locator(".dialog-popup .tok-keyword")
                .count()} keyword tokens · k.resume(alt) ends at ${calls.resume}px, k.abort(reason) at ${calls.abort}px, the handler's last of ${calls.lines} lines at ${calls.last}px, above the fade at ${calls.clear}px of a dialog ending at ${calls.popupBottom}px · branches resumed ${await textOf(page, "#proof-resumes")}, branches unwound ${await textOf(
                page,
                "#proof-aborts"
              )}, cleanups ${await textOf(page, "#proof-finally")}, errors caught ${await textOf(page, "#proof-catch")} · ${plumbing}`
            })
            await step("shot 05b-live-grammar-1440: the highlighted editor", async () => {
              const { page } = await open(context, server, "?specimen=precedence&plate=grammar", problems)
              await settled(page)
              await page.locator("#grammar-source").waitFor({ state: "visible", timeout: WAIT_MS })
              await page.locator("#grammar-source").click()
              // Shown at rest: the click proves the field is live, then focus leaves it, so no focus ring is drawn.
              await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
              await page.evaluate(() => document.querySelector(".editor")?.scrollIntoView({ block: "center" }))
              const resting = await page.evaluate(() => document.querySelector(".editor-scroll:focus-within") === null)
              if (!resting) throw new Error("the Live Grammar is still focused for its resting shot")
              await shot(page, "05b-live-grammar-1440.png")
              // The highlighted layer lines up with the field: same text, same box.
              const layers = await page.evaluate(() => {
                const field = document.querySelector<HTMLTextAreaElement>("#grammar-source")
                const layer = document.querySelector<HTMLElement>(".editor-highlight")
                if (field === null || layer === null) return null
                const a = field.getBoundingClientRect()
                const b = layer.getBoundingClientRect()
                return {
                  sameText: layer.textContent === `${field.value}\n `,
                  dx: Math.round(Math.abs(a.left - b.left)),
                  dy: Math.round(Math.abs(a.top - b.top)),
                  transparent: getComputedStyle(field).color,
                  tokens: layer.querySelectorAll("span").length,
                }
              })
              if (layers === null || !layers.sameText || layers.dx > 1 || layers.dy > 1 || layers.tokens === 0) {
                throw new Error(`the highlight doesn't sit under the field: ${JSON.stringify(layers)}`)
              }
              return JSON.stringify(layers)
            })
            await step("visible-text-desktop.txt", async () => {
              const { page } = await open(context, server, "", problems)
              await settled(page)
              const text = await page.evaluate(() => document.body.innerText)
              writeFileSync(`${out}visible-text-desktop.txt`, `${text}\n`)
              return `${text.length} characters · ${await assertNoPlumbing(page)}`
            })
          }
        } finally {
          await context.close()
        }
      }
      const phone = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        colorScheme: "light",
      })
      try {
        for (const [name, path, specimen] of [
          ["06-mobile-telescope-390.png", "", "telescope"],
          ["07-mobile-timeflies-390.png", "?specimen=timeflies", "timeflies"],
          ["08-mobile-precedence-390.png", "?specimen=precedence", "precedence"],
          ["09-mobile-redos-390.png", "?specimen=redos", "redos"],
        ] as const) {
          await step(`shot ${name.replace(".png", "")}`, async () => {
            const { page } = await open(phone, server, path, problems)
            await settled(page)
            const where = await phoneFold(page, specimen)
            folds[name] = where
            await shot(page, name)
            const phoneLayout = specimen === "telescope" ? await defaultTelescopeOnPhone(page) : ""
            if (specimen === "telescope") {
              const text = await page.evaluate(() => document.body.innerText)
              writeFileSync(`${out}visible-text-mobile.txt`, `${text}\n`)
            }
            const small = await smallTargets(page)
            const { clientWidth, offenders, scrollWidth } = await overflowOf(page)
            if (scrollWidth > clientWidth || offenders.length > 0) {
              throw new Error(`overflow: scrollWidth ${scrollWidth} > ${clientWidth}: ${offenders.join(", ")}`)
            }
            if (small.length > 0) throw new Error(`touch targets under 40px: ${small.join(", ")}`)
            return `${where} · every touch target ≥ 40px · ${scrollWidth} ≤ ${clientWidth}${phoneLayout === "" ? "" : ` · ${phoneLayout}`}`
          })
        }
      } finally {
        await phone.close()
      }

      // -- Cold-start probe ----------------------------------------------------------------------------------------
      const fresh = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" })
      try {
        await fresh.addInitScript(recordWorkerRpc)
        const opened = await open(fresh, server, "", problems)
        const { page } = opened
        hydrateMs = opened.hydrateMs
        workers = opened.workers
        /** RPC events logged before the first interaction: the hydrated page adopted the server's run. */
        let hydratedLog = 0
        await step("server-rendered parses on a cold load", async () => {
          await waitText(page, "#parse-count", parses(2))
          hydratedLog = (await rpcLog(page)).length
          return `${await textOf(page, "#parse-count")} · ${await textOf(page, "#gloss")} · hydrated in ${opened.hydrateMs} ms`
        })
        await step("telescope: + phrases walk the Catalan numbers 2 → 5 → 14 → 42", async () => {
          const seen = [await textOf(page, "#parse-count")]
          for (const [phrase, expected] of [
            ["in the park", 5],
            ["with a hat", 14],
            ["on the hill", 42],
          ] as const) {
            await page.locator(`[data-phrase="${phrase}"]`).click()
            await waitText(page, "#parse-count", parses(expected))
            seen.push(await textOf(page, "#parse-count"))
          }
          const ledger = await page.locator("#readings-ledger .ledger-row").count()
          return `${seen.join(" → ")} · ledger rows ${ledger} · ${await textOf(page, "#telemetry")}`
        })
        await step("the post-hydration parses ran in a live Web Worker", async () => {
          const vm = workers.filter((url) => url.includes("parse.worker"))
          if (vm.length === 0) throw new Error(`no parse worker started: ${JSON.stringify(workers)}`)
          const log = (await rpcLog(page)).slice(hydratedLog).filter((event) => event.worker.includes("parse.worker"))
          const calls = log.filter(
            (event) => event.direction === "call" && event.tag === "Call" && event.operation === "Parse"
          )
          const pairs = calls.map((call) => {
            const reply = log.find(
              (event) => event.direction === "reply" && event.id === call.id && event.at >= call.at
            )
            return {
              id: call.id,
              sentence: call.sentence,
              hydrated: call.hydrated,
              reply: reply?.tag ?? null,
              ms: reply === undefined ? null : Math.round(reply.at - call.at),
            }
          })
          const park = pairs.find(
            (pair) => pair.hydrated && pair.reply === "Success" && (pair.sentence ?? "").includes("in the park")
          )
          workerRpc = {
            worker: vm.map((url) => url.replace(/^.*\//, "")),
            callsBeforeInteraction: hydratedLog,
            postHydrationParseCalls: calls.length,
            successes: pairs.filter((pair) => pair.reply === "Success").length,
            pairs,
            plusInThePark: park ?? null,
          }
          if (park === undefined) {
            throw new Error(
              `no post-hydration Parse call for "+ in the park" got a Success with its id: ${JSON.stringify(pairs)}`
            )
          }
          return `${vm.length} parse worker(s); ${calls.length} post-hydration Parse calls, ${
            pairs.filter((pair) => pair.reply === "Success").length
          } Success replies with matching ids; "+ in the park" = call #${park.id} → Success #${park.id} in ${park.ms} ms`
        })
        await step("telescope: an applied phrase toggles back out", async () => {
          await page.locator('[data-phrase="on the hill"]').click()
          await waitText(page, "#parse-count", parses(14))
          const label = await textOf(page, '[data-phrase="on the hill"]')
          await page.locator('[data-phrase="on the hill"]').click()
          await waitText(page, "#parse-count", parses(42))
          return `✓ on the hill → 14 parses, chip reads "${label}" → 42 again`
        })
        await step("telescope: next reading, compare, and Reset back to 2", async () => {
          await page.locator("#next-reading").click()
          await waitText(page, "#reading-index", "^2 / 42$")
          await page.locator("#compare-readings").click()
          await page.locator(".compare-arc").first().waitFor({ state: "attached", timeout: WAIT_MS })
          const arcs = await page.locator(".compare-arc").count()
          await page.locator("#reset-sentence").click()
          await waitText(page, "#parse-count", parses(2))
          return `${arcs} dashed compare arc(s); reset → ${await textOf(page, "#parse-count")}`
        })
        await step("telescope: type a sentence", async () => {
          await page.locator("#sentence-input").fill("I saw the dog near the man with a hat")
          const lit = await page.locator("#sentence-input-submit.is-edited").count()
          await page.locator("#sentence-input").press("Enter")
          await waitText(page, "#parse-count", parses(5))
          return `Parse lit while edited: ${lit === 1} · ${await textOf(page, "#gloss")}`
        })
        await step("specimen tab: 02 Time Flies, presets", async () => {
          await page.locator('[data-specimen="timeflies"]').click()
          await waitText(page, "#parse-count", parses(4))
          const first = await textOf(page, "#parse-count")
          await page.locator('[data-preset="fruit flies like a banana"]').click()
          await waitText(page, "#parse-count", parses(2))
          await page.locator('[data-preset="flying planes can be dangerous"]').click()
          await waitText(page, "#gloss", "flying")
          return `${first}; fruit flies → 2; flying planes → ${await textOf(page, "#parse-count")} · url ${page.url()}`
        })
        await step("specimen tab: 03 Precedence, every variant", async () => {
          await page.locator('[data-specimen="precedence"]').click()
          await waitText(page, "#parse-count", parses(5))
          const seen = [`ambiguous ${await textOf(page, "#value-strip")}`]
          await page.locator('[data-value-reading="3"]').click()
          await waitText(page, "#reading-index", "^4 / 5$")
          seen.push(`chip 4 → ${await textOf(page, "#reading-index")}`)
          for (const [variant, expected] of [
            ["fixed", 1],
            ["dangling", 2],
            ["danglingFixed", 1],
          ] as const) {
            await page.locator(`[data-variant="${variant}"]`).click()
            await waitText(page, "#parse-count", parses(expected))
            seen.push(`${variant} ${await textOf(page, "#parse-count")}`)
          }
          return seen.join(" · ")
        })
        await step("Live Grammar: edit the BNF and run it in the VM", async () => {
          await page.locator('[data-variant="ambiguous"]').click()
          await waitText(page, "#parse-count", parses(5))
          await page.locator('[data-plate="grammar"]').click()
          await page.locator("#grammar-source").waitFor({ state: "visible", timeout: WAIT_MS })
          await page.locator("#grammar-source").fill("E -> E + E | E * E | E - E | num")
          await waitText(page, "#dirty-badge", "Edited · not run")
          await page.locator("#run-grammar").click()
          await waitText(page, "#dirty-badge", "Running yours")
          await settled(page)
          const custom = await textOf(page, "#parse-count")
          await page.locator("#grammar-source").fill("S -> 'A' A\nA -> num")
          await page.locator("#run-grammar").click()
          await settled(page)
          await page.locator("#expression-input").fill("A 1")
          await page.locator("#expression-input").press("Enter")
          await waitText(page, "#parse-count", parses(1))
          const quoted = await textOf(page, "#gloss")
          await page.locator("#grammar-source").fill("E -> E + E |\nT -> num")
          await page.locator("#run-grammar").click()
          await page.locator("#editor-error").waitFor({ state: "visible", timeout: WAIT_MS })
          const error = await textOf(page, "#editor-error")
          await page.locator("#reset-grammar").click()
          await settled(page)
          return `custom grammar → ${custom}; S -> 'A' A on "A 1" → ${quoted}; broken grammar → "${error}"`
        })
        await step("Live Grammar: Tab indents in place, and the highlight follows", async () => {
          await page.locator("#grammar-source").click()
          // The caret at the very start, then Tab: two spaces in, the caret after them, focus kept.
          const before = await page.evaluate(() => {
            const field = document.querySelector<HTMLTextAreaElement>("#grammar-source")!
            field.setSelectionRange(0, 0)
            return field.value
          })
          await page.locator("#grammar-source").press("Tab")
          await page
            .waitForFunction(
              (text) => document.querySelector<HTMLTextAreaElement>("#grammar-source")?.value === `  ${text}`,
              before,
              {
                timeout: WAIT_MS,
              }
            )
            .catch(() => undefined)
          const after = await page.evaluate((text) => {
            const field = document.querySelector<HTMLTextAreaElement>("#grammar-source")
            return {
              focused: document.activeElement === field,
              indented: field?.value === `  ${text}`,
              caret: field?.selectionStart ?? -1,
              layer: document.querySelector(".editor-highlight")?.textContent === `${field?.value ?? ""}\n `,
            }
          }, before)
          if (!after.focused || !after.indented || after.caret !== 2 || !after.layer) {
            throw new Error(`Tab didn't indent in place: ${JSON.stringify(after)}`)
          }
          await page.locator("#reset-grammar").click()
          await settled(page)
          return JSON.stringify(after)
        })
        await step("specimen tab: 04 ReDoS, lengths, presets, Fix, scrubber, trace, verbatim subject", async () => {
          await page.locator('[data-specimen="redos"]').click()
          await page.locator('[data-plate="readings"]').click()
          await waitText(page, "#verdict", "path cap")
          const seen = [`n=12 ${await textOf(page, "#telemetry")}`]
          seen.push(`lands on ${await textOf(page, "#step-count")}`)
          await page.locator('[data-length="8"]').click()
          await waitText(page, "#verdict", "511 branches")
          seen.push(`n=8 ${await textOf(page, "#verdict")}`)
          await page.locator('[data-preset="overlap"]').click()
          await waitText(page, "#pattern-display", "a\\|aa")
          await settled(page)
          seen.push(`overlap ${await textOf(page, "#telemetry")}`)
          await page.locator('#rewind-trace [data-step="1"]').click()
          await waitText(page, "#step-count", "^STEP 2 ")
          seen.push(`trace row 2 → ${await textOf(page, "#frame-inspector")}`)
          await page.locator("#fix-regex").click()
          await waitText(page, "#verdict", "9 branches")
          seen.push(`fixed ${await textOf(page, "#verdict")}`)
          await page.locator("#step-scrubber").fill("6")
          await waitText(page, "#step-count", "^STEP 7 ")
          await page.locator("#step-next").click()
          await waitText(page, "#step-count", "^STEP 8 ")
          seen.push(`scrubber+› ${await textOf(page, "#frame-inspector")}`)
          await page.locator("#subject-input").fill("aa  a")
          await page.locator("#subject-input").press("Enter")
          await waitText(page, "#subject-display", "aa  a")
          await settled(page)
          seen.push(`subject "aa  a" → ${await textOf(page, "#verdict")}`)
          const trace = await page.locator("#rewind-trace .trace-pick").count()
          return `${seen.join(" · ")} · ${trace} clickable trace rows`
        })
        await step("Back walks the history: the plate, then the previous specimen", async () => {
          await page.goBack()
          await page
            .locator('[data-plate="grammar"][aria-selected="true"]')
            .waitFor({ state: "attached", timeout: WAIT_MS })
          const first = page.url()
          await page.goBack()
          await page
            .locator('[data-specimen="precedence"][aria-selected="true"]')
            .waitFor({ state: "attached", timeout: WAIT_MS })
          await settled(page)
          return `${first} → ${page.url()} · ${await textOf(page, "#parse-count")}`
        })
        await step("How it works opens from the readings' code, jumps and closes", async () => {
          await page.locator('[data-plate="readings"]').click()
          await page.locator("#open-engine").click()
          await page.locator(".dialog-popup").waitFor({ state: "visible", timeout: WAIT_MS })
          const blocks = await page.locator(".dialog-popup .code").count()
          await page.locator('.dialog-jump[href="#engine-4"]').click()
          await page.locator(".dialog-popup").waitFor({ state: "visible", timeout: WAIT_MS })
          await page.locator("#close-engine").click()
          await page.locator(".dialog-popup").waitFor({ state: "detached", timeout: WAIT_MS })
          return `${blocks} code blocks, jumped to the regex matcher, closed`
        })
      } finally {
        await fresh.close()
      }
      for (const viewport of [
        { width: 1440, height: 900 },
        { width: 1280, height: 800 },
        { width: 390, height: 844 },
      ]) {
        const context = await browser.newContext({ viewport, colorScheme: "light", isMobile: viewport.width < 600 })
        try {
          for (const path of [
            "",
            "?specimen=timeflies",
            "?specimen=precedence&plate=grammar",
            "?specimen=redos&plate=grammar",
            "?plate=engine",
          ]) {
            await step(`no horizontal overflow at ${viewport.width} on /${path}`, async () => {
              const { page } = await open(context, server, path, problems)
              await settled(page)
              const { clientWidth, offenders, scrollWidth } = await overflowOf(page)
              if (scrollWidth > clientWidth || offenders.length > 0) {
                throw new Error(`scrollWidth ${scrollWidth} > clientWidth ${clientWidth}: ${offenders.join(", ")}`)
              }
              return `${scrollWidth} ≤ ${clientWidth}`
            })
          }
        } finally {
          await context.close()
        }
      }
      await step("← All 10 Demos leaves the app for the site root, as a plain link", async () => {
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" })
        try {
          const { page } = await open(context, server, "", problems)
          await settled(page)
          const href = await page.locator("a.back-demos").getAttribute("href")
          await page.locator("a.back-demos").click()
          await page.waitForFunction(() => location.pathname === "/", null, { timeout: WAIT_MS })
          return `href ${href} → ${new URL(page.url()).pathname} (a full page load, outside ${base})`
        } finally {
          await context.close()
        }
      })
      await step("an unknown page is a 404", async () => {
        const response = await fetch(`${server.url}nowhere`)
        const body = await response.text()
        if (response.status !== 404 || !body.includes("Nothing here")) throw new Error(`status ${response.status}`)
        return `status ${response.status}`
      })
      report = {
        base,
        viewport: "1440x900",
        hydrateMs,
        rawSsr,
        workerRpc,
        vmWorkers: workers.filter((url) => url.includes("parse.worker")).map((url) => url.replace(/^.*\//, "")),
        folds,
        steps,
        problems,
        shots,
        ok: problems.length === 0 && steps.every((entry) => entry.ok),
      }
    } finally {
      await browser.close().catch((error: unknown) => console.error("Closing the browser failed:", error))
    }
  } finally {
    await stopServer(server.process)
  }
  writeFileSync(`${out}cold-start-probe.json`, `${JSON.stringify(report, null, 2)}\n`)
  console.log(JSON.stringify({ ok: report["ok"], hydrateMs, steps, problems }, null, 2))
  if (report["ok"] !== true) process.exitCode = 1
}

await main()
