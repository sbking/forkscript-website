// @vitest-environment happy-dom
/**
 * Each page renders on the server and hydrates in a fresh document, under what `entry.server.ts` and `entry.client.ts`
 * provide: a Router, and the real VM (warmed with the calls the page makes, so the render needn't wait on real time).
 * The server's HTML already holds the VM's answer: the paused decision, its ledger and its source line, or the
 * prover's stamps.
 */
import { Router } from "@effect/ui"
import { HtmlServer } from "@effect/ui/html"
import { ssr } from "@effect/ui/html/testing"
import { assert, it } from "@effect/vitest"
import { Effect, Option, Result, Schema } from "effect"
import { Base64Url } from "effect/encoding"

import { askLine } from "#components/WorkflowSource"
import { askInfo, primaryOf, secondaryOf } from "#domain/Catalog"
import type { WorkflowId } from "#domain/Flow"
import { SealToken } from "#domain/SealToken"

import { App, restoreFailed } from "../src/App.ts"
import { AppRoute } from "../src/routes.ts"
import { FlowVm } from "../src/services/FlowVm.ts"
import { appAt } from "./fixtures.ts"

const render = ssr(App, Router.props(AppRoute), { budget: "20 seconds" })

/** The page's query, and the session hydration's `init` opens. */
const warmPage = (workflowId: WorkflowId, audit: boolean, token: Option.Option<SealToken> = Option.none()) =>
  Effect.gen(function* () {
    const vm = yield* FlowVm
    yield* vm.initial(workflowId, audit, token)
    const { root, sessionId } = yield* vm.openSession(workflowId, token)
    // Audit Policy audits the live session's root once hydration opens it.
    if (audit) yield* vm.audit(sessionId, root.id)
  })

const textOf = (container: Element, selector: string) => container.querySelector(selector)?.textContent ?? null

/** Words a visitor shouldn't meet on the first screen: the wire format's and the stack's own names. */
const jargon = ["FRKSEAL1", "Effect v4", "@effect/ui", "SSR", "Web Worker", "k.abort()", "CoW", "effscript", "wf.ask"]

/** The first pause of a workflow, as the warmed VM answers it. */
const firstFrame = (workflowId: WorkflowId) =>
  Effect.gen(function* () {
    const vm = yield* FlowVm
    const { root } = yield* vm.initial(workflowId, false, Option.none())
    if (root.view._tag !== "Paused") return yield* Effect.die(new Error(`${workflowId} didn't pause`))
    return root.view.frame
  })

