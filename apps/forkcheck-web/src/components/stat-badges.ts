import type { Html } from "@effect/ui/html"
import type { CheckResult, PrefixStat } from "@forkscript-website/forkcheck-core"

export const telemetry = (result: CheckResult) => {
  const { branches, completed, assumptionsPruned, elapsedMs } = result.metrics
  const outcomes = completed > 0 ? `${completed} passed` : `${assumptionsPruned} pruned`

  return `${branches} branches · ${outcomes} · ${elapsedMs} ms`
}

export const tally = (result: CheckResult) => {
  const root = result.prefixStats[""]
  const failing = root?.fail ?? result.counterexamples.length
  const passed = root?.pass ?? result.metrics.completed

  return `${failing}${result.truncated ? "+" : ""} failing · ${passed} passed`
}

export const badges = <M>(h: Html.H<M>, stat: PrefixStat | undefined) => {
  if (stat === undefined || stat.pass + stat.fail === 0) {
    return h.span("+ explore")
  }

  return h.span
    .class("counts")
    .children(
      "+ ",
      stat.fail > 0 && h.span.class("fail").children(`${stat.fail} ✗`),
      stat.pass > 0 && h.span.class("pass").children(`${stat.pass} ✓`)
    )
}
