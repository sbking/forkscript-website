/**
 * Screenshots and a cold-start probe of ForkDeck as it ships: `src/server.ts` serving `dist/`, every page rendered on
 * the server and hydrated in Chromium, the ForkScript VM running in its module Worker.
 *
 *     BASE_PATH=/forkdeck/ pnpm --filter @forkscript-website/forkdeck-web build
 *     BASE_PATH=/forkdeck/ PLAYWRIGHT_PATH=/path/to/node_modules/playwright node scripts/capture.ts
 *
 * Writes to `OUT_DIR` (default `.verify-shots/`, relative to the app; an absolute path is used as is): nine
 * screenshots; `visible-text.txt`, the reader's text (`innerText`) of the initial table at 1440, the Rules & Code tab,
 * the rules dialog and the phone table, with the layout measurements beside it (rail, premise, arena and folio edges,
 * the phone's fold over the hand, the piles and relics, the order badges, code clipping, overflow); and
 * `cold-start-probe.json`, which records a fresh page clicking every primary control: each puzzle, each mode, a card
 * played and undone by its bead (proving the table reverted), the optimal line stepped to the end, a runner-up line
 * followed by Step Next, the rules dialog opened from the proof card and closed, the folio's tabs, and the page's
 * horizontal overflow at 1440, 1280 and 390 pixels. Any console error, uncaught page error, failed step, engine jargon
 * or the word "plain" in the reader's text, clipped code, or a fold the layout must clear fails the run.
 *
 * Playwright isn't a dependency of the app; `PLAYWRIGHT_PATH` points at an installed copy. The script starts the
 * server on a free port, then the browser, and releases both in reverse order whatever fails.
 */