it.layer(appAt("/", warmPage("tax-return", false)), { buildPerTest: true, timeout: 180_000 })("App SSR", (it) => {
  it.effect("renders the first paused flow.ask on the server, and hydrates without asking the VM again", () =>
    Effect.gen(function* () {
      const result = yield* render
      const { container, html } = result
      const line = askLine("tax-return", "filing-status")
      const frame = yield* firstFrame("tax-return")
      assert.strictEqual(textOf(container, ".prompt-question"), "How will the household file?")
      assert.strictEqual(container.querySelectorAll("[data-choice]").length, 2)
      assert.strictEqual(textOf(container, ".prompt-eyebrow"), `Step 1 · Paused at line ${line}`)
      assert.strictEqual(textOf(container, ".source-folio .status-pill"), `PAUSED · LINE ${line}`)
      assert.isNull(container.querySelector(".metric-line"))
      assert.strictEqual(textOf(container, ".metric-intake"), "Ran 1× · never replayed")
      assert.strictEqual(textOf(container, ".metric-primary dt"), "Baseline Tax Est.")
      assert.strictEqual(textOf(container, ".metric-primary-value"), primaryOf("tax-return", frame.metrics))
      assert.strictEqual(textOf(container, ".metric-secondary-value"), secondaryOf("tax-return", frame.metrics))
      assert.isAbove(container.querySelectorAll(".ledger-table tbody tr").length, 0)
      assert.strictEqual(textOf(container, ".source-file"), "taxReturn(flow)")
      assert.include(html, "Branch, verify, and freeze TypeScript on ForkScript")
      // The way back to every demo is a real link before any script runs.
      assert.match(html, /<a[^>]*href="\/"[^>]*id="demos-link"|<a[^>]*id="demos-link"[^>]*href="\/"/)
      assert.strictEqual(textOf(container, "#demos-link"), "All 10 Demos10 Demos")
      assert.isNotNull(container.querySelector("#demos-link svg.demos-grid[aria-hidden=true]"))
      // ForkFlow owns the top-left corner; All 10 Demos follows the three workflow tabs as one group; the modes come last.
      const masthead = [...(container.querySelector(".masthead")?.children ?? [])].map((child) => child.className)
      assert.strictEqual(masthead.length, 4)
      assert.match(masthead[0] ?? "", /\bbrand\b/)
      assert.match(masthead[1] ?? "", /\bworkflow-tabs\b/)
      assert.match(masthead[2] ?? "", /\bmasthead-right\b/)
      assert.match(masthead[3] ?? "", /\bmode-seg\b/)
      // The right-hand group holds the global ? Explain toggle, the phone-only Freeze pill, and All 10 Demos.
      const mastheadRight = [...(container.querySelector(".masthead-right")?.children ?? [])].map(
        (child) => child.className
      )
      assert.strictEqual(mastheadRight.length, 3)
      assert.match(mastheadRight[0] ?? "", /\bexplain-toggle\b/)
      assert.match(mastheadRight[1] ?? "", /\bmasthead-freeze\b/)
      assert.match(mastheadRight[2] ?? "", /\bdemos-link\b/)
      assert.strictEqual(container.querySelector(".explain-toggle")?.getAttribute("aria-pressed"), "false")
      assert.strictEqual(container.querySelectorAll(".explain-callout").length, 0)
      assert.strictEqual(container.querySelectorAll(".explain-popup").length, 0)
      // The strip holds Freeze to URL and the quieter Restore URL; a phone's Run shows the same pair in the folio's footer
      // under the Audit Ledger instead (`styles.css`, keyed on `data-has-folio`), so the server already marks the folio.
      assert.strictEqual(textOf(container, ".strip .strip-actions .seal-btn .label-long"), "Freeze to URL")
      assert.strictEqual(textOf(container, ".strip .strip-actions .wake-btn"), "Restore URL")
      assert.strictEqual(container.querySelectorAll(".seal-btn").length, 1)
      assert.strictEqual(container.querySelectorAll(".wake-btn").length, 1)
      assert.strictEqual(container.querySelector(".app")?.getAttribute("data-has-folio"), "true")
      const footer = container.querySelector(".decision-folio > .mobile-url-footer")
      assert.strictEqual(footer?.previousElementSibling?.classList.contains("ledger"), true)
      assert.strictEqual(textOf(container, ".mobile-url-footer .url-footer-seal .label-long"), "Freeze to URL")
      assert.strictEqual(textOf(container, ".mobile-url-footer .url-footer-wake"), "Restore URL")
      assert.strictEqual(textOf(container, ".code-peek-head .peek-no-await"), "· plain TS")
      // The run's fork is one whispered line under the choices, worded for Step 1's two paths, never in the strip.
      assert.strictEqual(container.querySelectorAll(".fork-btn").length, 1)
      assert.strictEqual(container.querySelector(".prompt .fork-bridge")?.getAttribute("data-step"), "1")
      assert.strictEqual(textOf(container, ".fork-bridge .label-long"), "Or fork and compare both paths")
      assert.strictEqual(
        container.querySelector(".fork-bridge")?.getAttribute("aria-label"),
        "Or fork and compare both paths"
      )
      assert.isNull(container.querySelector(".strip .fork-btn"))
      // One framed folio sheet: the strip is its top band, the run folio below it.
      const sheet = [...(container.querySelector(".workspace-sheet")?.children ?? [])].map((child) => child.className)
      assert.match(sheet[0] ?? "", /\bstrip\b/)
      assert.match(sheet.at(-1) ?? "", /\bworkspace-panel\b/)
      assert.isNotNull(container.querySelector(".workspace-sheet .workspace-panel .run-folio"))
      assert.strictEqual(textOf(container, ".mode-seg button[data-mode=split]"), "Fork & Compare")
      // The step's status reads as calm status, its live dot decorative.
      assert.isNotNull(container.querySelector(".prompt-eyebrow .status-dot[aria-hidden=true]"))
      // Each card names the value flow.ask returns for it, and its action in the workflow's own words.
      for (const [choice, action] of [
        ["joint", "File Joint →"],
        ["separate", "File Separate →"],
      ] as const) {
        const card = container.querySelector(`[data-choice=${choice}]`)
        assert.strictEqual(card?.querySelector(".choice-token")?.textContent, `"${choice}"`)
        assert.strictEqual(card?.querySelector(".choice-cue")?.textContent, action)
      }
      // No trail on the untouched first pause: the workflow's context instead, and the runtime proof in plain words.
      assert.isNull(container.querySelector(".crumbs"))
      assert.strictEqual(
        textOf(container, ".folio-head .folio-kicker .lede-long"),
        "Household federal return · $218,000 W-2 and 1099 income"
      )
      assert.strictEqual(
        textOf(container, ".folio-head .folio-kicker .lede-short"),
        "Household federal return · $218,000 W-2 & 1099"
      )
      // The runtime's proof is named as a step, apart from the money beside it.
      assert.strictEqual(textOf(container, ".metric-intake-cell dt"), "Intake Step")
      // The step's row is its status alone; the prompt (its choices and the fork under them) runs straight into the ledger.
      const folio = [...(container.querySelector(".decision-folio")?.children ?? [])].map((child) => child.className)
      assert.strictEqual(
        folio.findIndex((name) => /\bprompt\b/.test(name)) + 1,
        folio.findIndex((name) => /\bledger\b/.test(name))
      )
      assert.strictEqual(container.querySelector(".prompt-head")?.children.length, 2)
      assert.isNotNull(container.querySelector(".prompt-head .explain-btn[data-explain=decision-prompt]"))
      assert.isNull(container.querySelector(".run-utils"))
      assert.strictEqual(
        textOf(container, ".workspace-cue"),
        `Pick a choice to resume line ${line} · Fork & Compare to branch from here · Verify Rules to prove every path`
      )
      assert.strictEqual(textOf(container, ".locals .section-title"), `Values at line ${line}`)
      assert.isNull(container.querySelector(".notice"))
      // Credits read as credits: the child tax credit posts as a positive "Credit", never a "Deduction".
      const credit = [...container.querySelectorAll(".ledger-table tbody tr")].find(
        (row) => row.querySelector(".col-entry")?.textContent === "Child tax credit · 2 children"
      )
      assert.strictEqual(credit?.querySelector(".col-kind")?.textContent, "Credit")
      assert.include(credit?.querySelector(".col-amount")?.className ?? "", "pos")
      assert.match(credit?.querySelector(".col-amount")?.textContent ?? "", /^\+\$[\d,]+$/)
      // Gross income is the starting figure, not a gain: unsigned, in plain ink.
      const income = [...container.querySelectorAll(".ledger-table tbody tr")].filter(
        (row) => row.querySelector(".col-kind")?.textContent === "Income"
      )
      assert.isAbove(income.length, 0)
      for (const row of income) {
        assert.match(row.querySelector(".col-amount")?.textContent ?? "", /^\$[\d,]+$/)
        assert.include(row.querySelector(".col-amount")?.className ?? "", "income")
      }
      // The first screen speaks plainly: none of the protocol's or the stack's names, anywhere in the page's text.
      const text = container.textContent ?? ""
      for (const term of jargon) assert.notInclude(text, term, `visible text mentions ${term}`)
      assert.notInclude(html, "FRKSEAL1")
      assert.strictEqual(
        container.querySelector("[role=tab][aria-selected=true]")?.getAttribute("data-workflow"),
        "tax-return"
      )
      assert.strictEqual(container.querySelector(".mode-seg [aria-pressed=true]")?.getAttribute("data-mode"), "run")
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")
      // The client adopted the server's InitialWorkflowState instead of fetching it.
      assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
      assert.strictEqual(result.head.title, "Tax Return · Run · ForkFlow")
      assert.strictEqual(result.head.html.lang, "en")
    })
  )
})

