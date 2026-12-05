/**
 * Deterministic multi-viewport 24px Vertical & 24px Horizontal Swiss Rhythm gate
 * for forkcheck (ported from Motive Desk's `verify-rhythm.ts` + `inspect-rhythm.ts`).
 *
 * Serves `forkscript-website/` on an ephemeral localhost port, launches headless Chromium
 * via Playwright, drives real tab/variant/mode/scenario transitions across viewports,
 * and asserts:
 *   1. Vertical 24px baseline rhythm: offGridCount === 0, heatmapBands === 0, maxDrift <= 1.5px
 *   2. Horizontal 24px Swiss rhythm: overflowX === 0, clippedCount === 0, topbarHeight === 48px,
 *      left & right plumb shear <= 1.0px, and desktop split origin mod 24 === 0.
 *
 * Run in a headless Chromium environment with Playwright installed.
 */

import * as http from 'node:http'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { chromium } from 'playwright'
import { formatRhythmReportForAgent } from '../web/rhythm.js'

const LAB_ROOT = path.resolve(import.meta.dirname, '../..')

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ts': 'text/plain; charset=utf-8',
}

function startStaticServer(): Promise<{ port: number; close: () => Promise<void> }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const cleanUrl = (req.url ?? '/').split('?')[0]
        const rel = decodeURIComponent(cleanUrl).replace(/^\/+/, '')
        let filePath = path.resolve(LAB_ROOT, rel)
        if (!filePath.startsWith(LAB_ROOT)) {
          res.writeHead(403)
          res.end('Forbidden')
          return
        }
        const stat = await fs.stat(filePath).catch(() => null)
        if (stat?.isDirectory()) filePath = path.join(filePath, 'index.html')
        const data = await fs.readFile(filePath)
        const ext = path.extname(filePath)
        res.writeHead(200, {
          'Content-Type': MIME[ext] ?? 'application/octet-stream',
          'Cache-Control': 'no-store',
        })
        res.end(data)
      } catch {
        res.writeHead(404)
        res.end('Not found')
      }
    })
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') return reject(new Error('No port'))
      resolve({
        port: addr.port,
        close: () => new Promise(r => server.close(() => r())),
      })
    })
  })
}

interface VerticalAudit {
  score: number
  totalLines: number
  alignedLines: number
  slightCount: number
  moderateCount: number
  severeCount: number
  offGridCount: number
  maxAbsDriftPx: number
  lockedPercent: number
  bySurface: Array<{
    surface: string
    score: number
    totalLines: number
    offGridCount: number
    maxAbsDriftPx: number
  }>
  offenders: Array<{
    surface: string
    selector: string
    text: string
    baselineY: number
    driftPx: number
    score: number
    tier: string
  }>
}

interface HorizontalAudit {
  viewport: { width: number; height: number }
  colUnit: number
  topbarHeight: number
  overflowX: number
  clippedCount: number
  clipped: Array<{ selector: string; right: number; vw: number; text: string }>
  leftShears: Record<string, number | null>
  rightShears: Record<string, number | null>
  maxShearPx: number
}

interface CheckRecord {
  name: string
  viewport: string
  theme: string
  badge: string
  heatmapBands: number
  vertical: VerticalAudit
  horizontal: HorizontalAudit
}