import { type ChildProcess, spawn } from "node:child_process"
import { once } from "node:events"
import { mkdirSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { createServer } from "node:net"
import { isAbsolute } from "node:path"
import { fileURLToPath } from "node:url"

// ---------------------------------------------------------------------------------------------------------------
// The slice of Playwright this script uses
// ---------------------------------------------------------------------------------------------------------------

interface Locator {
  click(): Promise<void>
  count(): Promise<number>
  textContent(): Promise<string | null>
  getAttribute(name: string): Promise<string | null>
  waitFor(options?: { state?: "attached" | "detached" | "visible" | "hidden"; timeout?: number }): Promise<void>
  first(): Locator
}
interface Page {
  goto(url: string, options?: { waitUntil?: "load" | "domcontentloaded" }): Promise<unknown>
  waitForFunction<A>(fn: (arg: A) => boolean, arg: A, options?: { timeout?: number }): Promise<unknown>
  evaluate<R>(fn: () => R): Promise<R>
  evaluate<R, A>(fn: (arg: A) => R, arg: A): Promise<R>
  locator(selector: string): Locator
  screenshot(options: { path: string; fullPage?: boolean }): Promise<unknown>
  readonly keyboard: { press(key: string): Promise<void> }
  readonly mouse: { move(x: number, y: number): Promise<void> }
  on(event: "console", listener: (message: { type(): string; text(): string }) => void): void
  on(event: "pageerror", listener: (error: Error) => void): void
  on(event: "worker", listener: (worker: { url(): string }) => void): void
}
interface BrowserContext {
  newPage(): Promise<Page>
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
  readonly origin: string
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
  const origin = `http://127.0.0.1:${port}`
  const url = `${origin}${base}`
  try {
    const deadline = Date.now() + READY_DEADLINE_MS
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`The server exited with ${child.exitCode}`)
      const ok = await fetch(url, { signal: AbortSignal.timeout(5_000) }).then(
        (response) => response.ok,
        () => false
      )
      if (ok) return { origin, url, process: child }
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

/** Waits until the VM session is live (the table's controls enabled) and scrolls to the top, for a screenshot. */
const settled = async (page: Page) => {
  await page.waitForFunction(() => document.querySelector(".app")?.getAttribute("data-live") === "true", null, {
    timeout: WAIT_MS,
  })
  await page.evaluate(() => window.scrollTo(0, 0))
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

/** Waits until `selector` matches exactly `count` elements. */
const waitCount = (page: Page, selector: string, count: number) =>
  page.waitForFunction(
    ([sel, expected]) => document.querySelectorAll(sel).length === expected,
    [selector, count] as const,
    { timeout: WAIT_MS }
  )

/** Whether the landmark line (`Turn.chooseCard`, `Turn.drawCard`, or `Fx.use`) is scrolled into view. */
const performInView = (target: "chooseCard" | "drawCard" | "handlers"): boolean => {
  const code = document.querySelector(".rules-code")
  const needle = target === "handlers" ? "Fx.use(" : `Turn.${target}(`
  const line = [...document.querySelectorAll(".rules-code .code-line")].find((element) =>
    element.textContent?.includes(needle)
  )
  if (code === null || line === undefined) return false
  const box = code.getBoundingClientRect()
  const row = line.getBoundingClientRect()
  return row.top >= box.top && row.bottom <= box.bottom
}

const waitPerformInView = (page: Page, target: "chooseCard" | "drawCard" | "handlers") =>
  page.waitForFunction(performInView, target, { timeout: WAIT_MS })

const overflowOf = (page: Page) =>
  page.evaluate(() => {
    const clientWidth = document.documentElement.clientWidth
    const offenders = [...document.querySelectorAll("body *")]
      .filter((element) => element.getBoundingClientRect().right > clientWidth + 0.5)
      .slice(0, 6)
      .map((element) => `${element.tagName.toLowerCase()}.${[...element.classList].join(".")}`)
    return { scrollWidth: document.documentElement.scrollWidth, clientWidth, offenders }
  })

/** A word the copy dropped: "plain" (in any case) reads as filler. */
const FILLER = /\bplain\b/i

/** Words the reader's text must never hold: engine internals and build jargon. */
const JARGON =
  /\bVM\b|\bCoW\b|copy-on-write|continuation|transposition|Effect v4|@effect\/ui|\bSSR\b|Web Worker|k\.abort\(\)|FRKSEAL1|effscript/

/** What the reader sees: the page's `innerText`, and every title and label a pointer or screen reader reaches. */
const readerText = (page: Page) =>
  page.evaluate(() => {
    const labels = [...document.querySelectorAll("[title], [aria-label]")].map((element) =>
      [element.getAttribute("title"), element.getAttribute("aria-label")].filter(Boolean).join(" | ")
    )
    return { text: document.body.innerText, labels: [...new Set(labels)] }
  })

/** The layout the hill-climb watches: edges of the frame, the premise's lines, the phone's fold, overflow. */
const layoutOf = (page: Page) =>
  page.evaluate(() => {
    const box = (selector: string) => {
      const element = document.querySelector(selector)
      if (element === null) return null
      const rect = element.getBoundingClientRect()
      return {
        top: Math.round(rect.top),
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        bottom: Math.round(rect.bottom),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      }
    }
    const premise = document.querySelector(".premise")
    const premiseStyle = premise instanceof HTMLElement ? getComputedStyle(premise) : null
    const premiseLines =
      premise instanceof HTMLElement && premiseStyle !== null
        ? Math.round(
            (premise.clientHeight -
              Number.parseFloat(premiseStyle.paddingTop) -
              Number.parseFloat(premiseStyle.paddingBottom)) /
              Number.parseFloat(premiseStyle.lineHeight)
          )
        : null
    const fold = window.innerHeight
    const cards = [...document.querySelectorAll(".tarot-hand")].map((card) => {
      const rect = card.getBoundingClientRect()
      return {
        card: card.getAttribute("data-card"),
        top: Math.round(rect.top),
        bottom: Math.round(rect.bottom),
        left: Math.round(rect.left),
        width: Math.round(rect.width),
      }
    })
    const rect = (element: Element) => {
      const r = element.getBoundingClientRect()
      return {
        top: Math.round(r.top),
        left: Math.round(r.left),
        right: Math.round(r.right),
        bottom: Math.round(r.bottom),
      }
    }
    /** Each code box in the folio: whether any line runs past its right edge. */
    const codeBoxes = [...document.querySelectorAll(".proof-code, .excerpt")].map((element) => ({
      box: element.classList.contains("proof-code") ? "proof-code" : "excerpt",
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      clipped: element.scrollWidth > element.clientWidth,
    }))
    const folioBottom = document.querySelector(".folio")?.getBoundingClientRect().bottom ?? fold
    const proofLines = [...document.querySelectorAll(".proof-code .code-line")].map((line) => rect(line))
    const overlaps = (a: { top: number; left: number; right: number; bottom: number }, b: typeof a) =>
      a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    const badges = [...document.querySelectorAll(".tarot-hand")].flatMap((card) => {
      const badge = card.querySelector(".tarot-badge")
      return badge === null ? [] : [{ card: card.getAttribute("data-card"), text: badge.textContent, ...rect(badge) }]
    })
    const costs = [...document.querySelectorAll(".tarot-hand")].flatMap((card) => {
      const cost = card.querySelector(".tarot-cost")
      return cost === null ? [] : [{ card: card.getAttribute("data-card"), text: cost.textContent, ...rect(cost) }]
    })
    const badgeCostCollisions = badges.flatMap((badge) =>
      costs
        .filter((cost) => cost.card !== badge.card && overlaps(badge, cost))
        .map((cost) => `${badge.card}:${badge.text}×${cost.card}:${cost.text}`)
    )
    const cardRects = [...document.querySelectorAll(".tarot-hand")].map((card) => ({
      card: card.getAttribute("data-card"),
      ...rect(card),
    }))
    const firstRowTop = Math.min(...cardRects.map((card) => card.top))
    const firstRow = cardRects.filter((card) => Math.abs(card.top - firstRowTop) < 4)
    const piles = document.querySelector(".piles")
    const tray = document.querySelector(".relic-tray")
    const trayShown = tray !== null && getComputedStyle(tray).display !== "none"
    const branches = [...document.querySelectorAll(".branch")].map((branch) => rect(branch))
    const clientWidth = document.documentElement.clientWidth
    return {
      viewport: `${window.innerWidth}x${window.innerHeight}`,
      rail: box(".rail"),
      demosLink: box("#demos-link"),
      premise: box(".premise"),
      premiseLines,
      arena: box(".arena"),
      arenaScrollTop: document.querySelector(".arena")?.scrollTop ?? 0,
      bossPlinth: box(".boss-plinth"),
      folio: box(".folio"),
      ribbon: box(".ribbon"),
      heroRow: box(".hero-row"),
      hand: box(".hand"),
      endTurn: box(".end-turn"),
      keysLegend: box(".keys-legend"),
      proofCard: box(".proof-card"),
      cards,
      cardsFullyAboveFold: cards.filter((card) => card.bottom <= fold).length,
      cardsCutByFold: cards.filter((card) => card.top < fold && card.bottom > fold).map((card) => card.card),
      codeBoxes,
      proofLinesVisible: proofLines.filter((line) => line.bottom <= Math.min(fold, folioBottom)).length,
      proofLines: proofLines.length,
      piles: box(".piles"),
      relicTray: trayShown ? box(".relic-tray") : null,
      pilesOverlapRelics: piles !== null && trayShown && overlaps(rect(piles), rect(tray)),
      badges,
      badgeCostCollisions,
      /** Badges on the second row of the hand that touch a first-row card. */
      rowTwoBadgesOnRowOne: badges
        .filter((badge) => !firstRow.some((card) => card.card === badge.card))
        .filter((badge) => firstRow.some((card) => overlaps(badge, card)))
        .map((badge) => badge.text),
      branchBottoms: branches.map((branch) => branch.bottom),
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth,
      offenders: [...document.querySelectorAll("body *")]
        .filter((element) => element.getBoundingClientRect().right > clientWidth + 0.5)
        .slice(0, 6)
        .map((element) => `${element.tagName.toLowerCase()}.${[...element.classList].join(".")}`),
    }
  })

/** Waits until the rules dialog is open, its entry animation done and its source scrolled to the first pause. */
const rulesOpen = async (page: Page) => {
  await page.locator(".rules-popup").waitFor({ state: "visible", timeout: WAIT_MS })
  await page.waitForFunction(
    () => {
      const popup = document.querySelector(".rules-popup")
      return popup !== null && !popup.hasAttribute("data-starting-style") && getComputedStyle(popup).opacity === "1"
    },
    null,
    { timeout: WAIT_MS }
  )
  await waitPerformInView(page, "chooseCard")
}

/** The one entry to the full source on the Lines tab: the proof card's Full source. */
const READ_FULL_CODE = ".proof-card .link-btn"

// ---------------------------------------------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------------------------------------------

interface Step {
  readonly name: string
  readonly ok: boolean
  readonly ms: number
  readonly detail: string
}

const bosses = [
  "The Brass Warden",
  "The Gilded Sentinel",
  "The Clockwork Sovereign",
  "The Thorned Automaton",
  "The Mirror Oracle",
]

const main = async () => {
  const base = basePath(process.env["BASE_PATH"] ?? "/forkdeck/")
  const outDir = process.env["OUT_DIR"] ?? ".verify-shots"
  const out = isAbsolute(outDir)
    ? `${outDir.replace(/\/+$/, "")}/`
    : fileURLToPath(new URL(`../${outDir}/`, import.meta.url))
  mkdirSync(out, { recursive: true })
  const playwright = loadPlaywright()
  const server = await startServer(base)
  const problems: Array<Problem> = []
  const steps: Array<Step> = []
  const shots: Array<string> = []
  const step = async (name: string, body: () => Promise<string>) => {
    const started = Date.now()
    try {
      const detail = await body()
      steps.push({ name, ok: true, ms: Date.now() - started, detail })
    } catch (error) {
      steps.push({ name, ok: false, ms: Date.now() - started, detail: String(error) })
    }
  }
  const shot = async (page: Page, name: string, fullPage = false) => {
    await page.mouse.move(0, 0)
    await page.screenshot({ path: `${out}${name}`, fullPage })
    shots.push(name)
  }
  let report: Record<string, unknown> = {}
  const visible: Array<string> = []
  const layouts: Record<string, unknown> = {}
  /** Records the reader's text and the layout of `page` as `name`, and fails a step if any jargon shows. */
  const record = async (page: Page, name: string): Promise<Awaited<ReturnType<typeof layoutOf>>> => {
    const { labels, text } = await readerText(page)
    const layout = await layoutOf(page)
    layouts[name] = layout
    visible.push(
      `===== ${name} =====`,
      text.trim(),
      "",
      "-- titles & labels --",
      ...labels,
      "",
      "-- layout --",
      JSON.stringify(layout, null, 2),
      ""
    )
    await step(`readable copy on ${name}`, async () => {
      const hits = [text, ...labels]
        .flatMap((line) => line.split("\n"))
        .filter((line) => JARGON.test(line) || FILLER.test(line))
      if (hits.length > 0) throw new Error(`jargon or filler: ${JSON.stringify(hits.slice(0, 6))}`)
      return `${text.length} characters, ${labels.length} labels, no jargon, no "plain"`
    })
    await step(`no clipped code on ${name}`, async () => {
      const clipped = layout.codeBoxes.filter((entry) => entry.clipped)
      if (clipped.length > 0) throw new Error(JSON.stringify(clipped))
      return (
        layout.codeBoxes.map((entry) => `${entry.box} ${entry.scrollWidth} ≤ ${entry.clientWidth}`).join(", ") ||
        "no folio code shown"
      )
    })
    return layout
  }
  try {
    const browser = await playwright.chromium.launch({ headless: true })
    try {
      // -- Screenshots ---------------------------------------------------------------------------------------------
      const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" })
      try {
        const initial = await open(desktop, server, "", problems)
        await waitText(initial.page, ".verdict", "Exact lethal")
        await settled(initial.page)
        await shot(initial.page, "desktop-1440-initial.png")
        const wide = await record(initial.page, "desktop 1440x900, initial")
        await step("desktop 1440×900: the whole Lines tab, proof card included, is above the fold", async () => {
          const detail = `proof card bottom ${wide.proofCard?.bottom}px, folio bottom ${wide.folio?.bottom}px, arena bottom ${wide.arena?.bottom}px, ${wide.proofLinesVisible}/${wide.proofLines} code lines shown`
          if (
            wide.proofCard === null ||
            wide.proofCard.bottom > 900 ||
            wide.proofCard.bottom > (wide.folio?.bottom ?? 0)
          ) {
            throw new Error(detail)
          }
          if (wide.proofLinesVisible !== wide.proofLines) throw new Error(detail)
          return detail
        })
        await shot(initial.page, "desktop-1440-full.png", true)
        await initial.page.locator('.folio-tabs [data-tab="rules"]').click()
        await initial.page.locator(".panel-rules").waitFor({ state: "visible", timeout: WAIT_MS })
        await settled(initial.page)
        await shot(initial.page, "desktop-1440-rules-tab.png")
        await record(initial.page, "desktop 1440x900, Rules & Code tab")
        await step(
          "desktop 1440×900: the Rules & Code excerpt is never clipped and KEYS fit inside the folio",
          async () => {
            const rulesLayout = await layoutOf(initial.page)
            const excerpt = rulesLayout.codeBoxes.find((entry) => entry.box === "excerpt")
            if (excerpt === undefined || excerpt.clipped) throw new Error(JSON.stringify(rulesLayout.codeBoxes))
            if (
              rulesLayout.keysLegend === null ||
              rulesLayout.folio === null ||
              rulesLayout.keysLegend.bottom > rulesLayout.folio.bottom + 1
            ) {
              throw new Error(
                `keys bottom ${rulesLayout.keysLegend?.bottom} > folio bottom ${rulesLayout.folio?.bottom}`
              )
            }
            return `excerpt ${excerpt.scrollWidth} ≤ ${excerpt.clientWidth}; keys bottom ${rulesLayout.keysLegend.bottom} ≤ folio ${rulesLayout.folio.bottom}`
          }
        )
        const expectimax = await open(desktop, server, "?puzzle=mirror-oracle&mode=expectimax", problems)
        await waitCount(expectimax.page, ".opening", 3)
        await settled(expectimax.page)
        await shot(expectimax.page, "desktop-1440-expectimax.png")
        layouts["desktop 1440x900, Expectimax"] = await layoutOf(expectimax.page)
        await step("desktop 1440×900 Expectimax: all four draw worlds and proof bar fit inside the folio", async () => {
          const layout = await layoutOf(expectimax.page)
          const last = layout.branchBottoms[layout.branchBottoms.length - 1]
          const detail = `${layout.branchBottoms.length} worlds, bottoms ${JSON.stringify(layout.branchBottoms)}, proofCard bottom ${layout.proofCard?.bottom}, folio bottom ${layout.folio?.bottom}`
          if (
            layout.branchBottoms.length !== 4 ||
            last === undefined ||
            last > 900 ||
            last > (layout.folio?.bottom ?? 0) ||
            layout.proofCard === null ||
            layout.proofCard.bottom > (layout.folio?.bottom ?? 0) + 1
          ) {
            throw new Error(detail)
          }
          return detail
        })
        const rules = await open(desktop, server, "", problems)
        await settled(rules.page)
        await rules.page.locator(READ_FULL_CODE).click()
        // Opening the dialog scrolls the source to Turn.chooseCard.
        await rulesOpen(rules.page)
        await new Promise((resolve) => setTimeout(resolve, 600))
        await shot(rules.page, "desktop-1440-rules.png")
        await record(rules.page, "desktop 1440x900, rules dialog")

        // Puzzle IV resting tabletop: confirm Aegis Brooch text is unclipped and cards-in-cards are gone.
        const p4 = await open(desktop, server, "?puzzle=thorned-automaton&mode=hand", problems)
        await settled(p4.page)
        await shot(p4.page, "desktop-1440-puzzle4-resting.png")
        await step("desktop 1440×900 Puzzle IV: Aegis Brooch relic text is unclipped inside the arena", async () => {
          const check = await p4.page.evaluate(() => {
            const arena = document.querySelector(".arena")?.getBoundingClientRect()
            const medallion = document.querySelector(".medallion")?.getBoundingClientRect()
            const shortEl = document.querySelector(".relic-short")
            const shortRect = shortEl?.getBoundingClientRect()
            return {
              arenaRight: arena ? Math.round(arena.right) : 0,
              medallionRight: medallion ? Math.round(medallion.right) : 0,
              shortRight: shortRect ? Math.round(shortRect.right) : 0,
              shortText: shortEl?.textContent ?? "",
              clipped:
                arena === undefined ||
                medallion === undefined ||
                shortRect === undefined ||
                medallion.right > arena.right - 2 ||
                shortRect.right > arena.right - 2,
            }
          })
          if (check.clipped || !check.shortText.includes("6 Block")) throw new Error(JSON.stringify(check))
          return `Aegis Brooch "${check.shortText}" right ${check.shortRight}px ≤ arena ${check.arenaRight}px`
        })

        // Mid-card-play animation: play Venom Flask then Catalyst so the flying card + floating popups are captured live!
        await p4.page.locator('.tarot-hand[data-card="venom-flask"]').click()
        await waitCount(p4.page, ".bead", 2)
        await new Promise((resolve) => setTimeout(resolve, 950))
        await p4.page.locator('.tarot-hand[data-card="catalyst"]').click()
        await p4.page.locator(".flight-stage").waitFor({ state: "attached", timeout: WAIT_MS })
        // Capture right at the peak (~260ms) when the card is mid-flight and floating combat numbers are bright.
        await new Promise((resolve) => setTimeout(resolve, 260))
        await shot(p4.page, "desktop-1440-mid-animation.png")
        await step("desktop 1440×900 mid-animation: card flight and floating popups are visible", async () => {
          const fx = await p4.page.evaluate(() => {
            const stage = document.querySelector(".flight-stage")
            const popups = [...document.querySelectorAll(".fx-popup")].map((el) => el.textContent?.trim() ?? "")
            return {
              card: stage?.getAttribute("data-fx-card") ?? null,
              dest: stage?.getAttribute("data-fx-dest") ?? null,
              popups,
            }
          })
          if (fx.card !== "catalyst" || fx.dest !== "exhaust" || fx.popups.length === 0) {
            throw new Error(JSON.stringify(fx))
          }
          return `${fx.card} → ${fx.dest}; popups: ${fx.popups.join(", ")}`
        })

        // Global ? Explain mode + inline popover verification at 1440×900.
        const exp = await open(desktop, server, "", problems)
        await waitText(exp.page, ".verdict", "Exact lethal")
        await settled(exp.page)
        await exp.page.locator(".explain-toggle").click()
        await waitCount(exp.page, ".explain-callout", 4)
        await shot(exp.page, "desktop-1440-explain.png")
        await record(exp.page, "desktop 1440x900, Explain guide")
        await step("desktop 1440×900 Explain mode: all 4 callouts are visible and non-overlapping", async () => {
          const boxes = await exp.page.evaluate(() =>
            [...document.querySelectorAll(".explain-callout")].map((el) => {
              const r = el.getBoundingClientRect()
              return {
                topic: el.getAttribute("data-explain-callout"),
                top: Math.round(r.top),
                left: Math.round(r.left),
                right: Math.round(r.right),
                bottom: Math.round(r.bottom),
              }
            })
          )
          if (boxes.length !== 4) throw new Error(`expected 4 callouts, got ${boxes.length}`)
          for (let i = 0; i < boxes.length; i++) {
            for (let j = i + 1; j < boxes.length; j++) {
              const a = boxes[i]!
              const b = boxes[j]!
              if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
                throw new Error(`overlap between ${a.topic} and ${b.topic}`)
              }
            }
          }
          return `4 callouts, zero overlaps`
        })
        await exp.page.locator('[data-explain-trigger="arena"]').click()
        await exp.page.locator('[data-explain-popover="arena"]').waitFor({ state: "visible", timeout: WAIT_MS })
        await new Promise((resolve) => setTimeout(resolve, 180))
        await shot(exp.page, "desktop-1440-explain-popover.png")
        await exp.page.keyboard.press("Escape")
        await exp.page.locator(".explain-popover").waitFor({ state: "detached", timeout: WAIT_MS })
      } finally {
        await desktop.close()
      }
      const laptop = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "dark" })
      try {
        const first = await open(laptop, server, "", problems)
        await waitText(first.page, ".verdict", "Exact lethal")
        await settled(first.page)
        await shot(first.page, "desktop-1280-initial.png")
        const laptopLayout = await layoutOf(first.page)
        layouts["desktop 1280x800, initial"] = laptopLayout
        await step("desktop 1280×800: End Turn and the entire proof card fit above the fold unclipped", async () => {
          const detail = `endTurn bottom ${laptopLayout.endTurn?.bottom}px; proofCard bottom ${laptopLayout.proofCard?.bottom}px <= folio ${laptopLayout.folio?.bottom}px; ${laptopLayout.proofLinesVisible}/${laptopLayout.proofLines} code lines; collisions ${JSON.stringify(laptopLayout.badgeCostCollisions)}; ${JSON.stringify(laptopLayout.codeBoxes)}`
          if (
            laptopLayout.endTurn === null ||
            laptopLayout.endTurn.bottom > 800 ||
            laptopLayout.proofCard === null ||
            laptopLayout.folio === null ||
            laptopLayout.proofCard.bottom > laptopLayout.folio.bottom + 1 ||
            laptopLayout.proofLinesVisible !== laptopLayout.proofLines ||
            laptopLayout.badgeCostCollisions.length > 0 ||
            laptopLayout.codeBoxes.some((entry) => entry.clipped)
          )
            throw new Error(detail)
          return detail
        })
        const hand = await open(laptop, server, "?mode=hand", problems)
        await waitCount(hand.page, ".bead", 1)
        await hand.page.locator('.tarot-hand[data-card="hex"]').click()
        await waitCount(hand.page, ".bead", 2)
        await hand.page.locator('.tarot-hand[data-card="cogwork-fury"]').click()
        await waitCount(hand.page, ".bead", 3)
        await settled(hand.page)
        await shot(hand.page, "desktop-1280-play.png")
        await step(
          "desktop 1280×800 mid-play: boss plinth stays unclipped and End Turn stays above the 800px fold",
          async () => {
            const playLayout = await layoutOf(hand.page)
            const detail = `arenaScrollTop ${playLayout.arenaScrollTop}, bossPlinth top ${playLayout.bossPlinth?.top}px >= arena top ${playLayout.arena?.top}px, endTurn bottom ${playLayout.endTurn?.bottom}px`
            if (
              playLayout.endTurn === null ||
              playLayout.endTurn.bottom > 800 ||
              playLayout.arenaScrollTop !== 0 ||
              playLayout.bossPlinth === null ||
              playLayout.arena === null ||
              playLayout.bossPlinth.top < playLayout.arena.top
            )
              throw new Error(detail)
            return detail
          }
        )
      } finally {
        await laptop.close()
      }
      const phone = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        colorScheme: "dark",
      })
      try {
        const mobile = await open(phone, server, "", problems)
        await waitText(mobile.page, ".verdict", "Exact lethal")
        await settled(mobile.page)
        await shot(mobile.page, "mobile-390-initial.png")
        const phoneLayout = await record(mobile.page, "mobile 390x844, initial")
        await shot(mobile.page, "mobile-390-full.png", true)
        await step("mobile 390×844: no card is cut across by the fold", async () => {
          const layout = await layoutOf(mobile.page)
          const detail = `${layout.cardsFullyAboveFold}/${layout.cards.length} cards above the fold; cut: ${JSON.stringify(layout.cardsCutByFold)}`
          if (layout.cardsCutByFold.length > 0) throw new Error(detail)
          return detail
        })
        await step("mobile 390×844: all five cards are above the fold", async () => {
          const detail = `${phoneLayout.cardsFullyAboveFold}/${phoneLayout.cards.length} cards; bottoms ${JSON.stringify(phoneLayout.cards.map((card) => card.bottom))}`
          if (phoneLayout.cardsFullyAboveFold !== 5) throw new Error(detail)
          return detail
        })
        await step("mobile 390×844: the premise keeps to two lines", async () => {
          if ((phoneLayout.premiseLines ?? 9) > 2) throw new Error(JSON.stringify(phoneLayout.premise))
          return `premise lines ${phoneLayout.premiseLines}`
        })
        await step("mobile 390×844: the piles and the relics sit on their own strips", async () => {
          const detail = `piles ${JSON.stringify(phoneLayout.piles)}, relics ${JSON.stringify(phoneLayout.relicTray)}`
          if (phoneLayout.pilesOverlapRelics || phoneLayout.relicTray === null) throw new Error(detail)
          return detail
        })
        await step(
          "mobile 390×844: second-row order badges clear the first row and no badge touches a neighbour's cost",
          async () => {
            const detail = `badges ${JSON.stringify(phoneLayout.badges.map((badge) => `${badge.text}@${badge.top}`))}; touching row one: ${JSON.stringify(phoneLayout.rowTwoBadgesOnRowOne)}; cost collisions: ${JSON.stringify(phoneLayout.badgeCostCollisions)}`
            if (phoneLayout.rowTwoBadgesOnRowOne.length > 0 || phoneLayout.badgeCostCollisions.length > 0)
              throw new Error(detail)
            return detail
          }
        )
        await step("mobile 390×844: ← Demos is a 36px touch target", async () => {
          const height = phoneLayout.demosLink?.height ?? 0
          if (height < 36) throw new Error(JSON.stringify(phoneLayout.demosLink))
          return `${phoneLayout.demosLink?.width}×${height}px`
        })
        await step(
          "mobile 390×844: End Turn fits above the fold and tapping rules opens tooltips on touch",
          async () => {
            if (phoneLayout.endTurn === null || phoneLayout.endTurn.bottom > 844) {
              throw new Error(`endTurn bottom ${phoneLayout.endTurn?.bottom} > 844`)
            }
            const touchPage = await open(phone, server, "?puzzle=thorned-automaton", problems)
            await settled(touchPage.page)
            const thornsPopup = touchPage.page.locator(".tip-anchor:has(.pill-thorns) .tip")
            const intentPopup = touchPage.page.locator(".tip-anchor:has(.intent) .tip")
            await touchPage.page.locator(".pill-thorns").click()
            await thornsPopup.waitFor({ state: "visible", timeout: WAIT_MS })
            const thornsTip = ((await thornsPopup.textContent()) ?? "").trim()
            await touchPage.page.locator(".intent").click()
            await intentPopup.waitFor({ state: "visible", timeout: WAIT_MS })
            await thornsPopup.waitFor({ state: "hidden", timeout: WAIT_MS })
            const intentTip = ((await intentPopup.textContent()) ?? "").trim()
            await touchPage.page.locator(".intent").click()
            await intentPopup.waitFor({ state: "hidden", timeout: WAIT_MS })
            if (!thornsTip.includes("survives")) throw new Error(`unexpected thorns tip: ${thornsTip}`)
            if (!intentTip.includes("attacks for 12")) throw new Error(`unexpected intent tip: ${intentTip}`)
            return `endTurn bottom ${phoneLayout.endTurn.bottom}px; touch tips ok (${thornsTip.slice(0, 28)}… / ${intentTip.slice(0, 28)}…)`
          }
        )
      } finally {
        await phone.close()
      }

      // -- Cold-start probe ----------------------------------------------------------------------------------------
      const fresh = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" })
      let hydrateMs = 0
      let workers: Array<string> = []
      try {
        const opened = await open(fresh, server, "", problems)
        const { page } = opened
        hydrateMs = opened.hydrateMs
        workers = opened.workers
        await step("server-rendered proof on a cold load", async () => {
          await waitText(page, ".verdict", "Exact lethal in 4 plays")
          return `${await textOf(page, ".verdict")} · hydrated in ${opened.hydrateMs} ms`
        })
        for (const index of [1, 2, 3, 4, 0]) {
          const boss = bosses[index]!
          await step(`puzzle ${index + 1}: ${boss}`, async () => {
            await page.locator(`.puzzle-tab[aria-keyshortcuts="${index + 1}"]`).click()
            await waitText(page, ".boss-name", `^${boss}$`)
            await waitText(page, ".verdict", "^(?!Solving)(?!Dealing).+")
            return `${await textOf(page, ".hp-text")} · ${await textOf(page, ".verdict")}`
          })
        }
        for (const mode of ["hand", "expectimax", "optimal"] as const) {
          await step(`mode: ${mode}`, async () => {
            await page.locator(`.mode-seg button[data-mode="${mode}"]`).click()
            await page.locator(`.app[data-mode="${mode}"]`).waitFor({ state: "attached", timeout: WAIT_MS })
            if (mode === "expectimax") await waitText(page, ".verdict", "lethal probability")
            return await textOf(page, ".verdict")
          })
        }
        await step("play two cards by hand, then undo by bead: the table reverts", async () => {
          await page.locator('.mode-seg button[data-mode="hand"]').click()
          await waitCount(page, ".bead", 1)
          await page.locator('.tarot-hand[data-card="hex"]').click()
          await waitCount(page, ".bead", 2)
          await page.locator('.tarot-hand[data-card="cogwork-fury"]').click()
          await waitCount(page, ".bead", 3)
          const played = {
            hand: await page.locator(".tarot-hand").count(),
            vulnerable: await page.locator(".pill-vulnerable").count(),
            strength: await page.locator(".pill-strength").count(),
            energy: await page.locator(".energy-orb").getAttribute("aria-label"),
          }
          await page.locator('.bead[data-node="0"]').click()
          await page
            .locator('.bead[data-node="0"][aria-current="step"]')
            .waitFor({ state: "attached", timeout: WAIT_MS })
          const reverted = {
            hand: await page.locator(".tarot-hand").count(),
            vulnerable: await page.locator(".pill-vulnerable").count(),
            strength: await page.locator(".pill-strength").count(),
            energy: await page.locator(".energy-orb").getAttribute("aria-label"),
            beadsKept: await page.locator(".bead").count(),
          }
          const ok =
            played.hand === 3 &&
            played.vulnerable === 1 &&
            played.strength === 1 &&
            reverted.hand === 5 &&
            reverted.vulnerable === 0 &&
            reverted.strength === 0 &&
            reverted.energy === "Energy 3 of 3" &&
            reverted.beadsKept === 3
          if (!ok) throw new Error(`Not reverted: ${JSON.stringify({ played, reverted })}`)
          // The branch is still there: its bead jumps forward without replaying.
          await page.locator('.bead[data-node="2"]').click()
          await waitCount(page, ".tarot-hand", 3)
          return `played ${JSON.stringify(played)} → reverted ${JSON.stringify(reverted)}; jumped forward again`
        })
        await step("step the optimal line to the end", async () => {
          await page.locator('.mode-seg button[data-mode="optimal"]').click()
          await page.locator(".bead[data-node]").first().waitFor({ state: "detached", timeout: WAIT_MS })
          await page.locator(".tarot-badge").first().waitFor({ state: "attached", timeout: WAIT_MS })
          let clicks = 0
          for (; clicks < 8; clicks++) {
            const verdict = await textOf(page, ".verdict")
            if (/falls/.test(verdict)) break
            await page.waitForFunction(
              () => {
                const next = [...document.querySelectorAll("button")].find(
                  (button) => button.textContent === "Step Next"
                )
                const verdict = document.querySelector(".verdict")?.textContent ?? ""
                return /falls/.test(verdict) || (next !== undefined && !next.disabled && !/Solving/.test(verdict))
              },
              null,
              { timeout: WAIT_MS }
            )
            if (/falls/.test(await textOf(page, ".verdict"))) break
            await page.locator('button:text-is("Step Next")').click()
          }
          await waitText(page, ".verdict", "falls at exactly 0 HP")
          return `${await textOf(page, ".verdict")} after ${clicks} Step Next clicks`
        })
        await step(
          "Puzzle I line 2, followed by Step Next: Hex, then Quick Dagger, Cogwork Fury still in hand",
          async () => {
            const probe = await open(fresh, server, "", problems)
            const p = probe.page
            await waitText(p, ".verdict", "Exact lethal in 4 plays")
            await settled(p)
            const second = p.locator(".line-card >> nth=1")
            await second.click()
            await waitText(p, ".verdict", "^Selected line leaves 3 HP$")
            const playedAfter = async (count: number) => {
              await p.waitForFunction(
                (n) => {
                  const next = [...document.querySelectorAll("button")].find(
                    (button) => button.textContent === "Step Next"
                  )
                  return document.querySelectorAll(".tarot-hand").length === n && next !== undefined && !next.disabled
                },
                count,
                { timeout: WAIT_MS }
              )
              return p.evaluate(() =>
                [...document.querySelectorAll(".tarot-hand")].map((card) => card.getAttribute("data-card"))
              )
            }
            await p.locator('button:text-is("Step Next")').click()
            const afterOne = await playedAfter(4)
            await p.locator('button:text-is("Step Next")').click()
            const afterTwo = await playedAfter(3)
            const verdict = await textOf(p, ".verdict")
            const next = await p.evaluate(
              () =>
                [...document.querySelectorAll(".tarot-hand")]
                  .find((card) => card.querySelector(".tarot-badge")?.textContent === "#1")
                  ?.getAttribute("data-card") ?? null
            )
            const detail = `after one: ${afterOne.join(", ")}; after two: ${afterTwo.join(", ")}; verdict "${verdict}"`
            if (
              afterOne.includes("hex") ||
              afterTwo.includes("quick-dagger") ||
              !afterTwo.includes("cogwork-fury") ||
              next !== "cogwork-fury"
            ) {
              throw new Error(detail)
            }
            if (verdict !== "Selected line leaves 3 HP") throw new Error(detail)
            return `${detail}; next badged card ${next}`
          }
        )
        await step(
          "open the rules dialog from the proof card at ForkScript's pauses, jump between them, and close it",
          async () => {
            await page.locator(READ_FULL_CODE).click()
            await page.locator(".rules-popup").waitFor({ state: "visible", timeout: WAIT_MS })
            const performs = await page.locator(".rules-code .code-line.perform").count()
            const counts = await textOf(page, ".rules-counts")
            await waitPerformInView(page, "chooseCard")
            await page.locator('.jump-btn[data-target="drawCard"]').click()
            await waitPerformInView(page, "drawCard")
            await page.locator('.jump-btn[data-target="handlers"]').click()
            await waitPerformInView(page, "handlers")
            await page.locator('.jump-btn[data-target="chooseCard"]').click()
            await waitPerformInView(page, "chooseCard")
            await page.locator('.rules-popup button:text-is("Close")').click()
            await page.locator(".rules-popup").waitFor({ state: "detached", timeout: WAIT_MS })
            return `${performs} Turn.* pause lines + Fx.use, each scrolled into view · ${counts}`
          }
        )
        await step("switch the folio's tabs", async () => {
          const seen: Array<string> = []
          for (const [tab, panel] of [
            ["log", ".combat-log"],
            ["rules", ".panel-rules"],
            ["lines", ".panel-lines"],
          ] as const) {
            await page.locator(`.folio-tabs [data-tab="${tab}"]`).click()
            await page.locator(`.folio-tabs [data-tab="${tab}"][aria-selected="true"]`).waitFor({
              state: "attached",
              timeout: WAIT_MS,
            })
            await page.locator(panel).first().waitFor({ state: "visible", timeout: WAIT_MS })
            seen.push(tab)
          }
          return seen.join(" → ")
        })
        await step("I opens the rules dialog, Escape closes it", async () => {
          await page.keyboard.press("i")
          await page.locator(".rules-popup").waitFor({ state: "visible", timeout: WAIT_MS })
          await page.keyboard.press("Escape")
          await page.locator(".rules-popup").waitFor({ state: "detached", timeout: WAIT_MS })
          return "opened and closed"
        })
        await step("no horizontal overflow at 1440", async () => {
          const { clientWidth, scrollWidth } = await overflowOf(page)
          if (scrollWidth > clientWidth) throw new Error(`scrollWidth ${scrollWidth} > clientWidth ${clientWidth}`)
          return `${scrollWidth} ≤ ${clientWidth}`
        })
      } finally {
        await fresh.close()
      }
      for (const viewport of [
        { width: 1280, height: 800 },
        { width: 390, height: 844 },
      ]) {
        const context = await browser.newContext({ viewport, colorScheme: "dark", isMobile: viewport.width < 600 })
        try {
          for (const path of ["", "?mode=hand", "?puzzle=mirror-oracle&mode=expectimax"]) {
            await step(`no horizontal overflow at ${viewport.width} on /${path}`, async () => {
              const { page } = await open(context, server, path, problems)
              await waitText(page, ".verdict", "^(?!Solving)(?!Dealing).+")
              const { clientWidth, offenders, scrollWidth } = await overflowOf(page)
              if (scrollWidth > clientWidth) {
                throw new Error(`scrollWidth ${scrollWidth} > clientWidth ${clientWidth}: ${offenders.join(", ")}`)
              }
              return `${scrollWidth} ≤ ${clientWidth}`
            })
          }
          // Every puzzle's clue wraps to at most two lines and is never clipped.
          for (const puzzle of [
            "brass-warden",
            "gilded-sentinel",
            "clockwork-sovereign",
            "thorned-automaton",
            "mirror-oracle",
          ]) {
            await step(`the clue isn't clipped at ${viewport.width} on ${puzzle}`, async () => {
              const { page } = await open(context, server, `?puzzle=${puzzle}`, problems)
              const brief = await page.evaluate(() => {
                const element = document.querySelector(".boss-brief")
                if (!(element instanceof HTMLElement)) return null
                const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight)
                return {
                  scrollHeight: element.scrollHeight,
                  clientHeight: element.clientHeight,
                  lines: Math.round(element.clientHeight / lineHeight),
                }
              })
              if (brief === null) throw new Error("no .boss-brief")
              if (brief.scrollHeight > brief.clientHeight + 1 || brief.lines > 2) throw new Error(JSON.stringify(brief))
              return `${brief.lines} line(s), ${brief.scrollHeight} ≤ ${brief.clientHeight + 1}px`
            })
          }
        } finally {
          await context.close()
        }
      }
      await step("an unknown page is a 404", async () => {
        const response = await fetch(`${server.url}nonexistent`)
        const body = await response.text()
        if (response.status !== 404 || !body.includes("No table here")) throw new Error(`status ${response.status}`)
        return `status ${response.status}`
      })
      report = {
        base,
        viewport: "1440x900",
        hydrateMs,
        vmWorkers: workers.filter((url) => url.includes("deck.worker")),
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
  writeFileSync(`${out}cold-start-probe.json`, `${JSON.stringify({ ...report, layouts }, null, 2)}\n`)
  writeFileSync(`${out}visible-text.txt`, `${visible.join("\n")}\n`)
  console.log(
    JSON.stringify(
      { ok: report["ok"], steps: steps.map((entry) => `${entry.ok ? "ok" : "FAIL"} ${entry.name}`), problems },
      null,
      2
    )
  )
  if (report["ok"] !== true) process.exitCode = 1
}

await main()