it.layer(appAt("/?wf=spend-approval&mode=audit", warmPage("spend-approval", true)), {
  buildPerTest: true,
  timeout: 180_000,
})("App SSR, Spend Approval's Verify Rules", (it) => {
  it.effect("renders the prover's stamps, bounds and every reachable path on the server", () =>
    Effect.gen(function* () {
      const result = yield* render
      const { container } = result
      const stamps = [...container.querySelectorAll(".stamp-mark")].map((stamp) => stamp.textContent)
      assert.isAbove(stamps.length, 2)
      for (const stamp of stamps) assert.strictEqual(stamp, "PROVED · 0 VIOLATIONS")
      assert.strictEqual(textOf(container, ".paths-count"), "30 of 30")
      assert.strictEqual(container.querySelectorAll(".paths-table tbody tr").length, 30)
      assert.strictEqual(container.querySelectorAll(".inspect-btn").length, 30)
      assert.isNotNull(container.querySelector(".compare-btn"))
      assert.strictEqual(result.head.title, "Spend Approval · Verify Rules · ForkFlow")
      assert.strictEqual(textOf(container, ".search-metrics dl > div:nth-child(4) dt"), "Branches released")
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")
      assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
    })
  )
})

// The server's own HTML, as `GET /?mode=split` serves it: the session opens only once the page hydrates. On the real
// clock, since the server render waits out its budget with a real sleep.
it.live(
  "a cold Fork & Compare opens both branches without calling them finished before either has a single choice",
  () =>
    Effect.gen(function* () {
      const { failures, html, model } = yield* HtmlServer.renderToHtml(App, Router.props(AppRoute), {
        budget: "5 seconds",
      })
      assert.deepStrictEqual(failures, [])
      assert.strictEqual(model?.mode, "split")
      assert.isNull(model?.split)
      // Still opening: a plain pending heading (the workflow's intake, or both branches), never the VM's name.
      assert.match(html, /<h2>(Preparing workflow…|Opening both branches…)<\/h2>/)
      assert.include(
        html,
        "Step either branch · Freeze a paused branch to a URL · Rewind to the fork to try another path"
      )
      assert.notInclude(html, "Both branches finished")
      assert.notInclude(html, "in the VM")
    }).pipe(Effect.provide(appAt("/?mode=split", warmPage("tax-return", false)))),
  { timeout: 180_000 }
)

