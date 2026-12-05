/**
 * The 24px vertical rhythm and 24px horizontal Swiss grid gate for the forkcheck studio, run against the built app
 * as it ships: `src/server.ts` serving `dist/`, with every page rendered on the server and hydrated in Chromium.
 *
 *     BASE_PATH=/forkcheck/web/ pnpm build
 *     BASE_PATH=/forkcheck/web/ PLAYWRIGHT_PATH=/path/to/node_modules/playwright node scripts/verify-rhythm.ts
 *
 * For each viewport (1440x900, 1280x800), variant (buggy, fixed), theme (dark, light) and view (swimlane, tree,
 * timeline), it loads the studio's URL, waits for hydration and the check, and asserts:
 *
 *   1. Vertical: no line off the 24px baseline grid, the largest drift at most 1px, and no heat band drawn.
 *   2. Horizontal: no page overflow or clipped control, the top bar 48px tall, and plumb shear at most 1px.
 *   3. Tree framing: on the small complete trees, the fitted tree clips nowhere and sits centered.
 *
 * Then it checks the minified client and check worker as built: the page spawns `check.worker`, the worker loads the
 * ForkScript VM, and an edited model, a tree expansion and a probe each come back from the worker with a verdict.
 *
 * Then the Stage 2 features, on `cache-stampede`, each with its own rhythm audit:
 *
 *   4. Live stack pins: both actors pinned in the editor, and scrubbed to the writer's turn, the reader's captured
 *      `loaded` local in the inspector's live actor stacks.
 *   5. Find All: the switch turns the verdict's tally to `2 failing paths · 8 passed` and the tree into a heatmap,
 *      the root's badge reading `2✗ · 8✓`; the same URL loaded fresh renders it on the server and hydrates it.
 *   6. Lockstep playback: Play in the tree's own bar (the tree has no playbar over it) walks the steps on the tree,
 *      its playhead moving down the path, and on the swimlane, and stops at the last step.
 *   7. VM Peek: the dialog shows its eight counters, non-zero continuations captured and resumed and CoW worlds
 *      forked, lights the handler clause of the selected step, steps the trace once per ← (the page's own shortcut
 *      stays out) and by its → button, and closes on Escape, handing focus back to the VM Peek button.
 *   8. Light theme: every swimlane color reads at 4.5:1 or more against the page, the panels and the code, and the
 *      running actor's pill text reads at 4.5:1 or more on each.
 *
 * The editor footer, the playback bar (over the swimlane; absent over the tree, whose own bar holds Play), the top
 * bar and the verdict's first line must each stay one bar tall at both viewports. The rhythm grid has no button in the page: the gate turns it on through stored preferences. Any
 * console error or uncaught page error, hydration mismatches included, fails the gate.
 *
 * Playwright isn't a dependency of the app; `PLAYWRIGHT_PATH` points at an installed copy. The script loads it, then
 * starts the server, then the browser, and releases each in reverse order whatever fails: a missing Playwright, a
 * server that never answers, a browser that won't launch or close. No server process outlives it.
 */
import { type ChildProcess, spawn } from "node:child_process"
import { once } from "node:events"
import { createRequire } from "node:module"
import { createServer } from "node:net"
import { fileURLToPath } from "node:url"

// ---------------------------------------------------------------------------
// The slice of Playwright this script uses
// ---------------------------------------------------------------------------

interface Locator {
  click(): Promise<void>
  count(): Promise<number>
  textContent(): Promise<string | null>
  press(key: string): Promise<void>
  fill(value: string): Promise<void>
  getAttribute(name: string): Promise<string | null>
  first(): Locator
}
interface Page {
  goto(url: string, options?: { waitUntil?: "load" | "domcontentloaded" }): Promise<unknown>
  waitForSelector(
    selector: string,
    options?: { timeout?: number; state?: "attached" | "detached" | "visible" }
  ): Promise<unknown>
  waitForFunction(fn: string, arg?: unknown, options?: { timeout?: number }): Promise<unknown>
  waitForTimeout(ms: number): Promise<void>
  evaluate<T>(fn: string): Promise<T>
  locator(selector: string): Locator
  readonly keyboard: { press(key: string): Promise<void> }
  selectOption(selector: string, value: string): Promise<unknown>
  on(event: "console", listener: (message: { type(): string; text(): string }) => void): void
  on(event: "pageerror", listener: (error: Error) => void): void
  on(event: "worker", listener: (worker: { url(): string }) => void): void
}
interface BrowserContext {
  newPage(): Promise<Page>
  addInitScript(script: string): Promise<void>
  close(): Promise<void>
}
interface Browser {
  newContext(options: {
    viewport: { width: number; height: number }
    colorScheme: "dark" | "light"
  }): Promise<BrowserContext>
  close(): Promise<void>
}
interface Playwright {
  readonly chromium: { launch(options: { headless: boolean }): Promise<Browser> }
}

// ---------------------------------------------------------------------------
// The audits' reports, as `RhythmOverlay.ts` installs them on `window`
// ---------------------------------------------------------------------------

