import { Effect, Option, Result, Schema } from "effect"
import { Base64Url } from "effect/encoding"

import { InvalidSaveTokenError, NodeId, WorkflowId } from "./Flow.ts"

/** The 8 magic bytes every ForkScript continuation envelope starts with. */
export const SealMagic = "FRKSEAL1"

// MAGIC (8) || nonce (16) || HMAC-SHA256 tag (32) || ciphertext: anything shorter can't hold a continuation.
const envelopeHeaderBytes = 8 + 16 + 32
const maxTokenChars = 1_000_000
const magicBytes = new TextEncoder().encode(SealMagic)

const envelopeIssue = (token: string): string | undefined => {
  if (token.length === 0 || token.length > maxTokenChars || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return "Expected a base64url FRKSEAL1 token"
  }
  const bytes = Base64Url.decode(token)
  if (Result.isFailure(bytes)) return "Expected a base64url FRKSEAL1 token"
  if (bytes.success.length <= envelopeHeaderBytes) return "Too short to be a sealed continuation"
  return magicBytes.every((byte, index) => bytes.success[index] === byte)
    ? undefined
    : `Expected a ${SealMagic} continuation envelope`
}

/**
 * A portable continuation: the base64url (unpadded) of a ForkScript `FRKSEAL1` envelope, exactly as
 * `k.toBytes().toBase64({ alphabet: "base64url", omitPadding: true })` writes it in the guest. The envelope is
 * encrypted and authenticated, so only a VM holding ForkFlow's continuation key can open it.
 */
export const SealToken = Schema.String.check(Schema.makeFilter(envelopeIssue)).pipe(Schema.brand("SealToken"))
export type SealToken = typeof SealToken.Type

/** What a sealed envelope reveals without its key: its magic and size. */
export const sealInfo = (token: SealToken): { readonly magic: string; readonly bytes: number } => {
  const bytes = Result.getOrElse(Base64Url.decode(token), () => new Uint8Array())
  return { magic: new TextDecoder().decode(bytes.subarray(0, 8)), bytes: bytes.length }
}

/** A save link's parameters: the token, and the workflow it was sealed in when the link names one. */
export interface SaveLink {
  readonly token: SealToken
  readonly workflowId: Option.Option<WorkflowId>
}

const SaveLinkParams = Schema.Struct({ save: SealToken, wf: Schema.optionalKey(WorkflowId) })
const decodeSaveLinkParams = Schema.decodeUnknownOption(SaveLinkParams)

const paramsOf = (text: string): URLSearchParams => {
  const trimmed = text.trim()
  const hash = trimmed.indexOf("#save=")
  if (hash >= 0) return new URLSearchParams(trimmed.slice(hash + 1))
  const query = trimmed.indexOf("?")
  if (query >= 0) return new URLSearchParams(trimmed.slice(query + 1).split("#")[0] ?? "")
  return trimmed.startsWith("save=") ? new URLSearchParams(trimmed) : new URLSearchParams({ save: trimmed })
}

/**
 * Reads a save link from pasted text: a `#save=` hash link, a `?save=` preview link, a bare `save=` fragment or a
 * bare token. Total: `URLSearchParams` never throws, and the parameters are a Schema, so anything else is `None`.
 */
export const parseSaveLink = (text: string): Option.Option<SaveLink> =>
  Option.map(decodeSaveLinkParams(Object.fromEntries(paramsOf(text))), ({ save, wf }): SaveLink => ({
    token: save,
    workflowId: Option.fromNullishOr(wf),
  }))

/** Decodes pasted text into a save link, or says why it isn't one. */
export const parseSaveInput = (text: string): Effect.Effect<SaveLink, InvalidSaveTokenError> =>
  Option.match(parseSaveLink(text), {
    onSome: Effect.succeed,
    onNone: () =>
      Effect.fail(
        new InvalidSaveTokenError({
          message: envelopeIssue(paramsOf(text).get("save") ?? "") ?? "Expected a sealed continuation token",
        })
      ),
  })

/** The `#save=` hash of a seal link: the token never reaches a server. */
export const saveHash = (token: SealToken, workflowId: WorkflowId): string =>
  `#${new URLSearchParams({ save: token, wf: workflowId }).toString()}`

/** The `?save=` search of a preview link, which the server renders. */
export const saveSearch = (token: SealToken, workflowId: WorkflowId): string =>
  `?${new URLSearchParams({ wf: workflowId, save: token }).toString()}`

/** What the seal dialog shows for one seal: the envelope's header, where it was captured, and its links. */
export const SealCard = Schema.Struct({
  token: SealToken,
  /** The node it froze, in the session it was frozen from: Freeze buttons badge its size only while they target it. */
  nodeId: NodeId,
  magic: Schema.String,
  bytes: Schema.Int,
  workflowId: WorkflowId,
  askId: Schema.String,
  step: Schema.Int,
  line: Schema.Int,
  /** Which folio it was sealed from: `Ledger Run`, `Scenario A`, `Scenario B` or `Audit root`. */
  origin: Schema.String,
  /** The `#save=` link: wakes in the browser, never sent to a server. */
  hashLink: Schema.String,
  /** The `?save=` link: the server wakes it to render a preview, then the browser wakes it live. */
  previewLink: Schema.String,
})
export type SealCard = typeof SealCard.Type