// ---------------------------------------------------------------------------------------------------------------
// ?save= previews: the server wakes the token and renders its frame; a token that doesn't decode is ignored
// ---------------------------------------------------------------------------------------------------------------

/** A Spend Approval sealed after its full scope: paused at the manager's review, with the hold already posted. */
const sealedReview = Effect.gen(function* () {
  const vm = yield* FlowVm
  const { root, sessionId } = yield* vm.openSession("spend-approval", Option.none())
  const full = yield* vm.step(sessionId, root.id, "full")
  const token = yield* vm.seal(sessionId, full.id)
  yield* vm.closeSession(sessionId)
  return { token, node: full }
}).pipe(Effect.provide(FlowVm.layerInline))

it.effect(
  "previews a ?save= link on the server at the sealed frame, within the render budget",
  () =>
    Effect.gen(function* () {
      const { node, token } = yield* sealedReview
      assert.strictEqual(node.view._tag, "Paused")
      const frame = node.view._tag === "Paused" ? node.view.frame : undefined
      const url = `/?wf=spend-approval&save=${token}`
      // The whole link stays under the server's 64 KiB header limit.
      assert.isBelow(url.length, 64 * 1024)
      const result = yield* render.pipe(
        Effect.provide(appAt(url, warmPage("spend-approval", false, Option.some(token))))
      )
      const { container } = result
      assert.strictEqual(textOf(container, ".prompt-question"), askInfo(frame!.askId).question)
      assert.strictEqual(textOf(container, ".crumb-label"), `Restored · Step ${frame!.step}`)
      assert.strictEqual(
        textOf(container, ".source-folio .status-pill"),
        `PAUSED · LINE ${askLine("spend-approval", frame!.askId)}`
      )
      assert.strictEqual(container.querySelectorAll(".ledger-table tbody tr").length, frame!.ledger.length)
      assert.strictEqual(textOf(container, ".metric-intake"), "Ran 1× · never replayed")
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")
      assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
    }).pipe(Effect.scoped),
  { timeout: 180_000 }
)

it.layer(appAt("/?save=garbage", warmPage("tax-return", false)), { buildPerTest: true, timeout: 180_000 })(
  "App SSR, a ?save= that isn't a token",
  (it) => {
    it.effect("says it couldn't restore the link, and renders the workflow's first pause fresh underneath", () =>
      Effect.gen(function* () {
        const result = yield* render
        const alert = result.container.querySelector(".notice.tone-error")
        assert.strictEqual(alert?.getAttribute("role"), "alert")
        assert.strictEqual(alert?.textContent, restoreFailed)
        assert.strictEqual(textOf(result.container, ".prompt-question"), "How will the household file?")
        assert.isNull(result.container.querySelector(".crumb"), "a fresh first pause has no trail yet")
        assert.deepStrictEqual(result.misses, [])
      })
    )
  }
)

