import { Effect, Option, Result, Schema, SchemaTransformation } from "effect"
import { Base64Url } from "effect/encoding"

import { InvalidSaveTokenError } from "./GameState.ts"
import { CustomLevelId, Level, type LevelId, PatrolTrack } from "./Level.ts"

/** The 8 magic bytes every ForkScript continuation envelope starts with. */
export const SealMagic = "FRKSEAL1"

// MAGIC (8) || nonce (16) || HMAC-SHA256 tag (32) || ciphertext: anything shorter can't hold a continuation.
const envelopeHeaderBytes = 8 + 16 + 32
const maxTokenChars = 3_000_000
const magicBytes = new TextEncoder().encode(SealMagic)

const envelopeIssue = (token: string): string | undefined => {
  if (token.length === 0 || token.length > maxTokenChars || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return "Expected a base64url save token"
  }
  const bytes = Base64Url.decode(token)
  if (Result.isFailure(bytes)) return "Expected a base64url save token"
  if (bytes.success.length <= envelopeHeaderBytes) return "Too short to be a saved turn"
  return magicBytes.every((byte, index) => bytes.success[index] === byte) ? undefined : "Not a Forkgame saved turn"
}

/**
 * A portable continuation: the base64url (unpadded) of a sealed ForkScript continuation envelope, exactly as
 * `k.toBytes().toBase64({ alphabet: "base64url", omitPadding: true })` writes it in the guest. The envelope is
 * encrypted and authenticated, so only a VM holding the game's continuation key can open it.
 */
export const SealToken = Schema.String.check(Schema.makeFilter(envelopeIssue)).pipe(Schema.brand("SealToken"))
export type SealToken = typeof SealToken.Type

/** What a sealed envelope reveals without its key: its magic and size. */
export const sealInfo = (token: SealToken): { readonly magic: string; readonly bytes: number } => {
  const bytes = Result.getOrElse(Base64Url.decode(token), () => new Uint8Array())
  return { magic: new TextDecoder().decode(bytes.subarray(0, 8)), bytes: bytes.length }
}

// ---------------------------------------------------------------------------------------------------------------
// Custom levels in links
// ---------------------------------------------------------------------------------------------------------------

/**
 * A custom level as a link carries it. The original Forkgame wrote only `{ grid, maxTurns, tracks, par }`
 * (`forkgame/src/app.js`), with `tracks` left out when there were none; this app writes the whole level. Both read.
 */
const CustomLevelPayload = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  par: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  maxTurns: Schema.Int,
  grid: Schema.Array(Schema.String),
  tracks: Schema.optionalKey(Schema.Array(PatrolTrack)),
})

/**
 * A custom level's `custom=` link parameter: base64url (UTF-8) JSON of its payload. Decoding fills in what the
 * original Forkgame left out with the defaults it used (`name: "Custom"`, `par: null`, no patrols), and always gives
 * the level the custom id: content from a link never plays, seals or records a best as a built-in level.
 */
export const CustomLevelParam = Schema.StringFromBase64Url.pipe(
  Schema.decodeTo(Schema.fromJsonString(CustomLevelPayload)),
  Schema.decodeTo(
    Level,
    SchemaTransformation.transform<typeof Level.Encoded, typeof CustomLevelPayload.Type>({
      decode: (payload) => ({
        id: CustomLevelId,
        name: payload.name ?? "Custom",
        par: payload.par ?? null,
        maxTurns: payload.maxTurns,
        grid: payload.grid,
        ...(payload.tracks === undefined || payload.tracks.length === 0 ? {} : { tracks: payload.tracks }),
      }),
      encode: (level) => level,
    })
  )
)

const encodeCustomParam = Schema.encodeSync(CustomLevelParam)
const decodeCustomParam = Schema.decodeOption(CustomLevelParam)

/** A custom level as its `custom=` link parameter. */
export const encodeCustomLevel = (level: Level): string => encodeCustomParam(level)

/** Decodes a `custom=` link parameter (this app's or the original Forkgame's), or nothing when it isn't a level. */
export const decodeCustomLevel = (param: string): Option.Option<Level> => decodeCustomParam(param)

// ---------------------------------------------------------------------------------------------------------------
// Save links
// ---------------------------------------------------------------------------------------------------------------

/**
 * A save link's hash, compatible with the original Forkgame: `#save=TOKEN&level=ID`, plus `&custom=...` for a
 * custom level. A bare `#save=TOKEN` names no level, so waking it tries each built-in level.
 */
export interface SaveLink {
  readonly token: SealToken
  readonly levelId: Option.Option<string>
  readonly custom: Option.Option<Level>
}

const SaveLinkParams = Schema.Struct({
  save: SealToken,
  level: Schema.optionalKey(Schema.String),
  custom: Schema.optionalKey(CustomLevelParam),
})
const decodeSaveLinkParams = Schema.decodeUnknownOption(SaveLinkParams)

/**
 * Reads a save link from a location hash. Total: `URLSearchParams` never throws on a malformed escape such as
 * `%ZZ` (it keeps the text as written), and the parameters are a Schema, so anything malformed is `None`.
 */
export const parseSaveLink = (hash: string): Option.Option<SaveLink> => {
  const raw = hash.replace(/^#/, "")
  if (!raw.startsWith("save=")) return Option.none()
  const params = new URLSearchParams(raw)
  return Option.map(decodeSaveLinkParams(Object.fromEntries(params)), ({ custom, level, save }): SaveLink => ({
    token: save,
    levelId: Option.fromNullishOr(level),
    custom: Option.fromNullishOr(custom),
  }))
}

/** Writes the hash of a save link. */
export const formatSaveLink = (token: SealToken, levelId: LevelId, custom: Option.Option<Level>): string => {
  const params = new URLSearchParams({ save: token, level: levelId })
  if (Option.isSome(custom)) params.set("custom", encodeCustomLevel(custom.value))
  return `#${params.toString()}`
}

/** The parameters of a link's query string (`?save=…&level=…`) that a save link carries, as a save-link hash. */
const queryHashOf = (link: string): string | undefined => {
  const at = link.indexOf("?")
  if (at < 0) return undefined
  const query = new URLSearchParams(link.slice(at + 1))
  const save = query.get("save")
  if (save === null) return undefined
  const params = new URLSearchParams({ save })
  for (const name of ["level", "custom"] as const) {
    const value = query.get(name)
    if (value !== null) params.set(name, value)
  }
  return `#${params.toString()}`
}

/**
 * A pasted save link as a save-link hash: a `#save=` link or hash, a `?save=` page link (the server-rendered form,
 * with its `&level=` or `&custom=`), or a bare token.
 */
export const saveHashOf = (text: string): string => {
  const trimmed = text.trim()
  const at = trimmed.indexOf("#")
  const fragment = at >= 0 ? trimmed.slice(at + 1) : trimmed
  if (fragment.startsWith("save=")) return `#${fragment}`
  return queryHashOf(at >= 0 ? trimmed.slice(0, at) : trimmed) ?? `#save=${fragment}`
}

/** Decodes a pasted token, a bare `#save=` hash, or a full save link's hash. */
export const parseSealToken = (input: string): Effect.Effect<SealToken, InvalidSaveTokenError> =>
  Option.match(parseSaveLink(saveHashOf(input)), {
    onSome: (link) => Effect.succeed(link.token),
    onNone: () => {
      const token = new URLSearchParams(saveHashOf(input).slice(1)).get("save") ?? ""
      return Effect.fail(new InvalidSaveTokenError({ message: envelopeIssue(token) ?? "Expected a saved turn link" }))
    },
  })
