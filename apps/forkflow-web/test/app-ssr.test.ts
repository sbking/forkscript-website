import { Router } from "@effect/ui"
import { ssr } from "@effect/ui/html/testing"
import { assert, it as test } from "@effect/vitest"
import { Effect, Option, Result, Schema, Predicate } from "effect"
import { Base64Url } from "effect/encoding"

import { restoreFailed } from "#components/desk"
import { askLine } from "#components/workflow-source"
import { askInfo, primaryOf, secondaryOf } from "#domain/catalog"
import type { WorkflowId } from "#domain/flow"
import { SealTokenSchema } from "#domain/seal-token"
import type { SealToken } from "#domain/seal-token"

import { App } from "../src/app.ts"
import { AppRoute } from "../src/routes.ts"
import { FlowVm } from "../src/services/flow-vm.ts"
import { required, appAt, frameOf } from "./fixtures.ts"

const render = ssr(App, Router.props(AppRoute), { budget: "20 seconds" })

const warmPage = (workflowId: WorkflowId, audit: boolean, token: Option.Option<SealToken> = Option.none()) =>
  Effect.gen(function* runWarmPage() {
    const vm = yield* FlowVm
    yield* vm.initial(workflowId, audit, token)
    const { root, sessionId } = yield* vm.openSession(workflowId, token)

    if (audit) {
      yield* vm.audit(sessionId, root.id)
    }
  })

const textOf = (container: Element, selector: string) => container.querySelector(selector)?.textContent ?? null

const jargon = ["FRKSEAL1", "Effect v4", "@effect/ui", "SSR", "Web Worker", "k.abort()", "CoW", "effscript", "wf.ask"]

const expectMasthead = (container: Element) => {
  const masthead = required(container.querySelector(".masthead"))
  assert.deepStrictEqual(
    [...masthead.children].map((child) => child.classList.item(0)),
    ["brand", "workflow-tabs", "seg", "masthead-right"]
  )
  assert.strictEqual(textOf(masthead, ".brand-sub"), "Resumable TypeScript workflows")
  assert.isNotNull(masthead.querySelector('[role=tab][aria-selected=true][data-workflow="tax-return"]'))
  assert.isNotNull(masthead.querySelector('.mode-seg [aria-pressed=true][data-mode="run"]'))
  assert.strictEqual(textOf(masthead, ".mode-seg button[data-mode=split]"), "Fork & Compare")
  assert.strictEqual(textOf(masthead, "#sound-toggle"), "Sound")
  assert.strictEqual(textOf(masthead, "#guide-toggle"), "Guide")
  assert.strictEqual(container.querySelectorAll(".guide-toggle").length, 1)
  assert.isNull(container.querySelector(".explain-btn, .explain-popup, .guide-popup"))
  assert.strictEqual(textOf(masthead, '#demos-link[href="/"]'), "All 10 Demos10 Demos")
  assert.isNotNull(masthead.querySelector("#demos-link svg.demos-grid[aria-hidden=true]"))
}

const expectChoices = (container: Element) => {
  assert.strictEqual(textOf(container, ".premise .kicker"), "Household federal return · $218,000 W-2 and 1099 income")
  assert.strictEqual(textOf(container, ".gate-mark"), "Approval Gate")
  assert.strictEqual(container.querySelectorAll("[data-choice]").length, 2)

  for (const [choice, action] of [
    ["joint", "File Joint →"],
    ["separate", "File Separate →"],
  ] as const) {
    const card = required(container.querySelector(`[data-choice=${choice}]`))
    assert.strictEqual(textOf(card, ".return-value"), `"${choice}"`)
    assert.strictEqual(textOf(card, ".choice-bottom .action-pill"), action)
    assert.isNotNull(card.querySelector(".choice-bottom .impact"))
  }

  assert.isNull(container.querySelector(".trail"))
  assert.strictEqual(textOf(container, ".prompt .fork-bridge"), "Fork & compare both paths")
  assert.isNull(container.querySelector(".strip .fork-bridge"))
  assert.isNotNull(container.querySelector(".decision-folio > .prompt + .ledger"))
}

const expectLedger = (container: Element) => {
  const credit = required(container.querySelector('.ledger-table tr[data-kind="credit"]'))
  assert.strictEqual(textOf(credit, ".entry-name"), "Child tax credit · 2 children")
  assert.strictEqual(textOf(credit, ".entry-kind"), "Credit")
  assert.match(textOf(credit, ".amount.tone-good") ?? "", /^\+\$[\d,]+$/u)

  const income = container.querySelectorAll('.ledger-table tr[data-kind="income"]')
  assert.isAbove(income.length, 0)

  for (const row of income) {
    assert.strictEqual(textOf(row, ".entry-kind"), "Income")
    assert.match(textOf(row, ".amount.tone-income") ?? "", /^\$[\d,]+$/u)
  }
}