/** A Tax Return save link whose envelope fails the VM's MAC: well-formed, so the page tries it, and refused. */
const refusedSave = Effect.gen(function* () {
  const vm = yield* FlowVm
  const { root, sessionId } = yield* vm.openSession("tax-return", Option.none())
  const token = yield* vm.seal(sessionId, root.id)
  yield* vm.closeSession(sessionId)
  const bytes = Result.getOrThrow(Base64Url.decode(token))
  bytes[bytes.length - 3] = bytes[bytes.length - 3]! ^ 0x5a
  const tampered = Schema.decodeSync(SealToken)(Base64Url.encode(bytes))
  const refused = yield* Effect.flip(vm.wake(tampered, Option.some("tax-return")))
  assert.strictEqual(refused._tag, "InvalidSaveTokenError")
  return tampered
}).pipe(Effect.provide(FlowVm.layerInline))

it.effect(
  "a refused ?save= keeps Restore URL in the strip, and its panel offers Start fresh without the save",
  () =>
    Effect.gen(function* () {
      const token = yield* refusedSave
      // The warmed VM refuses it too: every call for this token fails, as the real VM's MAC check does.
      const warm = warmPage("tax-return", false, Option.some(token)).pipe(Effect.ignore)
      const result = yield* render.pipe(Effect.provide(appAt(`/?wf=tax-return&save=${token}`, warm)))
      const { container } = result
      assert.strictEqual(container.querySelector(".app")?.getAttribute("data-mode"), "run")
      assert.isNull(container.querySelector(".run-folio"))
      // No folio, so no footer: a phone keeps the strip's own Freeze / Restore row on this panel.
      assert.strictEqual(container.querySelector(".app")?.getAttribute("data-has-folio"), "false")
      assert.isNull(container.querySelector(".mobile-url-footer"))
      // The strip's own pair is the only Restore URL on the page, at every width, so the visitor can still load a link.
      assert.strictEqual(textOf(container, ".strip .strip-actions .wake-btn"), "Restore URL")
      assert.isNull(container.querySelector(".strip .strip-actions .wake-btn")?.getAttribute("disabled") ?? null)
      assert.strictEqual(container.querySelectorAll(".wake-btn").length, 1)
      // The failure panel's way out opens the same workflow fresh, without the ?save= that failed; it never says reload.
      const fresh = container.querySelector(".audit-pending .start-fresh")
      assert.strictEqual(fresh?.textContent, "Start fresh")
      assert.strictEqual(fresh?.getAttribute("href"), "/")
      assert.notInclude(fresh?.getAttribute("href") ?? "save=", "save=")
      assert.notMatch(container.querySelector(".audit-pending")?.textContent ?? "", /reload/i)
    }).pipe(Effect.scoped),
  { timeout: 180_000 }
)

it.effect(
  "Verify Rules with no audit to show says it couldn't verify the rules, never that it is preparing",
  () =>
    Effect.gen(function* () {
      // Nothing warmed: the query and the session both fail, as when the VM can't run the workflow at all.
      const result = yield* render.pipe(Effect.provide(appAt("/?wf=spend-approval&mode=audit", Effect.void)))
      const { container, html } = result
      const panel = container.querySelector(".audit-failed")
      assert.strictEqual(panel?.getAttribute("role"), "alert")
      assert.strictEqual(textOf(container, ".audit-failed h2"), "Couldn't verify policy rules")
      assert.isAbove((textOf(container, ".audit-failed-reason") ?? "").length, 0)
      const fresh = container.querySelector(".audit-failed .start-fresh")
      assert.strictEqual(fresh?.textContent, "Start fresh")
      assert.strictEqual(fresh?.getAttribute("href"), "/?wf=spend-approval&mode=audit")
      assert.notMatch(textOf(container, ".audit-failed") ?? "", /reload/i)
      assert.notInclude(html, "Preparing the exhaustive audit")
      assert.notInclude(html, "Every reachable path verified")
      assert.isNull(container.querySelector(".workspace-cue"))
    }).pipe(Effect.scoped),
  { timeout: 180_000 }
)

