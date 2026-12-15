import { assert, it as liveTest, layer } from "@effect/vitest"
import { Duration, Effect, Layer, Option, Predicate, Schema } from "effect"

import { canonicalStoryTypeScript } from "#domain/programs"
import type { StoryId } from "#domain/seal-token"
import { endingsOf, injectStoryBug, passageReactiveBeat, secretEndingOf } from "#domain/story-catalog"
import {
  isConclusive,
  NondeterministicReason,
  SharedStateReason,
  StoryNodeIdSchema,
  verdictOf,
} from "#domain/story-types"
import type { StoryProof } from "#domain/story-types"

import { StoryVmCommandTimeout, StoryVmInline } from "../src/services/inline-story-vm.ts"
import { StoryVm } from "../src/services/story-vm.ts"
import { present, fakeToken } from "./fixtures.ts"

const replayWitnesses = (story: StoryId, source: string | null, proof: StoryProof) =>
  Effect.gen(function* storyVmStep1() {
    const vm = yield* StoryVm

    for (const [ending, witness] of Object.entries(proof.endings)) {
      const { sessionId } = yield* vm.openStory(story, source, null)
      const nodes = yield* vm.pathStory(sessionId, StoryNodeIdSchema.make(0), witness.path)
      yield* vm.closeSession(sessionId)
      assert.deepStrictEqual(nodes.at(-1)?.view, { kind: "ending", ending }, `witness for ${ending}`)
    }
  })

const SharedFlag = [
  "function glassLedger(story: Story): string {",
  "  const flag = Fx.shared(false)",
  '  const door = story.ask("door", ["Set flag and leave", "Try the door"], {})',
  "  if (door === 0) {",
  "    flag.value = true",
  '    return "The Clerk\'s Bargain"',
  "  }",
  '  return flag.value ? "Caught at the Bell" : "The Counterfeit Seal"',
  "}",
].join("\n")

const RandomDoor = [
  "function glassLedger(story: Story): string {",
  '  const door = story.ask("door", ["Leave", "Try the door"], {})',
  '  if (door === 0) return "The Silent Audit"',
  '  return Math.random() < 0.5 ? "Caught at the Bell" : "The Counterfeit Seal"',
  "}",
].join("\n")

const IntrinsicWrite = [
  "function glassLedger(story: Story): string {",
  '  const door = story.ask("door", ["Mutate Math", "Safe exit"], {})',
  "  if (door === 0) {",
  "    (Math as any).flag = true",
  '    return "Caught at the Bell"',
  "  }",
  '  return "The Counterfeit Seal"',
  "}",
].join("\n")

const Corridor = [
  "function glassLedger(story: Story): string {",
  "  let steps = 0",
  "  while (steps < 12) {",
  '    story.ask("corridor", ["Left", "Right"], { steps })',
  "    steps += 1",
  "  }",
  '  return "The Silent Audit"',
  "}",
].join("\n")

const auditItems = (source: string, listName: string) => {
  const items = new Set<string>()
  const initMatch = new RegExp(`const\\s+${listName}[^=]*=\\s*\\[([^\\]]*)\\]`, "u").exec(source)

  if (initMatch !== null) {
    for (const m of present(initMatch[1]).matchAll(/"(?<item>[^"]+)"/gu)) {
      items.add(present(m[1]))
    }
  }

  for (const m of source.matchAll(new RegExp(`${listName}\\.push\\("([^"]+)"\\)`, "gu"))) {
    items.add(present(m[1]))
  }

  for (const m of source.matchAll(/anchor\s*=\s*"(?<item>[^"]+)"/gu)) {
    items.add(present(m[1]))
  }

  assert.isAbove(items.size, 0, `${listName} should contain items`)

  for (const item of items) {
    assert.include(source, `has("${item}")`, `Dead item "${item}" in ${listName} is never read via has(...)`)
  }
}

