import { UiSchema } from "@effect/ui"
import { Dialog } from "@effect/ui-kit"
import { Html, HtmlCommand } from "@effect/ui/html"
import { Function, Schema } from "effect"

import { kilobytes, Workflows } from "#domain/catalog"
import { SealCardSchema } from "#domain/seal-token"
import type { SealCard } from "#domain/seal-token"

export const CopyTargetSchema = Schema.Literals(["hash", "preview", "token"])

export type CopyTarget = typeof CopyTargetSchema.Type

export const NoticeToneSchema = Schema.Literals(["ok", "warn", "error"])

export type NoticeTone = typeof NoticeToneSchema.Type

export const DialogNoticeSchema = Schema.Struct({ text: Schema.String, tone: NoticeToneSchema })

export type DialogNotice = typeof DialogNoticeSchema.Type

export const SealDialogMessage = UiSchema.TaggedEnum({
  UpdatedWakeText: { text: Schema.String },

  RequestedWake: {},
  ClickedCopy: { target: CopyTargetSchema },

  RequestedSelectLink: { target: CopyTargetSchema },
  CompletedSelectLink: {},
  RequestedCloseDialog: {},
})

export type SealMessage = typeof SealDialogMessage.Type

export const SealDialogEvents = UiSchema.TaggedEnum({
  RequestedCopy: { text: Schema.String, what: Schema.String },
  RequestedWake: { text: Schema.String },
  RequestedClose: {},
})

export type SealEvents = typeof SealDialogEvents.Type

export const SealDialogPropsSchema = Schema.Struct({
  open: Schema.Boolean,
  seal: Schema.NullOr(SealCardSchema),
  sealing: Schema.Boolean,
  waking: Schema.Boolean,
  notice: Schema.NullOr(DialogNoticeSchema),
})

export type SealDialogProps = typeof SealDialogPropsSchema.Type

export const SealDialogModelSchema = Schema.Struct({ draft: Schema.String })

export type SealDialogModel = typeof SealDialogModelSchema.Type

const SealDialogDef = Html.component({
  name: "SealDialog",
  props: SealDialogPropsSchema,
  model: SealDialogModelSchema,
  message: SealDialogMessage,
  events: SealDialogEvents,

  restore: false,
})

const copyTexts = (seal: SealCard): Readonly<Record<CopyTarget, { readonly text: string; readonly what: string }>> => ({
  hash: { text: seal.hashLink, what: "the shareable link" },
  preview: { text: seal.previewLink, what: "the query link" },
  token: { text: seal.token, what: "the raw snapshot token" },
})

const linkRefs = {
  hash: Html.ref("SealHashLink", "input"),
  preview: Html.ref("SealPreviewLink", "input"),
  token: Html.ref("SealToken", "input"),
} as const

const LinkRow = (
  h: Html.H<SealMessage>,
  options: {
    readonly target: CopyTarget
    readonly label: string
    readonly hint: string
    readonly value: string
    readonly primary?: boolean
  }
) =>
  h.div
    .key(`link-${options.target}`)
    .class("seal-link-row")
    .children(
      h.label
        .class("seal-link-label")
        .attr("for", `seal-${options.target}`)
        .children(
          h.span.class("seal-link-name").children(options.label),
          h.span.class("seal-link-hint").children(options.hint)
        ),
      h.div.class("seal-link-field").children(
        h.input
          .ref(linkRefs[options.target])
          .class("seal-link-input", "mono")
          .attrs({ id: `seal-${options.target}`, readonly: "", spellcheck: "false" })
          .value(options.value)
          .on("focus", () => SealDialogMessage.RequestedSelectLink({ target: options.target }))
          .on("click", SealDialogMessage.RequestedSelectLink({ target: options.target })),
        h.button
          .class("btn", options.primary === true ? "btn-primary" : "btn-quiet")
          .attrs({ type: "button", "data-copy": options.target })
          .on("click", SealDialogMessage.ClickedCopy({ target: options.target }))
          .children("Copy")
      )
    )

const Envelope = (h: Html.H<SealMessage>, seal: SealCard | null, sealing: boolean) => {
  if (sealing) {
    return h.p.class("seal-pending").attrs({ role: "status" }).children("Freezing the paused step…")
  }

  if (seal === null) {
    return h.p
      .class("seal-pending")
      .children("Nothing frozen yet. Click Freeze to URL on any paused step, or paste a saved link below.")
  }

  return [
    h.dl
      .key("header")
      .class("envelope-header")
      .children(
        h.div
          .class("env-cell", "env-format")
          .children(h.dt("Snapshot format"), h.dd.class("seal-magic").children("Encrypted ForkScript continuation")),
        h.div
          .class("env-cell", "env-bytes")
          .children(
            h.dt("Bytes"),
            h.dd
              .class("mono", "tabular", "seal-bytes")
              .children(`${seal.bytes.toLocaleString("en-US")} B · ${kilobytes(seal.bytes)}`)
          ),
        h.div
          .class("env-cell", "env-workflow")
          .children(h.dt("Workflow"), h.dd.class("mono").children(seal.workflowId)),
        h.div
          .class("env-cell", "env-paused")
          .children(
            h.dt("Paused at"),
            h.dd
              .class("mono", "tabular", "seal-captured")
              .children(`Step ${seal.step} · line ${seal.line} · flow.ask("${seal.askId}")`)
          ),
        h.div
          .class("env-cell", "env-from")
          .children(h.dt("From"), h.dd.children(`${seal.origin} · ${Workflows[seal.workflowId].title}`))
      ),
    h.div
      .key("links")
      .class("seal-links")
      .children(
        LinkRow(h, {
          target: "hash",
          label: "Shareable link (#save=)",
          hint: "stays in the URL hash · never sent to the server",
          value: seal.hashLink,
          primary: true,
        }),
        h.details
          .key("more-links")
          .class("seal-more")
          .children(
            h.summary.class("seal-more-toggle").children("Raw snapshot token & other links"),
            h.div.class("seal-more-body").children(
              LinkRow(h, {
                target: "preview",
                label: "Query link (?save=)",
                hint:
                  seal.previewLink.length > 16_384
                    ? "Too long for Cloudflare. Share the #save= link above."
                    : "Sent to the server. The local gateway can preview this step.",
                value: seal.previewLink,
              }),
              LinkRow(h, {
                target: "token",
                label: "Raw snapshot token",
                hint: "base64url snapshot payload",
                value: seal.token,
              })
            )
          )
      ),
  ]
}

