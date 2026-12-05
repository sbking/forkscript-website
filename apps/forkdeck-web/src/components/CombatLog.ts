import { UiSchema } from "@effect/ui"
import { ToggleGroup } from "@effect/ui-kit"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"

import { LogEntry, type LogKind } from "#domain/Turn"

export const LogFilter = Schema.Literals(["all", "damage", "relics"])
export type LogFilter = typeof LogFilter.Type

export const CombatLogProps = Schema.Struct({ entries: Schema.Array(LogEntry) })
export type CombatLogProps = typeof CombatLogProps.Type

/** Which entries show: the reader's choice, kept while the folio shows another tab. */
export const CombatLogModel = Schema.Struct({ filter: LogFilter })
export type CombatLogModel = typeof CombatLogModel.Type

export const CombatLogMessage = UiSchema.TaggedEnum({ ToggledFilterGroup: { value: Schema.Array(Schema.String) } })
export type CombatLogMessage = typeof CombatLogMessage.Type

const filters: ReadonlyArray<{ readonly value: LogFilter; readonly label: string }> = [
  { value: "all", label: "All" },
  { value: "damage", label: "Damage" },
  { value: "relics", label: "Relics & statuses" },
]

const damageKinds: ReadonlySet<LogKind> = new Set(["damage", "hurt", "poison", "end", "play"])
const relicKinds: ReadonlySet<LogKind> = new Set(["relic", "debuff", "buff", "exhaust", "block", "draw", "play"])

export const shownEntries = (entries: ReadonlyArray<LogEntry>, filter: LogFilter): ReadonlyArray<LogEntry> =>
  filter === "all"
    ? entries
    : entries.filter((entry) => (filter === "damage" ? damageKinds : relicKinds).has(entry.kind))

const isFilter = Schema.is(LogFilter)

const CombatLogDef = Html.component({
  name: "CombatLog",
  props: CombatLogProps,
  model: CombatLogModel,
  message: CombatLogMessage,
})

/** The turn's log as ForkScript's run of `playTurn` wrote it: every play, hit, relic proc, poison tick and draw, in order. */
export const CombatLog = CombatLogDef.make({
  init: () => ({ filter: "all" as const }),
  update: {
    ToggledFilterGroup: ($, { value }) => {
      const next = value[0]
      return next !== undefined && isFilter(next) ? $.evolve({ filter: next }) : $.model
    },
  },
  view: (h, model) => {
    const shown = shownEntries(h.props.entries, model.filter)
    return h.section
      .class("combat-log")
      .attr("aria-label", "Combat log")
      .children(
        ToggleGroup(h, {
          key: "log-filter",
          props: { value: [model.filter], items: filters.map(({ value }) => ({ value })) },
          onEmit: ({ value }) => CombatLogMessage.ToggledFilterGroup({ value }),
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
          ? h.p.class("muted").children("Nothing yet: play a card.")
          : h.ol
              .class("log-list")
              .children(
                shown.map((entry, index) =>
                  h.li
                    .key(`entry-${index}`)
                    .class("log-entry", `log-${entry.kind}`)
                    .children(
                      h.span.class("log-dot").attr("aria-hidden", "true"),
                      h.span.class("log-text").children(entry.text)
                    )
                )
              )
      )
  },
})
