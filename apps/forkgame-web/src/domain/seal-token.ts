import { Effect, Option, Result, Schema, SchemaTransformation } from "effect"
import { Base64Url } from "effect/encoding"

import { InvalidSaveTokenError } from "./game-state.ts"
import { CustomLevelId, LevelSchema, PatrolTrackSchema } from "./level.ts"
import type { Level, LevelId } from "./level.ts"

export const SealMagic = "FRKSEAL1"

const envelopeHeaderBytes = 8 + 16 + 32

const maxTokenChars = 3_000_000

const magicBytes = new TextEncoder().encode(SealMagic)

const envelopeIssue = (token: string): string | undefined => {
  if (token.length === 0 || token.length > maxTokenChars || !/^[A-Za-z0-9_-]+$/u.test(token)) {
    return "Expected a base64url save token"
  }

  const bytes = Base64Url.decode(token)

  if (Result.isFailure(bytes)) {
    return "Expected a base64url save token"
  }

  if (bytes.success.length <= envelopeHeaderBytes) {
    return "Too short to be a saved turn"
  }

  return magicBytes.every((byte, index) => bytes.success[index] === byte) ? undefined : "Not a Forkgame saved turn"
}

export const SealTokenSchema = Schema.String.check(Schema.makeFilter(envelopeIssue)).pipe(Schema.brand("SealToken"))

export type SealToken = typeof SealTokenSchema.Type

export const sealInfo = (token: SealToken) => {
  const bytes = Result.getOrElse(Base64Url.decode(token), () => new Uint8Array())

  return { magic: new TextDecoder().decode(bytes.subarray(0, 8)), bytes: bytes.length }
}

const CustomLevelPayload = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  par: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  maxTurns: Schema.Int,
  grid: Schema.Array(Schema.String),
  tracks: Schema.optionalKey(Schema.Array(PatrolTrackSchema)),
})

export const CustomLevelParam = Schema.StringFromBase64Url.pipe(
  Schema.decodeTo(Schema.fromJsonString(CustomLevelPayload)),
  Schema.decodeTo(
    LevelSchema,
    SchemaTransformation.transform<typeof LevelSchema.Encoded, typeof CustomLevelPayload.Type>({
      decode: ({ tracks, ...payload }) => {
        const decoded = {
          id: CustomLevelId,
          name: payload.name ?? "Custom",
          par: payload.par ?? null,
          maxTurns: payload.maxTurns,
          grid: payload.grid,
        }

        return tracks === undefined || tracks.length === 0 ? decoded : { ...decoded, tracks }
      },
      encode: (level) => level,
    })
  )
)

const encodeCustomParam = Schema.encodeSync(CustomLevelParam)

const decodeCustomParam = Schema.decodeOption(CustomLevelParam)

export const encodeCustomLevel = (level: Level): string => encodeCustomParam(level)

export const decodeCustomLevel = (param: string): Option.Option<Level> => decodeCustomParam(param)

export interface SaveLink {
  readonly token: SealToken
  readonly levelId: Option.Option<string>
  readonly custom: Option.Option<Level>
}

const SaveLinkParams = Schema.Struct({
  save: SealTokenSchema,
  level: Schema.optionalKey(Schema.String),
  custom: Schema.optionalKey(CustomLevelParam),
})

const decodeSaveLinkParams = Schema.decodeUnknownOption(SaveLinkParams)

export const parseSaveLink = (hash: string): Option.Option<SaveLink> => {
  const raw = hash.replace(/^#/u, "")

  if (!raw.startsWith("save=")) {
    return Option.none()
  }

  const params = new URLSearchParams(raw)

  return Option.map(decodeSaveLinkParams(Object.fromEntries(params)), ({ custom, level, save }): SaveLink => ({
    token: save,
    levelId: Option.fromNullishOr(level),
    custom: Option.fromNullishOr(custom),
  }))
}

export const formatSaveLink = (token: SealToken, levelId: LevelId, custom: Option.Option<Level>): string => {
  const params = new URLSearchParams({ save: token, level: levelId })

  if (Option.isSome(custom)) {
    params.set("custom", encodeCustomLevel(custom.value))
  }

  return `#${params.toString()}`
}

const queryHashOf = (link: string): string | undefined => {
  const at = link.indexOf("?")

  if (at === -1) {
    return undefined
  }

  const query = new URLSearchParams(link.slice(at + 1))
  const save = query.get("save")

  if (save === null) {
    return undefined
  }

  const params = new URLSearchParams({ save })

  for (const name of ["level", "custom"] as const) {
    const value = query.get(name)

    if (value !== null) {
      params.set(name, value)
    }
  }

  return `#${params.toString()}`
}

export const saveHashOf = (text: string): string => {
  const trimmed = text.trim()
  const at = trimmed.indexOf("#")
  const fragment = at === -1 ? trimmed : trimmed.slice(at + 1)

  if (fragment.startsWith("save=")) {
    return `#${fragment}`
  }

  return queryHashOf(at === -1 ? trimmed : trimmed.slice(0, at)) ?? `#save=${fragment}`
}

export const parseSealToken = (input: string): Effect.Effect<SealToken, InvalidSaveTokenError> =>
  Option.match(parseSaveLink(saveHashOf(input)), {
    onSome: (link) => Effect.succeed(link.token),
    onNone: () => {
      const token = new URLSearchParams(saveHashOf(input).slice(1)).get("save") ?? ""

      return Effect.fail(new InvalidSaveTokenError({ message: envelopeIssue(token) ?? "Expected a saved turn link" }))
    },
  })