interface VerticalAudit {
  readonly score: number
  readonly totalLines: number
  readonly offGridCount: number
  readonly severeCount: number
  readonly maxAbsDriftPx: number
  readonly offenders: ReadonlyArray<{
    readonly surface: string
    readonly selector: string
    readonly text: string
    readonly baselineY: number
    readonly driftPx: number
  }>
}
interface HorizontalAudit {
  readonly topbarHeight: number
  readonly overflowX: number
  readonly clippedCount: number
  readonly clipped: ReadonlyArray<unknown>
  readonly leftShears: Record<string, number | null>
  readonly rightShears: Record<string, number | null>
  readonly maxShearPx: number
}
interface Framing {
  /** Whether the fitted tree fits in the viewport. A larger tree is framed around its focus at a readable scale. */
  readonly fits: boolean
  readonly clippedLeft: number
  readonly clippedRight: number
  readonly clippedTop: number
  readonly clippedBottom: number
  readonly centerOffsetPx: number
}
interface CheckRecord {
  readonly name: string
  readonly viewport: string
  readonly heatmapBands: number
  readonly vertical: VerticalAudit
  readonly horizontal: HorizontalAudit
  readonly framing: Framing | null
  readonly framingRequired: boolean
}

const VIEWPORTS = [
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
] as const
const VARIANTS = ["buggy", "fixed"] as const
const THEMES = ["dark", "light"] as const
const VIEWS = [
  { label: "Swimlane", tab: "swimlane", treeMode: "tree", ready: ".swim-rows, .view-swimlane .empty-msg" },
  { label: "Tree", tab: "tree", treeMode: "tree", ready: ".stree-svg" },
  { label: "Timeline", tab: "tree", treeMode: "timeline", ready: ".spine-list, #tree-viewport .empty-msg" },
] as const
const MODEL = "outbox-relay"
/** The first scenario, which the URL leaves out. */
const DEFAULT_MODEL = "fencing-lock"
/** Small complete trees, reached through the scenario picker. `cache-stampede` must fit whole. */
const FRAMED_MODELS = ["cache-stampede", "fencing-lock"] as const
const MUST_FIT = new Set<string>(["cache-stampede"])

const MAX_DRIFT_PX = 1
const MAX_SHEAR_PX = 1
const MAX_CLIP_PX = 2
const MAX_CENTER_OFFSET_PX = 12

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

/** How long one readiness request may take, and how long the server has to answer at all. */
const READY_FETCH_MS = 2_000
const READY_DEADLINE_MS = 30_000
/** How long a stopped server has to exit before it is killed. */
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
      if (child.exitCode !== null) throw new Error(`server.ts exited with ${child.exitCode}`)
      const ok = await fetch(url, { signal: AbortSignal.timeout(READY_FETCH_MS) }).then(
        (response) => response.ok,
        () => false
      )
      if (ok) return { url, process: child }
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error(`server.ts didn't answer at ${url} within ${READY_DEADLINE_MS}ms`)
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

const framingOf = (page: Page) =>
  page.evaluate<Framing | null>(`(() => {
    const vp = document.querySelector("#tree-viewport")?.getBoundingClientRect()
    const world = document.querySelector(".stree-world")?.getBoundingClientRect()
    const rootLabel = document.querySelector(".stree-root-label")?.getBoundingClientRect()
    if (!vp || !world) return null
    const top = rootLabel ? Math.min(rootLabel.top, world.top) : world.top
    return {
      fits: world.width <= vp.width + 1 && world.height <= vp.height + 1,
      clippedLeft: Math.max(0, Math.round(vp.left - world.left)),
      clippedRight: Math.max(0, Math.round(world.right - vp.right)),
      clippedTop: Math.max(0, Math.round(vp.top - top)),
      clippedBottom: Math.max(0, Math.round(world.bottom - vp.bottom)),
      centerOffsetPx: Math.round(Math.abs((world.left + world.right) / 2 - (vp.left + vp.right) / 2))
    }
  })()`)

/** Runs `use` with the server and a browser, releasing both, in reverse order, however it ends. */
const withServerAndBrowser = async <A>(
  playwright: Playwright,
  base: string,
  use: (server: Server, browser: Browser) => Promise<A>
): Promise<A> => {
  const server = await startServer(base)
  try {
    const browser = await playwright.chromium.launch({ headless: true })
    try {
      return await use(server, browser)
    } finally {
      await browser.close().catch((error: unknown) => console.error("Closing the browser failed:", error))
    }
  } finally {
    await stopServer(server.process)
  }
}

interface WorkerRecord {
  readonly spawned: ReadonlyArray<string>
  readonly vm: string | null
  /** Whether the hydrated editor's textarea holds the server-rendered model source. */
  readonly editorFilled: boolean
  readonly edited: string | null
  readonly expanded: boolean
  readonly probed: string | null
  /** Where the check stopped, and what the page showed then, when a step timed out. */
  readonly failure: string | null
}

/**
 * Drives the built page through the check worker: waits for it to load the VM, edits the model so a live check runs,
 * expands a collapsed subtree, and probes it. Each must come back with a verdict.
 */
