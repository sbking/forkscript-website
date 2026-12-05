import { assert, describe, it, layer } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"

import { BuiltinLevels, Level, LevelId } from "#domain/Level"
import {
  decodeCustomLevel,
  encodeCustomLevel,
  formatSaveLink,
  parseSaveLink,
  parseSealToken,
  saveHashOf,
  SealToken,
  sealInfo,
} from "#domain/SealToken"

import { WakeSave } from "../src/App.ts"
import { AppMessage } from "../src/AppMessage.ts"
import { ForkGameVm } from "../src/services/ForkGameVm.ts"
import { TestServices } from "./fixtures.ts"

const first = BuiltinLevels[0]!

/** A real token: the first level's second turn, sealed by the VM. */
const sealFirstTurn = Effect.gen(function* () {
  const vm = yield* ForkGameVm
  const { root, sessionId } = yield* vm.openSession(first, Option.none())
  const good = yield* vm.step(sessionId, root.id, "S")
  const sealed = yield* vm.sealSave(sessionId, good.id)
  yield* vm.closeSession(sessionId)
  return sealed
})

const customLevel = (fields: Partial<Level> = {}): Level =>
  Schema.decodeUnknownSync(Level)({ ...first, id: "custom", name: "Custom", par: null, ...fields })

layer(TestServices, { timeout: "120 seconds", excludeTestServices: true })("FRKSEAL1 tokens", (it) => {
  it.effect("is a base64url envelope that starts with its magic", () =>
    Effect.gen(function* () {
      const token = yield* sealFirstTurn
      assert.match(token, /^[A-Za-z0-9_-]+$/)
      const info = sealInfo(token)
      assert.strictEqual(info.magic, "FRKSEAL1")
      assert.isAbove(info.bytes, 56)
      assert.isFalse(Schema.is(SealToken)("RlJLU0VBTDE"), "the magic alone is too short to be a seal")
      assert.isFalse(Schema.is(SealToken)(token.replace(/^.{4}/, "AAAA")), "a token needs the FRKSEAL1 magic")
    })
  )

  it.effect("parses a pasted link, a bare hash or a bare token", () =>
    Effect.gen(function* () {
      const token = yield* sealFirstTurn
      assert.strictEqual(yield* parseSealToken(token), token)
      assert.strictEqual(yield* parseSealToken(`  #save=${token}  `), token)
      assert.strictEqual(yield* parseSealToken(`https://example.test/forkgame/#save=${token}&level=first-step`), token)
      // The server-rendered form: the token in the query string.
      assert.strictEqual(yield* parseSealToken(`https://example.test/forkgame/?save=${token}&level=first-step`), token)
      assert.strictEqual(yield* parseSealToken(`https://example.test/forkgame/?level=first-step&save=${token}`), token)
      const error = yield* Effect.flip(parseSealToken("hello"))
      assert.strictEqual(error._tag, "InvalidSaveTokenError")
    })
  )

  it.effect("writes and reads the original Forkgame's save-link hash, and survives malformed escapes", () =>
    Effect.gen(function* () {
      const token = yield* sealFirstTurn
      const hash = formatSaveLink(token, LevelId.make("bridge-burn"), Option.none())
      assert.strictEqual(hash, `#save=${token}&level=bridge-burn`)
      const link = Option.getOrThrow(parseSaveLink(hash))
      assert.strictEqual(link.token, token)
      assert.deepStrictEqual(link.levelId, Option.some("bridge-burn"))
      assert.isTrue(Option.isNone(link.custom))

      const custom = customLevel()
      const customLink = Option.getOrThrow(parseSaveLink(formatSaveLink(token, custom.id, Option.some(custom))))
      assert.deepStrictEqual(customLink.custom, Option.some(custom))
      assert.isTrue(Option.isNone(parseSaveLink("#level=first-step")))
      assert.isTrue(Option.isNone(parseSaveLink("#save=garbage")))
      // A malformed escape never throws (the original page's `decodeURIComponent` did).
      assert.deepStrictEqual(Option.getOrThrow(parseSaveLink(`#save=${token}&level=%ZZ`)).levelId, Option.some("%ZZ"))
      assert.isTrue(Option.isNone(parseSaveLink(`#save=${token}&custom=%ZZ`)))
      assert.isTrue(Option.isNone(parseSaveLink("#save=%E0%A4%A")))
    })
  )

  it.effect("wakes a full ?save= page link pasted into the resume box, on the level it names", () =>
    Effect.gen(function* () {
      const token = yield* sealFirstTurn
      for (const link of [
        `https://example.test/forkgame/?save=${token}&level=first-step`,
        `  https://example.test/forkgame/?level=first-step&save=${token}  `,
        `/forkgame/?save=${token}`,
      ]) {
        const woken = yield* WakeSave.make({ link, request: 1 }).effect
        assert.isTrue(AppMessage.is("SucceededWakeSave")(woken), link)
        if (AppMessage.is("SucceededWakeSave")(woken)) {
          assert.strictEqual(woken.level.id, "first-step")
          assert.strictEqual(woken.session.root.turn, 1)
          assert.strictEqual(woken.token, token)
          yield* (yield* ForkGameVm).closeSession(woken.session.sessionId)
        }
      }
    })
  )

  it.effect("wakes a bare token by trying each level, and rejects a token for no level", () =>
    Effect.gen(function* () {
      const token = yield* sealFirstTurn
      const woken = yield* WakeSave.make({ link: token, request: 1 }).effect
      assert.isTrue(AppMessage.is("SucceededWakeSave")(woken))
      if (AppMessage.is("SucceededWakeSave")(woken)) {
        assert.strictEqual(woken.request, 1)
        assert.strictEqual(woken.level.id, "first-step")
        assert.strictEqual(woken.session.root.turn, 1)
        yield* (yield* ForkGameVm).closeSession(woken.session.sessionId)
      }
      const failed = yield* WakeSave.make({ link: "#save=nope", request: 2 }).effect
      assert.deepStrictEqual(
        failed,
        AppMessage.FailedWakeSave({ request: 2, message: "Save did not resume: Too short to be a saved turn" })
      )
    })
  )

  it.effect("refuses a save link naming a different level, and plays on from a matching link", () =>
    Effect.gen(function* () {
      const token = yield* sealFirstTurn
      const wrong = yield* WakeSave.make({ link: `#save=${token}&level=crossfire`, request: 1 }).effect
      assert.isTrue(AppMessage.is("FailedWakeSave")(wrong))
      const woken = yield* WakeSave.make({ link: `#save=${token}&level=first-step`, request: 2 }).effect
      assert.isTrue(AppMessage.is("SucceededWakeSave")(woken))
      if (AppMessage.is("SucceededWakeSave")(woken)) {
        const vm = yield* ForkGameVm
        const next = yield* vm.step(woken.session.sessionId, woken.session.root.id, "E")
        assert.strictEqual(next.turn, 2)
        assert.strictEqual(next.status, "playing")
        yield* vm.closeSession(woken.session.sessionId)
      }
    })
  )
})

