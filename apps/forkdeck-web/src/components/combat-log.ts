import { UiSchema } from "@effect/ui"
import { ToggleGroup } from "@effect/ui-kit"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"

import { LogEntrySchema } from "#domain/turn"
import type { LogEntry, LogKind } from "#domain/turn"

export const LogFilterSchema = Schema.Literals(["all", "damage", "relics"])

export type LogFilter = typeof LogFilterSchema.Type

export const CombatLogPropsSchema = Schema.Struct({ entries: Schema.Array(LogEntrySchema) })

export type CombatLogProps = typeof CombatLogPropsSchema.Type

export const CombatLogModelSchema = Schema.Struct({ filter: LogFilterSchema })

export type CombatLogModel = typeof CombatLogModelSchema.Type

export const CombatLogMessageSchema = UiSchema.TaggedEnum({
  ToggledFilterGroup: { value: Schema.Array(Schema.String) },
})

export type CombatLogMessage = typeof CombatLogMessageSchema.Type

const filters: readonly { readonly value: LogFilter; readonly label: string }[] = [
  { value: "all", label: "All" },
  { value: "damage", label: "Damage" },
  { value: "relics", label: "Relics & statuses" },
]

const damageKinds: ReadonlySet<LogKind> = new Set(["damage", "hurt", "poison", "end", "play"])

const relicKinds: ReadonlySet<LogKind> = new Set(["relic", "debuff", "buff", "exhaust", "block", "draw", "play"])

export const shownEntries = (entries: readonly LogEntry[], filter: LogFilter): readonly LogEntry[] =>
  filter === "all"
    ? entries
    : entries.filter((entry) => (filter === "damage" ? damageKinds : relicKinds).has(entry.kind))

const isFilter = Schema.is(LogFilterSchema)

const CombatLogDef = Html.component({
  name: "CombatLog",
  props: CombatLogPropsSchema,
  model: CombatLogModelSchema,
  message: CombatLogMessageSchema,
})

export const CombatLog = CombatLogDef.make({
  init: () => ({ filter: "all" as const }),
  update: {
    ToggledFilterGroup: ($, { value }) => {
      const [next] = value

      return next !== undefined && isFilter(next) ? $.evolve({ filter: next }) : $.model
    },
  },
  view: (h, model) => {
    const shown = shownEntries(h.props.entries, model.filter)
    const occurrences = new Map<string, number>()

    return h.section
      .class("combat-log")
      .attr("aria-label", "Combat log")
      .children(
        ToggleGroup(h, {
          key: "log-filter",
          props: { value: [model.filter], items: filters.map(({ value }) => ({ value })) },
          onEmit: ({ value }) => CombatLogMessageSchema.ToggledFilterGroup({ value }),
          view: (toggleGroup) =>
            toggleGroup
              .root(h.div.class("seg", "seg-sm").attr("aria-label", "Log filter"))
              .children(
                filters.map((filter) =>
                  toggleGroup.item({ element: h.button.key(filter.value), value: filter.value }).children(filter.label)
                )
              ),
        }),
        shown.length === 0
          ? h.p.class("muted").children("No cards played yet. Select a card from your hand or press Step Next.")
          : h.ol.class("log-list").children(
              shown.map((entry) => {
                const count = (occurrences.get(entry.text) ?? 0) + 1
                occurrences.set(entry.text, count)

                return h.li
                  .key([entry.kind, entry.text, count].join("-"))
                  .class("log-entry", `log-${entry.kind}`)
                  .children(
                    h.span.class("log-dot").attr("aria-hidden", "true"),
                    h.span.class("log-text").children(entry.text)
                  )
              })
            )
      )
  },
})