const exerciseWorker = async (browser: Browser, url: string, errors: Array<string>): Promise<WorkerRecord> => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" })
  const page = await context.newPage()
  const spawned: Array<string> = []
  let vm: string | null = null
  let editorFilled = false
  let edited: string | null = null
  let expanded = false
  let probed: string | null = null
  try {
    page.on("worker", (worker) => spawned.push(worker.url()))
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(`worker check: ${message.text()}`)
    })
    page.on("pageerror", (error) => errors.push(`worker check: ${String(error)}`))
    await page.goto(`${url}?${new URLSearchParams({ model: MODEL, tab: "tree" })}`, { waitUntil: "domcontentloaded" })
    await page.waitForSelector('html[data-hydrated="true"]', { timeout: 30_000, state: "attached" })
    await page.waitForSelector('#vm[data-state="ready"]', { timeout: 30_000, state: "attached" })
    vm = await page.locator("#vm").getAttribute("data-state")
    editorFilled = await page.evaluate<boolean>(
      "/export default|export function model/.test(document.querySelector('.ed-input')?.value ?? '')"
    )

    // A live check of an edited model runs in the worker: the verdict changes from the bundled run's to the edit's.
    // The caret goes to the end of the text: a click lands on whatever line the layout puts under it, and End
    // doesn't move the caret in Chromium on macOS, so a newline typed there could split a string literal.
    await page.locator(".ed-input").click()
    await page.evaluate<void>(`(() => {
      const input = document.querySelector(".ed-input")
      input.focus()
      input.setSelectionRange(input.value.length, input.value.length)
    })()`)
    await page.locator(".ed-input").press("Enter")
    await page.locator(".ed-input").press("Control+Enter")
    await page.waitForFunction("document.querySelector('.file')?.textContent === 'Edited'", undefined, {
      timeout: 30_000,
    })
    await page.waitForSelector('#result[data-state="done"]', { timeout: 60_000, state: "attached" })
    edited = await page.evaluate<string | null>(
      "document.querySelector('#status')?.getAttribute('data-status') ?? null"
    )

    // A collapsed subtree is fetched by the expansion worker. The node is activated from the keyboard: it can sit
    // outside the canvas the camera shows, where a pointer can't reach it.
    const before = await page.locator(".stree-node").count()
    await page.locator(".stree-node.is-collapsed").first().press("Enter")
    await page
      .waitForFunction(`document.querySelectorAll(".stree-node").length > ${before}`, undefined, { timeout: 60_000 })
      .catch(() => undefined)
    expanded = (await page.locator(".stree-node").count()) > before

    // The probe worker searches the selected subtree.
    await page.locator("#btn-probe-cur").click()
    await page.waitForSelector(".insp-probe", { timeout: 60_000, state: "attached" })
    probed = await page.locator(".insp-probe-msg").textContent()
    return { spawned, vm, editorFilled, edited, expanded, probed, failure: null }
  } catch (error) {
    const state = await page
      .evaluate<string>(`JSON.stringify({
      url: location.href,
      status: document.querySelector("#status")?.getAttribute("data-status"),
      result: document.querySelector("#result")?.getAttribute("data-state"),
      file: document.querySelector(".file")?.textContent,
      nodes: document.querySelectorAll(".stree-node").length,
      collapsed: document.querySelectorAll(".stree-node.is-collapsed").length,
      canvas: document.querySelector("#tree-canvas")?.textContent?.slice(0, 160),
      notice: document.querySelector(".tab-notice")?.textContent,
      source: document.querySelector(".ed-input")?.value?.slice(0, 240)
    })`)
      .catch(() => "unavailable")
    return {
      spawned,
      vm,
      editorFilled,
      edited,
      expanded,
      probed,
      failure: `${String(error).split("\n")[0]} · page ${state}`,
    }
  } finally {
    await context.close().catch((error: unknown) => console.error("Closing the worker-check context failed:", error))
  }
}

// ---------------------------------------------------------------------------
// Stage 2: stack pins, Find All, lockstep playback and VM Peek
// ---------------------------------------------------------------------------

const CACHE = "cache-stampede"

interface BarHeights {
  readonly topbar: number
  /** The editor footer's height less the floor padding that docks it on the grid, and how many rows it takes. */
  readonly footbar: number
  readonly footbarRows: number
  /** The playback bar shows over the swimlane only: on the tree it is absent (-1, no rows). */
  readonly playbar: number
  readonly playbarRows: number
  /** The tree's own bar (Play, the view modes and the tools), on the tree tab; -1 elsewhere. */
  readonly treeBar: number
  readonly treeBarRows: number
  readonly tab: string | null
  readonly statusTop: number
}

const barHeightsOf = (page: Page) =>
  page.evaluate<BarHeights>(`(() => {
    const height = (selector) => Math.round(document.querySelector(selector)?.getBoundingClientRect().height ?? -1)
    const rows = (selector) => new Set([...(document.querySelector(selector)?.children ?? [])]
      .map((child) => child.getBoundingClientRect())
      .filter((rect) => rect.width > 0 && rect.height > 0)
      .map((rect) => Math.round(rect.top + rect.height / 2))).size
    const footbar = document.querySelector(".editor-foot")
    const floor = footbar === null ? 0 : Number.parseFloat(footbar.style.getPropertyValue("--rhythm-dock-floor")) || 0
    return {
      topbar: height(".topbar"),
      footbar: Math.round(height(".editor-foot") - floor),
      footbarRows: rows(".editor-foot"),
      playbar: height(".playbar"),
      playbarRows: rows(".playbar"),
      treeBar: height(".spine-bar"),
      treeBarRows: rows(".spine-bar"),
      tab: document.querySelector("#body")?.getAttribute("data-tab") ?? null,
      statusTop: height(".status-top")
    }
  })()`)

