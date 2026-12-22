import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { HtmlPlay } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Schema } from "effect"

import { works } from "#domain/catalog"
import {
  AuthorProfile,
  CargoInstallCommand,
  CratesPackage,
  ForkScriptRepository,
  NpmInstallCommand,
  NpmPackage,
} from "#domain/install"
import { defaultWiring, handlerExpression, PatchWiringSchema } from "#domain/patchbay"

import { CopyTargetSchema } from "../src/app-message.ts"
import { OwnersManual, pruneRun } from "../src/components/owners-manual.ts"
import { ownerCoverHeight, ownerCoverWidth } from "../src/render/rack3d/owner-manual-art.ts"

const startingLimit = 40

const boostLimit = 65

const Message = UiSchema.TaggedEnum({
  Stepped: { delta: Schema.Int },
  Jumped: { step: Schema.Int },
  Dismissed: {},
  ToggledMonteCarlo: {},
  ToggledLimitCap: {},
  ToggledTrace: {},
  OpenedServiceBay: {},
  Copied: { target: CopyTargetSchema },
})

const Harness = Html.component({
  name: "OwnersManualHarness",
  props: Schema.Struct({ isPortrait: Schema.Boolean }),
  model: Schema.Struct({
    step: Schema.Int,
    wiring: PatchWiringSchema,
    budgetLimit: Schema.Int,
    previousLimit: Schema.NullOr(Schema.Int),
    traceScope: Schema.Boolean,
    dismissed: Schema.Boolean,
    serviceBay: Schema.Boolean,
    copiedTarget: Schema.NullOr(CopyTargetSchema),
  }),
  message: Message,
  restore: false,
}).make({
  init: () => ({
    step: 0,
    wiring: defaultWiring,
    budgetLimit: startingLimit,
    previousLimit: null,
    traceScope: false,
    dismissed: false,
    serviceBay: false,
    copiedTarget: "cargo",
  }),
  update: {
    Stepped: ($, { delta }) => $.evolve({ step: $.model.step + delta }),
    Jumped: ($, { step }) => $.evolve({ step }),
    Dismissed: ($) => $.evolve({ dismissed: true }),
    ToggledMonteCarlo: ($) =>
      $.evolve({ wiring: { orange: "cap-in", cyan: $.model.wiring.cyan === "mc-in" ? "branch-in" : "mc-in" } }),
    ToggledLimitCap: ($) =>
      $.model.previousLimit === null
        ? $.evolve({ previousLimit: $.model.budgetLimit, budgetLimit: boostLimit })
        : $.evolve({ previousLimit: null, budgetLimit: $.model.previousLimit }),
    ToggledTrace: ($) => $.evolve({ traceScope: !$.model.traceScope }),
    OpenedServiceBay: ($) => $.evolve({ serviceBay: true }),
    Copied: ($, { target }) => $.evolve({ copiedTarget: target }),
  },
  view: (h, model) =>
    OwnersManual(h, {
      step: model.step,
      isPortrait: h.props.isPortrait,
      programId: "maze",
      wiring: model.wiring,
      handlerExpression: handlerExpression({
        wiring: model.wiring,
        programId: "maze",
        budgetLimit: model.budgetLimit,
        samples: 24,
        branchMode: "all",
        singleBias: "step",
        traceScope: model.traceScope,
      }),
      budgetLimit: model.budgetLimit,
      previousLimit: model.previousLimit,
      boostLimit,
      traceScope: model.traceScope,
      copiedTarget: model.copiedTarget,
      messages: {
        onStep: (delta) => Message.Stepped({ delta }),
        onJumpStep: (step) => Message.Jumped({ step }),
        onDismiss: () => Message.Dismissed(),
        onToggleMonteCarlo: () => Message.ToggledMonteCarlo(),
        onToggleLimitCap: () => Message.ToggledLimitCap(),
        onToggleTrace: () => Message.ToggledTrace(),
        onOpenServiceBay: () => Message.OpenedServiceBay(),
        onCopied: (target) => Message.Copied({ target }),
      },
    }),
})

const byId = (id: string) => Locator.attr("id", id)

const byClass = Locator.className

describe("pruneRun", () => {
  it("cuts a run where it crosses the limit and keeps both halves joined", () => {
    const { kept, dropped } = pruneRun([1, 0.8, 0.4, 0.1], 0.6)
    const edge = kept.at(-1)
    assert.isDefined(edge)
    assert.approximately(edge.step, 1.5, 0.0001)
    assert.strictEqual(edge.level, 0.6)
    assert.deepStrictEqual(dropped[0], edge)
    assert.deepStrictEqual(dropped.at(-1), { step: 3, level: 0.1 })
  })

  it("keeps a whole run that never falls below the limit", () => {
    const { kept, dropped } = pruneRun([1, 0.7, 0.4], 0.4)
    assert.lengthOf(kept, 3)
    assert.lengthOf(dropped, 0)
  })
})

describe("owner's manual cover", () => {
  it("fills one half of the two-book atlas", () => {
    assert.deepStrictEqual([ownerCoverWidth, ownerCoverHeight], [768, 1024])
  })
})