const expectRestore = (container: Element) => {
  assert.strictEqual(container.querySelectorAll(".wake-btn").length, 1)
  assert.strictEqual(textOf(container, ".strip .url-tools .wake-btn:not([disabled])"), "Restore URL")
}

test.layer(appAt("/", warmPage("tax-return", false)), { buildPerTest: true })("App SSR", (it) => {
  it.effect("renders the first paused flow.ask on the server, and hydrates without asking the VM again", () =>
    Effect.gen(function* scenario() {
      const result = yield* render
      const { container, html } = result
      const line = askLine("tax-return", "filing-status")
      const vm = yield* FlowVm
      const frame = frameOf((yield* vm.initial("tax-return", false, Option.none())).root)
      assert.include(html, 'class="prompt-question"')
      assert.isNotNull(container.querySelector(".workspace-sheet > .workspace-panel > .run-folio"))
      expectMasthead(container)
      expectChoices(container)
      expectLedger(container)
      expectRestore(container)
      assert.strictEqual(textOf(container, ".intake dt"), "Intake Step")
      assert.strictEqual(textOf(container, ".strip .url-tools .seal-btn"), "Freeze to URL")
      assert.strictEqual(container.querySelectorAll(".seal-btn").length, 1)
      assert.strictEqual(textOf(container, ".prompt-question"), "How will the household file?")
      assert.strictEqual(textOf(container, ".prompt-eyebrow"), `Step 1 · Paused at line ${line}`)
      assert.strictEqual(textOf(container, ".source-folio .status-pill"), `PAUSED · LINE ${line}`)
      assert.isNull(container.querySelector(".metric-line"))
      assert.strictEqual(textOf(container, ".metric-intake"), "Ran 1× · never replayed")
      assert.strictEqual(textOf(container, ".metric-primary dt"), "Baseline Tax Est.")
      assert.strictEqual(textOf(container, ".metric-primary-value"), primaryOf("tax-return", frame.metrics))
      assert.strictEqual(textOf(container, ".metric-secondary-value"), secondaryOf("tax-return", frame.metrics))
      assert.strictEqual(container.querySelectorAll(".ledger-table tbody tr").length, frame.ledger.length)
      assert.strictEqual(textOf(container, ".source-file"), "taxReturn(flow)")
      assert.strictEqual(textOf(container, ".locals .local-line"), `Values at line ${line}`)
      assert.isNotNull(container.querySelector('.source-head .inspect-code[aria-haspopup="dialog"]'))
      assert.isNull(container.querySelector(".notice"))

      const text = container.textContent ?? ""

      for (const term of jargon) {
        assert.notInclude(text, term, `visible text mentions ${term}`)
      }

      assert.notInclude(html, "FRKSEAL1")
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")

      assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "FetchStarted")))
      assert.strictEqual(result.head.title, "Tax Return · Run · ForkFlow")
      assert.strictEqual(result.head.html.lang, "en")
    })
  )
})

test.layer(appAt("/?wf=spend-approval&mode=verify", warmPage("spend-approval", true)), {
  buildPerTest: true,
})("App SSR, Spend Approval's Verify Rules", (it) => {
  it.effect("renders the prover's stamps, bounds and every reachable path on the server", () =>
    Effect.gen(function* scenario() {
      const result = yield* render
      const { container } = result
      const stamps = [...container.querySelectorAll(".stamp-mark")].map((stamp) => stamp.textContent)
      assert.isAbove(stamps.length, 2)

      for (const stamp of stamps) {
        assert.strictEqual(stamp, "PROVED · 0 VIOLATIONS")
      }

      assert.strictEqual(textOf(container, ".paths-count"), "30 of 30")
      assert.strictEqual(container.querySelectorAll(".paths-table tbody tr").length, 30)
      assert.strictEqual(container.querySelectorAll(".inspect-btn").length, 30)
      assert.isNotNull(container.querySelector(".compare-btn"))
      assert.strictEqual(result.head.title, "Spend Approval · Verify Rules · ForkFlow")
      assert.strictEqual(textOf(container, ".search-metrics dl > div:nth-child(4) dt"), "Aborts")
      assert.deepStrictEqual(result.misses, [])
      assert.include(result.adopted, "/App")
      assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "FetchStarted")))
    })
  )
})