const barsOk = (bars: BarHeights) =>
  bars.topbar === 48 &&
  bars.footbar === 48 &&
  bars.footbarRows === 1 &&
  bars.statusTop === 24 &&
  (bars.tab === "tree"
    ? // Two bars over the tree, not three: no playbar, and the tree's own bar holds Play on its one row.
      bars.playbar === -1 && bars.playbarRows === 0 && bars.treeBar === 48 && bars.treeBarRows === 1
    : bars.playbar === 48 && bars.playbarRows === 1)

interface Stage2Record {
  readonly pins: {
    readonly count: number
    readonly scrubbed: string | null
    readonly reader: string | null
    readonly locals: string | null
  } | null
  readonly findAll: {
    readonly url: boolean
    readonly tally: string | null
    readonly hotEdges: number
    readonly badge: string | null
    readonly badgeText: string | null
    readonly ssrTally: string | null
    readonly ssrHotEdges: number
  } | null
  readonly playback: {
    readonly treeHeads: ReadonlyArray<string>
    readonly swimSteps: ReadonlyArray<string>
    readonly ended: string | null
    readonly stopped: boolean
  } | null
  readonly vmPeek: {
    readonly counters: number
    readonly captured: number
    readonly resumed: number
    readonly worlds: number
    readonly step: string | null
    readonly active: ReadonlyArray<string>
    readonly steppedBack: string | null
    readonly steppedBackPos: string | null
    readonly steppedOn: string | null
    readonly closed: boolean
    readonly focusReturned: boolean
  } | null
  readonly lanes: { readonly minLaneContrast: number; readonly minInkContrast: number } | null
  readonly bars: ReadonlyArray<{ readonly viewport: string; readonly bars: BarHeights }>
  readonly failure: string | null
}

const stage2Ok = (record: Stage2Record): boolean =>
  record.failure === null &&
  record.pins !== null &&
  record.pins.count === 2 &&
  record.pins.reader === "yielded" &&
  (record.pins.locals ?? "").includes("loaded") &&
  record.findAll !== null &&
  record.findAll.url &&
  record.findAll.tally === "2 failing paths · 8 passed" &&
  record.findAll.hotEdges > 0 &&
  record.findAll.badge === "2✗ · 8✓" &&
  record.findAll.badgeText === "2✗8✓" &&
  record.findAll.ssrTally === "2 failing paths · 8 passed" &&
  record.findAll.ssrHotEdges > 0 &&
  record.playback !== null &&
  record.playback.stopped &&
  record.playback.treeHeads.length >= 3 &&
  record.playback.swimSteps.length >= 2 &&
  record.playback.ended === "10 / 10" &&
  record.vmPeek !== null &&
  record.vmPeek.captured > 0 &&
  record.vmPeek.resumed > 0 &&
  record.vmPeek.worlds > 0 &&
  record.vmPeek.active.length > 0 &&
  record.vmPeek.closed &&
  record.vmPeek.counters === 8 &&
  record.vmPeek.steppedBack === "EVENT 3 / 10 · STEP" &&
  record.vmPeek.steppedBackPos === "3 / 10" &&
  record.vmPeek.steppedOn === "EVENT 4 / 10 · SCHEDULE" &&
  record.vmPeek.focusReturned &&
  record.lanes !== null &&
  record.lanes.minLaneContrast >= 4.5 &&
  record.lanes.minInkContrast >= 4.5 &&
  record.bars.length === 2 &&
  record.bars.every((entry) => barsOk(entry.bars))

/** Polls `read` until `done` holds of a value, collecting each distinct value seen. */
const watch = async (
  page: Page,
  read: string,
  done: (value: string) => boolean,
  timeoutMs: number
): Promise<Array<string>> => {
  const seen: Array<string> = []
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = (await page.evaluate<string | null>(read)) ?? ""
    if (seen[seen.length - 1] !== value) seen.push(value)
    if (done(value)) return seen
    await page.waitForTimeout(60)
  }
  throw new Error(`${read} never settled; saw ${JSON.stringify(seen)}`)
}

type Audit = (
  page: Page,
  name: string,
  viewport: { readonly width: number; readonly height: number },
  framingRequired: boolean,
  ready: string
) => Promise<void>

/**
 * The worst WCAG contrast of the five swimlane colors on the page's own theme: each lane as text against the page,
 * the panels, the raised cards and the code, and the running pill's `--lane-ink` text on each lane.
 */