it.effect(
  "a refused ?save= in Verify Rules renders its failure panel and Start fresh on the server, never a pending audit",
  () =>
    Effect.gen(function* () {
      const token = yield* refusedSave
      // The server's query is refused; the session's own open is still pending when the page renders.
      const warm = warmPage("tax-return", true, Option.some(token)).pipe(Effect.ignore)
      const result = yield* render.pipe(Effect.provide(appAt(`/?wf=tax-return&mode=audit&save=${token}`, warm)))
      const { container, html } = result
      assert.strictEqual(container.querySelector(".audit-failed")?.getAttribute("role"), "alert")
      assert.strictEqual(textOf(container, ".audit-failed h2"), "Couldn't verify policy rules")
      assert.isAbove((textOf(container, ".audit-failed-reason") ?? "").length, 0)
      const fresh = container.querySelector(".audit-failed .start-fresh")
      assert.strictEqual(fresh?.textContent, "Start fresh")
      assert.strictEqual(fresh?.getAttribute("href"), "/?mode=audit")
      assert.notInclude(html, "Preparing policy verification")
      assert.notMatch(textOf(container, ".audit-failed") ?? "", /reload/i)
      // The strip keeps its Restore URL, so the visitor can still load a working link.
      assert.strictEqual(textOf(container, ".strip .strip-actions .wake-btn"), "Restore URL")
      assert.strictEqual(container.querySelector(".app")?.getAttribute("data-has-folio"), "false")
    }).pipe(Effect.scoped),
  { timeout: 180_000 }
)

it.layer(appAt("/nowhere", Effect.void), { buildPerTest: true, timeout: 180_000 })(
  "App SSR, a page that isn't in the ledger",
  (it) => {
    it.effect("renders the not-found page with its own title, and opens nothing in the VM", () =>
      Effect.gen(function* () {
        const result = yield* render
        assert.strictEqual(result.head.title, "Not found · ForkFlow")
        assert.strictEqual(textOf(result.container, "h1"), "This workflow page doesn't exist")
        assert.isNull(result.container.querySelector(".strip"))
        assert.isNull(result.container.querySelector("[role=tab][aria-selected=true]"))
        assert.deepStrictEqual(result.misses, [])
        assert.notInclude(JSON.stringify(result.commands), "OpenSession")
      })
    )
  }
)

it.effect(
  "previews ?save= in Verify Rules on the server, audited from the restored pause",
  () =>
    Effect.gen(function* () {
      const { node, token } = yield* sealedReview
      const url = `/?wf=spend-approval&mode=audit&save=${token}`
      const full = yield* Effect.gen(function* () {
        const vm = yield* FlowVm
        return (yield* vm.initial("spend-approval", true, Option.none())).audit!
      }).pipe(Effect.provide(FlowVm.layerInline))
      const woken = yield* Effect.gen(function* () {
        const vm = yield* FlowVm
        return (yield* vm.initial("spend-approval", true, Option.some(token))).audit!
      }).pipe(Effect.provide(FlowVm.layerInline))
      const result = yield* render.pipe(
        Effect.provide(appAt(url, warmPage("spend-approval", true, Option.some(token))))
      )
      const { container } = result
      const step = node.view._tag === "Paused" ? node.view.frame.step : 0
      // Fewer paths than from the workflow's start, every one of them starting at the woken manager review.
      assert.isBelow(woken.paths.length, full.paths.length)
      assert.isTrue(woken.paths.every((path) => path.choices[0]?.askId === "manager-review"))
      assert.strictEqual(textOf(container, ".paths-count"), `${woken.paths.length} of ${woken.paths.length}`)
      assert.strictEqual(container.querySelectorAll(".paths-table tbody tr").length, woken.paths.length)
      assert.match(
        textOf(container, ".audit-lede") ?? "",
        new RegExp(`^Audited from the restored pause at Step ${step}: `)
      )
      assert.strictEqual(textOf(container, ".metric-paths"), `${woken.paths.length} / ${woken.paths.length}`)
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")
      assert.isFalse(result.log.some((entry) => entry._tag === "FetchStarted"))
    }).pipe(Effect.scoped),
  { timeout: 180_000 }
)
