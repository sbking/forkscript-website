import { Option, Result, Schema } from "effect"
import { Base64Url } from "effect/encoding"

/** The 8 magic bytes every ForkScript continuation envelope starts with. */
export const SealMagic = "FRKSEAL1"

// MAGIC (8) || nonce (16) || HMAC-SHA256 tag (32) || ciphertext: anything shorter can't hold a continuation.
const envelopeHeaderBytes = 8 + 16 + 32
const maxTokenChars = 512 * 1024
const magicBytes = new TextEncoder().encode(SealMagic)

/** Why `token` isn't a sealed continuation, or `undefined` when it is shaped like one. */
export const envelopeIssue = (token: string): string | undefined => {
  if (token.length === 0 || token.length > maxTokenChars || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return "Expected a base64url bookmark"
  }
  const bytes = Base64Url.decode(token)
  if (Result.isFailure(bytes)) return "Expected a base64url bookmark"
  if (bytes.success.length <= envelopeHeaderBytes) return "Too short to be a sealed continuation"
  return magicBytes.every((byte, index) => bytes.success[index] === byte)
    ? undefined
    : `Expected a ${SealMagic} continuation envelope`
}

/**
 * A portable continuation: the unpadded base64url of a sealed ForkScript envelope, exactly as the guest writes
 * `k.toBytes()`. The envelope is encrypted and authenticated, so only a VM holding the story's key opens it.
 */
export const SealToken = Schema.String.check(Schema.makeFilter(envelopeIssue)).pipe(Schema.brand("SealToken"))
export type SealToken = typeof SealToken.Type

/** An open VM session's identifier. */
export const SessionId = Schema.String.pipe(Schema.brand("SessionId"))
export type SessionId = typeof SessionId.Type

/** What an envelope reveals without its key: its magic and its size. */
export const sealInfo = (token: SealToken): { readonly magic: string; readonly bytes: number } => {
  const bytes = Result.getOrElse(Base64Url.decode(token), () => new Uint8Array())
  return { magic: new TextDecoder().decode(bytes.subarray(0, 8)), bytes: bytes.length }
}

/** The two stories. Their ids are what links, tabs and routes carry. */
export const StoryId = Schema.Literals(["glass-ledger", "room-4b"])
export type StoryId = typeof StoryId.Type

/**
 * A bookmark: a sealed continuation and the story it belongs to. `edited` marks a bookmark sealed from an edited
 * script, whose running code the page has no attached source for; it is absent otherwise.
 */
export const Bookmark = Schema.Struct({
  token: SealToken,
  story: StoryId,
  edited: Schema.optionalKey(Schema.Literal(true)),
})
export type Bookmark = typeof Bookmark.Type

const BookmarkParams = Schema.Struct({
  save: SealToken,
  story: Schema.optionalKey(StoryId),
  edited: Schema.optionalKey(Schema.String),
})
const decodeBookmarkParams = Schema.decodeUnknownOption(BookmarkParams)

/**
 * Reads a bookmark from a location hash, a pasted link, or a bare token. Total: `URLSearchParams` never throws on a
 * malformed escape, and the parameters are a Schema, so anything malformed is `None`. A link that names no story
 * defaults to Story I (`glass-ledger`).
 */
export const parseBookmark = (input: string): Option.Option<Bookmark> => {
  const trimmed = input.trim()
  const hashAt = trimmed.indexOf("#")
  const queryAt = trimmed.indexOf("?")
  const fragment =
    hashAt >= 0
      ? trimmed.slice(hashAt + 1)
      : queryAt >= 0
        ? trimmed.slice(queryAt + 1)
        : trimmed.startsWith("save=")
          ? trimmed
          : `save=${trimmed}`
  const params = new URLSearchParams(fragment)
  if (!params.has("save")) return Option.none()
  return Option.map(decodeBookmarkParams(Object.fromEntries(params)), ({ edited, save, story }): Bookmark => ({
    token: save,
    story: story ?? "glass-ledger",
    ...(edited === "1" ? { edited: true as const } : {}),
  }))
}

/**
 * The hash a bookmark link carries: `#save=TOKEN&story=ID`, plus `&edited=1` for a passage sealed from an edited
 * script.
 */
export const formatBookmark = (bookmark: Bookmark): string => {
  const params = new URLSearchParams({ save: bookmark.token, story: bookmark.story })
  if (bookmark.edited === true) params.set("edited", "1")
  return `#${params.toString()}`
}

/** The same bookmark as a query (`?save=...`), which reaches the server, so the first response already shows it. */
export const bookmarkQuery = (bookmark: Bookmark): string => `?${formatBookmark(bookmark).slice(1)}`

/** `16,139` */
export const formatBytes = (bytes: number): string => bytes.toLocaleString("en-US")
