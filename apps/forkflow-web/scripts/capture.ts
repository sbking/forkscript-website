/**
 * Screenshots and a cold-start transcript of ForkFlow as it ships: `src/server.ts` serving `dist/`, every page rendered
 * on the server and hydrated in Chromium, the ForkScript VM running in its module Worker.
 *
 *     BASE_PATH=/forkflow/ pnpm --filter @forkscript-website/forkflow-web build
 *     BASE_PATH=/forkflow/ PLAYWRIGHT_PATH=/path/to/node_modules/playwright node scripts/capture.ts
 *
 * Writes to `OUT_DIR` (a path relative to the package, or absolute; default `.verify-shots/`):
 *
 * - `cold-desktop-1440.png`, `cold-desktop-1280.png`, `cold-mobile-390.png`: the untouched first screen at each size,
 *   with `visible-text-1440.txt` and `visible-text-390.txt` (the page's rendered `innerText`) and `layout-metrics.json`
 *   (clipped code lines, horizontal overflow, the premise on one line, the filing-status context on one line, the three
 *   modes on one row, one global masthead above one framed folio sheet whose top band is the strip, no trail pill on the
 *   untouched first pause but the workflow's kicker, each choice card's `flow.ask` return value and its impact and solid
 *   ink action pill ("File Joint →") on one line 24px+ apart (22px+ on a phone), the cobalt-wash fork pill under the cards,
 *   the calm slate step status and the passive PAUSED status pill, every line of the paused `flow.ask(...)` call
 *   highlighted, the `flow.ask` tint on the monospace grid, the source's right-edge air past its longest line, unsigned
 *   gross income in the ledger, the darker function calls, the folio's and the workspace cue's bottom edges, the phone's
 *   fold from the masthead (6px+ between the workflow tabs and the modes, the sheet opening by 160px) through a strip of
 *   figures alone, the full "Step 1 · Paused at line 31" status, the code peek's full-bleed paused lines under a head
 *   that reads "· no await", 16px+ below it the question ending in the upper half, the choices and the fork line 16px+
 *   above the Audit Ledger's first three rows (row 02 on one line), Freeze to URL and Restore URL in the folio's footer
 *   under the ledger, the paused call whole in the code peek, and every touch target; a desktop's Restore URL text on the
 *   source folio's right rail and its premise 32px+ clear of the workflow tabs; plus, under `390-compare-frozen`, every
 *   action in the phone footer under the scenario in Compare after freezing Scenario B, with Scenario B shown);
 * - eight screenshots of the workflows in use;
 * - `cold-start-transcript.txt`, which records a fresh page using every control: each workflow tab and mode, a choice,
 *   a crumb rewind and a jump, the full source, the restored pause's own fork line, Fork & Compare with Re-fork from A
 *   disabled until a scenario steps, Compare two choices, a scenario's own step and Save, the
 *   Freeze to URL dialog's three copies (two behind its toggle), a failed and a real restore, Restore URL, the audit filters, Inspect in Ledger and
 *   Compare Best vs. Worst, a `#save=` link and a `?save=` preview on cold loads, malformed `#save=` and `?save=` links
 *   (refused out loud, and kept apart from a malformed one pasted into an advanced session, which keeps that session), the
 *   404, the phone's Freeze B URL in Compare and its "Code & values ↓", and horizontal overflow at
 *   1440, 1280 and 390 pixels.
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
  inputValue(): Promise<string>
  getAttribute(name: string): Promise<string | null>
  isVisible(): Promise<boolean>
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
  url(): string
  close(): Promise<void>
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
  readonly kind: "console" | "pageerror" | "expected-404"
  readonly text: string
}

interface Opened {
  readonly page: Page
  readonly hydrateMs: number
  readonly workers: Array<string>
}

const WAIT_MS = 30_000

/** Opens `path` in a fresh page, recording its errors, and waits for hydration. */
/** The console line Chromium logs for a document that answers 404: expected only on the page meant to be missing. */
const isExpected404 = (path: string, text: string) =>
  path === "nowhere" && /^Failed to load resource: .* 404/.test(text)

const open = async (
  context: BrowserContext,
  server: Server,
  path: string,
  problems: Array<Problem>
): Promise<Opened> => {
  const page = await context.newPage()
  const workers: Array<string> = []
  const label = path.length > 80 ? `${path.slice(0, 77)}…` : path
  page.on("console", (message) => {
    if (message.type() !== "error") return
    const kind = isExpected404(path, message.text()) ? "expected-404" : "console"
    problems.push({ page: label, kind, text: message.text() })
  })
  page.on("pageerror", (error) => problems.push({ page: label, kind: "pageerror", text: String(error) }))
  page.on("worker", (worker) => workers.push(worker.url()))
  const started = Date.now()
  await page.goto(`${server.url}${path}`, { waitUntil: "load" })
  await page.waitForFunction(() => document.documentElement.dataset["hydrated"] === "true", null, { timeout: WAIT_MS })
  return { page, hydrateMs: Date.now() - started, workers }
}

/** Waits until the VM session is live and nothing is in flight. */
const live = (page: Page) =>
  page.waitForFunction(
    () => {
      const app = document.querySelector(".app")
      return app?.getAttribute("data-live") === "true" && document.querySelector("[aria-busy=true]") === null
    },
    null,
    { timeout: WAIT_MS }
  )

const textOf = async (page: Page, selector: string) =>
  ((await page.locator(selector).first().textContent()) ?? "").replace(/\s+/g, " ").trim()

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

const waitAttached = (page: Page, selector: string) =>
  page.locator(selector).first().waitFor({ state: "attached", timeout: WAIT_MS })
const waitGone = (page: Page, selector: string) =>
  page.locator(selector).first().waitFor({ state: "detached", timeout: WAIT_MS })

/** Waits for the dialog's open transition to finish, so a screenshot shows it at rest. */
const dialogAtRest = (page: Page) =>
  page.waitForFunction(
    () => {
      const popup = document.querySelector(".seal-popup")
      return popup !== null && !popup.hasAttribute("data-starting-style") && getComputedStyle(popup).opacity === "1"
    },
    null,
    { timeout: WAIT_MS }
  )

const overflowOf = (page: Page) =>
  page.evaluate(() => {
    const clientWidth = document.documentElement.clientWidth
    const offenders = [...document.querySelectorAll("body *")]
      .filter((element) => element.getBoundingClientRect().right > clientWidth + 0.5)
      .slice(0, 6)
      .map((element) => `${element.tagName.toLowerCase()}.${[...element.classList].join(".")}`)
    return { scrollWidth: document.documentElement.scrollWidth, clientWidth, offenders }
  })

/**
 * Every crumb pill in `scope` whole: inside the screen, no label cut by its own box, the active one entirely on screen,
 * and each at least 40 px tall.
 */
const crumbsWhole = async (page: Page, scope: string) => {
  const report = await page.evaluate((scope) => {
    const width = document.documentElement.clientWidth
    const crumbs = [...document.querySelectorAll(`${scope} .crumb`)].filter(
      (crumb) => crumb.getClientRects().length > 0
    )
    const pills = crumbs.map((crumb) => {
      const box = crumb.getBoundingClientRect()
      return {
        text: `${crumb.querySelector(".crumb-no")?.textContent ?? ""} ${crumb.getAttribute("data-short") ?? ""}`,
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
        height: box.height,
        cut: crumb.scrollWidth > crumb.clientWidth + 0.5,
        active: crumb.getAttribute("aria-current") === "step",
      }
    })
    return { width, height: window.innerHeight, pills }
  }, scope)
  const bad = report.pills.filter(
    (pill) => pill.left < -0.5 || pill.right > report.width + 0.5 || pill.cut || pill.height < 40
  )
  const active = report.pills.find((pill) => pill.active)
  if (
    report.pills.length === 0 ||
    bad.length > 0 ||
    active === undefined ||
    active.top < 0 ||
    active.bottom > report.height
  ) {
    throw new Error(JSON.stringify(report))
  }
  const rows = new Set(report.pills.map((pill) => Math.round(pill.top))).size
  return `${report.pills.length} whole pills on ${rows} row${rows === 1 ? "" : "s"} (${report.pills.map((pill) => pill.text.trim()).join(" → ")}) · active "${active.text.trim()}" fully on screen · smallest ${Math.round(Math.min(...report.pills.map((pill) => pill.height)))}px tall`
}

/** The strip's shown figures on a phone: each one's box, and whether any value overflows or runs into its neighbour. */
const stripFigures = (page: Page) =>
  page.evaluate(() => {
    // Neighbours in the order the eye reads them (row, then left edge), not DOM order: the phone's Compare strip
    // reorders its cells with CSS `order`, so DOM-adjacent cells need not be visually adjacent.
    const cells = [...document.querySelectorAll(".strip-metrics > .metric")]
      .filter((cell) => cell.getClientRects().length > 0)
      .sort((a, b) => {
        const ra = a.getBoundingClientRect()
        const rb = b.getBoundingClientRect()
        return Math.round(ra.top) - Math.round(rb.top) || ra.left - rb.left
      })
    const boxes = cells.map((cell) => {
      const dd = cell.querySelector("dd")!
      const value = [...dd.querySelectorAll("*")].reduce(
        (right, child) => Math.max(right, child.getBoundingClientRect().right),
        dd.getBoundingClientRect().right
      )
      return {
        label: (cell.querySelector("dt")?.textContent ?? "").trim(),
        value: (dd.textContent ?? "").replace(/\s+/g, " ").trim(),
        left: Math.round(cell.getBoundingClientRect().left * 10) / 10,
        right: Math.round(cell.getBoundingClientRect().right * 10) / 10,
        valueRight: Math.round(value * 10) / 10,
        clipped: dd.scrollWidth > dd.clientWidth + 0.5,
      }
    })
    const collisions = boxes.flatMap((box, index) => {
      const next = boxes[index + 1]
      return next !== undefined && box.valueRight > next.left + 0.5 ? [`${box.label} runs into ${next.label}`] : []
    })
    return { boxes, collisions, clipped: boxes.filter((box) => box.clipped).map((box) => box.label) }
  })

const figuresWhole = async (page: Page) => {
  const figures = await stripFigures(page)
  if (figures.collisions.length > 0 || figures.clipped.length > 0) throw new Error(JSON.stringify(figures))
  return (
    figures.boxes.map((box) => `${box.label} "${box.value}" ${box.left}–${box.right}px`).join(" · ") +
    " · none clipped or overlapping"
  )
}

const noOverflow = async (page: Page) => {
  const { clientWidth, offenders, scrollWidth } = await overflowOf(page)
  if (scrollWidth > clientWidth)
    throw new Error(`scrollWidth ${scrollWidth} > clientWidth ${clientWidth}: ${offenders.join(", ")}`)
  return `scrollWidth ${scrollWidth} ≤ clientWidth ${clientWidth}`
}

/**
 * The first screen's layout, measured: every code line the source shows whole or cut at the source's right edge, any
 * element past the page's right edge that no scroll box contains, the phone's fold (the code peek, the question and
 * both choice cards) and every visible control's height.
 */
