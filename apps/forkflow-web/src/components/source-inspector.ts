import { Predicate } from "effect"

import { Workflows } from "#domain/catalog"
import type { FlowNode, Scalar, WorkflowId } from "#domain/flow"

import { AppMessage } from "../app-message.ts"
import { flowContractTypeScript } from "../guest/workflow.guest.bundle.ts"
import { factsOf, lineOf } from "./desk-facts.ts"
import type { H } from "./desk-facts.ts"
import { askCallSpan, sourceLines, tokenize, visibleSourceLines } from "./workflow-source.ts"

export interface Cursor {
  readonly lane: "a" | "b" | "run"
  readonly line: number
}

export const cursorOf = (workflow: WorkflowId, node: FlowNode, lane: Cursor["lane"]): Cursor => ({
  lane,
  line: lineOf(workflow, node),
})

const Highlight = (h: H, text: string) =>
  tokenize(text).map((token) => h.span.class(`tok-${token.kind}`).children(token.text))

export const Contract = (h: H) =>
  h.div.class("contract").children(h.code.class("effect-contract").children(Highlight(h, flowContractTypeScript)))

export const InspectCode = (h: H) =>
  h.button
    .class("inspect-code", "btn")
    .attrs({
      type: "button",
      "aria-keyshortcuts": "C",
      "aria-haspopup": "dialog",
      title: "Inspect Code (C)",
    })
    .on("click", AppMessage.ClickedSourceToggle())
    .children(
      h.svg
        .attrs({ viewBox: "0 0 18 18", "aria-hidden": "true" })
        .children(h.path.attrs({ d: "M7 3H3V7M11 3H15V7M3 11V15H7M11 15H15V11" })),
      "Inspect Code"
    )

export const SourceListing = (h: H, workflow: WorkflowId, cursors: readonly Cursor[], full = false) => {
  const lines = sourceLines(workflow)
  const focus = cursors.map(({ line }) => line)
  const rows = visibleSourceLines(lines.length, focus, full)
  const marks = cursors.map(({ line, lane }) => ({ ...askCallSpan(lines, line), lane }))

  return h.pre
    .class("source", full && "source-full", cursors.length > 1 && "dual-source")
    .attrs({ tabindex: "0", "aria-label": `${Workflows[workflow].functionName} TypeScript` })
    .children(
      rows.map((number) => {
        if (number === 0) {
          return h.span.key("fold").class("source-row", "source-fold").children("⋯")
        }

        const active = marks.filter(({ from, to }) => number >= from && number <= to)
        const onLine = active.map(({ lane }) => lane).join("")

        return h.span
          .key(`line-${number}`)
          .class("source-row", active.length > 0 && "is-here", onLine !== "" && `cursor-${onLine}`)
          .attrs({ "data-line": String(number), "data-cursor": onLine || undefined })
          .children(
            h.span
              .class("source-gutter")
              .attr("aria-hidden", "true")
              .children(
                h.span.class("cursor-strip").children(
                  active.map(
                    ({ lane, from }) =>
                      number === from &&
                      h.span
                        .key(lane)
                        .class("cursor", `cursor-flag-${lane}`)
                        .children(lane === "run" ? "▶" : lane.toUpperCase())
                  )
                ),
                h.span.class("line-no").children(String(number))
              ),
            h.code.class("source-code").children(Highlight(h, lines[number - 1] ?? ""))
          )
      })
    )
}

const scalarType = (value: Scalar) => {
  if (Predicate.isNumber(value)) {
    return "number"
  }

  return Predicate.isBoolean(value) ? "boolean" : "string"
}

const scalarText = (value: Scalar): string => (Predicate.isString(value) ? JSON.stringify(value) : String(value))

export const Locals = (h: H, workflow: WorkflowId, node: FlowNode, lane: Cursor["lane"]) => {
  const { frame, summary } = factsOf(node)
  const values = frame?.locals ?? summary?.facts ?? {}
  const line = lineOf(workflow, node)

  return h.section.class("locals", `locals-${lane}`).children(
    h.header
      .class("folio-head")
      .children(
        h.h3.children(lane === "run" ? "Captured Stack Frame" : `Scenario ${lane.toUpperCase()}`),
        h.span.class("local-line").children(line === 0 ? "Final facts" : `Values at line ${line}`)
      ),
    h.dl.class("local-table").children(
      Object.entries(values).map(([name, value]) =>
        h.div
          .key(name)
          .class("local-row")
          .children(
            h.dt.children(h.code.children(name)),
            h.dd.children(
              h.span.class("local-type").children(scalarType(value)),
              h.code.class("local-value").children(scalarText(value))
            )
          )
      )
    )
  )
}

export const SourceFolio = (h: H, workflow: WorkflowId, node: FlowNode) => {
  const cursor = cursorOf(workflow, node, "run")

  return h.aside
    .class("source-folio")
    .attr("aria-label", "Workflow Source")
    .children(
      h.header
        .class("source-head")
        .children(
          h.div
            .class("source-identity")
            .children(
              h.span.class("ts-mark").attr("aria-hidden", "true").children("TS"),
              h.h3.class("source-file").children(`${Workflows[workflow].functionName}(flow)`)
            ),
          h.span.class("status-pill").children(cursor.line > 0 ? `PAUSED · LINE ${cursor.line}` : "RETURNED"),
          InspectCode(h)
        ),
      Contract(h),
      SourceListing(h, workflow, [cursor]),
      Locals(h, workflow, node, "run")
    )
}
