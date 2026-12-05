import { UiSchema } from "@effect/ui"
import { Dialog } from "@effect/ui-kit"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"

import { formatBytes, StoryId } from "#domain/SealToken"

import { BookmarkNotice } from "../AppMessage.ts"

export const BookmarkDialogMessage = UiSchema.TaggedEnum({
  UpdatedWakeText: { text: Schema.String },
  SubmittedWake: {},
  ClickedCopy: {},
  RequestedCloseDialog: {},
})
export type BookmarkDialogMessage = typeof BookmarkDialogMessage.Type

/** The dialog asks its parent to close, to copy the bookmark again, or to wake pasted text. */
export const BookmarkDialogEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
  RequestedCopy: {},
  RequestedWake: { text: Schema.String },
})
export type BookmarkDialogEvents = typeof BookmarkDialogEvents.Type

export const BookmarkDialogProps = Schema.Struct({
  open: Schema.Boolean,
  /** The story on the page. A seal of the other story's is never shown as this one's. */
  story: StoryId,
  /** The last seal, if the page made one. */
  notice: Schema.NullOr(BookmarkNotice),
  /** A seal or wake is running. */
  busy: Schema.Boolean,
  /** Why the last wake didn't happen. */
  error: Schema.NullOr(Schema.String),
  /** What the reader would seal from where they are, or why nothing can be. */
  hint: Schema.String,
})
export type BookmarkDialogProps = typeof BookmarkDialogProps.Type

export const BookmarkDialogModel = Schema.Struct({ draft: Schema.String })
export type BookmarkDialogModel = typeof BookmarkDialogModel.Type

const BookmarkDialogDef = Html.component({
  name: "BookmarkDialog",
  props: BookmarkDialogProps,
  model: BookmarkDialogModel,
  message: BookmarkDialogMessage,
  events: BookmarkDialogEvents,
  restore: false,
})

const currentNotice = (props: BookmarkDialogProps): BookmarkNotice | null =>
  props.notice !== null && props.notice.story === props.story ? props.notice : null

/**
 * The bookmark slip: the last sealed continuation with its byte count and links, plus a box to paste
 * and wake any saved bookmark link.
 */
export const BookmarkDialog = BookmarkDialogDef.make({
  init: () => ({ draft: "" }),
  update: {
    UpdatedWakeText: ($, { text }) => $.evolve({ draft: text }),
    SubmittedWake: ($) =>
      $.props.busy || $.model.draft.trim() === ""
        ? $.model
        : $.emit(BookmarkDialogEvents.RequestedWake({ text: $.model.draft.trim() })),
    ClickedCopy: ($) =>
      currentNotice($.props) === null || $.props.busy ? $.model : $.emit(BookmarkDialogEvents.RequestedCopy()),
    RequestedCloseDialog: ($) => $.emit(BookmarkDialogEvents.RequestedClose()),
  },
  view: (h, model) => {
    const { busy, error, hint, open } = h.props
    const notice = currentNotice(h.props)
    return Dialog(h, {
      props: { open },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => BookmarkDialogMessage.RequestedCloseDialog(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        h.div.class("bookmark-host").children(
          dialog.portal(h.div)?.children(
            dialog.backdrop(h.div.class("bookmark-backdrop")),
            dialog.viewport(h.div.class("bookmark-viewport")).children(
              dialog
                .popup(h.div.class("bookmark-popup"))
                .attr("data-busy", busy ? "true" : undefined)
                .children(
                  h.div
                    .class("bookmark-head")
                    .children(
                      h.div.class("kicker").children("Bookmark · Save & share a pause"),
                      dialog
                        .close(h.button.class("bookmark-close"))
                        .attrs({ type: "button", "aria-label": "Close" })
                        .children("×")
                    ),
                  dialog
                    .title(h.h2.class("bookmark-title"))
                    .children(busy ? "Saving this beat…" : notice !== null ? notice.title : "No pause bookmarked yet"),
                  dialog
                    .description(h.p.class("bookmark-lede"))
                    .children(
                      "A bookmark freezes the paused function itself (its local variables, pocket/clues, and the exact ",
                      "line it stopped on) into a self-contained, signed link. Open that link in any fresh tab to resume from here."
                    ),
                  busy
                    ? h.p
                        .class("bookmark-hint", "is-sealing")
                        .attrs({ role: "status", "data-testid": "bookmark-sealing" })
                        .children("Freezing this paused state into a shareable link…")
                    : notice === null
                      ? h.p.class("bookmark-hint").children(hint)
                      : h.section
                          .class("bookmark-slip")
                          .attr("aria-label", "Sealed bookmark")
                          .children(
                            h.div
                              .class("slip-magic")
                              .children(
                                h.span.class("magic").children("Signed bookmark"),
                                h.span.class("slip-bytes").children(`${formatBytes(notice.bytes)} bytes`),
                                h.span.class("slip-chars").children(`${formatBytes(notice.href.length)}-character link`)
                              ),
                            h.label.class("slip-label").attr("for", "bookmark-link").children("Bookmark link"),
                            h.input
                              .class("slip-link")
                              .attrs({ id: "bookmark-link", readonly: "", spellcheck: "false" })
                              .value(notice.href),
                            h.div.class("slip-actions").children(
                              h.button
                                .class("btn", "primary")
                                .attrs({ type: "button", disabled: busy ? "" : undefined })
                                .on("click", BookmarkDialogMessage.ClickedCopy())
                                .children(notice.copied ? "Copied · copy again" : "Copy link"),
                              h.a
                                .class("btn", "ghost")
                                .attrs({
                                  href: notice.previewHref,
                                  target: "_blank",
                                  rel: "noopener",
                                  "data-testid": "preview-away",
                                })
                                .children("Open in a fresh tab ↗")
                            )
                          ),
                  h.form
                    .class("bookmark-wake")
                    .attr("novalidate", "")
                    .on("submit", BookmarkDialogMessage.SubmittedWake(), {
                      preventDefault: true,
                    })
                    .children(
                      h.label.class("slip-label").attr("for", "wake-text").children("Wake a bookmark"),
                      h.textarea
                        .class("wake-input")
                        .attrs({
                          id: "wake-text",
                          rows: "2",
                          spellcheck: "false",
                          placeholder: "Paste a saved bookmark link here",
                        })
                        .value(model.draft)
                        .on("input", ({ value }) => BookmarkDialogMessage.UpdatedWakeText({ text: value })),
                      error !== null && h.p.class("wake-error").attr("role", "alert").children(error),
                      h.div.class("slip-actions").children(
                        h.button
                          .class("btn", "primary")
                          .attrs({
                            type: "submit",
                            disabled: busy || model.draft.trim() === "" ? "" : undefined,
                          })
                          .children("Wake it here"),
                        dialog.close(h.button.class("btn", "ghost")).attr("type", "button").children("Close")
                      )
                    )
                )
            )
          )
        ),
    })
  },
})