const layoutOf = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const height = window.innerHeight
    const shown = (element: Element) => element.getClientRects().length > 0
    const round = (value: number) => Math.round(value * 10) / 10
    const sources = [...document.querySelectorAll(".source")].filter(shown).map((source) => ({
      scrollWidth: source.scrollWidth,
      clientWidth: source.clientWidth,
    }))
    const clippedLines = [...document.querySelectorAll(".source .code-line")].filter(shown).flatMap((line) => {
      const source = line.closest(".source")!
      const edge = source.getBoundingClientRect().left + source.clientWidth
      const text = line.querySelector(".code-text")!.getBoundingClientRect()
      return text.right > edge + 0.5 || line.scrollWidth > line.clientWidth + 0.5
        ? [`L${line.getAttribute("data-line")} ends at ${round(text.right)} > ${round(edge)}`]
        : []
    })
    // `.app` clips horizontal overflow, so scrollWidth alone can't see a column wider than the screen.
    const scrolls = (element: Element) => {
      for (let at = element.parentElement; at !== null && !at.classList.contains("app"); at = at.parentElement) {
        if (["auto", "scroll", "hidden"].includes(getComputedStyle(at).overflowX)) return true
      }
      return false
    }
    const offenders = [...document.querySelectorAll(".app *")]
      .filter((element) => shown(element) && element.getBoundingClientRect().right > width + 0.5 && !scrolls(element))
      .slice(0, 8)
      .map((element) => `${element.tagName.toLowerCase()}.${[...element.classList].join(".")}`)
    const box = (selector: string) => {
      const element = document.querySelector(selector)
      if (element === null || !shown(element)) return null
      const rect = element.getBoundingClientRect()
      return { top: round(rect.top), bottom: round(rect.bottom), height: round(rect.height) }
    }
    const peek = document.querySelector(".code-peek")
    const sub = document.querySelector(".brand-sub")
    /** Whether `element`'s text sits on one line: one client rect per text node line, so compare its height to a line's. */
    const oneLine = (element: Element | null) => {
      if (element === null || !shown(element)) return false
      const style = getComputedStyle(element)
      const line = style.lineHeight === "normal" ? parseFloat(style.fontSize) * 1.25 : parseFloat(style.lineHeight)
      return element.getBoundingClientRect().height < line * 1.5
    }
    const kicker = document.querySelector(".run-folio .folio-kicker")
    const ledgerRow = document.querySelector(".run-folio .ledger-table tbody tr")
    const masthead = document.querySelector(".masthead")
    /** Whether every shown child of `element` shares one row: the lowest top sits above the highest bottom. */
    const oneRow = (element: Element | null) => {
      const boxes =
        element === null ? [] : [...element.children].filter(shown).map((child) => child.getBoundingClientRect())
      return (
        boxes.length > 0 && Math.max(...boxes.map((rect) => rect.top)) < Math.min(...boxes.map((rect) => rect.bottom))
      )
    }
    const controls = [
      "#demos-link",
      ".workflow-tabs [role=tab]",
      ".mode-seg button",
      ".strip-actions .btn",
      ".mobile-url-footer .btn",
      ".fork-btn",
      ".crumb",
      ".choice",
      ".peek-more",
    ].flatMap((selector) =>
      [...document.querySelectorAll(selector)].filter(shown).map((element) => ({
        selector,
        text: (element.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 32),
        height: round(element.getBoundingClientRect().height),
      }))
    )
    /** The air between each shown source pane's right edge and the end of its longest shown line. */
    const sourceMargins = [...document.querySelectorAll(".source")].filter(shown).map((source) => {
      const edge = source.getBoundingClientRect().left + source.clientWidth
      const lines = [...source.querySelectorAll(".code-line")].filter(shown).map((line) => ({
        line: line.getAttribute("data-line"),
        right: line.querySelector(".code-text")!.getBoundingClientRect().right,
        chars: (line.querySelector(".code-text")!.textContent ?? "").length,
      }))
      const longest = lines.reduce<(typeof lines)[number] | undefined>(
        (a, b) => (a === undefined || b.right > a.right ? b : a),
        undefined
      )
      return {
        line: longest?.line ?? null,
        chars: longest?.chars ?? 0,
        margin: longest === undefined ? 0 : round(edge - longest.right),
      }
    })
    const promptOf = document.querySelector(".run-folio .prompt")
    return {
      viewport: `${width}×${height}`,
      page: { scrollWidth: document.documentElement.scrollWidth, clientWidth: width, offenders },
      source: { panes: sources, clippedLines, margins: sourceMargins },
      /** Fork buttons a visitor can see: on a cold first pause, the one whispered fork line under the cards. */
      forkButtons: [...document.querySelectorAll(".fork-btn")].filter(shown).length,
      /** The run's fork pill under the choices: its words, one row, its cobalt wash and hairline, right below the last card. */
      forkBridge: (() => {
        const bridge = [...document.querySelectorAll(".run-folio .prompt .fork-bridge")].find(shown)
        if (bridge === undefined) return null
        const style = getComputedStyle(bridge)
        const rect = bridge.getBoundingClientRect()
        const label = [...bridge.querySelectorAll(".label-long, .label-short")].find(shown)
        const cards = [...document.querySelectorAll(".run-folio .choice")]
          .filter(shown)
          .map((card) => card.getBoundingClientRect().bottom)
        return {
          text: (bridge as HTMLElement).innerText.replace(/\s+/g, " ").trim(),
          name: label?.classList.contains("label-short") ? "short" : "long",
          glyph: (() => {
            const glyph = bridge.querySelector(".btn-glyph")
            return glyph === null ? null : getComputedStyle(glyph).color
          })(),
          weight: style.fontWeight,
          step: bridge.getAttribute("data-step"),
          disabled: bridge.hasAttribute("disabled"),
          afterChoices: bridge.previousElementSibling?.classList.contains("choices") ?? false,
          labelOneLine: label === undefined ? false : oneLine(label),
          left: round(rect.left),
          right: round(rect.right),
          top: round(rect.top),
          bottom: round(rect.bottom),
          height: round(rect.height),
          belowCards: cards.length === 0 ? null : round(rect.top - Math.max(...cards)),
          background: style.backgroundColor,
          border: style.borderTopColor,
          color: style.color,
          fontSize: style.fontSize,
        }
      })(),
      /**
       * One global masthead, then the framed folio sheet: the strip as its top band behind a hairline, the mode's folio
       * below it, both inside the sheet's one border.
       */
      sheet: (() => {
        const sheet = document.querySelector(".workspace-sheet")
        const strip = document.querySelector(".strip")
        const folio = document.querySelector(".run-folio, .split-folio, .audit-folio")
        const frame = document.querySelector(".frame")
        if (sheet === null || !shown(sheet)) return null
        const rect = sheet.getBoundingClientRect()
        const style = getComputedStyle(sheet)
        return {
          top: round(rect.top),
          bottom: round(rect.bottom),
          left: round(rect.left),
          right: round(rect.right),
          border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
          background: style.backgroundColor,
          stripInside: strip !== null && sheet.contains(strip) && sheet.firstElementChild === strip,
          stripHairline:
            strip === null
              ? null
              : `${getComputedStyle(strip).borderBottomWidth} ${getComputedStyle(strip).borderBottomColor}`,
          stripBox:
            strip === null
              ? null
              : { left: round(strip.getBoundingClientRect().left), right: round(strip.getBoundingClientRect().right) },
          folioInside: folio !== null && sheet.contains(folio),
          folioBox:
            folio === null
              ? null
              : { left: round(folio.getBoundingClientRect().left), right: round(folio.getBoundingClientRect().right) },
          // Full-bleed bands above the workspace: only the masthead.
          topBands:
            frame === null
              ? []
              : [...frame.children]
                  .filter(shown)
                  .filter((child) => !child.matches("main"))
                  .map((child) => `${child.tagName.toLowerCase()}.${child.className}`),
          mastheadToSheet: (() => {
            const masthead = document.querySelector(".masthead")
            return masthead === null ? null : round(rect.top - masthead.getBoundingClientRect().bottom)
          })(),
        }
      })(),
      /** A phone's code peek and the question below it: the air between the two. */
      peekToQuestion: (() => {
        const peekBox = peek !== null && shown(peek) ? peek.getBoundingClientRect() : null
        const question = document.querySelector(".run-folio .prompt-question")
        return peekBox === null || question === null
          ? null
          : round(question.getBoundingClientRect().top - peekBox.bottom)
      })(),
      /** Function calls in the source (`flow.post`, `recompute`): crisp slate, darker than the comments. */
      tokCall: (() => {
        const call = [...document.querySelectorAll(".source .tok-call")].find(shown)
        const comment = [...document.querySelectorAll(".source .tok-comment")].find(shown)
        return call === undefined
          ? null
          : {
              text: call.textContent,
              color: getComputedStyle(call).color,
              weight: getComputedStyle(call).fontWeight,
              comment: comment === undefined ? null : getComputedStyle(comment).color,
            }
      })(),
      /** The step's status: calm slate ink after a decorative cobalt dot, never link-blue text. */
      eyebrow: (() => {
        const eyebrow = document.querySelector(".run-folio .prompt-eyebrow")
        const dot = eyebrow?.querySelector(".status-dot")
        if (eyebrow === null || eyebrow === undefined || !shown(eyebrow)) return null
        return {
          text: (eyebrow as HTMLElement).innerText.trim(),
          color: getComputedStyle(eyebrow).color,
          dot:
            dot === null || dot === undefined
              ? null
              : {
                  background: getComputedStyle(dot).backgroundColor,
                  size: `${round(dot.getBoundingClientRect().width)}×${round(dot.getBoundingClientRect().height)}`,
                  ariaHidden: dot.getAttribute("aria-hidden"),
                },
        }
      })(),
      /** Each card's `flow.ask` return value, as its small recessed tag. */
      choiceTokens: [...document.querySelectorAll(".run-folio .choice")].filter(shown).map((choice) => {
        const token = choice.querySelector(".choice-token")
        return {
          choice: choice.getAttribute("data-choice"),
          token: token === null || !shown(token) ? null : token.textContent,
          cue: choice.querySelector(".choice-cue")?.textContent ?? "",
        }
      }),
      /**
       * A phone's Run: the choices, then the fork line, run straight into the Audit Ledger, with nothing else drawn
       * between them (`gap` from the last card, `bridgeGap` from the fork line).
       */
      choicesToLedger: (() => {
        const ledger = document.querySelector(".run-folio .ledger")
        if (promptOf === null || ledger === null || !shown(ledger)) return null
        const cards = [...promptOf.querySelectorAll(".choice")]
          .filter(shown)
          .map((choice) => choice.getBoundingClientRect())
        const bridge = [...promptOf.querySelectorAll(".fork-bridge")].find(shown)
        return {
          adjacent: promptOf.nextElementSibling === ledger,
          bridgeLast: bridge !== undefined && promptOf.lastElementChild === bridge,
          gap:
            cards.length === 0
              ? null
              : round(ledger.getBoundingClientRect().top - Math.max(...cards.map((card) => card.bottom))),
          bridgeGap:
            bridge === undefined
              ? null
              : round(ledger.getBoundingClientRect().top - bridge.getBoundingClientRect().bottom),
        }
      })(),
      ledgerRows: [...document.querySelectorAll(".run-folio .ledger-table tbody tr")]
        .filter(shown)
        .slice(0, 3)
        .map((row) => ({
          no: (row.querySelector(".col-no")?.textContent ?? "").trim(),
          entry: (row.querySelector(".col-entry")?.textContent ?? "").trim(),
          // One line box per entry: a wrapped entry's text returns a client rect per line.
          entryOneLine: (() => {
            const cell = row.querySelector(".col-entry")
            if (cell === null) return false
            const range = document.createRange()
            range.selectNodeContents(cell)
            return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size === 1
          })(),
          height: round(row.getBoundingClientRect().height),
          bottom: round(row.getBoundingClientRect().bottom),
        })),
      codePeek:
        peek !== null && shown(peek)
          ? {
              shown: true,
              clipped: peek.scrollWidth > peek.clientWidth + 0.5,
              text: (peek.textContent ?? "").replace(/\s+/g, " ").trim(),
              code: [...peek.querySelectorAll(".peek-text")].map((line) => line.textContent ?? ""),
              fullCodeLink: peek.querySelector(".peek-more")?.getAttribute("href") ?? null,
            }
          : { shown: false, code: [] as Array<string>, fullCodeLink: null },
      brandSub:
        sub !== null && shown(sub)
          ? {
              shown: getComputedStyle(sub).display !== "none" && sub.getBoundingClientRect().width > 0,
              clipped: sub.scrollWidth > sub.clientWidth + 0.5 || sub.getBoundingClientRect().right > width + 0.5,
              oneLine: oneLine(sub),
              text: sub.textContent ?? "",
              fontSize: getComputedStyle(sub).fontSize,
              box: box(".brand-sub"),
              // The air under the premise before the masthead's next row (the tabs' hairline on a phone).
              gapBelow: (() => {
                const tabs = document.querySelector(".workflow-tabs")
                if (tabs === null || !shown(tabs)) return null
                const below = tabs.getBoundingClientRect().top
                return below > sub.getBoundingClientRect().bottom
                  ? round(below - sub.getBoundingClientRect().bottom)
                  : null
              })(),
            }
          : { shown: false, clipped: false, oneLine: false, text: "", fontSize: "", box: null, gapBelow: null },
      /** The untouched first pause: no trail pill at all, and the workflow's context kicker in its place. */
      start: {
        crumbs: [...document.querySelectorAll(".run-folio .crumb")].filter(shown).length,
        kicker:
          kicker !== null && shown(kicker)
            ? {
                text: (kicker as HTMLElement).innerText.trim(),
                box: box(".run-folio .folio-kicker"),
                fontSize: getComputedStyle(kicker).fontSize,
              }
            : null,
      },
      /**
       * Each choice card's footer: its impact and its "Choose →" pill on one row (tops within 8px, neither wrapped), with
       * at least 16px of air between them.
       */
      /** The strip's money and its rate: size, weight, line box, and where each one's text sits (its baseline row). */
      kpi: (() => {
        const of = (selector: string) => {
          const element = [...document.querySelectorAll(selector)].find(shown)
          if (element === undefined) return null
          const style = getComputedStyle(element)
          const boxRect = element.getBoundingClientRect()
          const range = document.createRange()
          range.selectNodeContents(element)
          const text = range.getBoundingClientRect()
          return {
            text: (element as HTMLElement).innerText.trim(),
            fontSize: style.fontSize,
            weight: style.fontWeight,
            lineHeight: style.lineHeight,
            top: round(boxRect.top),
            bottom: round(boxRect.bottom),
            textBottom: round(text.bottom),
          }
        }
        return {
          primary: of(".strip .metric-primary-value"),
          secondary: of(".strip .metric-secondary-value"),
          primaryLabel:
            [...document.querySelectorAll(".strip .metric-primary dt")].find(shown)?.textContent?.trim() ?? null,
        }
      })(),
      cards: [...document.querySelectorAll(".run-folio .choice")].filter(shown).map((choice) => ({
        choice: choice.getAttribute("data-choice"),
        height: round(choice.getBoundingClientRect().height),
      })),
      choiceFeet: [...document.querySelectorAll(".run-folio .choice")].filter(shown).map((choice) => {
        const impact = choice.querySelector(".choice-impact")!
        const cue = choice.querySelector(".choice-cue")!
        const a = impact.getBoundingClientRect()
        const b = cue.getBoundingClientRect()
        const pill = getComputedStyle(cue)
        // The pill's text sits on one line inside its padding: its height is one line plus the padding and border.
        const pillOneLine =
          b.height <
          parseFloat(pill.lineHeight) * 1.5 +
            parseFloat(pill.paddingTop) +
            parseFloat(pill.paddingBottom) +
            parseFloat(pill.borderTopWidth) * 2
        return {
          choice: choice.getAttribute("data-choice"),
          impact: impact.textContent ?? "",
          impactTop: round(a.top),
          cueTop: round(b.top),
          impactRight: round(a.right),
          ctaLeft: round(b.left),
          separation: round(b.left - a.right),
          impactOneLine: oneLine(impact),
          cueOneLine: pillOneLine,
          sameLine: Math.abs(a.top - b.top) <= 8 && oneLine(impact) && pillOneLine,
          pill: {
            background: pill.backgroundColor,
            border: pill.borderTopColor,
            padding: `${pill.paddingTop} ${pill.paddingRight}`,
            radius: pill.borderTopLeftRadius,
          },
          cardWidth: round(choice.getBoundingClientRect().width),
          cardBorder: getComputedStyle(choice).borderLeftColor,
          cardShadow: getComputedStyle(choice).boxShadow,
        }
      }),
      /** The pause keyword's tint: no padding or margin, and its bracket right on the monospace grid after it. */
      tokAsk: [...document.querySelectorAll(".source .tok-ask, .code-peek .tok-ask")]
        .filter(shown)
        .slice(0, 2)
        .map((token) => {
          const style = getComputedStyle(token)
          const next = token.nextSibling
          let gapAfter: number | null = null
          if (next !== null && next.nodeType === Node.TEXT_NODE && (next.textContent ?? "").length > 0) {
            const range = document.createRange()
            range.setStart(next, 0)
            range.setEnd(next, 1)
            gapAfter = round(range.getBoundingClientRect().left - token.getBoundingClientRect().right)
          }
          return {
            where: token.closest(".code-peek") === null ? "source" : "peek",
            text: token.textContent ?? "",
            background: style.backgroundColor,
            color: style.color,
            next: (next?.textContent ?? "").slice(0, 1),
            paddingLeft: style.paddingLeft,
            paddingRight: style.paddingRight,
            marginLeft: style.marginLeft,
            marginRight: style.marginRight,
            gapAfter,
          }
        }),
      /** Freeze to URL: a refined hairline-outlined secondary in ink; Restore URL: a borderless muted ghost, quieter still. */
      freezeChrome: (() => {
        const button = [...document.querySelectorAll(".seal-btn, .url-footer-seal")].find(shown)
        if (button === undefined) return null
        const style = getComputedStyle(button)
        return {
          selector: button.className,
          text: (button as HTMLElement).innerText.trim(),
          border: style.borderTopColor,
          color: style.color,
          background: style.backgroundColor,
          weight: style.fontWeight,
        }
      })(),
      loadChrome: (() => {
        const button = [...document.querySelectorAll(".wake-btn, .url-footer-wake")].find(shown)
        if (button === undefined) return null
        const style = getComputedStyle(button)
        return {
          selector: button.className,
          text: (button as HTMLElement).innerText.trim(),
          border: style.borderTopColor,
          color: style.color,
          background: style.backgroundColor,
          weight: style.fontWeight,
        }
      })(),
      /** The action and the status never share a token: the choices' solid cobalt pill, the source's passive PAUSED pill. */
      tokens: (() => {
        const cue = [...document.querySelectorAll(".run-folio .choice-cue")].find(shown)
        const paused = [...document.querySelectorAll(".source-folio .pill-paused")].find(shown)
        const styleOf = (element: Element | undefined) => {
          if (element === undefined) return null
          const style = getComputedStyle(element)
          return {
            text: (element as HTMLElement).innerText.trim(),
            background: style.backgroundColor,
            border: style.borderTopColor,
            color: style.color,
            fontSize: style.fontSize,
          }
        }
        return { cue: styleOf(cue), paused: styleOf(paused) }
      })(),
      /** The paused call's lines in the source folio: every highlighted line, and the ones carrying the bold number. */
      hotLines: [...document.querySelectorAll(".source-folio .code-line.hot")].filter(shown).map((line) => ({
        line: Number(line.getAttribute("data-line")),
        continuation: line.classList.contains("hot-cont"),
        weight: getComputedStyle(line.querySelector(".code-no")!).fontWeight,
        rail: getComputedStyle(line).borderLeftColor,
      })),
      /** The paused question's context line (a wide screen shows it): one line, no orphaned last word. */
      promptContext: (() => {
        const context = [...document.querySelectorAll(".run-folio .prompt-context")].find(shown)
        return context === undefined
          ? null
          : {
              text: (context as HTMLElement).innerText.trim(),
              oneLine: oneLine(context),
              box: box(".run-folio .prompt-context"),
            }
      })(),
      /** The three modes: one row, each label on one line. */
      modeButtons: [...document.querySelectorAll(".mode-seg button")].filter(shown).map((button) => {
        const rect = button.getBoundingClientRect()
        return {
          text: (button as HTMLElement).innerText.trim(),
          top: round(rect.top),
          height: round(rect.height),
          width: round(rect.width),
          clipped: button.scrollWidth > button.clientWidth + 0.5,
        }
      }),
      /** Gross income in the ledger reads unsigned in plain ink. */
      incomeRows: [...document.querySelectorAll(".run-folio .ledger-table tbody tr.kind-income")]
        .filter(shown)
        .map((row) => {
          const amount = row.querySelector(".col-amount")!
          return { text: (amount.textContent ?? "").trim(), color: getComputedStyle(amount).color }
        }),
      /** The way back to the gallery: a catalog grid icon, never an arrow pointing back into the page. */
      demosIcon: (() => {
        const link = document.querySelector("#demos-link")
        const icon = link?.querySelector("svg")
        return {
          svg: icon !== null && icon !== undefined,
          ariaHidden: icon?.getAttribute("aria-hidden") ?? null,
          size:
            icon === null || icon === undefined
              ? null
              : `${round(icon.getBoundingClientRect().width)}×${round(icon.getBoundingClientRect().height)}`,
          arrow: (link?.textContent ?? "").includes("←"),
        }
      })(),
      /** A phone's telemetry bar: its padding, and the air between the intake pill and the centre divider. */
      telemetry: (() => {
        const metrics = document.querySelector(".strip-metrics")
        const pill = document.querySelector(".strip-metrics .metric-intake")
        const next = document.querySelector(".strip-metrics .metric-intake-cell + .metric")
        if (metrics === null || !shown(metrics) || pill === null || next === null || !shown(next)) return null
        const style = getComputedStyle(metrics)
        const pillBox = pill.getBoundingClientRect()
        const nextBox = next.getBoundingClientRect()
        const value = next.querySelector("dd")!.getBoundingClientRect()
        const strip = metrics.getBoundingClientRect()
        return {
          padding: `${style.paddingTop} ${style.paddingRight}`,
          pillToDivider: round(nextBox.left - pillBox.right),
          dividerToValue: round(value.left - nextBox.left),
          pillAboveBottom: round(strip.bottom - pillBox.bottom),
          pillBelowTop: round(pillBox.top - strip.top),
        }
      })(),
      /**
       * Freeze to URL and Restore URL in the strip, their one home at every width: inside the strip, each a whole 40px+
       * target, clear of the code peek's "Code & values ↓" target, and (on a phone) on a paper sub-row under the figures.
       */
      stripActions: (() => {
        const strip = document.querySelector(".strip")
        const actions = document.querySelector(".strip .strip-actions")
        if (strip === null || actions === null || !shown(actions)) return null
        const stripBox = strip.getBoundingClientRect()
        const metrics = document.querySelector(".strip .strip-metrics")?.getBoundingClientRect()
        const more = [...document.querySelectorAll(".peek-more")].find(shown)?.getBoundingClientRect()
        const style = getComputedStyle(actions)
        const buttons = [...actions.querySelectorAll(".btn")].filter(shown).map((button) => {
          const rect = button.getBoundingClientRect()
          return {
            text: (button as HTMLElement).innerText.replace(/\s+/g, " ").trim(),
            label: button.getAttribute("aria-label"),
            clipped: button.scrollWidth > button.clientWidth + 0.5,
            left: round(rect.left),
            right: round(rect.right),
            top: round(rect.top),
            bottom: round(rect.bottom),
            height: round(rect.height),
            overlapsPeekMore:
              more === undefined
                ? false
                : rect.left < more.right && rect.right > more.left && rect.top < more.bottom && rect.bottom > more.top,
          }
        })
        return {
          inside: buttons.every((button) => button.top >= stripBox.top - 0.5 && button.bottom <= stripBox.bottom + 0.5),
          belowFigures: metrics === undefined ? false : actions.getBoundingClientRect().top >= metrics.bottom - 0.5,
          background: style.backgroundColor,
          borderTop: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
          padding: style.padding,
          box: box(".strip .strip-actions"),
          buttons,
        }
      })(),
      /** The source's line numbers: only the paused line's is bold cobalt; a later pause point's stays calm. */
      lineNumbers: (() => {
        const weightOf = (selector: string) => {
          const element = [...document.querySelectorAll(selector)].find(shown)
          return element === undefined
            ? null
            : {
                line: element.parentElement?.getAttribute("data-line"),
                weight: getComputedStyle(element).fontWeight,
                color: getComputedStyle(element).color,
              }
        }
        return {
          hot: weightOf(".source .code-line.hot .code-no"),
          laterAsk: weightOf(".source .code-line.ask-line:not(.hot) .code-no"),
        }
      })(),
      /** The quiet line under a wide screen's workspace, and the workspace's own bottom edge. */
      cue: (() => {
        const cue = document.querySelector(".workspace-cue")
        return {
          shown: cue !== null && shown(cue),
          text: cue === null ? "" : (cue as HTMLElement).innerText.trim(),
          // One line of text: the box's height less its top padding and hairline is a single line-height.
          oneLine:
            cue !== null &&
            shown(cue) &&
            cue.scrollWidth <= cue.clientWidth + 0.5 &&
            cue.getBoundingClientRect().height -
              parseFloat(getComputedStyle(cue).paddingTop) -
              parseFloat(getComputedStyle(cue).borderTopWidth) <
              parseFloat(getComputedStyle(cue).lineHeight) * 1.5,
          box: box(".workspace-cue"),
          workspace: box("main.workspace"),
        }
      })(),
      /** The phone's modes: a recessed segmented pill, distinct from the underline workflow tabs above it. */
      modeTrack: (() => {
        const seg = document.querySelector(".mode-seg")
        if (seg === null || !shown(seg)) return null
        const style = getComputedStyle(seg)
        return {
          background: style.backgroundColor,
          radius: style.borderTopLeftRadius,
          border: style.borderTopWidth,
          box: box(".mode-seg"),
        }
      })(),
      masthead: {
        box: box(".masthead"),
        oneRow: oneRow(masthead),
        // The horizontal room between neighbours on the row: brand → first tab, last tab → All 10 Demos (its hairline),
        // All 10 Demos → modes, and the modes' air to the masthead's right edge.
        gaps: (() => {
          const rect = (selector: string) => document.querySelector(selector)?.getBoundingClientRect()
          const tabs = [...document.querySelectorAll(".workflow-tabs [role=tab]")].map((tab) =>
            tab.getBoundingClientRect()
          )
          const brandBox = rect(".masthead .brand")
          const modeBox = rect(".masthead .mode-seg")
          const demosBox = rect("#demos-link")
          if (brandBox === undefined || modeBox === undefined || demosBox === undefined || tabs.length === 0)
            return null
          return {
            brandToTabs: round(tabs[0]!.left - brandBox.right),
            tabsToDemos: round(demosBox.left - tabs.at(-1)!.right),
            demosToModes: round(modeBox.left - demosBox.right),
            modesToEdge: round(width - modeBox.right),
          }
        })(),
        // Left to right: ForkFlow, the three workflows, All 10 Demos, then the modes, rightmost of everything on the row.
        order: (() => {
          const items = [
            ["brand", ".masthead .brand"],
            ["tabs", ".masthead .workflow-tabs"],
            ["demos", "#demos-link"],
            ["modes", ".masthead .mode-seg"],
          ] as const
          const placed = items.map(([name, selector]) => {
            const element = document.querySelector(selector)
            return {
              name,
              left: element === null || !shown(element) ? NaN : round(element.getBoundingClientRect().left),
            }
          })
          return [...placed]
            .sort((a, b) => a.left - b.left)
            .map((item) => item.name)
            .join(" → ")
        })(),
        modesRightmost: (() => {
          const modes = document.querySelector(".masthead .mode-seg")
          if (masthead === null || modes === null || !shown(modes)) return false
          const right = modes.getBoundingClientRect().right
          return [...masthead.querySelectorAll("*")]
            .filter(shown)
            .every((element) => element.getBoundingClientRect().right <= right + 0.5)
        })(),
        brand: box(".masthead .brand"),
        demos: (() => {
          const link = document.querySelector("#demos-link")
          if (link === null || !shown(link)) return null
          const rect = link.getBoundingClientRect()
          return { left: round(rect.left), right: round(rect.right), text: (link as HTMLElement).innerText.trim() }
        })(),
        tabs: box(".workflow-tabs"),
        modes: box(".mode-seg"),
        // A phone stacks the modes under the workflow tabs: the air between the tabs' underline and the modes' track.
        tabsToModesGap: (() => {
          const tabs = document.querySelector(".workflow-tabs")
          const modes = document.querySelector(".mode-seg")
          if (tabs === null || modes === null || !shown(tabs) || !shown(modes)) return null
          const gap = modes.getBoundingClientRect().top - tabs.getBoundingClientRect().bottom
          return gap >= 0 ? round(gap) : null
        })(),
      },
      /** A phone's premise under the ForkFlow mark: the air between the mark's square and the tagline's box. */
      taglineClearance: (() => {
        const mark = document.querySelector(".masthead .mark")
        if (mark === null || sub === null || !shown(mark) || !shown(sub)) return null
        return round(sub.getBoundingClientRect().top - mark.getBoundingClientRect().bottom)
      })(),
      /**
       * A phone's code peek: a hairline under its head (the function and "Code & values ↓"), the code 8px+ below it, and the
       * cobalt bar on the code lines' block alone, never beside the head.
       */
      peekFrame: (() => {
        if (peek === null || !shown(peek)) return null
        const head = peek.querySelector(".peek-head")
        const lines = peek.querySelector(".code-peek-lines")
        if (head === null || lines === null) return null
        const headStyle = getComputedStyle(head)
        const linesStyle = getComputedStyle(lines)
        const headBox = head.getBoundingClientRect()
        const linesBox = lines.getBoundingClientRect()
        const peekBox = peek.getBoundingClientRect()
        const numbers = [...lines.querySelectorAll(".peek-no")].map((no) => no.textContent ?? "")
        const firstLine = lines.querySelector(".peek-line")?.getBoundingClientRect()
        const lastLine = [...lines.querySelectorAll(".peek-line")].at(-1)?.getBoundingClientRect()
        const peekStyle = getComputedStyle(peek)
        const inner = {
          left: peekBox.left + parseFloat(peekStyle.borderLeftWidth),
          right: peekBox.right - parseFloat(peekStyle.borderRightWidth),
          bottom: peekBox.bottom - parseFloat(peekStyle.borderBottomWidth),
        }
        return {
          background: linesStyle.backgroundColor,
          padding: linesStyle.padding,
          // From the last code line's box to the inside of the peek's bottom border.
          clearance: lastLine === undefined ? null : round(inner.bottom - lastLine.bottom),
          tintBelow: lastLine === undefined ? null : round(linesBox.bottom - lastLine.bottom),
          // Full bleed: the tint runs to the peek's right inner border and down to its bottom one, the head's rule across.
          linesRightGap: round(inner.right - linesBox.right),
          linesBottomGap: round(inner.bottom - linesBox.bottom),
          headRuleSpan: { left: round(headBox.left - inner.left), right: round(inner.right - headBox.right) },
          headRule: `${headStyle.borderBottomWidth} ${headStyle.borderBottomStyle} ${headStyle.borderBottomColor}`,
          headPaddingBottom: headStyle.paddingBottom,
          ruleToCode: firstLine === undefined ? 0 : round(firstLine.top - headBox.bottom),
          peekLeftBorder: `${getComputedStyle(peek).borderLeftWidth} ${getComputedStyle(peek).borderLeftColor}`,
          bar: `${linesStyle.borderLeftWidth} ${linesStyle.borderLeftStyle} ${linesStyle.borderLeftColor}`,
          barTop: round(linesBox.top),
          barBottom: round(linesBox.bottom),
          barLeft: round(linesBox.left - peekBox.left),
          headBottom: round(headBox.bottom),
          lines: numbers,
        }
      })(),
      /** A wide screen's two rails: where the source's paused values end against the Audit Ledger's last row. */
      railBalance: (() => {
        const ledger = document.querySelector(".run-folio .ledger-table")
        const locals = document.querySelector(".source-folio .locals")
        const window = document.querySelector(".source-folio .source-range, .source-folio .source-foot")
        if (ledger === null || locals === null || !shown(ledger) || !shown(locals)) return null
        const ledgerBottom = ledger.getBoundingClientRect().bottom
        const localsBottom = locals.getBoundingClientRect().bottom
        return {
          ledgerBottom: round(ledgerBottom),
          localsBottom: round(localsBottom),
          delta: round(localsBottom - ledgerBottom),
          window: window === null ? null : (window as HTMLElement).innerText.replace(/\s+/g, " ").trim().slice(0, 60),
        }
      })(),
      /** Each card's rationale: its lines, and the words on its last line (a lone word is a widow). */
      rationales: [...document.querySelectorAll(".run-folio .choice")].filter(shown).map((choice) => {
        const text = choice.querySelector(".choice-rationale")
        if (text === null || !shown(text)) return null
        const range = document.createRange()
        const words: Array<{ word: string; top: number }> = []
        const node = text.firstChild
        if (node === null || node.nodeType !== Node.TEXT_NODE) return null
        const content = node.textContent ?? ""
        for (const match of content.matchAll(/\S+/g)) {
          range.setStart(node, match.index!)
          range.setEnd(node, match.index! + match[0].length)
          words.push({ word: match[0], top: Math.round(range.getClientRects()[0]?.top ?? 0) })
        }
        const lines = [...new Set(words.map((word) => word.top))]
        const last = words.filter((word) => word.top === lines.at(-1))
        return {
          choice: choice.getAttribute("data-choice"),
          lines: lines.length,
          lastLine: last.map((word) => word.word).join(" "),
        }
      }),
      runFolio: box(".run-folio"),
      strip: box(".strip-metrics"),
      /** The global chrome above the folio sheet: the masthead alone (the strip now opens the sheet). */
      chrome: box(".masthead"),
      kickerStyle: (() => {
        const kicker = document.querySelector(".run-folio .folio-kicker")
        if (kicker === null || !shown(kicker)) return null
        const style = getComputedStyle(kicker)
        return {
          transform: style.textTransform,
          fontSize: style.fontSize,
          letterSpacing: style.letterSpacing,
          oneLine: oneLine(kicker),
          clipped: kicker.scrollWidth > kicker.clientWidth + 0.5,
        }
      })(),
      locals: (() => {
        const list = document.querySelector(".source-folio .locals-list")
        if (list === null || !shown(list)) return null
        const cells = [...list.querySelectorAll(".local")].map((cell) => Math.round(cell.getBoundingClientRect().top))
        // Each value's air: from its name's text to the value's, and whether the value is cut by an ellipsis.
        const air = [...list.querySelectorAll(".local")].map((cell) => {
          const name = cell.querySelector("dt")!
          const value = cell.querySelector("dd")!
          const range = document.createRange()
          range.selectNodeContents(value)
          return {
            text: `${name.textContent} ${value.textContent}`,
            gap: round(range.getBoundingClientRect().left - name.getBoundingClientRect().right),
            padding: getComputedStyle(cell).padding,
            clipped: value.scrollWidth > value.clientWidth + 0.5,
          }
        })
        return { cells: cells.length, rows: new Set(cells).size, box: box(".source-folio .locals-list"), air }
      })(),
      rails: {
        decisionFolio: box(".decision-folio"),
        sourceFolio: box(".source-folio"),
        folioEyebrow: box(".folio-head .eyebrow"),
        sourceFile: box(".source-file"),
      },
      fold: {
        masthead: box(".masthead"),
        strip: box(".strip"),
        codePeek: box(".code-peek"),
        question: box(".prompt-question"),
        choices: [...document.querySelectorAll(".run-folio .choice")].filter(shown).map((choice) => ({
          label: choice.querySelector(".choice-label")?.textContent ?? "",
          cue: choice.querySelector(".choice-cue")?.textContent ?? "",
          bottom: round(choice.getBoundingClientRect().bottom),
        })),
        ledgerHead: box(".run-folio .ledger-head"),
        ledgerColumns: box(".run-folio .ledger-table thead"),
        ledgerFirstRow:
          ledgerRow === null || !shown(ledgerRow)
            ? null
            : { ...box(".run-folio .ledger-table tbody tr"), text: (ledgerRow.textContent ?? "").trim() },
        utility: box(".strip-actions"),
        freeze: box(".strip-actions .seal-btn"),
        load: box(".strip-actions .wake-btn"),
        kicker: box(".run-folio .folio-kicker"),
      },
      /**
       * A desktop's right rail: where the text of the strip's Restore URL ends, against the source folio's PAUSED pill,
       * its source frame and its paused values directly beneath.
       */
      rail: (() => {
        const textRight = (element: Element | undefined) => {
          if (element === undefined) return null
          const range = document.createRange()
          range.selectNodeContents(element)
          const rects = [...range.getClientRects()].filter((rect) => rect.width > 0)
          return rects.length === 0 ? null : round(Math.max(...rects.map((rect) => rect.right)))
        }
        const rightOf = (selector: string) => {
          const element = [...document.querySelectorAll(selector)].find(shown)
          return element === undefined ? null : round(element.getBoundingClientRect().right)
        }
        const restoreTextRight = textRight([...document.querySelectorAll(".strip .wake-btn")].find(shown))
        const sourceFrameRight = rightOf(".source-folio .source-frame")
        return {
          restoreTextRight,
          restoreBoxRight: rightOf(".strip .wake-btn"),
          sourceFrameRight,
          statusPillRight: rightOf(".source-folio .source-head .status-pill"),
          localsRight: rightOf(".source-folio .locals-list"),
          delta:
            restoreTextRight === null || sourceFrameRight === null ? null : round(restoreTextRight - sourceFrameRight),
        }
      })(),
      /** The air between the premise's text ("...and freeze into a URL") and the first workflow tab, box and numeral. */
      taglineToTabs: (() => {
        const subText = (() => {
          if (sub === null || !shown(sub)) return null
          const range = document.createRange()
          range.selectNodeContents(sub)
          const rects = [...range.getClientRects()].filter((rect) => rect.width > 0)
          return rects.length === 0 ? null : Math.max(...rects.map((rect) => rect.right))
        })()
        const tab = [...document.querySelectorAll(".workflow-tabs [role=tab]")].find(shown)
        const numeral = tab?.querySelector(".tab-no")
        if (subText === null || tab === undefined) return null
        return {
          toTab: round(tab.getBoundingClientRect().left - subText),
          toNumeral:
            numeral === null || numeral === undefined || !shown(numeral)
              ? null
              : round(numeral.getBoundingClientRect().left - subText),
          tabText: (tab as HTMLElement).innerText.replace(/\s+/g, " ").trim(),
        }
      })(),
      /** A phone's code peek head: the workflow's name, then a quiet "· no await", clear of "Code & values ↓". */
      peekNoAwait: (() => {
        const head = [...document.querySelectorAll(".code-peek .code-peek-head")].find(shown)
        const hook = head?.querySelector(".peek-no-await")
        const more = head?.querySelector(".peek-more")
        const file = head?.querySelector(".peek-file")
        if (head === undefined || hook === null || hook === undefined || !shown(hook)) return null
        const rect = hook.getBoundingClientRect()
        return {
          text: (hook.textContent ?? "").trim(),
          head: (file as HTMLElement | null)?.innerText.trim() ?? null,
          color: getComputedStyle(hook).color,
          right: round(rect.right),
          moreLeft: more === null || more === undefined ? null : round(more.getBoundingClientRect().left),
          clipped: file === null || file === undefined ? true : file.scrollWidth > file.clientWidth + 0.5,
        }
      })(),
      /** A phone Run's Freeze to URL and Restore URL: the decision folio's footer, right under the Audit Ledger. */
      mobileFooter: (() => {
        const footer = [...document.querySelectorAll(".run-folio .mobile-url-footer")].find(shown)
        if (footer === undefined) return null
        const ledger = document.querySelector(".run-folio .ledger")
        const rect = footer.getBoundingClientRect()
        return {
          top: round(rect.top),
          bottom: round(rect.bottom),
          afterLedger: footer.previousElementSibling === ledger,
          belowLedger: ledger === null ? null : round(rect.top - ledger.getBoundingClientRect().bottom),
          lastInFolio: footer.parentElement?.lastElementChild === footer,
          buttons: [...footer.querySelectorAll(".btn")].filter(shown).map((button) => {
            const box = button.getBoundingClientRect()
            return {
              text: (button as HTMLElement).innerText.replace(/\s+/g, " ").trim(),
              left: round(box.left),
              right: round(box.right),
              height: round(box.height),
              clipped: button.scrollWidth > button.clientWidth + 0.5,
            }
          }),
        }
      })(),
      /** The page's muted ink, as computed (the color the quiet "· no await" takes). */
      peekMuted:
        getComputedStyle(document.documentElement).getPropertyValue("--muted").trim() === ""
          ? null
          : (() => {
              const probe = document.createElement("span")
              probe.style.color = "var(--muted)"
              document.body.append(probe)
              const color = getComputedStyle(probe).color
              probe.remove()
              return color
            })(),
      /** Whether the strip's Freeze / Restore row is on screen at all (a phone's Run moves it to the folio's footer). */
      stripActionsShown: [...document.querySelectorAll(".strip .strip-actions")].some(shown),
      smallestControl: controls.reduce<{ selector: string; text: string; height: number } | null>(
        (least, control) => (least === null || control.height < least.height ? control : least),
        null
      ),
      controlsUnder40: controls.filter((control) => control.height < 40),
    }
  })