it.layer(TestHost.layer(), { buildPerTest: true })("Owner's Manual", (testIt) => {
  testIt.effect("turns every page forward and back and marks the open chapter", () =>
    Effect.gen(function* turnPages() {
      const play = yield* HtmlPlay.make(Harness, { isPortrait: false })
      yield* play.expect(byId("guide-overlay")).toHaveAttribute("role", "dialog")
      yield* play.expect(byId("guide-overlay")).toHaveAttribute("aria-label", "FORKSCRIPT OWNER'S MANUAL")
      yield* play.expect(byClass("manual-cover-title")).toHaveText("OWNER'S MANUAL")
      yield* play.expect(byId("guide-prev-btn")).toBeAbsent()

      for (const step of [0, 1, 2, 3]) {
        yield* play.expect(byId("guide-overlay")).toHaveAttribute("data-step", String(step + 1))
        yield* play.expect(byId(`guide-step-${step}`)).toHaveAttribute("aria-current", "page")
        yield* play.click(byId("guide-next-btn"))
        yield* play.expect(byId(`guide-step-${step}`)).toHaveAttribute("aria-current", false)
      }

      yield* play.expect(byId("guide-next-btn")).toBeAbsent()
      yield* play.click(byId("guide-prev-btn"))
      yield* play.expect(byId("guide-overlay")).toHaveAttribute("data-step", "4")
      yield* play.click(byId("guide-step-4"))
      yield* play.click(byId("guide-done-btn"))
      assert.isTrue(play.root.model()?.dismissed)
    }).pipe(Effect.scoped)
  )

  for (const isPortrait of [false, true]) {
    const layout = isPortrait ? "portrait" : "landscape"

    testIt.effect(`keeps the spotlight anchors and clean copy on every chapter in ${layout}`, () =>
      Effect.gen(function* checkChapters() {
        const play = yield* HtmlPlay.make(Harness, { isPortrait })
        yield* play.expect(byClass("om-tab")).toHaveCount(5)
        yield* play.expect(byId("guide-close-btn")).toHaveText(isPortrait ? "[ CLOSE ]" : "[ ESC ]")

        for (const step of [0, 1, 2, 3, 4]) {
          yield* play.click(byId(`guide-step-${step}`))

          for (const id of ["guide-mask-path", "guide-spotlight-frame", "guide-tour-card"]) {
            yield* play.expect(byId(id)).toExist()
          }

          yield* play.expect(byId("guide-tour-card")).toHaveText(/^(?!.*(?:—|formal verification)).+$/isu)
        }
      }).pipe(Effect.scoped)
    )
  }

  testIt.effect("links the support matrix and upstream, and opens the service guide", () =>
    Effect.gen(function* followReferences() {
      const play = yield* HtmlPlay.make(Harness, { isPortrait: false })
      yield* play
        .expect(byId("guide-support-matrix-link"))
        .toHaveAttribute("href", "https://github.com/sbking/forkscript/blob/main/interpreter-support.md")
      yield* play
        .expect(byId("guide-psychoscript-link"))
        .toHaveAttribute("href", "https://github.com/anomalyco/psychoscript")
      yield* play.click(byId("guide-open-service-bay"))
      assert.isTrue(play.root.model()?.serviceBay)
    }).pipe(Effect.scoped)
  )

  testIt.effect("puts the install lines and project links on the cover", () =>
    Effect.gen(function* readCover() {
      const play = yield* HtmlPlay.make(Harness, { isPortrait: false })

      for (const [id, href] of [
        ["guide-github-link", ForkScriptRepository],
        ["guide-npm-link", NpmPackage],
        ["guide-crates-link", CratesPackage],
        ["guide-author-link", AuthorProfile],
      ] as const) {
        yield* play.expect(byId(id)).toHaveAttribute("href", href)
      }

      yield* play.expect(byId("guide-copy-npm")).toHaveAttribute("aria-label", `Copy ${NpmInstallCommand}`)
      yield* play.expect(byId("guide-copy-cargo")).toHaveAttribute("aria-label", `Copied ${CargoInstallCommand}`)
      yield* play.expect(byId("guide-copy-cargo")).toHaveText("Copied")
      yield* play.expect(byId("guide-copy-npm")).toHaveText("Copy")
    }).pipe(Effect.scoped)
  )

  testIt.effect("rewrites the live handler chain from the cable, limit and trace controls", () =>
    Effect.gen(function* driveHardware() {
      const play = yield* HtmlPlay.make(Harness, { isPortrait: false })
      yield* play.click(byId("guide-step-2"))
      yield* play.expect(byClass("om-expression")).toHaveText("Fx.use(branchAll).use(budgetCap(40)).run(findExit)")
      yield* play.expect(byId("guide-action-mc")).toHaveText("Replug to MONTE CARLO")
      yield* play.click(byId("guide-action-mc"))
      yield* play.expect(byClass("om-expression")).toHaveText(/^Fx\.use\(monteCarlo\(24\)\)/u)
      yield* play.expect(byId("guide-action-mc")).toHaveText("Replug to BRANCH ALL")
      yield* play.click(byId("guide-step-3"))
      yield* play.expect(byId("guide-action-cap")).toHaveText("Raise LIMIT to 65⚡")
      yield* play.click(byId("guide-action-cap"))
      yield* play.expect(byClass("om-expression")).toHaveText(/budgetCap\(65\)/u)
      yield* play.expect(byId("guide-action-cap")).toHaveText("Restore LIMIT to 40⚡")
      yield* play.expect(byId("guide-action-trace")).toHaveAttribute("aria-pressed", "false")
      yield* play.click(byId("guide-action-trace"))
      yield* play.expect(byId("guide-action-trace")).toHaveAttribute("aria-pressed", "true")
      yield* play.expect(byClass("om-expression")).toHaveText(/\.use\(trace\(\)\)/u)
    }).pipe(Effect.scoped)
  )

  testIt.effect("lists every cartridge and both install lines on the last page", () =>
    Effect.gen(function* readLastPage() {
      const play = yield* HtmlPlay.make(Harness, { isPortrait: false })
      yield* play.click(byId("guide-step-4"))
      yield* play.expect(byClass("om-app-name")).toHaveCount(works.length)
      yield* play.expect(byClass("om-install")).toHaveText(`TypeScript${NpmInstallCommand}Rust${CargoInstallCommand}`)
    }).pipe(Effect.scoped)
  )
})