const laneContrastOf = (page: Page) =>
  page.evaluate<{ minLaneContrast: number; minInkContrast: number }>(`(() => {
    const probe = document.createElement("span")
    document.body.append(probe)
    const rgb = (color) => {
      probe.style.color = ""
      probe.style.color = color
      const match = getComputedStyle(probe).color.match(/[\\d.]+/g) ?? ["0", "0", "0"]
      return match.slice(0, 3).map(Number)
    }
    const luminance = (color) => {
      const [r, g, b] = rgb(color).map((value) => {
        const c = value / 255
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const contrast = (a, b) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return (hi + 0.05) / (lo + 0.05)
    }
    const root = getComputedStyle(document.documentElement)
    const surfaces = ["--bg", "--panel", "--raise", "--code"].map((name) => root.getPropertyValue(name).trim())
    const ink = root.getPropertyValue("--lane-ink").trim()
    let minLane = Infinity
    let minInk = Infinity
    for (let index = 0; index < 5; index++) {
      probe.className = "lane-" + index
      const lane = getComputedStyle(probe).getPropertyValue("--lane").trim()
      probe.className = ""
      for (const surface of surfaces) minLane = Math.min(minLane, contrast(lane, surface))
      minInk = Math.min(minInk, contrast(ink, lane))
    }
    probe.remove()
    return { minLaneContrast: Math.round(minLane * 100) / 100, minInkContrast: Math.round(minInk * 100) / 100 }
  })()`)

