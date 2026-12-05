import { UiSchema } from "@effect/ui"
import { Dialog } from "@effect/ui-kit"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Schema } from "effect"

/** What the last save or resume produced: its headline, its byte line, and the link that resumes it. */
export const SealNotice = Schema.Struct({
  main: Schema.String,
  sub: Schema.String,
  href: Schema.NullOr(Schema.String),
})
export type SealNotice = typeof SealNotice.Type

/**
 * The modal's messages. Sealing, copying and waking each have two causes, a button and the shortcut its badge
 * shows (⇧S, C and ↵), so each is named for the request they share.
 */
export const SealModalMessage = UiSchema.TaggedEnum({
  UpdatedWakeText: { text: Schema.String },
  RequestedSeal: {},
  RequestedCopy: {},
  RequestedWake: {},
  RequestedCloseDialog: {},
})
export type SealModalMessage = typeof SealModalMessage.Type

/** The modal asks its parent to seal the live turn, copy the link, wake pasted text, or close. */
export const SealModalEvents = UiSchema.TaggedEnum({
  RequestedSeal: {},
  RequestedCopy: {},
  RequestedWake: { text: Schema.String },
  RequestedClose: {},
})
export type SealModalEvents = typeof SealModalEvents.Type

export const SealModalProps = Schema.Struct({
  open: Schema.Boolean,
  notice: Schema.NullOr(SealNotice),
  /** Whether the board on screen is an active turn, the only kind that can be saved. */
  canSeal: Schema.Boolean,
  busy: Schema.Boolean,
})
export type SealModalProps = typeof SealModalProps.Type

/**
 * The text pasted to wake. It stays when a wake fails, so a typo can be fixed; the parent re-keys the modal after a
 * wake succeeds, which starts it empty.
 */
export const SealModalModel = Schema.Struct({ draft: Schema.String })
export type SealModalModel = typeof SealModalModel.Type

const SealModalDef = Html.component({
  name: "SealModal",
  props: SealModalProps,
  model: SealModalModel,
  message: SealModalMessage,
  events: SealModalEvents,
  // A dialog's state belongs to the moment: after Back it starts closed and empty.
  restore: false,
})

/** Wakes the draft, unless it's empty or a seal or wake is already running. */
const wake = SealModalDef.update("RequestedWake", ($) =>
  $.props.busy || $.model.draft.trim() === ""
    ? $.model
    : $.emit(SealModalEvents.RequestedWake({ text: $.model.draft.trim() }))
)

/**
 * Portable turn links, in one dialog: freeze the active turn into a link, copy it, or paste a link (a `#save=` or
 * `?save=` URL, or a bare save code) to resume it in a fresh session. While it's open, ⇧S saves, C copies, and Enter in the paste box
 * resumes.
 */
export const SealModal = SealModalDef.make({
  init: () => ({ draft: "" }),
  update: {
    UpdatedWakeText: ($, { text }) => $.evolve({ draft: text }),
    RequestedSeal: ($) => ($.props.busy || !$.props.canSeal ? $.model : $.emit(SealModalEvents.RequestedSeal())),
    RequestedCopy: ($) => ($.props.notice?.href == null ? $.model : $.emit(SealModalEvents.RequestedCopy())),
    RequestedWake: wake,
    RequestedCloseDialog: ($) => $.emit(SealModalEvents.RequestedClose()),
  },
  // The page's own shortcuts are off while a dialog is open; these are the dialog's, so they run while it is modal.
  subscriptions: ({ props }) => [
    props.open &&
      HtmlSubscription.shortcuts([
        { key: "S", shift: true, message: SealModalMessage.RequestedSeal(), whileModal: true },
        { key: "c", message: SealModalMessage.RequestedCopy(), whileModal: true },
      ]),
  ],
  view: (h, model) => {
    const { busy, canSeal, notice, open } = h.props
    return Dialog(h, {
      props: { open },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => SealModalMessage.RequestedCloseDialog(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        h.div.class("seal-host").children(
          dialog.portal(h.div)?.children(
            dialog.backdrop(h.div.class("seal-backdrop")),
            dialog.viewport(h.div.class("seal-viewport")).children(
              dialog
                .popup(h.div.class("seal-popup"))
                .attr("data-busy", busy ? "true" : undefined)
                .children(
                  h.div
                    .class("label", "modal-head")
                    .children(
                      h.span("PORTABLE TURN LINKS"),
                      dialog
                        .close(h.button.class("modal-close").attrs({ type: "button", "aria-label": "Close" }))
                        .children("×")
                    ),
                  dialog.title(h.h2.class("seal-title")).children("Freeze & resume a turn"),
                  dialog
                    .description(h.p.class("seal-lede"))
                    .children(
                      "Freeze this exact turn (board, crates, and paused game loop) into a portable link. ",
                      "Opening it resumes right here in a fresh session without replaying earlier moves."
                    ),
                  h.section.class("seal-part").children(
                    notice === null
                      ? h.p
                          .class("telemetry")
                          .children(
                            canSeal
                              ? "Freeze this turn to get its link."
                              : "Only an active turn can be frozen into a link."
                          )
                      : h.div
                          .class("seal-notice")
                          .children(
                            h.div.class("seal-main").children(notice.main),
                            h.div.class("telemetry").children(notice.sub),
                            notice.href !== null &&
                              h.input
                                .class("seal-link")
                                .attrs({ readonly: "", "aria-label": "Save link" })
                                .value(notice.href)
                          ),
                    h.div.class("ed-actions").children(
                      h.button
                        .class("key", "primary")
                        .attrs({
                          type: "button",
                          disabled: busy || !canSeal ? "" : undefined,
                          "aria-keyshortcuts": "Shift+S",
                        })
                        .on("click", SealModalMessage.RequestedSeal())
                        .children(h.kbd("⇧S"), h.span("Freeze this turn")),
                      h.button
                        .class("key")
                        .attrs({
                          type: "button",
                          disabled: notice?.href == null ? "" : undefined,
                          "aria-keyshortcuts": "C",
                        })
                        .on("click", SealModalMessage.RequestedCopy())
                        .children(h.kbd("C"), h.span("Copy link"))
                    )
                  ),
                  h.section.class("seal-part").children(
                    h.label.class("label").attr("for", "wake-text").children(h.span("RESUME FROM A LINK")),
                    h.textarea
                      .class("seal-input")
                      .attrs({
                        id: "wake-text",
                        rows: "3",
                        spellcheck: "false",
                        placeholder: "Paste a Forkgame link or save code",
                        "aria-keyshortcuts": "Enter",
                      })
                      .value(model.draft)
                      .on("input", ({ value }) => SealModalMessage.UpdatedWakeText({ text: value }))
                      // Enter wakes (a link is one line); Shift+Enter still breaks a line.
                      .on(
                        "keydown",
                        ({ composing, key, shift }) =>
                          key === "Enter" && !shift && !composing ? SealModalMessage.RequestedWake() : undefined,
                        { preventDefault: true }
                      ),
                    h.div.class("ed-actions").children(
                      h.button
                        .class("key", "primary")
                        .attrs({
                          type: "button",
                          disabled: busy || model.draft.trim() === "" ? "" : undefined,
                        })
                        .on("click", SealModalMessage.RequestedWake())
                        .children(h.kbd("↵"), h.span("Resume")),
                      dialog.close(h.button.class("key")).attr("type", "button").children(h.kbd("Esc"), h.span("Close"))
                    )
                  )
                )
            )
          )
        ),
    })
  },
})
