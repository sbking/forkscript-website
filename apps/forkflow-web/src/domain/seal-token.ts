import { Effect, Option, Result, Schema } from "effect"
import { Base64Url } from "effect/encoding"

import { InvalidSaveTokenError, NodeIdSchema, WorkflowIdSchema } from "./flow.ts"
import type { WorkflowId } from "./flow.ts"

export const SealMagic = "FRKSEAL1"

const envelopeHeaderBytes = 8 + 16 + 32

const maxTokenChars = 1_000_000

const magicBytes = new TextEncoder().encode(SealMagic)

const envelopeIssue = (token: string): string | undefined => {
  if (token.length === 0 || token.length > maxTokenChars || !/^[A-Za-z0-9_-]+$/u.test(token)) {
    return "Expected a base64url snapshot token"
  }

  const bytes = Base64Url.decode(token)

  if (Result.isFailure(bytes)) {
    return "Expected a base64url snapshot token"
  }

  if (bytes.success.length <= envelopeHeaderBytes) {
    return "Too short to be a sealed continuation"
  }

  return magicBytes.every((byte, index) => bytes.success[index] === byte)
    ? undefined
    : "Expected an encrypted ForkScript continuation"
}

export const SealTokenSchema = Schema.String.check(Schema.makeFilter(envelopeIssue)).pipe(Schema.brand("SealToken"))

export type SealToken = typeof SealTokenSchema.Type

export const sealInfo = (token: SealToken) => {
  const bytes = Result.getOrElse(Base64Url.decode(token), () => new Uint8Array())

  return { magic: new TextDecoder().decode(bytes.subarray(0, 8)), bytes: bytes.length }
}

export interface SaveLink {
  readonly token: SealToken
  readonly workflowId: Option.Option<WorkflowId>
}

const SaveLinkParams = Schema.Struct({ save: SealTokenSchema, wf: Schema.optionalKey(WorkflowIdSchema) })

const decodeSaveLinkParams = Schema.decodeUnknownOption(SaveLinkParams)

const paramsOf = (text: string): URLSearchParams => {
  const trimmed = text.trim()
  const hash = trimmed.indexOf("#save=")

  if (hash !== -1) {
    return new URLSearchParams(trimmed.slice(hash + 1))
  }

  const query = trimmed.indexOf("?")

  if (query !== -1) {
    return new URLSearchParams(trimmed.slice(query + 1).split("#")[0] ?? "")
  }

  return trimmed.startsWith("save=") ? new URLSearchParams(trimmed) : new URLSearchParams({ save: trimmed })
}

export const parseSaveLink = (text: string): Option.Option<SaveLink> =>
  Option.map(decodeSaveLinkParams(Object.fromEntries(paramsOf(text))), ({ save, wf }): SaveLink => ({
    token: save,
    workflowId: Option.fromNullishOr(wf),
  }))

export const parseSaveInput = (text: string): Effect.Effect<SaveLink, InvalidSaveTokenError> =>
  Effect.fromOption(
    parseSaveLink(text),
    () =>
      new InvalidSaveTokenError({
        message: envelopeIssue(paramsOf(text).get("save") ?? "") ?? "Expected a sealed continuation token",
      })
  )

export const saveHash = (token: SealToken, workflowId: WorkflowId): string =>
  `#${new URLSearchParams({ save: token, wf: workflowId }).toString()}`

export const saveSearch = (token: SealToken, workflowId: WorkflowId): string =>
  `?${new URLSearchParams({ wf: workflowId, save: token }).toString()}`

export const SealCardSchema = Schema.Struct({
  token: SealTokenSchema,

  nodeId: NodeIdSchema,
  bytes: Schema.Int,
  workflowId: WorkflowIdSchema,
  askId: Schema.String,
  step: Schema.Int,
  line: Schema.Int,

  origin: Schema.String,

  hashLink: Schema.String,

  previewLink: Schema.String,
})

export type SealCard = typeof SealCardSchema.Type