const exerciseStage2 = async (
  browser: Browser,
  url: string,
  errors: Array<string>,
  audit: Audit
): Promise<Stage2Record> => {
  let pins: Stage2Record["pins"] = null
  let findAll: Stage2Record["findAll"] = null
  let playback: Stage2Record["playback"] = null
  let vmPeek: Stage2Record["vmPeek"] = null
  let lanes: Stage2Record["lanes"] = null
  const bars: Array<{ viewport: string; bars: BarHeights }> = []
  const viewport = VIEWPORTS[0]
  const context = await browser.newContext({ viewport, colorScheme: "dark" })
  await context.addInitScript(`try { localStorage.setItem("forkcheck-rhythm-grid", "swiss") } catch {}`)
  const page = await context.newPage()
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`stage 2: ${message.text()}`)
  })
  page.on("pageerror", (error) => errors.push(`stage 2: ${String(error)}`))
  const text = (selector: string) => `document.querySelector(${JSON.stringify(selector)})?.textContent ?? null`
  try {
    // 4. Live stack pins and captured locals.
    await page.goto(`${url}?${new URLSearchParams({ model: CACHE })}`, { waitUntil: "domcontentloaded" })
    await page.waitForSelector('html[data-hydrated="true"]', { timeout: 30_000, state: "attached" })
    await page.waitForSelector('#vm[data-state="ready"]', { timeout: 30_000, state: "attached" })
    await page.waitForSelector("#ed-pins .ed-pin", { timeout: 30_000 })
    const count = await page.locator("#ed-pins .ed-pin").count()
    await page.locator("#scrubber").fill("3")
    await page.waitForFunction(`${text("#step-pos")} === "4 / 10"`, undefined, { timeout: 10_000 })
    await page.waitForFunction(`(${text("#insp-stacks")})?.includes("loaded") === true`, undefined, { timeout: 10_000 })
    pins = {
      count,
      scrubbed: await page.locator("#step-pos").textContent(),
      reader: await page.locator('#ed-pins .ed-pin[data-actor="reader"]').getAttribute("data-status"),
      locals: await page.locator('#insp-stacks [data-actor="reader"] .stack-local').first().textContent(),
    }
    await audit(page, `${CACHE} · stack pins & locals · dark`, viewport, false, ".swim-rows")

    // 5. Find All: the switch, the tally, and the heatmap on the tree.
    await page.locator("#find-all").click()
    await page.waitForFunction("location.search.includes('findAll=true')", undefined, { timeout: 10_000 })
    await page.waitForFunction(`${text("#status-tally")} === "2 failing paths · 8 passed"`, undefined, {
      timeout: 60_000,
    })
    await page.locator('button[data-tab="tree"]').click()
    await page.waitForSelector(".stree-edge.heat-hot", { timeout: 30_000 })
    findAll = {
      url: await page.evaluate<boolean>("location.search.includes('findAll=true')"),
      tally: await page.locator("#status-tally").textContent(),
      hotEdges: await page.locator(".stree-edge.heat-hot").count(),
      badge: await page.locator('.stree-node[data-key=""] .heat-badge').getAttribute("data-heat-text"),
      badgeText: await page.locator('.stree-node[data-key=""] .heat-badge').textContent(),
      ssrTally: null,
      ssrHotEdges: 0,
    }
    bars.push({ viewport: `${viewport.width}x${viewport.height}`, bars: await barHeightsOf(page) })
    await audit(page, `${CACHE} · Find All heatmap · Tree · dark`, viewport, true, ".stree-svg")

    // 6. Lockstep playback, at 2×: Play in the tree's own bar walks its playhead down the path, then the swimlane
    // follows. The tree has no playbar over it, so the speed (1× → 2× → 0.5×) is set on the swimlane's.
    const treeHasPlaybar = (await page.locator("#playbar").count()) > 0
    await page.locator('button[data-tab="swimlane"]').click()
    await page.waitForSelector("#playbar #speed-btn", { timeout: 10_000 })
    await page.locator("#speed-btn").click()
    await page.waitForSelector('#speed-btn[data-speed="2"]', { timeout: 5_000, state: "attached" })
    await page.locator('button[data-tab="tree"]').click()
    await page.waitForSelector(".spine-bar #play", { timeout: 10_000 })
    if (treeHasPlaybar || (await page.locator("#playbar").count()) > 0)
      throw new Error("the playbar shows over the tree")
    // Played through, Play starts from the top.
    await page.locator(".spine-bar #play").click()
    const treeHeads = await watch(
      page,
      `document.querySelector(".node-playhead")?.closest(".stree-node")?.getAttribute("data-key") ?? null`,
      (key) => key.split(",").length >= 3,
      15_000
    )
    await page.locator('button[data-tab="swimlane"]').click()
    const swimSteps = await watch(
      page,
      `document.querySelector(".swim-rows [aria-current=step]")?.getAttribute("data-idx") ?? null`,
      (index) => index === "9",
      15_000
    )
    await page.waitForFunction(`document.querySelector("#play")?.getAttribute("aria-pressed") === "false"`, undefined, {
      timeout: 10_000,
    })
    playback = {
      treeHeads: treeHeads.filter((key) => key !== ""),
      swimSteps: swimSteps.filter((index) => index !== ""),
      ended: await page.locator("#step-pos").textContent(),
      stopped: (await page.locator("#play").getAttribute("aria-pressed")) === "false",
    }

    // 7. VM Peek at the writer's first turn: a scheduler pick.
    await page.locator("#scrubber").fill("3")
    await page.waitForFunction(`${text("#step-pos")} === "4 / 10"`, undefined, { timeout: 10_000 })
    await page.locator("#vm-peek-btn").click()
    await page.waitForSelector(".peek-popup", { timeout: 10_000, state: "visible" })
    const counter = (id: string) =>
      page.evaluate<number>(
        `Number(document.querySelector('[data-counter="${id}"] .peek-counter-value')?.textContent ?? "0")`
      )
    const captured = await counter("captured")
    const resumed = await counter("resumed")
    const worlds = await counter("worlds")
    const step = await page.locator("#vm-peek-step").textContent()
    const active = await page.evaluate<Array<string>>(
      `[...new Set([...document.querySelectorAll(".peek-line.is-active")].map((line) => line.getAttribute("data-clause")))]`
    )
    const counters = await page.locator(".peek-counter").count()
    // ← inside the dialog steps once: the dialog takes it, and the page's shortcut stands down behind the modal.
    await page.keyboard.press("ArrowLeft")
    await page.waitForFunction(`(${text("#vm-peek-step")})?.startsWith("EVENT 3 /") === true`, undefined, {
      timeout: 10_000,
    })
    await page.waitForTimeout(120)
    const steppedBack = await page.locator("#vm-peek-step").textContent()
    const steppedBackPos = await page.locator("#step-pos").textContent()
    await page.locator("#vm-peek-next").click()
    await page.waitForFunction(`(${text("#vm-peek-step")})?.startsWith("EVENT 4 /") === true`, undefined, {
      timeout: 10_000,
    })
    const steppedOn = await page.locator("#vm-peek-step").textContent()
    await page.keyboard.press("Escape")
    await page.waitForSelector(".peek-popup", { timeout: 10_000, state: "detached" })
    await page
      .waitForFunction(`document.activeElement?.id === "vm-peek-btn"`, undefined, { timeout: 5_000 })
      .catch(() => undefined)
    vmPeek = {
      counters,
      captured,
      resumed,
      worlds,
      step,
      active,
      steppedBack,
      steppedBackPos,
      steppedOn,
      closed: (await page.locator("#vm-peek-btn").getAttribute("aria-expanded")) === "false",
      focusReturned: await page.evaluate<boolean>(`document.activeElement?.id === "vm-peek-btn"`),
    }
  } catch (error) {
    const state = await page
      .evaluate<string>(`JSON.stringify({
      url: location.href,
      status: document.querySelector("#status")?.getAttribute("data-status"),
      step: document.querySelector("#step-pos")?.textContent,
      tally: document.querySelector("#status-tally")?.textContent,
      pins: document.querySelectorAll(".ed-pin").length,
      playing: document.querySelector("#play")?.getAttribute("aria-pressed")
    })`)
      .catch(() => "unavailable")
    await context.close().catch(() => undefined)
    return {
      pins,
      findAll,
      playback,
      vmPeek,
      lanes: null,
      bars,
      failure: `${String(error).split("\n")[0]} · page ${state}`,
    }
  }
  await context.close().catch((error: unknown) => console.error("Closing the stage 2 context failed:", error))

  // 5, fresh: the Find All URL renders the heatmap on the server and hydrates it, at the smaller viewport.
  const small = VIEWPORTS[1]
  const fresh = await browser.newContext({ viewport: small, colorScheme: "light" })
  await fresh.addInitScript(`try {
    localStorage.setItem("forkcheck-theme", "light")
    localStorage.setItem("forkcheck-rhythm-grid", "swiss")
  } catch {}`)
  const ssrPage = await fresh.newPage()
  ssrPage.on("console", (message) => {
    if (message.type() === "error") errors.push(`stage 2 ssr: ${message.text()}`)
  })
  ssrPage.on("pageerror", (error) => errors.push(`stage 2 ssr: ${String(error)}`))
  try {
    const search = new URLSearchParams({ model: CACHE, findAll: "true", tab: "tree" })
    const response = await fetch(`${url}?${search}`)
    const html = await response.text()
    const serverHot = (html.match(/heat-hot/g) ?? []).length
    await ssrPage.goto(`${url}?${search}`, { waitUntil: "domcontentloaded" })
    await ssrPage.waitForSelector('html[data-hydrated="true"]', { timeout: 30_000, state: "attached" })
    await audit(ssrPage, `${CACHE} · Find All heatmap (SSR) · Tree · light`, small, true, ".stree-svg")
    lanes = await laneContrastOf(ssrPage)
    bars.push({ viewport: `${small.width}x${small.height}`, bars: await barHeightsOf(ssrPage) })
    if (findAll !== null) {
      findAll = {
        ...findAll,
        ssrTally: await ssrPage.locator("#status-tally").textContent(),
        ssrHotEdges: Math.min(serverHot, await ssrPage.locator(".stree-edge.heat-hot").count()),
      }
    }
    return { pins, findAll, playback, vmPeek, lanes, bars, failure: null }
  } catch (error) {
    return { pins, findAll, playback, vmPeek, lanes, bars, failure: `ssr: ${String(error).split("\n")[0]}` }
  } finally {
    await fresh.close().catch((error: unknown) => console.error("Closing the stage 2 SSR context failed:", error))
  }
}

