import { Option, Result, Schema } from "effect"
import { Base64Url } from "effect/encoding"

export const SealMagic = "FRKSEAL1"

const envelopeHeaderBytes = 8 + 16 + 32

const maxTokenChars = 512 * 1024

const magicBytes = new TextEncoder().encode(SealMagic)

export const envelopeIssue = (token: string): string | undefined => {
  if (token.length === 0 || token.length > maxTokenChars || !/^[A-Za-z0-9_-]+$/u.test(token)) {
    return "Expected a base64url bookmark"
  }

  const bytes = Base64Url.decode(token)

  if (Result.isFailure(bytes)) {
    return "Expected a base64url bookmark"
  }

  if (bytes.success.length <= envelopeHeaderBytes) {
    return "Too short to be a sealed continuation"
  }

  return magicBytes.every((byte, index) => bytes.success[index] === byte)
    ? undefined
    : `Expected a ${SealMagic} continuation envelope`
}

export const SealTokenSchema = Schema.String.check(Schema.makeFilter(envelopeIssue)).pipe(Schema.brand("SealToken"))

export type SealToken = typeof SealTokenSchema.Type

export const SessionIdSchema = Schema.String.pipe(Schema.brand("SessionId"))

export type SessionId = typeof SessionIdSchema.Type

export const sealInfo = (token: SealToken) => {
  const bytes = Result.getOrElse(Base64Url.decode(token), () => new Uint8Array())

  return { magic: new TextDecoder().decode(bytes.subarray(0, 8)), bytes: bytes.length }
}

export const StoryIdSchema = Schema.Literals(["glass-ledger", "room-4b"])

export type StoryId = typeof StoryIdSchema.Type

export const BookmarkSchema = Schema.Struct({
  token: SealTokenSchema,
  story: StoryIdSchema,
  edited: Schema.optionalKey(Schema.Literal(true)),
})

export type Bookmark = typeof BookmarkSchema.Type

const BookmarkParams = Schema.Struct({
  save: SealTokenSchema,
  story: Schema.optionalKey(StoryIdSchema),
  edited: Schema.optionalKey(Schema.String),
})

const decodeBookmarkParams = Schema.decodeUnknownOption(BookmarkParams)

const fragmentOf = (input: string) => {
  const trimmed = input.trim()
  const hashAt = trimmed.indexOf("#")
  const queryAt = trimmed.indexOf("?")

  if (hashAt !== -1) {
    return trimmed.slice(hashAt + 1)
  }

  if (queryAt !== -1) {
    return trimmed.slice(queryAt + 1)
  }

  return trimmed.startsWith("save=") ? trimmed : `save=${trimmed}`
}

export const bookmarkOf = (token: SealToken, story: StoryId, edited: string | undefined): Bookmark =>
  edited === "1" ? { token, story, edited: true } : { token, story }

export const parseBookmark = (input: string): Option.Option<Bookmark> => {
  const params = new URLSearchParams(fragmentOf(input))

  if (!params.has("save")) {
    return Option.none()
  }

  return Option.map(decodeBookmarkParams(Object.fromEntries(params)), ({ edited, save, story }) =>
    bookmarkOf(save, story ?? "glass-ledger", edited)
  )
}

export const formatBookmark = (bookmark: Bookmark): string => {
  const params = new URLSearchParams({ save: bookmark.token, story: bookmark.story })

  if (bookmark.edited === true) {
    params.set("edited", "1")
  }

  return `#${params.toString()}`
}

export const bookmarkQuery = (bookmark: Bookmark): string => `?${formatBookmark(bookmark).slice(1)}`

export const formatBytes = (bytes: number): string => bytes.toLocaleString("en-US")
