import type { Html } from "@effect/ui/html"
import type { PrefixStat } from "@forkscript-website/forkcheck-core"

/**
 * Outcome-count badges for a subtree, shared by the decision tree's timeline and the node inspector.
 */
import { formatCount } from "#domain/StudioState"

/** Outcome counts for a subtree: violations, passes, pruned and budget-truncated paths. */
export const StatBadges = <M>(h: Html.H<M>, stat: PrefixStat | undefined, compact: boolean) => {
  if (stat === undefined) {
    return [
      h.span
        .class("sbadge", "sbadge-unprobed")
        .attr("title", "Not yet explored in global search — click to expand or probe")
        .children(compact ? "explore" : "unprobed"),
    ]
  }
  const parts = [
    stat.fail > 0 &&
      h.span
        .class("sbadge", "sbadge-fail")
        .attr("title", `${stat.fail} violation(s) in this subtree`)
        .children(`${formatCount(stat.fail)} ✗`),
    stat.pass > 0 &&
      h.span
        .class("sbadge", "sbadge-pass")
        .attr("title", `${stat.pass} passing path(s) in this subtree`)
        .children(`${formatCount(stat.pass)} ✓`),
    stat.pruned > 0 &&
      stat.fail === 0 &&
      stat.pass === 0 &&
      h.span
        .class("sbadge", "sbadge-muted")
        .attr("title", `${stat.pruned} pruned by assume()`)
        .children(`${formatCount(stat.pruned)} ×`),
    stat.trunc > 0 &&
      h.span
        .class("sbadge", "sbadge-warn")
        .attr("title", `${stat.trunc} path(s) hit search budget`)
        .children(`+${formatCount(stat.trunc)}…`),
  ]
  return parts.some(Boolean)
    ? parts
    : [
        h.span
          .class("sbadge", "sbadge-unprobed")
          .attr("title", "Search frontier — click to expand or probe")
          .children("frontier"),
      ]
}