const main = async () => {
  const base = basePath(process.env["BASE_PATH"])
  // Loaded before anything starts, so a missing Playwright leaves nothing to clean up.
  const playwright = loadPlaywright()
  await withServerAndBrowser(playwright, base, (server, browser) => run(server, browser))
}

const run = async (server: Server, browser: Browser) => {
  const records: Array<CheckRecord> = []
  const errors: Array<string> = []

  const audit = async (
    page: Page,
    name: string,
    viewport: { readonly width: number; readonly height: number },
    framingRequired: boolean,
    ready: string
  ) => {
    await page.waitForSelector(ready, { timeout: 30_000 }).catch(async (error: unknown) => {
      const state = await page.evaluate<string>(`JSON.stringify({
        url: location.href,
        status: document.querySelector("#status")?.getAttribute("data-status"),
        result: document.querySelector("#result")?.getAttribute("data-state"),
        modes: [...document.querySelectorAll("button[data-tree-mode]")].map((b) => b.getAttribute("aria-pressed")),
        canvas: document.querySelector("#tree-canvas")?.innerHTML.slice(0, 400)
      })`)
      throw new Error(`${name}: ${ready} never appeared; page ${state}`, { cause: error })
    })
    // Hydrated, and the overlay has settled after the last layout change.
    await page.waitForSelector('html[data-hydrated="true"]', { timeout: 30_000, state: "attached" })
    await page.waitForSelector('#result[data-state="done"]', { timeout: 30_000, state: "attached" })
    await page.evaluate("document.fonts?.ready")
    await page.waitForTimeout(450)
    const vertical = await page.evaluate<VerticalAudit | undefined>("window.__forkcheckRhythmAudit?.()")
    const horizontal = await page.evaluate<HorizontalAudit | undefined>("window.__forkcheckHorizontalAudit?.()")
    if (vertical === undefined || horizontal === undefined) throw new Error(`The audit hooks are missing on ${name}`)
    await page.waitForTimeout(250)
    records.push({
      name,
      viewport: `${viewport.width}x${viewport.height}`,
      heatmapBands: await page.locator(".rhythm-heat-band").count(),
      vertical,
      horizontal,
      framing: (await page.locator(".stree-svg").count()) > 0 ? await framingOf(page) : null,
      framingRequired,
    })
  }

  {
    for (const viewport of VIEWPORTS) {
      for (const theme of THEMES) {
        const context = await browser.newContext({ viewport, colorScheme: theme })
        // The studio restores the theme and grid mode a visitor chose; the Swiss grid audits both axes.
        await context.addInitScript(`try {
          localStorage.setItem("forkcheck-theme", ${JSON.stringify(theme)})
          localStorage.setItem("forkcheck-rhythm-grid", "swiss")
        } catch {}`)
        const page = await context.newPage()
        page.on("console", (message) => {
          if (message.type() === "error") errors.push(`${theme} ${viewport.width}: ${message.text()}`)
        })
        page.on("pageerror", (error) => errors.push(`${theme} ${viewport.width}: ${String(error)}`))

        for (const variant of VARIANTS) {
          for (const view of VIEWS) {
            const search = new URLSearchParams({ model: MODEL, variant, tab: view.tab, treeMode: view.treeMode })
            await page.goto(`${server.url}?${search}`, { waitUntil: "domcontentloaded" })
            await page.waitForFunction(
              `document.documentElement.dataset.theme === ${JSON.stringify(theme)}`,
              undefined,
              { timeout: 30_000 }
            )
            await page.waitForSelector(`.app-shell[data-rhythm-grid="swiss"]`, { timeout: 30_000, state: "attached" })
            await audit(page, `${MODEL} ${variant} · ${view.label} · ${theme}`, viewport, false, view.ready)
          }
        }

        // The small complete trees, reached through the studio's own controls.
        if (theme === "dark") {
          for (const model of FRAMED_MODELS) {
            await page.selectOption("#model", model)
            // The default scenario is left out of the URL: wait on the picker and the route agreeing on the model.
            await page
              .waitForFunction(
                `document.querySelector("#model")?.value === ${JSON.stringify(model)} && ` +
                  `(new URLSearchParams(location.search).get("model") ?? ${JSON.stringify(DEFAULT_MODEL)}) === ` +
                  `${JSON.stringify(model)} && document.querySelector("#result")?.getAttribute("data-state") === "done"`
              )
              .catch(async (error: unknown) => {
                const state = await page.evaluate<string>(`JSON.stringify({
                url: location.href,
                select: document.querySelector("#model")?.value,
                status: document.querySelector("#status")?.getAttribute("data-status"),
                hydrated: document.documentElement.dataset.hydrated
              })`)
                throw new Error(`switching to ${model}: ${state}; console ${JSON.stringify(errors)}`, { cause: error })
              })
            await page.locator('button[data-variant="buggy"]').click()
            await page.locator('button[data-tree-mode="tree"]').click()
            await page.waitForFunction("location.search.includes('variant=') === false")
            await audit(page, `${model} buggy · Tree · ${theme}`, viewport, MUST_FIT.has(model), ".stree-svg")
          }
        }
        await context.close()
      }
    }
  }

  const worker = await exerciseWorker(browser, server.url, errors)
  const stage2 = await exerciseStage2(browser, server.url, errors, audit)
  const workerOk =
    worker.failure === null &&
    worker.spawned.some((url) => url.includes("check.worker")) &&
    worker.vm === "ready" &&
    worker.editorFilled &&
    (worker.edited === "fail" || worker.edited === "pass" || worker.edited === "warn") &&
    worker.expanded &&
    worker.probed !== null &&
    /Probed \d+ branches/.test(worker.probed)

  const stage2Passed = stage2Ok(stage2)
  let failed = !workerOk || !stage2Passed
  console.log("\nforkcheck-web 24px vertical rhythm & 24px horizontal Swiss grid")
  console.log("-".repeat(132))
  for (const record of records) {
    const verticalOk =
      record.vertical.offGridCount === 0 && record.vertical.maxAbsDriftPx <= MAX_DRIFT_PX && record.heatmapBands === 0
    const horizontalOk =
      record.horizontal.overflowX === 0 &&
      record.horizontal.clippedCount === 0 &&
      record.horizontal.topbarHeight === 48 &&
      record.horizontal.maxShearPx <= MAX_SHEAR_PX
    const framing = record.framing
    // Every tree that fits must be unclipped and centered, and a tree that must fit has to.
    const clean = (f: Framing) =>
      f.clippedLeft <= MAX_CLIP_PX &&
      f.clippedRight <= MAX_CLIP_PX &&
      f.clippedTop <= MAX_CLIP_PX &&
      f.clippedBottom <= MAX_CLIP_PX &&
      f.centerOffsetPx <= MAX_CENTER_OFFSET_PX
    const framingOk = framing === null || !framing.fits ? !record.framingRequired : clean(framing)
    const ok = verticalOk && horizontalOk && framingOk
    if (!ok) failed = true
    console.log(
      `[${ok ? "PASS" : "FAIL"}] ${record.name.padEnd(44)} ${record.viewport.padEnd(9)} ` +
        `lines=${String(record.vertical.totalLines).padStart(3)} off=${record.vertical.offGridCount} ` +
        `max=${record.vertical.maxAbsDriftPx}px bands=${record.heatmapBands} | ` +
        `ox=${record.horizontal.overflowX} clip=${record.horizontal.clippedCount} ` +
        `shear=${record.horizontal.maxShearPx}px topbar=${record.horizontal.topbarHeight}` +
        (framing === null ? "" : ` | frame ${JSON.stringify(framing)}`)
    )
    if (!verticalOk) {
      for (const offender of record.vertical.offenders.slice(0, 12)) {
        console.log(
          `    ${offender.surface} ${offender.selector} y=${offender.baselineY} drift=${offender.driftPx}px "${offender.text.slice(
            0,
            40
          )}"`
        )
      }
    }
    if (!horizontalOk) {
      console.log(
        `    clipped=${JSON.stringify(record.horizontal.clipped)} left=${JSON.stringify(record.horizontal.leftShears)} ` +
          `right=${JSON.stringify(record.horizontal.rightShears)}`
      )
    }
  }
  console.log("-".repeat(132))
  console.log(`${records.length} checks`)
  console.log(`Built worker: ${workerOk ? "ok" : "FAILED"} ${JSON.stringify(worker)}`)
  console.log(`Stage 2 pins, Find All, playback & VM Peek: ${stage2Passed ? "ok" : "FAILED"}`)
  console.log(`  pins     ${JSON.stringify(stage2.pins)}`)
  console.log(`  findAll  ${JSON.stringify(stage2.findAll)}`)
  console.log(`  playback ${JSON.stringify(stage2.playback)}`)
  console.log(`  vmPeek   ${JSON.stringify(stage2.vmPeek)}`)
  console.log(`  lanes    ${JSON.stringify(stage2.lanes)} (light theme)`)
  console.log(`  bars     ${JSON.stringify(stage2.bars)}`)
  if (stage2.failure !== null) console.log(`  failure  ${stage2.failure}`)
  if (errors.length > 0) {
    failed = true
    console.log("Console errors:", errors)
  }
  if (failed) process.exitCode = 1
}

await main()
