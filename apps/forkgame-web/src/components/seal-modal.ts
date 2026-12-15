import { UiSchema } from "@effect/ui"
import { Dialog } from "@effect/ui-kit"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Function, Schema } from "effect"

export const SealNoticeSchema = Schema.Struct({
  main: Schema.String,
  sub: Schema.String,
  href: Schema.NullOr(Schema.String),
})

export type SealNotice = typeof SealNoticeSchema.Type

export const SealModalMessageSchema = UiSchema.TaggedEnum({
  UpdatedWakeText: { text: Schema.String },
  RequestedSeal: {},
  RequestedCopy: {},
  RequestedWake: {},
  RequestedCloseDialog: {},
})

export type SealModalMessage = typeof SealModalMessageSchema.Type

export const SealModalEventsSchema = UiSchema.TaggedEnum({
  RequestedSeal: {},
  RequestedCopy: {},
  RequestedWake: { text: Schema.String },
  RequestedClose: {},
})

export type SealModalEvents = typeof SealModalEventsSchema.Type

export const SealModalPropsSchema = Schema.Struct({
  open: Schema.Boolean,
  notice: Schema.NullOr(SealNoticeSchema),

  canSeal: Schema.Boolean,
  busy: Schema.Boolean,
})

export type SealModalProps = typeof SealModalPropsSchema.Type

export const SealModalModelSchema = Schema.Struct({ draft: Schema.String })

export type SealModalModel = typeof SealModalModelSchema.Type

const SealModalDef = Html.component({
  name: "SealModal",
  props: SealModalPropsSchema,
  model: SealModalModelSchema,
  message: SealModalMessageSchema,
  events: SealModalEventsSchema,

  restore: false,
})

const wake = SealModalDef.update("RequestedWake", ($) =>
  $.props.busy || $.model.draft.trim() === ""
    ? $.model
    : $.emit(SealModalEventsSchema.RequestedWake({ text: $.model.draft.trim() }))
)

export const SealModal = SealModalDef.make({
  init: () => ({ draft: "" }),
  update: {
    UpdatedWakeText: ($, { text }) => $.evolve({ draft: text }),
    RequestedSeal: ($) => ($.props.busy || !$.props.canSeal ? $.model : $.emit(SealModalEventsSchema.RequestedSeal())),
    RequestedCopy: ($) =>
      $.props.notice === null || $.props.notice.href === null ? $.model : $.emit(SealModalEventsSchema.RequestedCopy()),
    RequestedWake: wake,
    RequestedCloseDialog: ($) => $.emit(SealModalEventsSchema.RequestedClose()),
  },

  subscriptions: ({ props }) => [
    props.open &&
      HtmlSubscription.shortcuts([
        { key: "l", message: SealModalMessageSchema.RequestedSeal(), whileModal: true },
        { key: "S", shift: true, message: SealModalMessageSchema.RequestedSeal(), whileModal: true },
        { key: "c", message: SealModalMessageSchema.RequestedCopy(), whileModal: true },
      ]),
  ],
  view: (h, model) => {
    const { busy, canSeal, notice, open } = h.props

    return Dialog(h, {
      props: { open },
      onEmit: {
        RequestedOpen: Function.constUndefined,
        RequestedClose: () => SealModalMessageSchema.RequestedCloseDialog(),
        Settled: Function.constUndefined,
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
                      h.span("SEALED CONTINUATION"),
                      dialog
                        .close(h.button.class("modal-close").attrs({ type: "button", "aria-label": "Close" }))
                        .children("×")
                    ),
                  dialog.title(h.h2.class("seal-title")).children("Seal & wake a turn"),
                  dialog
                    .description(h.p.class("seal-lede"))
                    .children(
                      "Snapshot this exact mid-game continuation — board, crates, and live call stack — into a portable link. Opening the link wakes directly into this turn without replaying earlier moves."
                    ),
                  h.section.class("seal-part").children(
                    notice === null
                      ? !canSeal && h.p.class("telemetry").children("Only an active turn can be saved")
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
                          "aria-keyshortcuts": "L",
                        })
                        .on("click", SealModalMessageSchema.RequestedSeal())
                        .children(h.kbd("L"), h.span("Seal this turn")),
                      h.button
                        .class("key")
                        .attrs({
                          type: "button",
                          disabled: notice === null || notice.href === null ? "" : undefined,
                          "aria-keyshortcuts": "C",
                        })
                        .on("click", SealModalMessageSchema.RequestedCopy())
                        .children(h.kbd("C"), h.span("Copy link"))
                    )
                  ),
                  h.section.class("seal-part").children(
                    h.label.class("label").attr("for", "wake-text").children(h.span("WAKE TURN")),
                    h.textarea
                      .class("seal-input")
                      .attrs({
                        id: "wake-text",
                        rows: "3",
                        spellcheck: "false",
                        placeholder: "Paste a ForkGame link or sealed turn token",
                        "aria-keyshortcuts": "Enter",
                      })
                      .value(model.draft)
                      .on("input", ({ value }) => SealModalMessageSchema.UpdatedWakeText({ text: value }))

                      .on(
                        "keydown",
                        ({ composing, key, shift }) =>
                          key === "Enter" && !shift && !composing ? SealModalMessageSchema.RequestedWake() : undefined,
                        { preventDefault: true }
                      ),
                    h.div.class("ed-actions").children(
                      h.button
                        .class("key", "primary")
                        .attrs({
                          type: "button",
                          disabled: busy || model.draft.trim() === "" ? "" : undefined,
                        })
                        .on("click", SealModalMessageSchema.RequestedWake())
                        .children(h.kbd("↵"), h.span("Wake turn")),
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
