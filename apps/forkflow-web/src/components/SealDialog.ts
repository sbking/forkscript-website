import { UiSchema } from "@effect/ui"
import { Dialog } from "@effect/ui-kit"
import { Html, HtmlCommand } from "@effect/ui/html"
import { Schema } from "effect"

import { kilobytes, Workflows } from "#domain/Catalog"
import { SealCard } from "#domain/SealToken"

export const CopyTarget = Schema.Literals(["hash", "preview", "token"])
export type CopyTarget = typeof CopyTarget.Type

/** How the dialog's one status line reads: a copy or a restore that worked, a clipboard that isn't there, or a failure. */
export const NoticeTone = Schema.Literals(["ok", "warn", "error"])
export type NoticeTone = typeof NoticeTone.Type

export const DialogNotice = Schema.Struct({ text: Schema.String, tone: NoticeTone })
export type DialogNotice = typeof DialogNotice.Type

export const SealDialogMessage = UiSchema.TaggedEnum({
  UpdatedWakeText: { text: Schema.String },
  /** The Restore state button and Enter in the paste box. */
  RequestedWake: {},
  ClickedCopy: { target: CopyTarget },
  /** A click or focus on a read-only link or token field: its whole text is selected, ready to copy by hand. */
  RequestedSelectLink: { target: CopyTarget },
  CompletedSelectLink: {},
  RequestedCloseDialog: {},
})
export type SealDialogMessage = typeof SealDialogMessage.Type

/** The dialog asks its parent to copy a link, restore pasted text, or close. */
export const SealDialogEvents = UiSchema.TaggedEnum({
  RequestedCopy: { text: Schema.String, what: Schema.String },
  RequestedWake: { text: Schema.String },
  RequestedClose: {},
})
export type SealDialogEvents = typeof SealDialogEvents.Type

export const SealDialogProps = Schema.Struct({
  open: Schema.Boolean,
  seal: Schema.NullOr(SealCard),
  sealing: Schema.Boolean,
  waking: Schema.Boolean,
  notice: Schema.NullOr(DialogNotice),
})
export type SealDialogProps = typeof SealDialogProps.Type

/**
 * The pasted text to wake. It stays when a wake fails, so a typo can be fixed; the page re-keys the dialog after a
 * wake succeeds, which starts it empty.
 */
export const SealDialogModel = Schema.Struct({ draft: Schema.String })
export type SealDialogModel = typeof SealDialogModel.Type

const SealDialogDef = Html.component({
  name: "SealDialog",
  props: SealDialogProps,
  model: SealDialogModel,
  message: SealDialogMessage,
  events: SealDialogEvents,
  // A dialog's draft belongs to the moment: after Back it starts empty.
  restore: false,
})

const copyTexts = (
  seal: SealCard
): { readonly [K in CopyTarget]: { readonly text: string; readonly what: string } } => ({
  hash: { text: seal.hashLink, what: "the shareable link" },
  preview: { text: seal.previewLink, what: "the preview link" },
  token: { text: seal.token, what: "the raw snapshot token" },
})

const linkRefs = {
  hash: Html.ref("SealHashLink", "input"),
  preview: Html.ref("SealPreviewLink", "input"),
  token: Html.ref("SealToken", "input"),
} as const

const LinkRow = (
  h: Html.H<SealDialogMessage>,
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
          .class("btn", options.primary ? "btn-primary" : "btn-quiet")
          .attrs({ type: "button", "data-copy": options.target })
          .on("click", SealDialogMessage.ClickedCopy({ target: options.target }))
          .children("Copy")
      )
    )

/**
 * Save and restore, in one `@effect/ui-kit` Dialog: the snapshot the VM froze for the paused decision on screen (its
 * real `FRKSEAL1` envelope, named in the Format row for anyone curious), its `#save=` and `?save=` links and raw token
 * to copy, and a paste box that restores any saved link or token into a fresh session of the live VM.
 */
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
        RequestedOpen: () => undefined,
        RequestedClose: () => SealDialogMessage.RequestedCloseDialog(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        h.div.class("seal-host").children(
          dialog.portal(h.div)?.children(
            dialog.backdrop(h.div.class("seal-backdrop")),
            dialog.viewport(h.div.class("seal-viewport")).children(
              dialog
                .popup(h.div.class("seal-popup"))
                .attr("data-busy", sealing || waking ? "true" : undefined)
                .children(
                  h.header
                    .class("seal-head")
                    .children(
                      h.p.class("eyebrow").children("Frozen workflow snapshot"),
                      dialog.title(h.h2.class("seal-title")).children("Freeze & Restore State"),
                      dialog
                        .description(h.p.class("seal-lede"))
                        .children(
                          "Freeze this paused function, along with its call stack and local variables, into a shareable link. ",
                          "Opening it resumes at this exact line without re-running intake."
                        ),
                      dialog
                        .close(h.button.class("seal-x"))
                        .attrs({ type: "button", "aria-label": "Close save and restore dialog" })
                        .children(h.span.attr("aria-hidden", "true").children("×"))
                    ),
                  h.section
                    .class("seal-envelope")
                    .attr("aria-label", "Saved snapshot")
                    .children(
                      sealing
                        ? h.p.class("seal-pending").attrs({ role: "status" }).children("Freezing the paused step…")
                        : seal === null
                          ? h.p
                              .class("seal-pending")
                              .children(
                                "Nothing frozen yet. Click Freeze to URL on any paused step, or paste a saved link below."
                              )
                          : [
                              // A bond spec in two rules: the envelope (format, size, workflow), then where it was paused.
                              h.dl
                                .key("header")
                                .class("envelope-header")
                                .children(
                                  h.div
                                    .class("env-cell", "env-format")
                                    .children(
                                      h.dt("Snapshot format"),
                                      h.dd.class("mono", "seal-magic").children(seal.magic)
                                    ),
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
                                    .children(
                                      h.dt("From"),
                                      h.dd.children(`${seal.origin} · ${Workflows[seal.workflowId].title}`)
                                    )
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
                                          label: "Server preview (?save=)",
                                          hint: "query string · renders this paused step on first request",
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
                    ),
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
                          .class("btn", "btn-primary")
                          .attrs({
                            type: "button",
                            disabled: waking || model.draft.trim() === "" ? "" : undefined,
                          })
                          .on("click", SealDialogMessage.RequestedWake())
                          .children(waking ? "Restoring…" : "Restore state"),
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