type Layout = Awaited<ReturnType<typeof layoutOf>>

/** The untouched first screen, at each size the review reads it at. */
const coldSizes = [
  {
    name: "1440",
    width: 1440,
    height: 900,
    shot: "cold-desktop-1440.png",
    text: "visible-text-1440.txt",
    phone: false,
  },
  { name: "1280", width: 1280, height: 800, shot: "cold-desktop-1280.png", text: undefined, phone: false },
  { name: "390", width: 390, height: 844, shot: "cold-mobile-390.png", text: "visible-text-390.txt", phone: true },
] as const

/** The paused `filing-status` call's lines in `taxReturn`: the first carries the bold number. */
const pausedCall = [31, 32, 33]

/** What a cold first screen must hold: whole code lines, nothing past the edge, and on a phone the fold and targets. */
const round1 = (value: number) => Math.round(value * 10) / 10

const coldVerdict = (layout: Layout, phone: boolean): string => {
  const problems: Array<string> = []
  const [viewportWidth, viewportHeight] = layout.viewport.split("×").map(Number)
  // One fork pill under the cards in interactive cobalt (600), worded for Step 1's two paths: a cobalt-wash secondary with a
  // cobalt hairline, clear of the cards above it.
  const bridge = layout.forkBridge
  const wantBridge = "⑂ Or fork and compare both paths →"
  if (
    layout.forkButtons !== 1 ||
    bridge === null ||
    bridge.text !== wantBridge ||
    bridge.step !== "1" ||
    bridge.name !== "long" ||
    bridge.disabled ||
    !bridge.afterChoices ||
    !bridge.labelOneLine ||
    bridge.right > viewportWidth! ||
    bridge.background !== "rgb(237, 242, 252)" ||
    bridge.border !== "rgb(183, 202, 245)" ||
    bridge.color !== "rgb(31, 78, 184)" ||
    bridge.glyph !== "rgb(31, 78, 184)" ||
    bridge.weight !== "600" ||
    bridge.height > (phone ? 40 : 32) ||
    (phone && bridge.height < 40) ||
    bridge.belowCards === null ||
    bridge.belowCards < 0 ||
    bridge.belowCards > 8
  )
    problems.push(`fork line ${JSON.stringify({ forkButtons: layout.forkButtons, bridge })}`)
  // One global masthead, then the framed sheet: the strip its top band behind a hairline, the folio below, one border.
  const sheet = layout.sheet
  if (
    sheet === null ||
    !sheet.stripInside ||
    !sheet.folioInside ||
    sheet.border !== "1px solid rgb(214, 210, 198)" ||
    sheet.stripHairline !== "1px rgb(229, 226, 216)" ||
    sheet.topBands.length !== 1 ||
    !/^header\.masthead/.test(sheet.topBands[0] ?? "") ||
    sheet.stripBox === null ||
    sheet.folioBox === null ||
    Math.abs(sheet.stripBox.left - sheet.folioBox.left) > 0.5 ||
    Math.abs(sheet.stripBox.right - sheet.folioBox.right) > 0.5 ||
    sheet.mastheadToSheet === null ||
    sheet.mastheadToSheet < 4 ||
    sheet.right > viewportWidth!
  )
    problems.push(`folio sheet ${JSON.stringify(sheet)}`)
  const call = layout.tokCall
  if (call === null || call.color !== "rgb(40, 50, 68)" || call.weight !== "500" || call.color === call.comment) {
    problems.push(`function calls ${JSON.stringify(call)}`)
  }
  const eyebrow = layout.eyebrow
  if (
    eyebrow === null ||
    !/^Step 1 · Paused at line \d+$/.test(eyebrow.text) ||
    eyebrow.color !== "rgb(74, 83, 98)" ||
    eyebrow.dot === null ||
    eyebrow.dot.background !== "rgb(31, 78, 184)" ||
    eyebrow.dot.ariaHidden !== "true"
  )
    problems.push(`step status ${JSON.stringify(eyebrow)}`)
  const wantCues: Record<string, string> = { joint: "File Joint →", separate: "File Separate →" }
  if (
    layout.choiceTokens.length !== 2 ||
    layout.choiceTokens.some((card) => card.token !== `"${card.choice}"` || card.cue !== wantCues[card.choice ?? ""])
  )
    problems.push(`choice tokens and actions ${JSON.stringify(layout.choiceTokens)}`)
  if (layout.page.scrollWidth > layout.page.clientWidth || layout.page.offenders.length > 0) {
    problems.push(`overflow ${layout.page.scrollWidth}/${layout.page.clientWidth} ${layout.page.offenders.join(", ")}`)
  }
  if (layout.source.clippedLines.length > 0) problems.push(`clipped ${layout.source.clippedLines.join("; ")}`)
  const panes = layout.source.panes.filter((pane) => pane.scrollWidth > pane.clientWidth)
  if (panes.length > 0) problems.push(`source scrolls ${JSON.stringify(panes)}`)
  if (!layout.brandSub.shown || layout.brandSub.clipped || !layout.brandSub.oneLine)
    problems.push(`premise ${JSON.stringify(layout.brandSub)}`)
  if (layout.start.crumbs !== 0) problems.push(`${layout.start.crumbs} trail pill(s) on the untouched first pause`)
  if (layout.start.kicker === null || !/household federal return/i.test(layout.start.kicker.text)) {
    problems.push(`kicker ${JSON.stringify(layout.start.kicker)}`)
  }
  const feet = layout.choiceFeet
  if (feet.length !== 2 || feet.some((foot) => !foot.sameLine || foot.separation < (phone ? 22 : 32))) {
    problems.push(`choice footers ${JSON.stringify(feet)}`)
  }
  if (
    layout.tokAsk.length === 0 ||
    layout.tokAsk.some(
      (token) =>
        token.paddingLeft !== "0px" ||
        token.paddingRight !== "0px" ||
        token.marginLeft !== "0px" ||
        token.marginRight !== "0px" ||
        token.gapAfter === null ||
        Math.abs(token.gapAfter) > 0.5 ||
        token.background !== "rgb(219, 232, 254)" ||
        token.color !== "rgb(22, 61, 153)"
    )
  )
    problems.push(`flow.ask tint off the grid ${JSON.stringify(layout.tokAsk)}`)
  const hot = layout.lineNumbers.hot
  const later = layout.lineNumbers.laterAsk
  if (hot === null || Number(hot.weight) < 700 || (later !== null && Number(later.weight) >= 700)) {
    problems.push(`line numbers ${JSON.stringify(layout.lineNumbers)}`)
  }
  // Freeze to URL: the outlined secondary (hairline, bond fill, ink). Restore URL: a borderless muted ghost beside it.
  const freeze = layout.freezeChrome
  const load = layout.loadChrome
  if (
    freeze === null ||
    freeze.text !== "Freeze to URL" ||
    freeze.border !== "rgb(214, 210, 198)" ||
    freeze.background !== "rgb(255, 255, 255)" ||
    freeze.color !== "rgb(23, 28, 36)"
  )
    problems.push(`Freeze to URL chrome ${JSON.stringify(freeze)}`)
  if (
    load === null ||
    load.text !== "Restore URL" ||
    load.border !== "rgba(0, 0, 0, 0)" ||
    load.background !== "rgba(0, 0, 0, 0)" ||
    load.color !== "rgb(74, 83, 98)" ||
    load.weight !== "500"
  )
    problems.push(`Restore URL chrome ${JSON.stringify(load)}`)
  // A desktop's strip holds the pair, whole; a phone's Run keeps its strip to the figures and sets the pair in the decision
  // folio's footer, right under the Audit Ledger, as whole 40px targets.
  const actions = layout.stripActions
  if (phone) {
    if (layout.stripActionsShown || actions !== null)
      problems.push(`a phone Run's strip still shows its actions ${JSON.stringify(actions)}`)
    const footer = layout.mobileFooter
    if (
      footer === null ||
      !footer.afterLedger ||
      !footer.lastInFolio ||
      footer.belowLedger === null ||
      footer.belowLedger < 8 ||
      footer.buttons.map((button) => button.text).join("|") !== "Freeze to URL|Restore URL" ||
      footer.buttons.some(
        (button) => button.clipped || button.height !== 40 || button.right > viewportWidth! || button.left < 0
      )
    )
      problems.push(`phone Run footer ${JSON.stringify(footer)}`)
  } else if (
    actions === null ||
    !actions.inside ||
    actions.buttons.map((button) => button.text).join("|") !== "Freeze to URL|Restore URL" ||
    actions.buttons.some(
      (button) => button.clipped || button.right > viewportWidth! || button.left < 0 || button.overlapsPeekMore
    ) ||
    layout.mobileFooter !== null
  )
    problems.push(`strip actions ${JSON.stringify({ actions, footer: layout.mobileFooter })}`)
  // The strip's figure says what it is: before any choice, the household's base.
  if (layout.kpi.primaryLabel !== "Baseline Tax Est.") problems.push(`strip figure label "${layout.kpi.primaryLabel}"`)
  const { cue: cueToken, paused } = layout.tokens
  if (
    cueToken === null ||
    cueToken.background !== "rgb(23, 28, 36)" ||
    cueToken.color !== "rgb(255, 255, 255)" ||
    paused === null ||
    paused.background === cueToken.background ||
    paused.border === cueToken.border ||
    paused.color === "rgb(31, 78, 184)"
  )
    problems.push(`action and status tokens ${JSON.stringify(layout.tokens)}`)
  const hotLines = layout.hotLines.map((line) => line.line)
  const bold = layout.hotLines.filter((line) => Number(line.weight) >= 700).map((line) => line.line)
  if (hotLines.join(",") !== pausedCall.join(",") || bold.join(",") !== String(pausedCall[0])) {
    problems.push(`paused call highlight ${JSON.stringify(layout.hotLines)}`)
  }
  if (
    layout.modeButtons.length !== 3 ||
    layout.modeButtons.map((button) => button.text).join("|") !== "Run|Fork & Compare|Verify Rules" ||
    new Set(layout.modeButtons.map((button) => button.top)).size !== 1 ||
    layout.modeButtons.some((button) => button.clipped || button.height > 46)
  )
    problems.push(`modes ${JSON.stringify(layout.modeButtons)}`)
  if (
    layout.incomeRows.length === 0 ||
    layout.incomeRows.some((row) => !/^\$[\d,]+$/.test(row.text) || row.color !== "rgb(23, 28, 36)")
  ) {
    problems.push(`income rows ${JSON.stringify(layout.incomeRows)}`)
  }
  if (!layout.demosIcon.svg || layout.demosIcon.ariaHidden !== "true" || layout.demosIcon.arrow)
    problems.push(`demos icon ${JSON.stringify(layout.demosIcon)}`)
  const { brand, demos } = layout.masthead
  if (brand === null || demos === null || demos.left < viewportWidth! / 2)
    problems.push(`masthead ends ${JSON.stringify(layout.masthead)}`)
  if (!phone && (layout.masthead.order !== "brand → tabs → demos → modes" || !layout.masthead.modesRightmost)) {
    problems.push(`masthead order "${layout.masthead.order}", modes rightmost ${layout.masthead.modesRightmost}`)
  }
  if (layout.fold.choices.some((choice) => !choice.cue.includes("→")))
    problems.push(`choice cues ${JSON.stringify(layout.fold.choices)}`)
  // Each rationale wraps to two lines at most, never leaving one word alone on the last.
  if (
    layout.rationales.some(
      (note) => note === null || note.lines > 2 || (note.lines > 1 && !note.lastLine.includes(" "))
    )
  ) {
    problems.push(`card rationales ${JSON.stringify(layout.rationales)}`)
  }
  // Both rationales wrap to the same number of lines (one at 1440, two at 1280 and 390), so neither card reads heavier.
  if (new Set(layout.rationales.map((note) => note?.lines)).size !== 1)
    problems.push(`rationales uneven ${JSON.stringify(layout.rationales)}`)
  if (phone) {
    const { choices, codePeek, ledgerFirstRow, ledgerHead, question, utility } = layout.fold
    if (!layout.codePeek.shown || layout.codePeek.clipped) problems.push(`code peek ${JSON.stringify(layout.codePeek)}`)
    if (codePeek === null || question === null || codePeek.bottom > question.top)
      problems.push("code peek not above the question")
    const last = layout.codePeek.code.at(-1)?.trimEnd() ?? ""
    if (!last.endsWith(")") || layout.codePeek.fullCodeLink !== "#workflow-source") {
      problems.push(`code peek call ${JSON.stringify(layout.codePeek.code)} · link ${layout.codePeek.fullCodeLink}`)
    }
    if (choices.length !== 2 || choices.some((choice) => choice.bottom > viewportHeight!)) {
      problems.push(`choices ${JSON.stringify(choices)} past ${viewportHeight}`)
    }
    if (ledgerHead === null || ledgerFirstRow === null || ledgerFirstRow.bottom! > viewportHeight!) {
      problems.push(`ledger ${JSON.stringify({ ledgerHead, ledgerFirstRow })} past ${viewportHeight}`)
    }
    // Rows 01, 02 and 03 (−$6,500) all on the first screen, each entry on one line (no orphaned word).
    const rows = layout.ledgerRows
    if (
      rows.map((row) => row.no).join(",") !== "01,02,03" ||
      rows.some((row) => row.bottom > viewportHeight! || !row.entryOneLine) ||
      Math.abs(rows[0]!.height - rows[1]!.height) > 1
    ) {
      problems.push(`ledger rows ${JSON.stringify(rows)} past ${viewportHeight}`)
    }
    // The cards, then the fork line, then the ledger: nothing else drawn between.
    const flow = layout.choicesToLedger
    if (
      flow === null ||
      !flow.adjacent ||
      !flow.bridgeLast ||
      flow.bridgeGap === null ||
      flow.bridgeGap < 16 ||
      flow.bridgeGap > 24
    ) {
      problems.push(`choices → fork line → ledger ${JSON.stringify(flow)}`)
    }
    if (layout.peekToQuestion === null || layout.peekToQuestion < 16 || layout.peekToQuestion > 20) {
      problems.push(`code peek → question ${layout.peekToQuestion}px`)
    }
    // The question ends inside the screen's upper half (5px of tolerance).
    if (question === null || question.bottom > 405) problems.push(`question ends at ${question?.bottom}px > 405px`)
    const hook = layout.peekNoAwait
    if (
      hook === null ||
      hook.text !== "· plain TS" ||
      hook.clipped ||
      hook.moreLeft === null ||
      hook.right > hook.moreLeft - 8 ||
      hook.color === "rgb(23, 28, 36)" ||
      hook.color !== layout.peekMuted
    )
      problems.push(`code peek "· plain TS" ${JSON.stringify(hook)}`)
    const { kicker } = layout.fold
    if (utility !== null) problems.push(`a phone Run's strip sub-row is on screen ${JSON.stringify(utility)}`)
    if (layout.taglineClearance === null || layout.taglineClearance < 6)
      problems.push(`tagline under the mark ${layout.taglineClearance}px`)
    const frame = layout.peekFrame
    if (
      frame === null ||
      frame.headRule !== "1px solid rgb(229, 226, 216)" ||
      frame.ruleToCode < 8 ||
      !frame.peekLeftBorder.startsWith("1px ") ||
      frame.bar !== "3px solid rgb(31, 78, 184)" ||
      frame.barTop < frame.headBottom - 0.5 ||
      frame.lines.join(",") !== pausedCall.join(",") ||
      frame.barLeft > 0.5 ||
      // The paused-row cobalt wash, full bleed: from the bar to the right inner border and down to the bottom one, under a
      // head rule that runs the full inner width, with 10px+ of tint under the call's last line.
      frame.background !== "rgb(237, 242, 252)" ||
      frame.padding !== "9px 10px 10px 9px" ||
      Math.abs(frame.linesRightGap) > 1 ||
      Math.abs(frame.linesBottomGap) > 1 ||
      Math.abs(frame.headRuleSpan.left) > 1 ||
      Math.abs(frame.headRuleSpan.right) > 1 ||
      frame.clearance === null ||
      frame.clearance < 10
    )
      problems.push(`code peek frame ${JSON.stringify(frame)}`)
    // The question starts in the screen's upper half.
    if (question === null || question.top > viewportHeight! / 2) {
      problems.push(`question not in the upper half (top ≤ ${viewportHeight! / 2}px) ${JSON.stringify(question)}`)
    }
    // Three shelves of global chrome (brand, workflows, modes), then the sheet opens by 160px.
    if (layout.chrome === null || layout.chrome.bottom > 160 || sheet === null || sheet.top > 160) {
      problems.push(`top chrome ${JSON.stringify({ chrome: layout.chrome, sheet: sheet?.top })} > 160px`)
    }
    if (layout.masthead.tabsToModesGap === null || layout.masthead.tabsToModesGap < 6) {
      problems.push(`workflow tabs crowd the modes ${JSON.stringify(layout.masthead)}`)
    }
    const telemetry = layout.telemetry
    if (
      telemetry === null ||
      telemetry.pillToDivider < 10 ||
      telemetry.dividerToValue < 12 ||
      telemetry.pillAboveBottom < 7.5 ||
      telemetry.pillBelowTop < 7.5
    ) {
      problems.push(`telemetry crowded ${JSON.stringify(telemetry)}`)
    }
    if (kicker === null || kicker.bottom > viewportHeight!) problems.push(`kicker ${JSON.stringify(kicker)}`)
    const style = layout.kickerStyle
    if (style === null || style.transform !== "uppercase" || !style.oneLine || style.clipped)
      problems.push(`kicker style ${JSON.stringify(style)}`)
    if (layout.cue.shown) problems.push("the workspace cue shows on a phone")
    if (layout.brandSub.gapBelow === null || layout.brandSub.gapBelow < 8)
      problems.push(`premise crowded ${JSON.stringify(layout.brandSub)}`)
    const track = layout.modeTrack
    if (track === null || track.background === "rgba(0, 0, 0, 0)" || parseFloat(track.radius) < 3) {
      problems.push(`modes not a segmented pill ${JSON.stringify(track)}`)
    }
    if (layout.controlsUnder40.length > 0) problems.push(`small targets ${JSON.stringify(layout.controlsUnder40)}`)
  } else {
    if (layout.codePeek.shown) problems.push("the code peek shows on a wide screen")
    if (!layout.masthead.oneRow && viewportWidth! > 1100)
      problems.push(`masthead wraps ${JSON.stringify(layout.masthead)}`)
    const gaps = layout.masthead.gaps
    if (
      gaps === null ||
      Math.min(gaps.brandToTabs, gaps.tabsToDemos, gaps.demosToModes) < 12 ||
      gaps.demosToModes < gaps.tabsToDemos
    ) {
      problems.push(`masthead crowded ${JSON.stringify(gaps)}`)
    }
    // The text of Restore URL ends on the source folio's right rail: its PAUSED pill and its frame directly beneath.
    const rail = layout.rail
    if (
      rail.delta === null ||
      Math.abs(rail.delta) > 4 ||
      rail.statusPillRight === null ||
      rail.restoreTextRight === null ||
      Math.abs(rail.restoreTextRight - rail.statusPillRight) > 4
    )
      problems.push(`Restore URL off the right rail ${JSON.stringify(rail)}`)
    // The premise stands 32px+ clear of the first workflow tab.
    const tagline = layout.taglineToTabs
    if (tagline === null || tagline.toTab < 32)
      problems.push(`premise crowds "01 Tax Return" ${JSON.stringify(tagline)}`)
    // The source's paused values end near the Audit Ledger's last row, so neither rail trails a long empty tail.
    const rails = layout.railBalance
    if (rails === null || Math.abs(rails.delta) > 48) problems.push(`rails unbalanced ${JSON.stringify(rails)}`)
    if (layout.runFolio === null || layout.runFolio.bottom > viewportHeight!) {
      problems.push(`run folio ends at ${layout.runFolio?.bottom} > ${viewportHeight}`)
    }
    if (layout.locals === null || layout.locals.rows !== 1) problems.push(`locals ${JSON.stringify(layout.locals)}`)
    if (
      layout.promptContext === null ||
      !layout.promptContext.oneLine ||
      layout.promptContext.text !== "Pick a filing status to resume line 31 and update brackets and credits."
    ) {
      problems.push(`filing-status context ${JSON.stringify(layout.promptContext)}`)
    }
    const { cue } = layout
    if (
      !cue.shown ||
      !cue.oneLine ||
      cue.box === null ||
      cue.workspace === null ||
      cue.box.bottom > viewportHeight! - 16 ||
      cue.workspace.bottom > viewportHeight! - 16 ||
      !/resume line \d+/.test(cue.text)
    )
      problems.push(`workspace cue ${JSON.stringify(cue)}`)
    // "$32,227" and "14.8%": one size, weight and line box, on one baseline.
    const { primary, secondary } = layout.kpi
    if (
      primary === null ||
      secondary === null ||
      primary.fontSize !== "19px" ||
      secondary.fontSize !== "19px" ||
      primary.weight !== "700" ||
      secondary.weight !== "700" ||
      primary.lineHeight !== secondary.lineHeight ||
      Math.abs(primary.bottom - secondary.bottom) > 1 ||
      Math.abs(primary.textBottom - secondary.textBottom) > 1
    )
      problems.push(`strip figures off one baseline ${JSON.stringify(layout.kpi)}`)
    // The two cards stand the same height at every desktop width.
    if (layout.cards.length !== 2 || Math.abs(layout.cards[0]!.height - layout.cards[1]!.height) > 1) {
      problems.push(`cards unbalanced ${JSON.stringify(layout.cards)}`)
    }
    // Every paused value keeps clear air from its name, whole, never cut by an ellipsis.
    if (layout.locals === null || layout.locals.air.some((cell) => cell.clipped || cell.gap < 10)) {
      problems.push(`paused values crowded ${JSON.stringify(layout.locals)}`)
    }
    // The longest shown code line keeps 24px of air before the source's right edge.
    if (layout.source.margins.length === 0 || layout.source.margins.some((pane) => pane.margin < 24)) {
      problems.push(`source right edge ${JSON.stringify(layout.source.margins)}`)
    }
  }
  if (problems.length > 0) throw new Error(problems.join(" | "))
  const lines = layout.source.panes.map((pane) => `${pane.scrollWidth}/${pane.clientWidth}px`).join(", ")
  const premise = ` · premise "${layout.brandSub.text}" ${layout.brandSub.fontSize} on one line${
    layout.brandSub.gapBelow === null ? "" : ` (${layout.brandSub.gapBelow}px of air below)`
  } · no trail pill, kicker "${layout.start.kicker?.text}" ${layout.start.kicker?.fontSize} · choice footers one line (${layout.choiceFeet
    .map(
      (foot) =>
        `${foot.choice} Δtop ${Math.abs(foot.impactTop - foot.cueTop).toFixed(1)}px, ${foot.separation}px apart in ${foot.cardWidth}px`
    )
    .join(
      ", "
    )}) · cards ${layout.choiceTokens.map((card) => `${card.token} "${card.cue}"`).join(", ")} · fork line "${layout.forkBridge?.text}" ${layout.forkBridge?.height}px, ${layout.forkBridge?.belowCards}px under the cards · sheet ${layout.sheet?.top}–${layout.sheet?.bottom}px (${layout.sheet?.border}, strip band inside behind ${layout.sheet?.stripHairline}, top bands ${layout.sheet?.topBands.join(" + ")}) · calls ${layout.tokCall?.color} w${layout.tokCall?.weight} vs comments ${layout.tokCall?.comment} · status "${layout.eyebrow?.text}" ${layout.eyebrow?.color} · cue pill ${layout.tokens.cue?.background} vs PAUSED pill ${layout.tokens.paused?.background} · call lines ${layout.hotLines
    .map((line) => `${line.line}${line.continuation ? "" : "*"}`)
    .join(
      "+"
    )} highlighted (* bold) · modes ${layout.modeButtons.map((button) => `"${button.text}" ${button.width}px`).join(" ")} on one row · income ${layout.incomeRows
    .map((row) => row.text)
    .join(
      " "
    )} · flow.ask tint padding ${layout.tokAsk.map((token) => `${token.paddingLeft}/${token.paddingRight}, "${token.next}" ${token.gapAfter}px after (${token.where})`).join(", ")} · line ${layout.lineNumbers.hot?.line} weight ${layout.lineNumbers.hot?.weight}, line ${layout.lineNumbers.laterAsk?.line ?? "—"} weight ${layout.lineNumbers.laterAsk?.weight ?? "—"}`
  const margins = layout.source.margins.map((pane) => `L${pane.line} (${pane.chars} cols) ${pane.margin}px`).join(", ")
  const fold = phone
    ? ` · global chrome ends ${layout.chrome?.bottom}px, sheet opens at ${layout.sheet?.top}px (strip band ${layout.strip?.height}px inside) · peek → question ${layout.peekToQuestion}px · question ${layout.fold.question?.top}–${layout.fold.question?.bottom}px · peek ${layout.codePeek.code.length} lines ending "${layout.codePeek.code
        .at(-1)
        ?.trim()
        .slice(
          -12
        )}", ends ${layout.fold.codePeek?.bottom}px · question ${layout.fold.question?.bottom}px · choices end ${layout.fold.choices
        .map((choice) => choice.bottom)
        .join(
          " / "
        )}px · fork line then ${layout.choicesToLedger?.bridgeGap}px to the Audit Ledger (nothing else between), rows ${layout.ledgerRows.map((row) => `${row.no} "${row.entry}" ${row.entryOneLine ? "one line" : "WRAPS"} ends ${row.bottom}px`).join(", ")} of ${viewportHeight}px · status "${layout.eyebrow?.text}" · strip figures alone (sub-row shown: ${layout.stripActionsShown}) · question ends ${layout.fold.question?.bottom}px · peek head "${layout.peekNoAwait?.head}" (hook ${layout.peekNoAwait?.color}, ${layout.peekNoAwait === null || layout.peekNoAwait.moreLeft === null ? "?" : round1(layout.peekNoAwait.moreLeft - layout.peekNoAwait.right)}px clear of Code & values) · footer ${layout.mobileFooter?.top}–${layout.mobileFooter?.bottom}px, ${layout.mobileFooter?.belowLedger}px under the ledger: ${layout.mobileFooter?.buttons.map((button) => `"${button.text}" ${round1(button.right - button.left)}×${button.height}px`).join(" + ")} · Freeze ${layout.freezeChrome?.border}/${layout.freezeChrome?.color} vs Restore ${layout.loadChrome?.border}/${layout.loadChrome?.color} w${layout.loadChrome?.weight} · figure "${layout.kpi.primaryLabel}" · tabs→modes ${layout.masthead.tabsToModesGap}px · telemetry padding ${layout.telemetry?.padding}, pill ${layout.telemetry?.pillToDivider}px from the divider · kicker ends ${layout.fold.kicker?.bottom}px · modes pill ${layout.modeTrack?.background} r${layout.modeTrack?.radius} · smallest target ${layout.smallestControl?.height}px (${layout.smallestControl?.selector}) · rationales ${layout.rationales.map((note) => `${note?.choice} ${note?.lines} lines, last "${note?.lastLine}"`).join("; ")} · tagline ${layout.taglineClearance}px under the mark · peek head rule ${layout.peekFrame?.headRule}, code ${layout.peekFrame?.ruleToCode}px below, bar ${layout.peekFrame?.bar} on lines ${layout.peekFrame?.lines.join("–")} only (${layout.peekFrame?.barTop}–${layout.peekFrame?.barBottom}px, head ends ${layout.peekFrame?.headBottom}px), tint ${layout.peekFrame?.background} padding ${layout.peekFrame?.padding} full bleed (right gap ${layout.peekFrame?.linesRightGap}px, bottom gap ${layout.peekFrame?.linesBottomGap}px, head rule inset ${layout.peekFrame?.headRuleSpan.left}/${layout.peekFrame?.headRuleSpan.right}px), ${layout.peekFrame?.clearance}px under line ${layout.peekFrame?.lines.at(-1)} to the peek's border`
    : ` · figures "${layout.kpi.primary?.text}" ${layout.kpi.primary?.fontSize}/${layout.kpi.primary?.weight} bottom ${layout.kpi.primary?.bottom} (text ${layout.kpi.primary?.textBottom}) vs "${layout.kpi.secondary?.text}" ${layout.kpi.secondary?.fontSize}/${layout.kpi.secondary?.weight} bottom ${layout.kpi.secondary?.bottom} (text ${layout.kpi.secondary?.textBottom}) · cards ${layout.cards.map((card) => `${card.choice} ${card.height}px`).join(" / ")} · masthead one row ${layout.masthead.box?.height}px (gaps ${JSON.stringify(layout.masthead.gaps)}), strip ${layout.strip?.height}px · run folio ${layout.runFolio?.top}–${layout.runFolio?.bottom}px, cue ${layout.cue.box?.top}–${layout.cue.box?.bottom}px, workspace ends ${layout.cue.workspace?.bottom}px of ${viewportHeight}px · locals ${layout.locals?.cells} cells on ${layout.locals?.rows} row (${layout.locals?.air.map((cell) => `"${cell.text}" ${cell.gap}px air`).join(", ")}, padding ${layout.locals?.air[0]?.padding}) · figure "${layout.kpi.primaryLabel}" · Freeze ${layout.freezeChrome?.border}/${layout.freezeChrome?.color} vs Restore ${layout.loadChrome?.border}/${layout.loadChrome?.color} w${layout.loadChrome?.weight} · fork line ${layout.forkBridge?.color} · sheet top ${layout.sheet?.top}px · context "${layout.promptContext?.text}" on one line · folio rails ${layout.rails.decisionFolio?.top}/${layout.rails.sourceFolio?.top}px · source right-edge air ${margins} · rationales ${layout.rationales.map((note) => `${note?.choice} ${note?.lines} lines, last "${note?.lastLine}"`).join("; ")} · masthead ${layout.masthead.order}, modes rightmost ${layout.masthead.modesRightmost} · Restore URL text ends ${layout.rail.restoreTextRight}px vs source frame ${layout.rail.sourceFrameRight}px (Δ${layout.rail.delta}px), PAUSED pill ${layout.rail.statusPillRight}px · premise → "${layout.taglineToTabs?.tabText}" ${layout.taglineToTabs?.toTab}px (numeral ${layout.taglineToTabs?.toNumeral}px) · rails: values end ${layout.railBalance?.localsBottom}px vs ledger ${layout.railBalance?.ledgerBottom}px (Δ${layout.railBalance?.delta}px, "${layout.railBalance?.window}")`
  return `page ${layout.page.scrollWidth} ≤ ${viewportWidth} · 0 clipped code lines (source ${lines})${premise}${fold}`
}

