import type { Html } from "@effect/ui/html"

import { channelOf, frameLabel, watchedFields } from "#domain/studio-state"

import { Messages } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { Studio } from "../app-state.ts"
import { glyph } from "./glyph.ts"

type H = Html.H<AppMessage>

const state = (h: H, { trace }: Studio) => {
  const fields = watchedFields(trace)
  const total = trace.trace.length

  return h.section.class("watched").children(
    h.div
      .class("dock-head")
      .children(
        h.h2.children(glyph(h, "state"), "WATCHED STATE"),
        h.span.children(`Event ${total === 0 ? 0 : trace.index + 1} / ${total}`)
      ),
    h.dl.class("fields").children(
      fields.length === 0 && h.div.class("field-empty").children(h.dt("—"), h.dd("—")),
      fields.map(({ key, changed, before, after }) =>
        h.div
          .key(key)
          .class("field", changed && "changed")
          .attr("data-field", key)
          .children(
            h.dt.children(h.i.class("delta"), key),
            h.dd.children(
              changed && h.span.class("before").attr("title", before).children(before),
              changed && glyph(h, "arrow", 15),
              h.strong.attr("title", after).children(after)
            )
          )
      )
    )
  )
}

const frames = (h: H, { trace, stale }: Studio) =>
  h.section.class("frames").children(
    h.div.class("dock-head").children(h.h2.children(glyph(h, "frames"), "ACTOR FRAMES")),
    h.div.class("stack").children(
      trace.frames.length === 0 && h.span.class("frame-empty").children("—"),
      trace.frames.map((frame) => {
        const locals = frameLabel(frame)

        return h.div
          .key(`actor-${frame.actorId}`)
          .class("frame", channelOf(trace.actors, frame.actor), frame.status)
          .children(
            h.span.class("actor").children(h.i.class("channel-light"), frame.actor),
            h.span.class("frame-status").children(h.i.class("state-led"), frame.status),
            h.code.attr("title", locals).children(locals),
            frame.line > 0 &&
              h.button
                .class("jump")
                .attrs({ type: "button", "data-line": String(frame.line) })
                .disabled(stale)
                .on("click", Messages.RequestedLine({ line: frame.line }))
                .children(glyph(h, "code", 14), `Line ${frame.line}`)
          )
      })
    )
  )

export const StateDock = (h: H, studio: Studio) =>
  h.footer
    .class("dock")
    .attrs({ "data-event": String(studio.trace.index + 1) })
    .children(state(h, studio), frames(h, studio))