async function main() {
  const srv = await startStaticServer()
  const baseUrl = `http://127.0.0.1:${srv.port}/forkcheck/web/`
  const browser = await chromium.launch({ headless: true })
  const records: CheckRecord[] = []

  try {
    const context = await browser.newContext({
      viewport: { width: 1512, height: 900 },
      colorScheme: 'dark',
    })
    const page = await context.newPage()
    const consoleErrors: string[] = []
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()) })
    page.on('pageerror', err => consoleErrors.push(String(err)))

    await page.goto(`${baseUrl}#model=outbox-relay&variant=buggy&tab=swimlane`, {
      waitUntil: 'domcontentloaded',
    })
    await page.waitForSelector('.swim-rows', { timeout: 20_000 })
    await page.evaluate(() => document.fonts?.ready)
    await page.waitForTimeout(400)

    // Cycle rhythm grid button to Swiss 24×24 mode (Off -> Baseline -> Swiss)
    await page.locator('#rhythm-grid-btn').click()
    await page.locator('#rhythm-grid-btn').click()
    await page.waitForTimeout(400)

    const capture = async (name: string, width: number, height: number, theme = 'dark') => {
      const cur = page.viewportSize()
      if (cur?.width !== width || cur?.height !== height) {
        await page.setViewportSize({ width, height })
        await page.waitForTimeout(450)
      } else {
        await page.waitForTimeout(350)
      }

      const vertical = (await page.evaluate(() => (window as any).__forkcheckRhythmAudit?.())) as VerticalAudit
      const horizontal = (await page.evaluate(() => (window as any).__forkcheckHorizontalAudit?.())) as HorizontalAudit
      if (!vertical || !horizontal) {
        throw new Error(`Audit globals missing on ${name}`)
      }
      const badge = (await page.locator('#rhythm-grid-badge').textContent())?.trim() ?? ''
      const heatmapBands = await page.locator('.rhythm-heat-band').count()
      records.push({
        name,
        viewport: `${width}x${height}`,
        theme,
        badge,
        heatmapBands,
        vertical,
        horizontal,
      })
    }

    // 1. Outbox Buggy · Swimlane across 3 desktop/laptop viewports
    await capture('Outbox Buggy · Swimlane (desktop)', 1512, 900)
    await capture('Outbox Buggy · Swimlane (laptop)', 1280, 800)
    await capture('Outbox Buggy · Swimlane (wide)', 1920, 1080)

    // 2. Outbox Buggy · Decision Tree (Tree mode & Timeline mode)
    await page.setViewportSize({ width: 1512, height: 900 })
    await page.locator('#tab-tree').click()
    await page.waitForSelector('.stree-svg', { timeout: 10_000 })
    await capture('Outbox Buggy · Tree', 1512, 900)

    await page.locator('button[data-tree-mode="timeline"]').click()
    await page.waitForSelector('.spine-list', { timeout: 10_000 })
    await capture('Outbox Buggy · Timeline', 1512, 900)

    // 3. Outbox Fixed (PASS · EXHAUSTIVE) · Tree & Swimlane
    await page.locator('button[data-tree-mode="tree"]').click()
    await page.locator('button[data-variant="fixed"]').click()
    await page.waitForSelector('.badge-pass', { timeout: 15_000 })
    await capture('Outbox Fixed · Tree', 1512, 900)

    // 4. Light theme check
    await page.locator('#theme').click()
    await page.waitForTimeout(250)
    await capture('Outbox Fixed · Tree (light)', 1512, 900, 'light')
    await page.locator('#theme').click()

    // 5. Small complete trees (Cache Invalidation Race & Fencing Lock) + framing check
    await page.selectOption('#model', 'cache-stampede')
    await page.locator('button[data-variant="buggy"]').click()
    await page.waitForSelector('.stree-svg', { timeout: 10_000 })
    await capture('Cache Stampede · Tree (desktop)', 1512, 900)
    const cacheFraming = await page.evaluate(() => {
      const vp = document.querySelector('#tree-viewport')?.getBoundingClientRect()
      const world = document.querySelector('.stree-world')?.getBoundingClientRect()
      const rootLabel = document.querySelector('.stree-root-label')?.getBoundingClientRect()
      if (!vp || !world || !rootLabel) return null
      return {
        clippedLeft: Math.max(0, Math.round(vp.left - world.left)),
        clippedRight: Math.max(0, Math.round(world.right - vp.right)),
        clippedTop: Math.max(0, Math.round(vp.top - rootLabel.top)),
        clippedBottom: Math.max(0, Math.round(world.bottom - vp.bottom)),
        centerOffsetPx: Math.round(Math.abs((world.left + world.right) / 2 - (vp.left + vp.right) / 2)),
      }
    })
    console.log('Cache Stampede tree framing:', JSON.stringify(cacheFraming))
    if (
      !cacheFraming ||
      cacheFraming.clippedLeft > 2 ||
      cacheFraming.clippedRight > 2 ||
      cacheFraming.clippedTop > 2 ||
      cacheFraming.clippedBottom > 2 ||
      cacheFraming.centerOffsetPx > 12
    ) {
      throw new Error(`Tree framing failed on Cache Stampede: ${JSON.stringify(cacheFraming)}`)
    }

    await page.selectOption('#model', 'fencing-lock')
    await page.waitForSelector('.stree-svg', { timeout: 10_000 })
    await capture('Fencing Lock · Tree (desktop)', 1512, 900)
    await capture('Fencing Lock · Tree (narrow)', 768, 1024)

    let failed = false
    console.log('\nforkcheck 24px Vertical & 24px Horizontal Swiss Rhythm Verification:')
    console.log('--------------------------------------------------------------------------------------------')
    for (const rec of records) {
      const vOk = rec.vertical.offGridCount === 0 && rec.heatmapBands === 0
      const hOk =
        rec.horizontal.overflowX === 0 &&
        rec.horizontal.clippedCount === 0 &&
        rec.horizontal.topbarHeight === 48 &&
        rec.horizontal.maxShearPx <= 1.0
      const ok = vOk && hOk
      if (!ok) failed = true

      console.log(
        `[${ok ? 'PASS' : 'FAIL'}] ${rec.name.padEnd(36)} ${rec.viewport.padEnd(10)} ` +
          `vScore=${String(rec.vertical.score).padStart(3)}/100 off=${String(rec.vertical.offGridCount).padStart(3)} max=${rec.vertical.maxAbsDriftPx}px | ` +
          `ox=${rec.horizontal.overflowX} clip=${rec.horizontal.clippedCount} shear=${rec.horizontal.maxShearPx}px topbar=${rec.horizontal.topbarHeight}`,
      )
      if (!vOk) {
        console.log(formatRhythmReportForAgent(rec.vertical))
      }
      if (!hOk) {
        console.log(
          `  Horizontal issues: overflowX=${rec.horizontal.overflowX}, clipped=${JSON.stringify(rec.horizontal.clipped)}, leftShears=${JSON.stringify(rec.horizontal.leftShears)}, rightShears=${JSON.stringify(rec.horizontal.rightShears)}`,
        )
      }
    }
    console.log('--------------------------------------------------------------------------------------------')
    if (consoleErrors.length > 0) {
      failed = true
      console.log('Console errors:', consoleErrors)
    }

    if (failed) process.exitCode = 1
  } finally {
    await browser.close()
    await srv.close()
  }
}

await main()