test.effect("a cold Fork & Compare renders both scenarios paused at the same first decision", () =>
  Effect.gen(function* scenario() {
    const result = yield* render.pipe(Effect.provide(appAt("/?mode=split", warmPage("tax-return", false))))
    const { html, container } = result
    assert.strictEqual(html.match(/class="prompt-question"/gu)?.length, 2)
    assert.strictEqual(textOf(container, ".scenario-a .prompt-question"), "How will the household file?")
    assert.strictEqual(textOf(container, ".scenario-b .prompt-question"), "How will the household file?")
    assert.include(html, "Freeze A URL")
    assert.include(html, "Freeze B URL")
    assert.isNotNull(container.querySelector('.fork-diagram[data-diverged="false"]'))
    assert.strictEqual(textOf(container, ".auto-diverge"), "Compare two choices")
    assert.isNull(container.querySelector(".terminal"))
    assert.notInclude(html, "Both branches finished")
    assert.deepStrictEqual(result.misses, [])
    assert.include(result.adopted, "/App")
    assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "FetchStarted")))
  }).pipe(Effect.scoped)
)

const sealedReview = Effect.gen(function* runSealedReview() {
  const vm = yield* FlowVm
  const { root, sessionId } = yield* vm.openSession("spend-approval", Option.none())
  const full = yield* vm.step(sessionId, root.id, "full")
  const token = yield* vm.seal(sessionId, full.id)
  yield* vm.closeSession(sessionId)

  return { token, node: full }
}).pipe(Effect.provide(FlowVm.layerInline))

test.effect("previews a ?save= link on the server at the sealed frame, within the render budget", () =>
  Effect.gen(function* scenario() {
    const { node, token } = yield* sealedReview
    assert.strictEqual(node.view._tag, "Paused")
    const frame = Predicate.isTagged(node.view, "Paused") ? node.view.frame : undefined
    const url = `/?wf=spend-approval&save=${token}`

    assert.isBelow(url.length, 64 * 1024)

    const result = yield* render.pipe(Effect.provide(appAt(url, warmPage("spend-approval", false, Option.some(token)))))

    const { container } = result
    assert.strictEqual(textOf(container, ".prompt-question"), askInfo(required(frame).askId).question)
    assert.strictEqual(textOf(container, ".trail .crumb"), `Restored · Step ${required(frame).step}`)
    assert.strictEqual(
      textOf(container, ".source-folio .status-pill"),
      `PAUSED · LINE ${askLine("spend-approval", required(frame).askId)}`
    )
    assert.strictEqual(container.querySelectorAll(".ledger-table tbody tr").length, required(frame).ledger.length)
    assert.strictEqual(textOf(container, ".metric-intake"), "Ran 1× · never replayed")
    assert.deepStrictEqual(result.misses, [])
    assert.include(result.adopted, "/App")
    assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "FetchStarted")))
  }).pipe(Effect.scoped)
)