describe("save links", () => {
  it("normalizes what a player pastes into a save-link hash", () => {
    assert.strictEqual(saveHashOf("abc"), "#save=abc")
    assert.strictEqual(saveHashOf("#save=abc&level=x"), "#save=abc&level=x")
    assert.strictEqual(saveHashOf("http://h/p?level=a#save=abc"), "#save=abc")
    // A `?save=` page link keeps its level or custom level, whatever order its parameters come in.
    assert.strictEqual(saveHashOf("https://h/forkgame/?save=abc&level=x"), "#save=abc&level=x")
    assert.strictEqual(saveHashOf(" https://h/forkgame/?level=x&save=abc "), "#save=abc&level=x")
    assert.strictEqual(saveHashOf("https://h/forkgame/?save=abc&custom=eyJ9&utm=1"), "#save=abc&custom=eyJ9")
    assert.strictEqual(saveHashOf("https://h/forkgame/?save=abc#top"), "#save=abc")
    // A page link without a save is still read as a token, and fails as one.
    assert.strictEqual(saveHashOf("https://h/forkgame/?level=x"), "#save=https://h/forkgame/?level=x")
  })

  it.prop("never throws on any hash, and reads nothing from one that isn't a save link", [Schema.String], ([text]) => {
    const parsed = parseSaveLink(text)
    if (!text.replace(/^#/, "").startsWith("save=")) assert.isTrue(Option.isNone(parsed))
    assert.isTrue(Option.isNone(parseSaveLink(`#save=${text.replace(/[A-Za-z0-9_-]/g, "")}!`)))
    assert.doesNotThrow(() => parseSaveLink(`#save=${text}&level=${text}&custom=${text}`))
  })

  it.prop("reads no custom level from a malformed parameter", [Schema.String], ([text]) => {
    assert.doesNotThrow(() => decodeCustomLevel(text))
    assert.isTrue(Option.isNone(decodeCustomLevel(`${text}%`)))
  })

  it.prop(
    "round-trips a custom level, whatever its name, par and turns",
    {
      name: Schema.String,
      par: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 256 }))),
      maxTurns: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 256 })),
    },
    ({ maxTurns, name, par }) => {
      const custom = customLevel({ name, par, maxTurns })
      const param = encodeCustomLevel(custom)
      assert.match(param, /^[A-Za-z0-9_-]*$/)
      assert.deepStrictEqual(Option.getOrThrow(decodeCustomLevel(param)), custom)
    }
  )

  it("reads the original Forkgame's custom payload with its defaults, and never as a built-in level", () => {
    const legacy = (payload: object) => Buffer.from(JSON.stringify(payload)).toString("base64url")
    const tracksless = Option.getOrThrow(
      decodeCustomLevel(legacy({ grid: first.grid, maxTurns: 12, tracks: [], par: null }))
    )
    assert.deepStrictEqual(tracksless, customLevel({ maxTurns: 12 }))
    // Even a payload naming a built-in id plays as a custom level.
    const claimed = Option.getOrThrow(decodeCustomLevel(legacy({ ...first, id: "first-step", name: "First Step" })))
    assert.strictEqual(claimed.id, "custom")
    assert.strictEqual(claimed.name, "First Step")
    assert.strictEqual(claimed.par, first.par)
  })
})
