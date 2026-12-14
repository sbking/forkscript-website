import { lastStep } from "#domain/replay"
import type { StepView } from "#domain/replay"
import { sheets } from "#domain/sheet"
import type { SheetId } from "#domain/sheet"
import type { SolveReport } from "#domain/solve"

import { Circuit } from "./plate-circuit.ts"
import { ConflictControls, PlateReadout, WallControls } from "./plate-controls.ts"
import { Dungeon, DungeonGround } from "./plate-dungeon.ts"
import { Frame, Grid } from "./plate-frame.ts"
import { geometryOf } from "./plate-geometry.ts"
import type { Geometry, Pen } from "./plate-geometry.ts"
import { ActiveBranch, Ghosts, Heat, Stamp } from "./plate-overlays.ts"
import { Pipes } from "./plate-pipes.ts"
import { Roster } from "./plate-roster.ts"

interface PlateOptions {
  readonly heatmap: boolean
  readonly ghosts: boolean
  readonly pinnedWalls: readonly number[]
}

const draft = (h: Pen, g: Geometry, report: SolveReport, view: StepView, options: PlateOptions) => {
  const verified = report.status === "solved" && report.verification.ok && view.event?.k === "solved"
  const snap = view.snapshot
  const hasBadge = (cell: number) => options.heatmap && (view.heat[cell] ?? 0) > 0

  switch (g.sheet) {
    case "dungeon": {
      return Dungeon(h, g, snap, verified, options.pinnedWalls, hasBadge)
    }

    case "wfc": {
      return Pipes(h, g, snap)
    }

    case "pcb": {
      return Circuit(h, g, snap, hasBadge)
    }

    case "roster": {
      return Roster(h, g, snap, verified, report.constraints)
    }

    default: {
      return null
    }
  }
}

export const Plate = (h: Pen, report: SolveReport, view: StepView, options: PlateOptions) => {
  const { sheet } = report
  const g = geometryOf(sheet)
  const spec = sheets[sheet]
  const atEnd = view.index === lastStep(report)
  const title = `${spec.title} plate, seed ${report.seed}, step ${view.index + 1} of ${report.events.length}`

  return h.div
    .class("plate-surface")
    .attrs({ role: "group", "aria-label": title })
    .onMount(PlateReadout({}))
    .children(
      h.svg
        .class("plate-svg", `plate-${sheet}`)
        .attrs({
          viewBox: `0 0 ${g.width} ${g.height}`,
          preserveAspectRatio: "none",
          role: "img",
          "aria-label": title,
          "data-sheet": sheet,
          "data-step": String(view.index),
        })
        .children(
          Frame(h, g),
          sheet === "dungeon" && DungeonGround(h, g, view.snapshot, options.pinnedWalls),
          Grid(h, g),
          options.heatmap && Heat(h, g, view),
          options.ghosts && Ghosts(h, g, report, view, atEnd),
          draft(h, g, report, view, options),
          ActiveBranch(h, g, view)
        ),
      sheet === "dungeon" && WallControls(h, g, view, options.pinnedWalls),
      options.heatmap && ConflictControls(h, g, report, view),
      report.status === "unsatisfiable" && Stamp(h, g, report, !atEnd)
    )
}

export interface PlateFailure {
  readonly kind: string
  readonly message: string
  readonly line: number | null
}

export const BlankPlate = (h: Pen, sheet: SheetId, seed: number, failure: PlateFailure | null = null) => {
  const g = geometryOf(sheet)

  return h.div.class("plate-surface").children(
    h.svg
      .class("plate-svg", `plate-${sheet}`, failure !== null && "is-error")
      .attrs({
        viewBox: `0 0 ${g.width} ${g.height}`,
        preserveAspectRatio: "none",
        "aria-hidden": "true",
      })
      .children(Frame(h, g), Grid(h, g)),
    failure === null
      ? h.span.class("blank-label", "mono").attr("role", "status").children("SOLVING…")
      : h.div
          .class("error-card")
          .attr("role", "alert")
          .children(
            h.b
              .class("mono")
              .children(
                `SEED ${seed} · ${failure.kind.toUpperCase()} ERROR${failure.line === null ? "" : ` · LINE ${failure.line}`}`
              ),
            h.p(failure.message)
          )
  )
}