test.layer(appAt("/?save=garbage", warmPage("tax-return", false)), { buildPerTest: true })(
  "App SSR, a ?save= that isn't a token",
  (it) => {
    it.effect("says it couldn't restore the link, and renders the workflow's first pause fresh underneath", () =>
      Effect.gen(function* scenario() {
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

const refusedSave = Effect.gen(function* runRefusedSave() {
  const vm = yield* FlowVm
  const { root, sessionId } = yield* vm.openSession("tax-return", Option.none())
  const token = yield* vm.seal(sessionId, root.id)
  yield* vm.closeSession(sessionId)
  const bytes = Result.getOrThrow(Base64Url.decode(token))
  bytes[bytes.length - 3] = (required(bytes.at(-3)) + 1) % 256
  const tampered = yield* Schema.decodeEffect(SealTokenSchema)(Base64Url.encode(bytes))
  const refused = yield* Effect.flip(vm.wake(tampered, Option.some("tax-return")))
  assert.strictEqual(refused._tag, "InvalidSaveTokenError")

  return tampered
}).pipe(Effect.provide(FlowVm.layerInline))

test.effect("a refused ?save= keeps Restore URL in the strip, and its panel offers Start fresh without the save", () =>
  Effect.gen(function* scenario() {
    const token = yield* refusedSave

    const warm = warmPage("tax-return", false, Option.some(token)).pipe(Effect.ignore)
    const result = yield* render.pipe(Effect.provide(appAt(`/?wf=tax-return&save=${token}`, warm)))
    const { container } = result
    assert.isNotNull(container.querySelector('.app[data-mode="run"]'))
    assert.isNull(container.querySelector(".run-folio"))
    assert.isNotNull(container.querySelector(".seal-btn[disabled]"))
    expectRestore(container)

    const fresh = container.querySelector(".audit-pending .start-fresh")
    assert.strictEqual(fresh?.textContent, "Start fresh")
    assert.strictEqual(fresh?.getAttribute("href"), "/")
    assert.notInclude(fresh?.getAttribute("href") ?? "save=", "save=")
    assert.notMatch(container.querySelector(".audit-pending")?.textContent ?? "", /reload/iu)
  }).pipe(Effect.scoped)
)

test.effect("Verify Rules with no audit to show says it couldn't verify the rules, never that it is preparing", () =>
  Effect.gen(function* scenario() {
    const result = yield* render.pipe(Effect.provide(appAt("/?wf=spend-approval&mode=audit", Effect.void)))
    const { container, html } = result
    const panel = container.querySelector(".audit-failed")
    assert.strictEqual(panel?.getAttribute("role"), "alert")
    assert.strictEqual(textOf(container, ".audit-failed h2"), "Couldn't verify policy rules")
    assert.isAbove((textOf(container, ".audit-failed-reason") ?? "").length, 0)
    const fresh = container.querySelector(".audit-failed .start-fresh")
    assert.strictEqual(fresh?.textContent, "Start fresh")
    assert.strictEqual(fresh?.getAttribute("href"), "/?wf=spend-approval&mode=audit")
    assert.notMatch(textOf(container, ".audit-failed") ?? "", /reload/iu)
    assert.notInclude(html, "Preparing the exhaustive audit")
    assert.notInclude(html, "Every reachable path verified")
    assert.isNull(container.querySelector(".workspace-cue"))
  }).pipe(Effect.scoped)
)

test.effect(
  "a refused ?save= in Verify Rules renders its failure panel and Start fresh on the server, never a pending audit",
  () =>
    Effect.gen(function* scenario() {
      const token = yield* refusedSave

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
      assert.notMatch(textOf(container, ".audit-failed") ?? "", /reload/iu)

      expectRestore(container)
      assert.isNull(container.querySelector(".audit-folio"))
      assert.isNotNull(container.querySelector(".seal-btn[disabled]"))
    }).pipe(Effect.scoped)
)

test.layer(appAt("/nowhere", Effect.void), { buildPerTest: true })("App SSR, a page that isn't in the ledger", (it) => {
  it.effect("renders the not-found page with its own title, and opens nothing in the VM", () =>
    Effect.gen(function* scenario() {
      const result = yield* render
      assert.strictEqual(result.head.title, "Not found · ForkFlow")
      assert.strictEqual(textOf(result.container, "h1"), "This workflow page doesn't exist")
      assert.isNull(result.container.querySelector(".strip"))
      assert.isNull(result.container.querySelector("[role=tab][aria-selected=true]"))
      assert.deepStrictEqual(result.misses, [])
      assert.notInclude(JSON.stringify(result.commands), "OpenSession")
    })
  )
})

test.effect("previews ?save= in Verify Rules on the server, audited from the restored pause", () =>
  Effect.gen(function* scenario() {
    const { node, token } = yield* sealedReview
    const url = `/?wf=spend-approval&mode=audit&save=${token}`

    const full = yield* Effect.gen(function* runFull() {
      const vm = yield* FlowVm

      return required((yield* vm.initial("spend-approval", true, Option.none())).audit)
    }).pipe(Effect.provide(FlowVm.layerInline))

    const woken = yield* Effect.gen(function* runWoken() {
      const vm = yield* FlowVm

      return required((yield* vm.initial("spend-approval", true, Option.some(token))).audit)
    }).pipe(Effect.provide(FlowVm.layerInline))

    const result = yield* render.pipe(Effect.provide(appAt(url, warmPage("spend-approval", true, Option.some(token)))))

    const { container } = result
    const step = Predicate.isTagged(node.view, "Paused") ? node.view.frame.step : 0

    assert.isBelow(woken.paths.length, full.paths.length)
    assert.isTrue(woken.paths.every((path) => path.choices[0]?.askId === "manager-review"))
    assert.strictEqual(textOf(container, ".paths-count"), `${woken.paths.length} of ${woken.paths.length}`)
    assert.strictEqual(container.querySelectorAll(".paths-table tbody tr").length, woken.paths.length)
    assert.strictEqual(textOf(container, ".audit-title .eyebrow"), `Policy verification · Restored · Step ${step}`)
    assert.strictEqual(textOf(container, ".search-metrics dl > div:first-child dd"), String(woken.paths.length))
    assert.strictEqual(textOf(container, ".runs-proof dd"), "1")
    assert.deepStrictEqual(result.misses, [])
    assert.include(result.adopted, "/App")
    assert.isFalse(result.log.some((entry) => Predicate.isTagged(entry, "FetchStarted")))
  }).pipe(Effect.scoped)
)
