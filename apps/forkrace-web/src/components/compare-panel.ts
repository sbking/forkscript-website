import { bundledSource } from "#domain/bundled-source"
import type { Comparison } from "#domain/comparison"
import { lineDiff, plainLines } from "#domain/diff"
import { shortOutcome } from "#domain/outcomes"
import { tickLabel } from "#domain/playback"
import type { Playback } from "#domain/playback"
import type { RaceRun } from "#domain/race"
import { scenarioMeta, variantLabel } from "#domain/scenario-catalog"

import { AppDef, timingCount } from "../app-state.ts"
import type { Shown } from "../app-state.ts"
import { CodeReel, codeProps } from "./code-reel.ts"
import { Icon } from "./icons.ts"
import { SchedulePills } from "./schedule-pills.ts"
import { SignalChart } from "./signal-chart.ts"

const Channel = AppDef.fragment((h, run: RaceRun, playback: Playback, total: number, setup: number) => {
  const { scenario, report, variant } = run
  const fixed = variant === "fixed"
  const meta = scenarioMeta[scenario]
  const key = playback.scheduleKey
  const source = run.source.trimEnd()
  const diff = fixed ? lineDiff(bundledSource[scenario].buggy.trimEnd(), source) : plainLines(source)
  const { event } = playback
  const label = `${tickLabel(playback.tick - setup)} · ${event?.label ?? playback.camera.verdictLabel}`
  const safe = fixed && report.incidents === 0 && !report.truncated && !report.capped

  return h.section
    .class("panel", "compare-channel", safe ? "proof-clean" : "proof-broken")
    .attrs({ "aria-label": variantLabel[variant], "data-variant": variant, "data-schedule-key": key })
    .children(
      h.div
        .class("panel", "compare-analysis")
        .children(
          h.div
            .class("panel-head")
            .children(
              h.h2.children(Icon(h, safe ? "check" : "cross"), variantLabel[variant]),
              h.span.class("compare-verdict").children(`${timingCount(report)} · ${report.incidents} failed`),
              h.strong.class("outcome-summary").children(shortOutcome(playback.camera.snapshot))
            ),
          h.div.class("compare-focus").children(h.strong.children(label)),
          SignalChart(h, { playback, scenario, lanes: report.lanes, total, offset: setup, pinned: true, safe }),
          h.p.class("compare-caption").children(safe ? meta.prevents : playback.run.summary)
        ),
      h.div
        .class("panel", "compare-code")
        .children(
          h.div
            .class("diff-head")
            .children(
              Icon(h, "code"),
              h.span.class("diff-variant").children(variantLabel[variant]),
              meta.file,
              fixed &&
                h.span
                  .class("diff-stat")
                  .children(
                    h.span.class("diff-add").children(`+${diff.added}`),
                    h.span.class("diff-del").children(`−${diff.removed}`)
                  ),
              event !== null && event.line !== null && h.span.class("focus-line").children(`Line ${event.line}`)
            ),
          CodeReel(h, { key: variant, props: codeProps(`pr-code-${variant}`, meta.file, diff, playback, setup) })
        )
    )
})

export const ComparePanel = AppDef.fragment((h, broken: Shown, fixed: Shown, pair: Comparison | null) => {
  const failure = broken.failure ?? fixed.failure

  if (failure !== null) {
    return h.p.class("panel", "monitor-message").attr("role", "alert").children(failure.message)
  }

  const before = broken.run
  const after = fixed.run

  if (before === null || after === null) {
    return h.div.class("panel", "monitor-message").attr("role", "status").children("Exploring both handlers…")
  }

  if (pair === null) {
    return h.p.class("panel", "monitor-message").children("No matching timings.")
  }

  return h.div
    .class("comparison")
    .id("compare-panel")
    .children(
      Channel(h, before, pair.broken, pair.ticks, 0),
      Channel(h, after, pair.fixed, pair.ticks, pair.setup),
      h.div
        .class("compare-footer")
        .children(SchedulePills(h, pair.broken), h.p.children(scenarioMeta[before.scenario].fixedPremise))
    )
})
