/** Bookmark tokens and links: shape checks, parsing every way a bookmark arrives, and formatting it back. */
import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"

import {
  bookmarkQuery,
  envelopeIssue,
  formatBookmark,
  formatBytes,
  parseBookmark,
  SealToken,
  sealInfo,
  StoryId,
} from "#domain/SealToken"

import { fakeToken } from "./fixtures.ts"

const wellFormed = (text: string) =>
  text.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD")

describe("SealToken", () => {
  it("accepts a FRKSEAL1 envelope and rejects anything else, with a reason", () => {
    const token = fakeToken("x")
    assert.isUndefined(envelopeIssue(token))
    assert.strictEqual(envelopeIssue(""), "Expected a base64url bookmark")
    assert.strictEqual(envelopeIssue("not base64!"), "Expected a base64url bookmark")
    assert.strictEqual(envelopeIssue("RlJLU0VBTDE"), "Too short to be a sealed continuation")
    assert.strictEqual(envelopeIssue(token.replace(/^.{4}/, "AAAA")), "Expected a FRKSEAL1 continuation envelope")
    assert.isTrue(Schema.is(SealToken)(token))
    assert.isFalse(Schema.is(SealToken)("RlJLU0VBTDE"))
    assert.deepStrictEqual(sealInfo(token), { magic: "FRKSEAL1", bytes: 72 })
    assert.strictEqual(formatBytes(16139), "16,139")
  })

  it("reads a bookmark from a #save= hash, a pasted link, a ?save= query and a bare token", () => {
    const token = fakeToken("read")
    assert.deepStrictEqual(Option.getOrThrow(parseBookmark(`#save=${token}&story=glass-ledger`)), {
      token,
      story: "glass-ledger",
    })
    assert.deepStrictEqual(
      Option.getOrThrow(parseBookmark(`https://example.test/forkstory/#save=${token}&story=room-4b`)),
      { token, story: "room-4b" }
    )
    assert.deepStrictEqual(Option.getOrThrow(parseBookmark(`/forkstory/?save=${token}&story=room-4b`)), {
      token,
      story: "room-4b",
    })
    // A bare token or link without story defaults to Story I (glass-ledger).
    assert.deepStrictEqual(Option.getOrThrow(parseBookmark(`  ${token}  `)), { token, story: "glass-ledger" })
    assert.isTrue(Option.isNone(parseBookmark("#story=room-4b")))
    assert.isTrue(Option.isNone(parseBookmark(`#save=${token}&story=nowhere`)))
    assert.isTrue(Option.isNone(parseBookmark("#save=%E0%A4%A")))
  })

  it("marks a bookmark of an edited script with edited=1, and reads it back; links without it stay unmarked", () => {
    const token = fakeToken("edited")
    const bookmark = { token, story: "room-4b" as const, edited: true as const }
    assert.strictEqual(formatBookmark(bookmark), `#save=${token}&story=room-4b&edited=1`)
    assert.strictEqual(bookmarkQuery(bookmark), `?save=${token}&story=room-4b&edited=1`)
    assert.deepStrictEqual(Option.getOrThrow(parseBookmark(formatBookmark(bookmark))), bookmark)
    assert.deepStrictEqual(Option.getOrThrow(parseBookmark(`#save=${token}&story=glass-ledger&edited=0`)), {
      token,
      story: "glass-ledger",
    })
  })

  it.prop(
    "formats a bookmark that parses back to itself, as a hash and as a query",
    { body: Schema.String, story: StoryId },
    ({ body, story }) => {
      const token = fakeToken(body)
      const bookmark = { token, story }
      const hash = formatBookmark(bookmark)
      assert.isTrue(hash.startsWith(`#save=${token}&story=${story}`))
      const parsed = Option.getOrThrow(parseBookmark(hash))
      assert.strictEqual(parsed.token, token)
      assert.strictEqual(parsed.story, story)
      assert.deepStrictEqual(parseBookmark(bookmarkQuery(bookmark)), parseBookmark(hash))
    }
  )

  it.prop(
    "never throws on any text, and reads nothing from text without a save parameter",
    [Schema.String],
    ([text]) => {
      assert.doesNotThrow(() => parseBookmark(text))
      assert.doesNotThrow(() => parseBookmark(`#save=${text}&story=${text}`))
      assert.isTrue(Option.isNone(parseBookmark(`#story=${encodeURIComponent(wellFormed(text))}`)))
      assert.isTrue(Option.isNone(parseBookmark(`#save=${text.replace(/[A-Za-z0-9_-]/g, "")}!`)))
    }
  )
})