export const SealDialog = SealDialogDef.make({
  init: () => ({ draft: "" }),
  update: {
    UpdatedWakeText: ($, { text }) => $.evolve({ draft: text }),
    RequestedWake: ($) =>
      $.props.waking || $.model.draft.trim() === ""
        ? $.model
        : $.emit(SealDialogEvents.RequestedWake({ text: $.model.draft.trim() })),
    ClickedCopy: ($, { target }) =>
      $.props.seal === null ? $.model : $.emit(SealDialogEvents.RequestedCopy(copyTexts($.props.seal)[target])),
    RequestedSelectLink: ($, { target }) =>
      $.set($.model).run(HtmlCommand.select(linkRefs[target], () => SealDialogMessage.CompletedSelectLink())),
    CompletedSelectLink: ($) => $.model,
    RequestedCloseDialog: ($) => $.emit(SealDialogEvents.RequestedClose()),
  },
  view: (h, model) => {
    const { notice, open, seal, sealing, waking } = h.props

    return Dialog(h, {
      props: { open },
      onEmit: {
        RequestedOpen: Function.constUndefined,
        RequestedClose: () => SealDialogMessage.RequestedCloseDialog(),
        Settled: Function.constUndefined,
      },
      view: (dialog) =>
        h.div.class("seal-host").children(
          dialog.portal(h.div)?.children(
            dialog.backdrop(h.div.class("dialog-backdrop", "seal-backdrop")),
            dialog.viewport(h.div.class("dialog-viewport", "seal-viewport")).children(
              dialog
                .popup(h.div.class("dialog-popup", "seal-popup"))
                .attr("data-busy", sealing || waking ? "true" : undefined)
                .children(
                  h.header
                    .class("seal-head")
                    .children(
                      h.p.class("eyebrow").children("Frozen Continuation"),
                      dialog.title(h.h2.class("seal-title")).children("Freeze & Restore URL"),
                      dialog
                        .description(h.p.class("seal-lede"))
                        .children(
                          "Serialize this paused call stack, its local variables, and ledger state into a shareable URL. ",
                          "Opening it resumes at the exact paused line without replaying intake."
                        ),
                      dialog
                        .close(h.button.class("dialog-x", "seal-x"))
                        .attrs({ type: "button", "aria-label": "Close save and restore dialog" })
                        .children(h.span.attr("aria-hidden", "true").children("×"))
                    ),
                  h.section
                    .class("seal-envelope")
                    .attr("aria-label", "Saved snapshot")
                    .children(Envelope(h, seal, sealing)),
                  h.section
                    .class("seal-wake")
                    .attr("aria-label", "Restore a frozen link")
                    .children(
                      h.label.class("seal-wake-label").attr("for", "wake-text").children("Restore a frozen link"),
                      h.textarea
                        .class("seal-input", "mono")
                        .attrs({
                          id: "wake-text",
                          rows: "3",
                          spellcheck: "false",
                          placeholder: "Paste a frozen link or a raw snapshot token",
                          "aria-keyshortcuts": "Enter",
                        })
                        .value(model.draft)
                        .on("input", ({ value }) => SealDialogMessage.UpdatedWakeText({ text: value }))
                        .on(
                          "keydown",
                          ({ composing, key, shift }) =>
                            key === "Enter" && !shift && !composing ? SealDialogMessage.RequestedWake() : undefined,
                          { preventDefault: true }
                        ),
                      h.div.class("seal-actions").children(
                        h.p
                          .class("seal-notice", notice !== null && `tone-${notice.tone}`)
                          .attrs({ role: "status", "aria-live": "polite", "data-tone": notice?.tone })
                          .children(notice?.text ?? ""),
                        h.button
                          .class("btn", "btn-primary", "restore-submit")
                          .attrs({
                            type: "button",
                            disabled: waking || model.draft.trim() === "" ? "" : undefined,
                          })
                          .on("click", SealDialogMessage.RequestedWake())
                          .children(waking ? "Restoring…" : "Restore URL"),
                        dialog.close(h.button.class("btn", "btn-quiet")).attr("type", "button").children("Close")
                      )
                    )
                )
            )
          )
        ),
    })
  },
})