// ---------------------------------------------------------------------------------------------------------------
// The run
// ---------------------------------------------------------------------------------------------------------------

interface Step {
  readonly name: string
  readonly ok: boolean
  readonly ms: number
  readonly at: number
  readonly detail: string
}

const workflows = [
  { id: "tax-return", title: "Tax Return", question: "How will the household file?" },
  { id: "spend-approval", title: "Spend Approval", question: "What scope is the requester asking for?" },
  { id: "dunning-recovery", title: "Dunning Recovery", question: "" },
] as const

const main = async () => {
  const base = basePath(process.env["BASE_PATH"] ?? "/forkflow/")
  const outDir = process.env["OUT_DIR"] ?? ".verify-shots"
  const out = `${isAbsolute(outDir) ? outDir : resolve(fileURLToPath(new URL("..", import.meta.url)), outDir)}/`
  mkdirSync(out, { recursive: true })
  const playwright = loadPlaywright()
  const server = await startServer(base)
  const problems: Array<Problem> = []
  const steps: Array<Step> = []
  const shots: Array<string> = []
  const runStarted = Date.now()
  const step = async (name: string, body: () => Promise<string>) => {
    const started = Date.now()
    try {
      const detail = await body()
      steps.push({ name, ok: true, ms: Date.now() - started, at: started - runStarted, detail })
    } catch (error) {
      steps.push({
        name,
        ok: false,
        ms: Date.now() - started,
        at: started - runStarted,
        detail: String(error).split("\n")[0]!,
      })
    }
  }
  /** A screenshot of the viewport at the page's top, or with `at`'s element scrolled to the top. */
  const shot = async (page: Page, name: string, at?: string) => {
    await page.mouse.move(0, 0)
    await page.evaluate(() => window.scrollTo(0, 0))
    if (at !== undefined) {
      await page.evaluate((selector) => document.querySelector(selector)?.scrollIntoView({ block: "start" }), at)
    }
    // Let the buttons' 120 ms colour transitions (disabled → live) finish, so a shot never catches one mid-fade.
    await new Promise((resolve) => setTimeout(resolve, 400))
    await page.screenshot({ path: `${out}${name}` })
    shots.push(name)
  }
  let hydrateMs = 0
  let workers: Array<string> = []
  let token = ""
  try {
    const browser = await playwright.chromium.launch({ headless: true })
    try {
      // -- Cold loads: the untouched first screen at each size, its visible text and its measured layout -----------
      const layouts: Record<string, unknown> = {}
      for (const size of coldSizes) {
        const context = await browser.newContext({
          viewport: { width: size.width, height: size.height },
          ...(size.phone ? { deviceScaleFactor: 2, isMobile: true, hasTouch: true } : {}),
          colorScheme: "light",
        })
        try {
          const { page } = await open(context, server, "", problems)
          await live(page)
          await shot(page, size.shot)
          if (size.text !== undefined) {
            writeFileSync(`${out}${size.text}`, `${await page.evaluate(() => document.body.innerText)}\n`)
          }
          const layout = await layoutOf(page)
          layouts[size.name] = layout
          await step(
            `cold ${size.width}×${size.height}: untouched Step 1, code whole, nothing past the edge`,
            async () => coldVerdict(layout, size.phone)
          )
        } finally {
          await context.close()
        }
      }
      writeFileSync(`${out}layout-metrics.json`, `${JSON.stringify(layouts, null, 2)}\n`)

      // -- Cold-start transcript: one fresh page, every control ------------------------------------------------------
      const fresh = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" })
      try {
        const opened = await open(fresh, server, "", problems)
        const { page } = opened
        hydrateMs = opened.hydrateMs
        workers = opened.workers
        await step("cold load: the server-rendered first flow.ask, hydrated", async () => {
          const question = await textOf(page, ".prompt-question")
          if (question !== "How will the household file?") throw new Error(`question: ${question}`)
          const hydrated = await page.evaluate(() => document.documentElement.dataset["hydrated"])
          return `${question} · ${await textOf(page, ".prompt-eyebrow")} · ${await textOf(page, ".source-folio .status-pill")} · hydrated=${hydrated} in ${opened.hydrateMs} ms`
        })
        await step("the VM worker opens the live session", async () => {
          await live(page)
          return `data-live=true · Intake ${await textOf(page, ".metric-intake")}`
        })
        await step("choice: Married filing jointly → resumes the paused flow.ask", async () => {
          await page.locator('[data-choice="joint"]').click()
          await waitText(page, ".prompt-question", "deduction")
          await live(page)
          return `${await textOf(page, ".prompt-question")} · ${await textOf(page, ".source-folio .status-pill")} · ${await textOf(page, ".metric-primary-value")}`
        })
        await step("choice: Itemize → the ledger grows", async () => {
          await page.locator('[data-choice="itemized"]').click()
          await waitText(page, ".prompt-question", "shelter")
          await live(page)
          return `${await textOf(page, ".prompt-question")} · ${await textOf(page, ".ledger-count")}`
        })
        await step("crumb: rewind to Intake without replay, trail kept", async () => {
          await page.locator('.crumb[data-node="0"]').click()
          await waitAttached(page, '.crumb[data-node="0"][aria-current="step"]')
          const crumbs = await page.locator(".crumb").count()
          const kept = await page.locator(".choice-explored").count()
          if (crumbs !== 3 || kept !== 1) throw new Error(`crumbs ${crumbs}, kept ${kept}`)
          return `${await textOf(page, ".prompt-question")} · ${crumbs} crumbs still clickable · ${kept} choice marked kept`
        })
        await step("crumb: jump forward to the shelter decision, no replay", async () => {
          await page.locator('.crumb[data-node="2"]').click()
          await waitText(page, ".prompt-question", "shelter")
          return `${await textOf(page, ".prompt-question")} · Intake ${await textOf(page, ".metric-intake")}`
        })
        await step("source: show the full function, then the window again", async () => {
          const toggle = page.locator(".source-foot .btn-link")
          const before = await page.locator(".source [data-line]").count()
          await toggle.click()
          await waitAttached(page, '.source-foot .btn-link[aria-pressed="true"]')
          const full = await page.locator(".source [data-line]").count()
          await toggle.click()
          await waitAttached(page, '.source-foot .btn-link[aria-pressed="false"]')
          if (full <= before) throw new Error(`full ${full} ≤ window ${before}`)
          return `${before} lines → ${full} lines → ${await page.locator(".source [data-line]").count()} lines`
        })
        await step("Freeze to URL shows the encrypted snapshot and paused step", async () => {
          await page.locator(".seal-btn").click()
          await waitText(page, ".seal-magic", "Encrypted ForkScript snapshot")
          await dialogAtRest(page)
          token = await page.locator("#seal-token").inputValue()
          return `${await textOf(page, ".seal-captured")} · ${await textOf(page, ".seal-bytes")} · strip badge ${await textOf(page, ".size-badge")}`
        })
        await step(
          "the Shareable link is the one copy row in view; the preview link and raw token wait behind a toggle",
          async () => {
            const shown = await page.evaluate(() => {
              // A closed <details> keeps its body laid out but hidden (content-visibility), so ask the element itself.
              const visible = (selector: string) => document.querySelector(selector)?.checkVisibility() ?? false
              return {
                hash: visible('[data-copy="hash"]'),
                preview: visible('[data-copy="preview"]'),
                token: visible('[data-copy="token"]'),
                open: (document.querySelector(".seal-more") as HTMLDetailsElement | null)?.open ?? null,
              }
            })
            if (!shown.hash || shown.preview || shown.token || shown.open !== false)
              throw new Error(JSON.stringify(shown))
            await page.locator(".seal-more-toggle").click()
            await page.locator('[data-copy="token"]').waitFor({ state: "visible", timeout: WAIT_MS })
            return `"${await textOf(page, ".seal-more-toggle")}" opens Server preview (?save=) and Raw snapshot token`
          }
        )
        for (const target of ["hash", "preview", "token"] as const) {
          await step(`Copy ${target}`, async () => {
            await page.locator(`[data-copy="${target}"]`).click()
            await waitText(page, ".seal-notice", ".+")
            return await textOf(page, ".seal-notice")
          })
        }
        await step("paste a typo: Restore state refuses with the reason, in error crimson", async () => {
          await page.locator("#wake-text").fill("FRKSEAL1-typo")
          await page.locator('.seal-popup button:text-is("Restore state")').click()
          await waitText(page, ".seal-notice", "^Couldn't restore")
          const tone = await page.locator(".seal-notice").getAttribute("data-tone")
          const color = await page.evaluate(() => getComputedStyle(document.querySelector(".seal-notice")!).color)
          if (tone !== "error" || color !== "rgb(180, 35, 24)") throw new Error(`tone ${tone} · color ${color}`)
          return `${await textOf(page, ".seal-notice")} · data-tone=${tone} · ${color}`
        })
        await step("paste the #save= link: Enter restores it into a fresh session", async () => {
          const link = await page.locator("#seal-hash").inputValue()
          await page.locator("#wake-text").fill(link)
          await page.locator("#wake-text").press("Enter")
          await waitGone(page, ".seal-popup")
          await waitText(page, ".notice", "Restored saved state")
          await live(page)
          return `${await textOf(page, ".notice")} · crumb "${await textOf(page, ".crumb-label")}" · ${await textOf(page, ".prompt-question")}`
        })
        await step("Restore URL opens the paste box; × closes it", async () => {
          await page.locator(".wake-btn").click()
          await page.locator(".seal-popup").waitFor({ state: "visible", timeout: WAIT_MS })
          const pending = await textOf(page, ".seal-envelope")
          await page.locator(".seal-x").click()
          await waitGone(page, ".seal-popup")
          return pending.slice(0, 80)
        })
        await step(
          "the restored pause offers its own fork line, worded by its frame's step, not its one-pill trail",
          async () => {
            const crumb = await textOf(page, ".crumb-label")
            const restored = /Step (\d+)/.exec(crumb)?.[1]
            const bridge = page.locator(".run-folio .prompt .fork-bridge")
            const count = await page.locator(".fork-btn").count()
            const text = (await textOf(page, ".run-folio .prompt .fork-bridge")).replace(/\s+/g, " ")
            const step = await bridge.getAttribute("data-step")
            // Worded by the frame: a two-option step forks both its paths, a step of three or more compares two of them.
            const options = await page.locator(".run-folio .choice").count()
            const want =
              options === 2 ? `⑂Or fork and compare Step ${restored}→` : `⑂Or compare two Step ${restored} choices→`
            if (restored === undefined || count !== 1 || step !== restored || text !== want) {
              throw new Error(`crumb "${crumb}" · ${count} fork button(s) · data-step ${step} · "${text}"`)
            }
            return `crumb "${crumb}" (the trail's only pill) · ${options} choices · fork line "${text}" · data-step ${step}`
          }
        )
        await step(
          "Fork & Compare tab: forks at the restored pause; Re-fork from A waits while both scenarios sit on the fork",
          async () => {
            const label = await textOf(page, '.mode-seg button[data-mode="split"]')
            await page.locator('.mode-seg button[data-mode="split"]').click()
            await waitAttached(page, '.app[data-mode="split"]')
            await waitCount(page, ".scenario", 2)
            await live(page)
            const refork = await page.locator(".strip .fork-btn").getAttribute("disabled")
            if (refork === null)
              throw new Error("Re-fork from A is enabled on a fresh split, where it would change nothing")
            return `"${label}" → ${page.url().replace(server.origin, "")} · ${await textOf(page, ".fork-marker")} · Re-fork from A disabled`
          }
        )
        await step(
          "Compare two choices: A and B resume one paused step; the cue invites choices on either side",
          async () => {
            const label = await textOf(page, ".diverge-btn")
            if (label !== "Compare two choices") throw new Error(`diverge label "${label}"`)
            await page.locator(".diverge-btn").click()
            await waitGone(page, ".diverge-btn")
            await live(page)
            const cue = await textOf(page, ".workspace-cue")
            if (
              cue !== "Step either branch · Freeze a paused branch to a URL · Rewind to the fork to try another path"
            ) {
              throw new Error(`cue "${cue}"`)
            }
            const refork = await page.locator(".strip .fork-btn").getAttribute("disabled")
            if (refork !== null) throw new Error("Re-fork from A still disabled once both scenarios stepped")
            return `${await textOf(page, ".spine-figure")} · A ${await textOf(page, ".status-a .spine-choice")} vs B ${await textOf(page, ".status-b .spine-choice")} · ${await textOf(page, ".metric-primary-value")} · ${await textOf(page, ".cursor-legend")} · cue "${cue}" · Re-fork from A enabled`
          }
        )
        await step("Scenario B steps alone", async () => {
          const before = await textOf(page, ".scenario-a .scenario-cursor")
          const crumbs = await page.locator(".scenario-b .crumb").count()
          await page.locator(".scenario-b [data-choice]").first().click()
          await waitCount(page, ".scenario-b .crumb", crumbs + 1)
          await live(page)
          const after = await textOf(page, ".scenario-a .scenario-cursor")
          if (before !== after) throw new Error(`A moved: ${before} → ${after}`)
          return `A stays at ${after} · B at ${await textOf(page, ".scenario-b .scenario-cursor")} · ${await textOf(page, ".metric-line")} · Intake ${await textOf(page, ".metric-intake")}`
        })
        await step("Scenario A's Save freezes A's own step (B has returned: its Save is disabled)", async () => {
          const disabled = await page.locator(".scenario-b .seal-lane").getAttribute("disabled")
          if (disabled === null) throw new Error("Save B is enabled on a returned scenario")
          await page.locator(".scenario-a .seal-lane").click()
          await waitText(page, ".seal-magic", "Encrypted ForkScript snapshot")
          const captured = await textOf(page, ".seal-captured")
          await page.locator('.seal-popup button:text-is("Close")').click()
          await waitGone(page, ".seal-popup")
          return `${captured} · Save B disabled`
        })
        for (const workflow of workflows) {
          await step(`tab: ${workflow.title}`, async () => {
            await page.locator(`.workflow-tabs [data-workflow="${workflow.id}"]`).click()
            await waitAttached(page, `.app[data-workflow="${workflow.id}"][data-live="true"]`)
            await live(page)
            return `${page.url().replace(server.origin, "")} · ${await textOf(page, ".metric-line")} · ${await textOf(page, ".metric-primary-value")}`
          })
        }
        for (const mode of ["audit", "run", "split"] as const) {
          await step(`mode: ${mode}`, async () => {
            await page.locator(`.mode-seg button[data-mode="${mode}"]`).click()
            await waitAttached(page, `.app[data-mode="${mode}"]`)
            if (mode === "audit") await waitAttached(page, ".stamp")
            else await live(page)
            const detail =
              mode === "audit"
                ? `${await page.locator(".stamp.proved").count()} stamps PROVED · ${await textOf(page, ".paths-count")} · strip ${await textOf(page, ".metric-paths")} · ${await textOf(page, ".metric-invariants")} · ${await textOf(page, ".metric-primary-value")}`
                : mode === "run"
                  ? await textOf(page, ".prompt-question")
                  : `${await textOf(page, ".metric-line")} · ${await textOf(page, ".metric-primary-value")}`
            return `${page.url().replace(server.origin, "")} · ${detail}`
          })
        }
        await step("audit: filters, Inspect in Ledger, and Back", async () => {
          await page.locator('.mode-seg button[data-mode="audit"]').click()
          await waitAttached(page, ".stamp")
          const counts: Array<string> = []
          for (const filter of ["optimal", "risk", "all"]) {
            await page.locator(`.filter-seg [data-filter="${filter}"]`).click()
            await waitAttached(page, `.filter-seg [data-filter="${filter}"][aria-pressed="true"]`)
            counts.push(`${filter} ${await textOf(page, ".paths-count")}`)
          }
          await page.locator('[data-path="0"] .inspect-btn').click()
          await waitAttached(page, '.app[data-mode="run"]')
          await waitAttached(page, ".terminal-headline")
          const headline = await textOf(page, ".terminal-headline")
          await page.evaluate(() => history.back())
          await waitAttached(page, '.app[data-mode="audit"]')
          return `${counts.join(" · ")} · path 01 → "${headline}" · Back to audit`
        })
        await step("audit: Compare Best vs. Worst", async () => {
          await page.locator(".compare-btn").click()
          await waitAttached(page, '.app[data-mode="split"]')
          await waitCount(page, ".scenario .terminal", 2)
          const kpis = await page.locator(".scenario-kpis").count()
          if (kpis !== 0) throw new Error(`${kpis} KPI blocks beside the Terminals`)
          const cue = await textOf(page, ".workspace-cue")
          if (cue !== "Both branches finished · Rewind either trail to the fork · Verify Rules to prove every path") {
            throw new Error(`cue "${cue}"`)
          }
          return `${await textOf(page, ".scenario-a .terminal-headline")} vs ${await textOf(page, ".scenario-b .terminal-headline")} · ${await textOf(page, ".spine-figure")} · ${await textOf(page, ".metric-line")} · no duplicate KPIs · cue "${cue}"`
        })
        await step("no horizontal overflow at 1440", () => noOverflow(page))
      } finally {
        await fresh.close()
      }

      // -- Cold loads of links ------------------------------------------------------------------------------------
      const links = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" })
      try {
        await step("cold #save= link restores in the browser and clears the hash", async () => {
          if (token === "") throw new Error("nothing was sealed")
          const { page } = await open(links, server, `#save=${token}&wf=tax-return`, problems)
          await waitText(page, ".notice", "Restored saved state")
          await live(page)
          const hash = await page.evaluate(() => location.hash)
          if (hash !== "") throw new Error(`hash left: ${hash.slice(0, 40)}`)
          return `${await textOf(page, ".notice")} · ${await textOf(page, ".prompt-question")}`
        })
        await step(
          "cold #save= link → Verify Rules audits the restored pause → Inspect in Ledger lands on that row",
          async () => {
            const { page } = await open(links, server, `#save=${token}&wf=tax-return`, problems)
            await waitText(page, ".notice", "Restored saved state")
            await live(page)
            const woken = await textOf(page, ".crumb-label")
            await page.locator('.mode-seg button[data-mode="audit"]').click()
            await waitAttached(page, ".stamp")
            await waitText(page, ".audit-lede", "^Audited from the restored pause at Step")
            const count = await textOf(page, ".paths-count")
            const row = page.locator(".paths-table tbody tr").first()
            const index = await row.getAttribute("data-path")
            const outcome = await textOf(page, `[data-path="${index}"] .outcome-chip`)
            const amount = await textOf(page, `[data-path="${index}"] .col-amount`)
            await page.locator(`[data-path="${index}"] .inspect-btn`).click()
            await waitAttached(page, '.app[data-mode="run"]')
            await waitAttached(page, ".terminal-headline")
            const chip = await textOf(page, ".terminal .outcome-chip")
            const primary = await textOf(page, ".metric-primary-value")
            if (chip !== outcome || primary !== amount)
              throw new Error(`row ${outcome} ${amount} → ledger ${chip} ${primary}`)
            return `${woken} · audit ${count} paths from the restored pause · row ${index} ${outcome} ${amount} → Ledger ${chip} ${primary} · "${await textOf(page, ".terminal-headline")}"`
          }
        )
        await step("cold ?save= preview in Verify Rules: the server audits from the restored pause", async () => {
          const response = await fetch(`${server.url}?wf=tax-return&mode=audit&save=${token}`)
          const html = await response.text()
          if (!response.ok || !html.includes("Audited from the restored pause"))
            throw new Error(`status ${response.status}`)
          const count = /class="paths-count[^"]*">([^<]*)/.exec(html)?.[1] ?? "?"
          return `status ${response.status} · ${(html.length / 1000).toFixed(1)} KB · ${count} paths, rendered by the bounded preview process`
        })
        await step("cold ?save= preview: the server renders the sealed frame", async () => {
          const response = await fetch(`${server.url}?wf=tax-return&save=${token}`)
          const html = await response.text()
          if (!response.ok || !html.includes("Restored · Step")) throw new Error(`status ${response.status}`)
          const { page } = await open(links, server, `?wf=tax-return&save=${token}`, problems)
          await live(page)
          return `status ${response.status} · ${(html.length / 1000).toFixed(1)} KB · ${await textOf(page, ".crumb-label")} · ${await textOf(page, ".prompt-question")}`
        })
        await step(
          "cold #save=garbage: refused out loud as an alert, the hash cleared, the fresh workflow live",
          async () => {
            const { page } = await open(links, server, "#save=garbage&wf=tax-return", problems)
            await live(page)
            await waitAttached(page, ".notice.tone-error")
            const text = await textOf(page, ".notice.tone-error")
            const role = await page.locator(".notice.tone-error").getAttribute("role")
            const hash = await page.evaluate(() => location.hash)
            const color = await page.evaluate(
              () => getComputedStyle(document.querySelector(".notice.tone-error")!).color
            )
            if (!text.startsWith("That saved link couldn't be restored") || role !== "alert" || hash !== "") {
              throw new Error(`notice "${text}" role ${role} hash "${hash}"`)
            }
            const crumbs = await page.locator(".run-folio .crumb").count()
            if (crumbs !== 0) throw new Error(`${crumbs} trail pills on the fresh first pause`)
            return `"${text}" · role=${role} · ${color} · hash cleared · no trail pill, kicker "${await textOf(page, ".folio-kicker")}" · ${await textOf(page, ".prompt-question")}`
          }
        )
        await step(
          "#save=garbage pasted at Step 2: Step 2 stays, the alert says the workflow was kept, the hash cleared",
          async () => {
            const { page } = await open(links, server, "", problems)
            await live(page)
            await page.locator('[data-choice="joint"]').click()
            await waitText(page, ".prompt-question", "deduction")
            await live(page)
            await page.evaluate(() => {
              location.hash = "#save=garbage"
            })
            await waitText(page, ".notice.tone-error", "keeping your current workflow")
            const text = await textOf(page, ".notice.tone-error")
            const question = await textOf(page, ".prompt-question")
            const eyebrow = await textOf(page, ".prompt-eyebrow")
            const hash = await page.evaluate(() => location.hash)
            const crumbs = await page.locator(".run-folio .crumb").count()
            if (
              text !== "That saved link couldn't be restored — keeping your current workflow." ||
              !question.includes("deduction") ||
              hash !== "" ||
              crumbs !== 2
            ) {
              throw new Error(`notice "${text}" · ${question} · hash "${hash}" · ${crumbs} crumbs`)
            }
            return `"${text}" · still ${eyebrow} · "${question}" · ${crumbs} trail pills · hash cleared`
          }
        )
        await step(
          "cold ?save=garbage: the server renders the same alert, and the hydrated page keeps it",
          async () => {
            const response = await fetch(`${server.url}?wf=tax-return&save=garbage`)
            const html = await response.text()
            if (
              !response.ok ||
              (!html.includes("That saved link couldn&#39;t be restored") &&
                !html.includes("That saved link couldn't be restored"))
            ) {
              throw new Error(`status ${response.status} · no alert in the server's HTML`)
            }
            const { page } = await open(links, server, "?wf=tax-return&save=garbage", problems)
            await live(page)
            const text = await textOf(page, ".notice.tone-error")
            if (!text.startsWith("That saved link couldn't be restored")) throw new Error(`hydrated notice "${text}"`)
            return `status ${response.status} · server HTML carries the alert · hydrated "${text}" · ${await textOf(page, ".prompt-question")}`
          }
        )
        await step(
          "tampered ?save=: the failure panel's Start fresh drops the save and opens the workflow fresh, in Run and Verify Rules",
          async () => {
            // A real envelope with one byte flipped: well-formed, so it reaches the VM, which refuses its MAC.
            const bytes = Buffer.from(token, "base64url")
            bytes[bytes.length - 7] = bytes[bytes.length - 7]! ^ 0x33
            const tampered = bytes.toString("base64url")
            const results: Array<string> = []
            for (const mode of ["run", "audit"] as const) {
              const query = `?wf=tax-return${mode === "audit" ? "&mode=audit" : ""}&save=${tampered}`
              // The server's own HTML already carries the failure panel and its Start fresh, before any script runs.
              const response = await fetch(`${server.url}${query}`)
              const html = await response.text()
              const heading = mode === "audit" ? "Couldn&#39;t verify policy rules" : "Couldn&#39;t open this workflow."
              const ssrHref =
                /<a[^>]*class="[^"]*start-fresh[^"]*"[^>]*href="([^"]*)"|<a[^>]*href="([^"]*)"[^>]*class="[^"]*start-fresh/.exec(
                  html
                )
              const ssrPanel = html.slice(html.indexOf("<body"))
              if (
                response.status !== 200 ||
                (!html.includes(heading) && !html.includes(heading.replace("&#39;", "'"))) ||
                ssrHref === null ||
                (ssrHref[1] ?? ssrHref[2] ?? "save=").includes("save=") ||
                !html.includes('data-has-folio="false"') ||
                ssrPanel.includes("Preparing policy verification") ||
                /reload/i.test(ssrPanel.replace(/<script[\s\S]*?<\/script>/g, ""))
              )
                throw new Error(
                  `${mode}: server HTML status ${response.status} · Start fresh ${JSON.stringify(ssrHref?.slice(1))}`
                )
              const { page } = await open(links, server, query, problems)
              await waitAttached(page, ".start-fresh")
              const panel = await page.evaluate(
                () => (document.querySelector(".start-fresh")!.closest(".audit-pending") as HTMLElement).innerText
              )
              const href = await page.locator(".start-fresh").getAttribute("href")
              const restore = await page.locator(".strip .strip-actions .wake-btn").count()
              if (href === null || href.includes("save=") || /reload/i.test(panel) || restore !== 1) {
                throw new Error(`${mode}: href ${href} · strip Restore URL ${restore} · "${panel}"`)
              }
              await page.locator(".start-fresh").click()
              await waitAttached(page, mode === "audit" ? ".audit-folio" : ".run-folio .prompt-question")
              const url = new URL(page.url())
              if (url.searchParams.has("save")) throw new Error(`${mode}: Start fresh kept ${url.search}`)
              results.push(
                `${mode}: server HTML ${response.status} carries the panel and Start fresh → ${ssrHref[1] ?? ssrHref[2]} · hydrated "${panel.replace(/\s+/g, " ").trim()}" → ${url.pathname}${url.search} opens ${
                  mode === "audit" ? await textOf(page, ".audit-headline") : await textOf(page, ".prompt-question")
                }`
              )
            }
            return results.join(" · ")
          }
        )
        await step("an unknown page is a 404", async () => {
          const response = await fetch(`${server.url}nowhere`)
          const body = await response.text()
          if (response.status !== 404 || (!body.includes("doesn&#39;t exist") && !body.includes("doesn't exist")))
            throw new Error(`status ${response.status}`)
          const { page } = await open(links, server, "nowhere", problems)
          const title = await textOf(page, "h1")
          // Run, though the 404's model already reads "run", leads back to the workflow page.
          await page.locator('.mode-seg button[data-mode="run"]').click()
          await waitAttached(page, '.app[data-route="Flow"]')
          await waitAttached(page, ".run-folio .prompt-question")
          const path = new URL(page.url()).pathname + new URL(page.url()).search
          if (path !== new URL(server.url).pathname) throw new Error(`Run from the 404 landed on ${path}`)
          return `status ${response.status} · ${title} · Run → ${path} · "${await textOf(page, ".prompt-question")}"`
        })
      } finally {
        await links.close()
      }

      // -- Screenshots ---------------------------------------------------------------------------------------------
      const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "light" })
      try {
        const run = await open(desktop, server, "", problems)
        await live(run.page)
        await run.page.locator('[data-choice="joint"]').click()
        await waitText(run.page, ".prompt-question", "deduction")
        await live(run.page)
        await run.page.locator('[data-choice="itemized"]').click()
        await waitText(run.page, ".prompt-question", "shelter")
        await live(run.page)
        await shot(run.page, "01-desktop-1440-run.png")

        await step(
          "1440 Run at Step 3: the fork line under the choices forks from this step, and says so",
          async () => {
            const label = await textOf(run.page, ".run-folio .prompt .fork-bridge")
            // Step 3 (the shelter) has three choices: the fork compares two of them, never "both paths".
            if (!/^⑂ ?Or compare two Step 3 choices ?→$/.test(label)) throw new Error(`fork label "${label}"`)
            const aria = await run.page.locator(".run-folio .prompt .fork-bridge").getAttribute("aria-label")
            if (aria !== "Or compare two Step 3 choices") throw new Error(`fork name "${aria}"`)
            const cue = await textOf(run.page, ".workspace-cue")
            if (
              !/^Pick a choice to resume line \d+ · Fork & Compare to branch from here · Verify Rules to prove every path$/.test(
                cue
              )
            ) {
              throw new Error(`cue "${cue}"`)
            }
            return `"${label}" · cue "${cue}"`
          }
        )
        await run.page.locator(".fork-bridge").click()
        await waitCount(run.page, ".scenario", 2)
        await run.page.locator(".diverge-btn").click()
        await waitGone(run.page, ".diverge-btn")
        await live(run.page)
        await waitCount(run.page, ".inspector .code-badge", 2)
        await shot(run.page, "02-desktop-1440-split.png")
        await step(
          "1440 split: diverged A/B, live delta, two cursors in the gutter, no KPIs beside a Terminal",
          async () => {
            const pills = await run.page.locator(".code-pills").count()
            if (pills !== 0) throw new Error(`${pills} inline pills over the code`)
            return `${await textOf(run.page, ".metric-line")} · ${await textOf(run.page, ".metric-primary-value")} · A ${await textOf(run.page, ".status-a .spine-choice")} vs B ${await textOf(run.page, ".status-b .spine-choice")} · ${await run.page.locator(".inspector .code-badge").count()} gutter badges`
          }
        )
        await step("1440 split: each scenario's balance reads as a refund or a balance due, by its sign", async () => {
          const a = await textOf(run.page, ".scenario-a .kpi-status dd")
          const b = await textOf(run.page, ".scenario-b .kpi-status dd")
          for (const status of [a, b]) {
            if (!/^(Refund|Balance due) \$[\d,]+$/.test(status)) throw new Error(`status "${status}"`)
          }
          return `A "${a}" · B "${b}"`
        })
        await shot(run.page, "08-desktop-1440-split-source.png", ".inspector")
        await step(
          "1440 split source: the docked inspector shows both cursors' A and B gutter badges on screen",
          async () => {
            const badges = await run.page.evaluate(() =>
              [...document.querySelectorAll(".inspector .code-badge")].map((badge) => {
                const box = badge.getBoundingClientRect()
                const line = badge.closest(".code-line")?.getAttribute("data-line")
                return {
                  text: badge.textContent,
                  line,
                  onScreen: box.top >= 0 && box.bottom <= window.innerHeight && box.width > 0,
                }
              })
            )
            if (
              badges.length !== 2 ||
              badges.some((badge) => !badge.onScreen) ||
              badges
                .map((badge) => badge.text)
                .sort()
                .join("") !== "AB"
            ) {
              throw new Error(JSON.stringify(badges))
            }
            return badges.map((badge) => `${badge.text} at L${badge.line}`).join(" · ")
          }
        )

        const audit = await open(desktop, server, "?wf=spend-approval&mode=audit", problems)
        await waitAttached(audit.page, ".stamp")
        await live(audit.page)
        await shot(audit.page, "03-desktop-1440-audit.png")

        const seal = await open(desktop, server, "", problems)
        await live(seal.page)
        await seal.page.locator('[data-choice="joint"]').click()
        await waitText(seal.page, ".prompt-question", "deduction")
        await live(seal.page)
        await seal.page.locator(".seal-btn").click()
        await waitText(seal.page, ".seal-magic", "Encrypted ForkScript snapshot")
        await dialogAtRest(seal.page)
        await shot(seal.page, "04-desktop-1440-seal-dialog.png")
      } finally {
        await desktop.close()
      }
      const laptop = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: "light" })
      try {
        const compare = await open(laptop, server, "?wf=dunning-recovery&mode=audit", problems)
        await waitAttached(compare.page, ".stamp")
        await live(compare.page)
        await compare.page.locator(".compare-btn").click()
        await waitAttached(compare.page, '.app[data-mode="split"]')
        await waitCount(compare.page, ".scenario .terminal", 2)
        await live(compare.page)
        await shot(compare.page, "05-desktop-1280-split.png")
        await step(
          "1280 Dunning split: +declines read worse (crimson), title-cased headlines, A done · B done",
          async () => {
            const secondary = await compare.page.locator(".spine-secondary").getAttribute("class")
            const text = await textOf(compare.page, ".spine-secondary .spine-value")
            const color = await compare.page.evaluate(
              () => getComputedStyle(document.querySelector(".spine-secondary .spine-value")!).color
            )
            const lines = await textOf(compare.page, ".metric-line")
            const headlines = `${await textOf(compare.page, ".scenario-a .terminal-headline")} | ${await textOf(compare.page, ".scenario-b .terminal-headline")}`
            if (!secondary?.includes("delta-worse") || !text.startsWith("+") || color !== "rgb(180, 35, 24)") {
              throw new Error(`secondary ${secondary} ${text} ${color}`)
            }
            if (lines !== "A done · B done") throw new Error(`lines ${lines}`)
            if (!/^(Recovered|Churned|Downgraded) · /.test(headlines.split(" | ")[0]!)) throw new Error(headlines)
            return `${text} declines in ${color} (delta-worse) · ${lines} · ${headlines} · ${await compare.page.locator(".scenario-kpis").count()} KPI blocks`
          }
        )
        await step("no horizontal overflow at 1280 on the split", () => noOverflow(compare.page))
      } finally {
        await laptop.close()
      }
      const phone = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        colorScheme: "light",
      })
      try {
        const mobile = await open(phone, server, "", problems)
        await live(mobile.page)
        await mobile.page.locator('[data-choice="joint"]').click()
        await waitText(mobile.page, ".prompt-question", "deduction")
        await live(mobile.page)
        await shot(mobile.page, "06-mobile-390-run.png")
        await step("no horizontal overflow at 390 on the run", () => noOverflow(mobile.page))
        await step("390 run: the decision trail's pills are whole, the active one on screen", () =>
          crumbsWhole(mobile.page, ".run-folio")
        )
        await step("390: all three workflow tabs on one row, unclipped, numerals hidden", async () => {
          const tabs = await mobile.page.evaluate(() =>
            [...document.querySelectorAll(".workflow-tabs [role=tab]")].map((tab) => {
              const box = tab.getBoundingClientRect()
              const title = tab.querySelector(".tab-title")!
              return {
                text: title.textContent,
                top: Math.round(box.top),
                right: Math.round(box.right),
                clipped:
                  title.scrollWidth > title.clientWidth + 0.5 || box.right > document.documentElement.clientWidth + 0.5,
                numeral: getComputedStyle(tab.querySelector(".tab-no")!).display,
              }
            })
          )
          if (
            tabs.some((tab) => tab.clipped || tab.numeral !== "none") ||
            new Set(tabs.map((tab) => tab.top)).size !== 1
          ) {
            throw new Error(JSON.stringify(tabs))
          }
          return tabs.map((tab) => `${tab.text} (right ${tab.right})`).join(" · ")
        })

        await step(
          "390 Run at Step 2: the full step status alone on its row; the strip its figures alone; the fork line under the choices, then the Audit Ledger, then Freeze to URL and Restore URL in the folio's footer",
          async () => {
            const row = await mobile.page.evaluate(() => {
              const shown = (element: Element) => element.getClientRects().length > 0
              const head = document.querySelector(".run-folio .prompt-head")!
              const eyebrow = document.querySelector(".run-folio .prompt-eyebrow")!.getBoundingClientRect()
              const fork = document.querySelector(".run-folio .prompt .fork-bridge")
              const cards = [...document.querySelectorAll(".run-folio .choice")].map(
                (card) => card.getBoundingClientRect().bottom
              )
              const prompt = document.querySelector(".run-folio .prompt")!
              const strip = document.querySelector(".strip")!.getBoundingClientRect()
              const ledger = document.querySelector(".run-folio .ledger")!.getBoundingClientRect()
              const stripButtons = [...document.querySelectorAll(".strip .strip-actions .btn")].filter(shown).length
              const buttons = [...document.querySelectorAll(".run-folio .mobile-url-footer .btn")]
                .filter(shown)
                .map((button) => ({
                  text: (button as HTMLElement).innerText.trim(),
                  height: Math.round(button.getBoundingClientRect().height),
                  top: Math.round(button.getBoundingClientRect().top),
                  bottom: Math.round(button.getBoundingClientRect().bottom),
                  right: Math.round(button.getBoundingClientRect().right),
                }))
              return {
                status: (head as HTMLElement).innerText.trim(),
                headChildren: head.children.length,
                eyebrow: { top: Math.round(eyebrow.top), bottom: Math.round(eyebrow.bottom) },
                fork:
                  fork === null
                    ? null
                    : {
                        text: (fork as HTMLElement).innerText.replace(/\s+/g, " ").trim(),
                        top: Math.round(fork.getBoundingClientRect().top),
                        right: Math.round(fork.getBoundingClientRect().right),
                        height: Math.round(fork.getBoundingClientRect().height),
                        last: fork.parentElement?.lastElementChild === fork,
                      },
                cardsEnd: Math.round(Math.max(...cards)),
                ledgerNext: prompt.nextElementSibling?.classList.contains("ledger") ?? false,
                strip: { top: Math.round(strip.top), bottom: Math.round(strip.bottom) },
                ledgerBottom: Math.round(ledger.bottom),
                stripButtons,
                buttons,
              }
            })
            if (
              !/^Step 2 · Paused at line \d+$/.test(row.status) ||
              row.headChildren !== 1 ||
              !row.ledgerNext ||
              row.fork === null ||
              row.fork.text !== "⑂ Or fork and compare Step 2 →" ||
              !row.fork.last ||
              row.fork.top < row.cardsEnd - 8 ||
              row.fork.right > 390 ||
              row.fork.height < 40 ||
              row.stripButtons !== 0 ||
              row.buttons.map((button) => button.text).join("|") !== "Freeze to URL|Restore URL" ||
              row.buttons.some((button) => button.height < 40 || button.right > 390 || button.top < row.ledgerBottom)
            )
              throw new Error(JSON.stringify(row))
            return `"${row.status}" alone on its row (${row.eyebrow.top}–${row.eyebrow.bottom}px) · strip ${row.strip.top}–${row.strip.bottom}px, figures alone · "${row.fork.text}" under the cards at ${row.fork.top}px (cards end ${row.cardsEnd}px) · then the Audit Ledger (ends ${row.ledgerBottom}px) · then ${row.buttons.map((button) => `"${button.text}" ${button.height}px at ${button.top}px`).join(" · ")} in the folio's footer`
          }
        )
        await step("390 Run: the footer's Freeze to URL freezes the paused step and badges its size", async () => {
          await mobile.page.locator(".mobile-url-footer .url-footer-seal").click()
          await waitText(mobile.page, ".seal-magic", "Encrypted ForkScript snapshot")
          const captured = await textOf(mobile.page, ".seal-captured")
          await mobile.page.locator('.seal-popup button:text-is("Close")').click()
          await waitGone(mobile.page, ".seal-popup")
          const badge = await textOf(mobile.page, ".mobile-url-footer .url-footer-seal .size-badge")
          if (!/KB$/.test(badge)) throw new Error(`badge "${badge}"`)
          // Frozen, both buttons still hold their labels (and the badge) whole, inside the screen.
          const links = await mobile.page.evaluate(() =>
            [...document.querySelectorAll(".mobile-url-footer .btn")].map((button) => ({
              text: (button as HTMLElement).innerText.replace(/\s+/g, " ").trim(),
              width: Math.round(button.getBoundingClientRect().width),
              scrollWidth: button.scrollWidth,
              clientWidth: button.clientWidth,
              left: Math.round(button.getBoundingClientRect().left * 10) / 10,
              right: Math.round(button.getBoundingClientRect().right * 10) / 10,
            }))
          )
          if (links.some((link) => link.scrollWidth > link.clientWidth + 0.5 || link.right > 390 || link.left < 0))
            throw new Error(JSON.stringify(links))
          return `${captured} · badge ${badge} · ${links.map((link) => `"${link.text}" ${link.width}px whole`).join(" · ")}`
        })
        await step('390: "Code & values ↓" in the code peek jumps to the whole source', async () => {
          await mobile.page.locator(".peek-more").click()
          // The source folio lands at the top of the screen, or, where the page ends less than a screen below it, the
          // page scrolls to its very end with the folio's head in the screen's upper half.
          await mobile.page.waitForFunction(
            () => {
              const top = document.querySelector("#workflow-source")!.getBoundingClientRect().top
              const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1
              return Math.abs(top) < 4 || (atEnd && top >= 0 && top < window.innerHeight / 2)
            },
            null,
            { timeout: WAIT_MS }
          )
          const top = await mobile.page.evaluate(() =>
            Math.round(document.querySelector("#workflow-source")!.getBoundingClientRect().top)
          )
          await mobile.page.evaluate(() => window.scrollTo(0, 0))
          return `source folio top ${top}px after the jump · ${await textOf(mobile.page, ".source-folio .status-pill")}`
        })

        await step(
          '390: Tax Return\'s code peek head reads "taxReturn(flow) · plain TS" whole, clear of "Code & values ↓"; a longer name drops the hook rather than clip it; every strip its figures alone',
          async () => {
            const heads: Array<string> = []
            for (const wf of ["tax-return", "spend-approval", "dunning-recovery"] as const) {
              const other = await open(phone, server, `?wf=${wf}`, problems)
              try {
                await live(other.page)
                const head = await other.page.evaluate(() => {
                  const file = document.querySelector(".code-peek-head .peek-file")!
                  const hook = file.querySelector(".peek-no-await")!
                  const more = document.querySelector(".code-peek-head .peek-more")!.getBoundingClientRect()
                  const shown = hook.getClientRects().length > 0
                  return {
                    text: (file as HTMLElement).innerText.trim(),
                    hook: shown,
                    clipped: file.scrollWidth > file.clientWidth + 0.5,
                    gap: Math.round((more.left - (shown ? hook : file).getBoundingClientRect().right) * 10) / 10,
                    stripActions: [...document.querySelectorAll(".strip .strip-actions")].some(
                      (row) => row.getClientRects().length > 0
                    ),
                    hasFolio: document.querySelector(".app")!.getAttribute("data-has-folio"),
                  }
                })
                const want = wf === "tax-return" ? /^taxReturn\(flow\) · plain TS$/ : /^\w+\(flow\)( · plain TS)?$/
                if (
                  !want.test(head.text) ||
                  head.hook !== head.text.endsWith("· plain TS") ||
                  head.clipped ||
                  head.gap < 8 ||
                  head.stripActions ||
                  head.hasFolio !== "true"
                )
                  throw new Error(`${wf}: ${JSON.stringify(head)}`)
                heads.push(`"${head.text}" whole, ${head.gap}px clear`)
              } finally {
                await other.page.close()
              }
            }
            return heads.join(" · ")
          }
        )

        await mobile.page.locator(".fork-bridge").click()
        await waitCount(mobile.page, ".scenario", 2)
        await mobile.page.locator(".diverge-btn").click()
        await waitGone(mobile.page, ".diverge-btn")
        await live(mobile.page)
        await step("mobile: the A/B toggle shows one scenario at a time", async () => {
          const shownA = await mobile.page.locator(".scenario-a").isVisible()
          const shownB = await mobile.page.locator(".scenario-b").isVisible()
          await mobile.page.locator('.scenario-seg [data-scenario="b"]').click()
          await waitAttached(mobile.page, '.split-folio[data-scenario="b"]')
          const nowA = await mobile.page.locator(".scenario-a").isVisible()
          const nowB = await mobile.page.locator(".scenario-b").isVisible()
          if (!shownA || shownB || nowA || !nowB) throw new Error(JSON.stringify({ shownA, shownB, nowA, nowB }))
          await mobile.page.locator('.scenario-seg [data-scenario="a"]').click()
          await waitAttached(mobile.page, '.split-folio[data-scenario="a"]')
          return "A shown → B shown → A shown"
        })
        await step(
          "390 Compare: with Scenario B shown, the footer's Freeze B URL freezes Scenario B; the strip's own row stays hidden",
          async () => {
            await mobile.page.locator('.scenario-seg [data-scenario="b"]').click()
            await waitAttached(mobile.page, '.split-folio[data-scenario="b"]')
            const stripShown = await mobile.page.evaluate(() =>
              [...document.querySelectorAll(".strip .strip-actions")].some((row) => row.getClientRects().length > 0)
            )
            if (stripShown)
              throw new Error("the strip's Re-fork / Freeze / Restore row shows on a phone's Fork & Compare")
            const label = await textOf(mobile.page, ".mobile-split-footer .url-footer-seal .label-long")
            if (label !== "Freeze B URL") throw new Error(`label "${label}"`)
            await mobile.page.locator(".mobile-split-footer .url-footer-seal").click()
            await waitText(mobile.page, ".seal-magic", "Encrypted ForkScript snapshot")
            const from = await textOf(mobile.page, ".env-from dd")
            const captured = await textOf(mobile.page, ".seal-captured")
            await mobile.page.locator('.seal-popup button:text-is("Close")').click()
            await waitGone(mobile.page, ".seal-popup")
            if (!from.startsWith("Scenario B")) throw new Error(`froze "${from}"`)
            return `"${label}" → From "${from}" · ${captured} · strip row hidden`
          }
        )
        await step(
          "390 Compare after freezing B, B shown: the footer under Scenario B holds Re-fork, Freeze B URL with its size badge and Restore URL, whole on one row inside 390px",
          async () => {
            const actions = await mobile.page.evaluate(() => {
              const width = document.documentElement.clientWidth
              const footer = [...document.querySelectorAll(".mobile-split-footer")].find(
                (element) => element.getClientRects().length > 0
              )
              const scenario = document.querySelector(".scenario-b")!.getBoundingClientRect()
              const footerBox = footer?.getBoundingClientRect()
              const buttons = [...(footer?.querySelectorAll(".btn") ?? [])]
                .filter((button) => button.getClientRects().length > 0)
                .map((button) => {
                  const rect = button.getBoundingClientRect()
                  return {
                    text: (button as HTMLElement).innerText.replace(/\s+/g, " ").trim(),
                    kind: button.classList.contains("fork-btn")
                      ? "refork"
                      : button.classList.contains("url-footer-seal")
                        ? "freeze"
                        : "restore",
                    left: Math.round(rect.left * 10) / 10,
                    right: Math.round(rect.right * 10) / 10,
                    top: Math.round(rect.top),
                    height: Math.round(rect.height),
                    scrollWidth: button.scrollWidth,
                    clientWidth: button.clientWidth,
                    badge: button.querySelector(".size-badge") !== null,
                  }
                })
              return {
                width,
                hasFolio: document.querySelector(".app")?.getAttribute("data-has-folio") ?? null,
                footer:
                  footerBox === undefined
                    ? null
                    : { top: Math.round(footerBox.top), bottom: Math.round(footerBox.bottom) },
                scenarioBottom: Math.round(scenario.bottom),
                buttons,
              }
            })
            layouts["390-compare-frozen"] = actions
            writeFileSync(`${out}layout-metrics.json`, `${JSON.stringify(layouts, null, 2)}\n`)
            const bad = actions.buttons.filter(
              (button) =>
                button.left < 0 ||
                button.right > actions.width + 0.5 ||
                button.scrollWidth > button.clientWidth + 0.5 ||
                button.height < 40
            )
            const rows = new Set(actions.buttons.map((button) => button.top))
            const badged = actions.buttons.filter((button) => button.badge).map((button) => button.kind)
            if (
              actions.hasFolio !== "true" ||
              actions.footer === null ||
              actions.footer.top < actions.scenarioBottom ||
              actions.buttons.map((button) => button.kind).join("|") !== "refork|freeze|restore" ||
              badged.join("|") !== "freeze" ||
              bad.length > 0 ||
              rows.size !== 1
            ) {
              throw new Error(JSON.stringify(actions))
            }
            return (
              actions.buttons
                .map((button) => `"${button.text}" ${button.left}–${button.right}px ×${button.height}px`)
                .join(" · ") +
              ` · one row at ${[...rows][0]}px, ${actions.footer.top - actions.scenarioBottom}px under Scenario B · all inside ${actions.width}px`
            )
          }
        )
        await step(
          "390 Compare, back to A: the footer's Freeze A URL never wears Scenario B's snapshot size",
          async () => {
            await mobile.page.locator('.scenario-seg [data-scenario="a"]').click()
            await waitAttached(mobile.page, '.split-folio[data-scenario="a"]')
            const label = await textOf(mobile.page, ".mobile-split-footer .url-footer-seal .label-long")
            const badges = await mobile.page.locator(".mobile-split-footer .size-badge").count()
            if (label !== "Freeze A URL" || badges !== 0) throw new Error(`"${label}" with ${badges} badge(s)`)
            return `"${label}" · no size badge (the frozen snapshot is B's)`
          }
        )
        await shot(mobile.page, "07-mobile-390-split.png")
        await step("no horizontal overflow at 390 on the split", () => noOverflow(mobile.page))
        await step("390 Compare: the sheet's strip figures whole, none running into the next", () =>
          figuresWhole(mobile.page)
        )
        await step("390 split: scenario A's trail pills are whole, the active one on screen", () =>
          crumbsWhole(mobile.page, ".scenario-a")
        )
        await step(
          "390 split: the paused question and its choice cards above the fold; 40px+ touch targets",
          async () => {
            const fold = await mobile.page.evaluate(() => {
              const question = document.querySelector(".scenario-a .prompt-question")!.getBoundingClientRect()
              const choices = [...document.querySelectorAll(".scenario-a .choice")].map((choice) =>
                choice.getBoundingClientRect()
              )
              const spine = document.querySelector(".spine")!.getBoundingClientRect()
              // `.app` clips overflow, so scrollWidth can't see a column wider than the screen: measure the columns.
              const wide = [
                ...document.querySelectorAll(".diptych, .scenario-a, .scenario-a .prompt, .scenario-a .choice"),
              ]
                .filter((element) => element.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5)
                .map((element) => element.className)
              const targets = [
                ...document.querySelectorAll(
                  ".mode-seg button, .scenario-seg button, .strip-actions .btn, .mobile-split-footer .btn, .scenario-a .crumb, #demos-link"
                ),
              ]
                .filter((element) => element.getClientRects().length > 0)
                .map((element) => Math.round(element.getBoundingClientRect().height))
              return {
                height: window.innerHeight,
                question: Math.round(question.bottom),
                choices: choices.map((box) => Math.round(box.bottom)),
                spine: Math.round(spine.height),
                smallest: Math.min(...targets),
                wide,
              }
            })
            const lastChoice = fold.choices.at(-1) ?? Infinity
            if (fold.question > fold.height || lastChoice > fold.height || fold.smallest < 40 || fold.wide.length > 0) {
              throw new Error(JSON.stringify(fold))
            }
            return `question bottom ${fold.question}px · choice cards end at ${lastChoice}px of ${fold.height}px · spine ${fold.spine}px tall · smallest touch target ${fold.smallest}px · every column inside 390px`
          }
        )
        const auditPhone = await open(phone, server, "?wf=spend-approval&mode=audit", problems)
        await waitAttached(auditPhone.page, ".stamp")
        await step("no horizontal overflow at 390 on the audit", () => noOverflow(auditPhone.page))
        await step("390 Verify Rules: the sheet's strip figures whole, none running into the next", () =>
          figuresWhole(auditPhone.page)
        )
      } finally {
        await phone.close()
      }
    } finally {
      await browser.close().catch((error: unknown) => console.error("Closing the browser failed:", error))
    }
  } finally {
    await stopServer(server.process)
  }
  const errors = problems.filter((problem) => problem.kind !== "expected-404")
  const ok = errors.length === 0 && steps.every((entry) => entry.ok) && shots.length === 11
  const vmWorkers = workers.filter((url) => url.includes("flow.worker"))
  const transcript = [
    "ForkFlow · cold-start transcript",
    `base ${base} · Chromium headless · light · 1440×900 for the transcript`,
    `hydrated in ${hydrateMs} ms · VM worker: ${vmWorkers.length > 0 ? vmWorkers.map((url) => url.replace(server.origin, "")).join(", ") : "none"}`,
    "",
    ...steps.map(
      (entry) =>
        `${entry.ok ? "ok  " : "FAIL"} +${String(entry.at).padStart(6)} ms  (${String(entry.ms).padStart(5)} ms)  ${entry.name}\n      ${entry.detail}`
    ),
    "",
    `console errors / page errors: ${errors.length}`,
    ...problems.map((problem) => `  ${problem.kind} on ${problem.page}: ${problem.text}`),
    `screenshots: ${shots.join(", ")}`,
    `result: ${ok ? "PASS" : "FAIL"} · ${steps.filter((entry) => entry.ok).length}/${steps.length} steps`,
  ].join("\n")
  writeFileSync(`${out}cold-start-transcript.txt`, `${transcript}\n`)
  console.log(transcript)
  if (!ok) process.exitCode = 1
}

await main()