layer(StoryVmInline, { timeout: "120 seconds" })("StoryVm inline", (it) => {
  it.effect("proves all 7 endings of The Glass Ledger reachable with 0 dead ends", () =>
    Effect.gen(function* storyVmStep2() {
      const vm = yield* StoryVm
      const proof = yield* vm.proveStory("glass-ledger", null)
      assert.isTrue(isConclusive(proof))
      assert.strictEqual(proof.deadEnds, 0)
      assert.isAbove(proof.explored, 100)
      assert.sameMembers(
        Object.keys(proof.endings),
        endingsOf("glass-ledger").map((e) => e.name)
      )
      assert.sameMembers([...proof.passages], ["clearinghouse", "counting", "vault-latch", "study", "belfry", "gate"])
      assert.strictEqual(present(proof.endings["The Shattered Vault"]).steps, 2)
      assert.strictEqual(present(proof.endings["The Ghost Ledger"]).steps, 7)
      assert.strictEqual(present(proof.endings["The Bearer's Ransom"]).steps, 7)
      yield* replayWitnesses("glass-ledger", null, proof)
    })
  )

  it.effect("catches The Ghost Ledger unreachable in Broken Draft of The Glass Ledger", () =>
    Effect.gen(function* storyVmStep2Broken() {
      const vm = yield* StoryVm
      const broken = Option.getOrThrow(injectStoryBug("glass-ledger", canonicalStoryTypeScript("glass-ledger")))
      const brokenProof = yield* vm.proveStory("glass-ledger", broken)
      assert.isTrue(isConclusive(brokenProof))
      assert.strictEqual(brokenProof.deadEnds, 0)
      assert.strictEqual(Object.keys(brokenProof.endings).length, 6)
      assert.strictEqual(verdictOf(brokenProof, secretEndingOf("glass-ledger")).kind, "unreachable")
    })
  )

  it.effect(
    "proves all 6 endings of Room 4B reachable with 0 dead ends, rich Act III state depth, and Broken Draft catches The Wiretap Flip unreachable",
    () =>
      Effect.gen(function* storyVmStep3() {
        const vm = yield* StoryVm
        const proof = yield* vm.proveStory("room-4b", null)
        assert.isTrue(isConclusive(proof))
        assert.strictEqual(proof.deadEnds, 0)
        assert.isAtLeast(proof.explored, 90)
        assert.isBelow(proof.explored, 250)
        assert.sameMembers(
          Object.keys(proof.endings),
          endingsOf("room-4b").map((e) => e.name)
        )
        assert.sameMembers(
          [...proof.passages],
          ["opening", "footage", "hallway", "backchannel", "contradiction", "leverage", "showdown"]
        )
        assert.strictEqual(present(proof.endings["Pulled Off the Case"]).steps, 2)
        assert.strictEqual(present(proof.endings["The Wiretap Flip"]).steps, 5)
        yield* replayWitnesses("room-4b", null, proof)

        const broken = Option.getOrThrow(injectStoryBug("room-4b", canonicalStoryTypeScript("room-4b")))
        const brokenProof = yield* vm.proveStory("room-4b", broken)
        assert.isTrue(isConclusive(brokenProof))
        assert.strictEqual(brokenProof.deadEnds, 0)
        assert.strictEqual(Object.keys(brokenProof.endings).length, 5)
        assert.strictEqual(verdictOf(brokenProof, secretEndingOf("room-4b")).kind, "unreachable")
      })
  )

  it.effect(
    "enforces zero dead items in both stories and verifies every item payoff, Act III gambit, and reactive prose shift",
    () =>
      Effect.gen(function* storyVmStep4() {
        const vm = yield* StoryVm

        auditItems(canonicalStoryTypeScript("glass-ledger"), "pocket")
        auditItems(canonicalStoryTypeScript("room-4b"), "evidence")

        const glass = yield* vm.openStory("glass-ledger", null, null)

        const patrolToGate = yield* vm.pathStory(glass.sessionId, StoryNodeIdSchema.make(0), [3, 1, 1, 0, 0, 0])
        const patrolGateNode = present(patrolToGate.at(-1))
        assert.strictEqual(patrolGateNode.view.kind, "passage")

        if (patrolGateNode.view.kind === "passage") {
          assert.strictEqual(patrolGateNode.view.passage, "gate")
          assert.include(present(patrolGateNode.view.choices[0]), "patrol sheet")
        }

        const patrolEnd = yield* vm.chooseStory(glass.sessionId, patrolGateNode.id, 0)
        assert.deepStrictEqual(patrolEnd.view, { kind: "ending", ending: "The Insider's Cut" })

        const bondToGate = yield* vm.pathStory(glass.sessionId, StoryNodeIdSchema.make(0), [0, 0, 0, 1, 1, 1])
        const bondGateNode = present(bondToGate.at(-1))
        assert.strictEqual(bondGateNode.view.kind, "passage")

        if (bondGateNode.view.kind === "passage") {
          assert.isTrue(bondGateNode.view.choices.some((c) => c.includes("bearer bond")))
        }

        const ransomEnd = yield* vm.chooseStory(glass.sessionId, bondGateNode.id, 1)
        assert.deepStrictEqual(ransomEnd.view, { kind: "ending", ending: "The Bearer's Ransom" })
        const bribeEnd = yield* vm.chooseStory(glass.sessionId, bondGateNode.id, 2)
        assert.deepStrictEqual(bribeEnd.view, { kind: "ending", ending: "The Insider's Cut" })

        const comboToGate = yield* vm.pathStory(glass.sessionId, StoryNodeIdSchema.make(0), [2, 0, 0, 2, 1, 1])
        const comboGateNode = present(comboToGate.at(-1))
        assert.strictEqual(comboGateNode.view.kind, "passage")

        if (comboGateNode.view.kind === "passage") {
          const pocket = yield* Schema.decodeUnknownEffect(Schema.Array(Schema.String))(
            comboGateNode.view.locals.pocket
          )

          assert.include(pocket, "audit notes")
          assert.include(pocket, "cipher slip")
          assert.isTrue(comboGateNode.view.choices.some((c) => c.includes("decoded cipher and audit notes")))
        }

        const blackmailEnd = yield* vm.chooseStory(glass.sessionId, comboGateNode.id, 2)
        assert.deepStrictEqual(blackmailEnd.view, { kind: "ending", ending: "The Insider's Cut" })

        const beat3h =
          glass.root.kind === "passage" ? passageReactiveBeat("glass-ledger", "clearinghouse", glass.root.locals) : null

        const afterCounting = yield* vm.pathStory(glass.sessionId, StoryNodeIdSchema.make(0), [0, 0])
        const hub2h = present(afterCounting.at(-1)).view

        const beat2h =
          hub2h.kind === "passage" ? passageReactiveBeat("glass-ledger", "clearinghouse", hub2h.locals) : null

        const afterVault = yield* vm.pathStory(glass.sessionId, present(afterCounting.at(-1)).id, [0, 1])

        const hub1h = present(afterVault.at(-1)).view

        const beat1h =
          hub1h.kind === "passage" ? passageReactiveBeat("glass-ledger", "clearinghouse", hub1h.locals) : null

        assert.isNotNull(beat3h)
        assert.isNotNull(beat2h)
        assert.isNotNull(beat1h)
        assert.notStrictEqual(beat3h, beat2h)
        assert.notStrictEqual(beat2h, beat1h)
        assert.include(present(beat2h), "1:00 AM")
        assert.include(present(beat2h), "brass key")
        assert.include(present(beat1h), "2:00 AM")
        assert.include(present(beat1h), "bearer bond")

        yield* vm.closeSession(glass.sessionId)

        const room = yield* vm.openStory("room-4b", null, null)

        const taintedLev = yield* vm.pathStory(room.sessionId, StoryNodeIdSchema.make(0), [2, 1, 1])
        const taintedLevNode = present(taintedLev.at(-1))
        assert.strictEqual(taintedLevNode.view.kind, "passage")

        if (taintedLevNode.view.kind === "passage") {
          assert.strictEqual(taintedLevNode.view.passage, "leverage")
          assert.strictEqual(taintedLevNode.view.locals.tainted, true)
          assert.isTrue(taintedLevNode.view.choices.some((c) => c.includes("Arthur Penn in early")))
          assert.isTrue(taintedLevNode.view.choices.some((c) => c.includes("fresh clean tape")))
          const levBeat = passageReactiveBeat("room-4b", "leverage", taintedLevNode.view.locals)
          assert.include(present(levBeat), "tainted")
        }

        const purgedFlip = yield* vm.pathStory(room.sessionId, taintedLevNode.id, [3, 0])
        assert.deepStrictEqual(present(purgedFlip.at(-1)).view, {
          kind: "ending",
          ending: "The Wiretap Flip",
        })

        const hardenedPact = yield* vm.pathStory(room.sessionId, StoryNodeIdSchema.make(0), [1, 0, 1])
        const hardenedNode = present(hardenedPact.at(-1))
        assert.strictEqual(hardenedNode.view.kind, "passage")

        if (hardenedNode.view.kind === "passage") {
          assert.strictEqual(hardenedNode.view.locals.leveraged, false)
          assert.isTrue(hardenedNode.view.choices.some((c) => c.includes("hallway proffer terms")))
        }

        const salvagedDeal = yield* vm.pathStory(room.sessionId, hardenedNode.id, [2, 2])
        assert.deepStrictEqual(present(salvagedDeal.at(-1)).view, {
          kind: "ending",
          ending: "Witness Protection Deal",
        })

        yield* vm.closeSession(room.sessionId)
      })
  )

  it.effect(
    "The Glass Ledger hub loop adapts to wing visit order, pauses inside nested crackVaultLatch with live locals, and isolates forks",
    () =>
      Effect.gen(function* storyVmStep5() {
        const vm = yield* StoryVm
        const { root, sessionId } = yield* vm.openStory("glass-ledger", null, null)
        assert.strictEqual(root.kind === "passage" && root.passage, "clearinghouse")

        const branchA = yield* vm.pathStory(sessionId, StoryNodeIdSchema.make(0), [0, 0, 0])
        const vaultWithKey = present(branchA.at(-1))
        assert.strictEqual(vaultWithKey.view.kind, "passage")

        if (vaultWithKey.view.kind === "passage") {
          assert.strictEqual(vaultWithKey.view.passage, "vault-latch")
          assert.strictEqual(vaultWithKey.view.locals.hoursLeft, 2)
          assert.strictEqual(vaultWithKey.view.locals.trust, 1)
          assert.strictEqual(vaultWithKey.view.locals.hasKey, true)
          assert.deepStrictEqual(vaultWithKey.view.locals.pocket, ["torn receipt", "brass key"])
          assert.include(present(vaultWithKey.view.choices[0]), "Seat the brass key")
        }

        const vaultBlind = yield* vm.chooseStory(sessionId, StoryNodeIdSchema.make(0), 1)
        assert.strictEqual(vaultBlind.parentId, 0)
        assert.strictEqual(vaultBlind.view.kind, "passage")

        if (vaultBlind.view.kind === "passage") {
          assert.strictEqual(vaultBlind.view.passage, "vault-latch")
          assert.strictEqual(vaultBlind.view.locals.hoursLeft, 3)
          assert.strictEqual(vaultBlind.view.locals.trust, 0)
          assert.strictEqual(vaultBlind.view.locals.hasKey, false)
          assert.deepStrictEqual(vaultBlind.view.locals.pocket, ["torn receipt"])
          assert.include(present(vaultBlind.view.choices[0]), "Work the brass latch pins blind")
        }

        const seal = yield* vm.sealStory(sessionId, vaultWithKey.id)
        assert.isAbove(seal.bytes, 500)
        const woken = yield* vm.openStory("glass-ledger", null, seal.token)
        assert.deepStrictEqual(woken.root, vaultWithKey.view)
        const wrongStory = yield* Effect.flip(vm.openStory("room-4b", null, seal.token))
        assert.strictEqual(wrongStory._tag, "InvalidBookmarkError")

        yield* vm.closeSession(woken.sessionId)
        yield* vm.closeSession(sessionId)
      })
  )

  it.effect(
    "Room 4B splits into distinct Act II scenes, reconverges inside nested pressContradiction, and isolates forked branches",
    () =>
      Effect.gen(function* storyVmStep6() {
        const vm = yield* StoryVm
        const { root, sessionId } = yield* vm.openStory("room-4b", null, null)
        assert.strictEqual(root.kind === "passage" && root.passage, "opening")

        const callBranch = yield* vm.pathStory(sessionId, StoryNodeIdSchema.make(0), [2, 0])
        const crossExamCall = present(callBranch.at(-1))
        assert.strictEqual(crossExamCall.view.kind, "passage")

        if (crossExamCall.view.kind === "passage") {
          assert.strictEqual(crossExamCall.view.passage, "contradiction")
          assert.strictEqual(crossExamCall.view.locals.anchor, "director recording")
          assert.deepStrictEqual(crossExamCall.view.locals.evidence, ["badge log", "director recording"])
          assert.include(present(crossExamCall.view.choices[0]), "Play the director's backchannel recording")
        }

        const hallwayBranch = yield* vm.pathStory(sessionId, StoryNodeIdSchema.make(0), [1, 0])
        const hall = present(hallwayBranch[0]).view
        assert.strictEqual(hall.kind === "passage" && hall.passage, "hallway")
        const crossExamHallway = present(hallwayBranch.at(-1))
        assert.strictEqual(crossExamHallway.view.kind, "passage")

        if (crossExamHallway.view.kind === "passage") {
          assert.strictEqual(crossExamHallway.view.passage, "contradiction")
          assert.strictEqual(crossExamHallway.view.locals.anchor, "counsel pact")
          assert.deepStrictEqual(crossExamHallway.view.locals.evidence, ["badge log", "counsel pact"])
          assert.include(present(crossExamHallway.view.choices[0]), "Arthur Penn's off-record proffer terms")
        }

        const flip = yield* vm.pathStory(sessionId, crossExamCall.id, [1, 1, 0])
        assert.deepStrictEqual(present(flip.at(-1)).view, { kind: "ending", ending: "The Wiretap Flip" })

        yield* vm.closeSession(sessionId)
      })
  )

  it.effect("captures destructured locals and the helper's shadowing parameter at an edited pause", () =>
    Effect.gen(function* inspectHelperLocals() {
      const vm = yield* StoryVm

      const source = [
        "function glassLedger(story: Story): string {",
        '  const { key: clue, record: [count] } = { key: "seal", record: [3] }',
        "  const pressure = 4",
        "  function decide(",
        "    story: Story,",
        "    pressure: number,",
        "  ): number {",
        '    const choice = story.ask("decision", ["Stay", "Leave"])',
        "    return choice",
        "  }",
        "  const picked = decide(story, pressure + 5)",
        '  return picked === 0 ? "Stayed" : "Left"',
        "}",
      ].join("\n")

      const opened = yield* vm.openStory("glass-ledger", source, null)
      yield* vm.closeSession(opened.sessionId)
      assert.strictEqual(opened.rootAskLine, 8)
      assert.deepStrictEqual(opened.root, {
        kind: "passage",
        passage: "decision",
        choices: ["Stay", "Leave"],
        locals: { clue: "seal", count: 3, pressure: 9 },
      })
    })
  )

  it.effect("detects shared state, nondeterminism, frozen intrinsics, budget caps, and syntax line numbers", () =>
    Effect.gen(function* storyVmStep7() {
      const vm = yield* StoryVm

      const shared = yield* vm.proveStory("glass-ledger", SharedFlag)
      assert.isTrue(shared.sharedState)
      assert.strictEqual(shared.inconclusive, SharedStateReason)
      assert.isFalse(isConclusive(shared))

      const random = yield* vm.proveStory("glass-ledger", RandomDoor)
      assert.isTrue(random.nondeterministic)
      assert.strictEqual(random.inconclusive, NondeterministicReason)
      assert.isFalse(isConclusive(random))

      const frozen = yield* vm.proveStory("glass-ledger", IntrinsicWrite)
      assert.isTrue(isConclusive(frozen))
      assert.strictEqual(frozen.deadEnds, 1)
      assert.match(present(frozen.failures[0]), /object is not extensible/u)

      const capped = yield* vm.proveStory("glass-ledger", Corridor, { maxStates: 5 })
      assert.isTrue(capped.truncated)
      assert.strictEqual(capped.explored, 5)
      assert.isFalse(isConclusive(capped))

      const syntax = yield* Effect.flip(
        vm.proveStory("glass-ledger", "function glassLedger(story: Story): string {\n  if (true {\n  return 'x'\n}")
      )

      assert.strictEqual(syntax._tag, "ScriptCompileError")
      assert.isTrue(Predicate.isTagged(syntax, "ScriptCompileError") && syntax.line === 2)

      const forged = yield* Effect.flip(vm.openStory("glass-ledger", null, fakeToken("forged")))
      assert.strictEqual(forged._tag, "InvalidBookmarkError")
    })
  )
})

liveTest.live("StoryVm inline bounds hung commands inside a live session", () =>
  Effect.gen(function* storyVmStep8() {
    const vm = yield* StoryVm

    const spin = [
      "function glassLedger(story: Story): string {",
      '  const x = story.ask("door", ["Hang", "Leave"], {})',
      "  if (x === 0) { while (true) {} }",
      '  return "The Silent Audit"',
      "}",
    ].join("\n")

    const { sessionId } = yield* vm.openStory("glass-ledger", spin, null)
    const lost = yield* Effect.flip(vm.chooseStory(sessionId, StoryNodeIdSchema.make(0), 0))
    assert.strictEqual(lost._tag, "SessionNotFoundError")
  }).pipe(Effect.provide(StoryVmInline.pipe(Layer.provide(Layer.succeed(StoryVmCommandTimeout, Duration.millis(300))))))
)
