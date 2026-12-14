import { Mount } from "@effect/ui"
import { Effect, Stream } from "effect"

import { firstConflictStep } from "#domain/replay"
import type { StepView } from "#domain/replay"
import { cellName, isInteriorWall } from "#domain/sheet"
import type { SolveReport } from "#domain/solve"

import { SheetWorkspaceMessage } from "../sheet-workspace-message.ts"
import { n, x0, y0 } from "./plate-geometry.ts"
import type { Geometry, Pen } from "./plate-geometry.ts"

const closestButton = (event: Event) =>
  event.target instanceof Element ? event.target.closest<HTMLButtonElement>(".plate-hit") : null

const focusNeighbor = (node: HTMLElement, event: KeyboardEvent) => {
  const focused = closestButton(event)

  if (focused === null || event.ctrlKey || event.metaKey || event.altKey) {
    return
  }

  const directions = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"]
  const direction = directions.indexOf(event.key)

  if (direction === -1) {
    return
  }

  const horizontal = direction < 2
  const sign = direction % 2 === 0 ? -1 : 1
  const rect = focused.getBoundingClientRect()
  const centerX = rect.left + rect.width / 2
  const centerY = rect.top + rect.height / 2
  let best = Number.POSITIVE_INFINITY
  let neighbor: HTMLButtonElement | undefined
  const kind = Object.hasOwn(focused.dataset, "wall") ? "[data-wall]" : "[data-conflict]"

  for (const button of node.querySelectorAll<HTMLButtonElement>(kind)) {
    const target = button.getBoundingClientRect()
    const x = target.left + target.width / 2 - centerX
    const y = target.top + target.height / 2 - centerY
    const distance = (horizontal ? x : y) * sign

    if (distance < 1) {
      continue
    }

    const score = distance + 3 * Math.abs(horizontal ? y : x)

    if (score < best) {
      best = score
      neighbor = button
    }
  }

  event.preventDefault()

  if (neighbor !== undefined) {
    focused.tabIndex = -1
    neighbor.tabIndex = 0
    neighbor.focus({ preventScroll: true })
  }
}

export const PlateReadout = Mount.makeStream("PlateReadout", { args: {} }, (node: HTMLElement) =>
  Stream.callback<never>(
    Effect.fnUntraced(function* watchPlate() {
      const label = node.closest(".plate-wrap")?.querySelector("#plate-coordinate")

      const show = (event: Event) => {
        if (!label) {
          return
        }

        label.textContent = closestButton(event)?.dataset.readout ?? ""
      }

      const clear = () => {
        if (label) {
          label.textContent = ""
        }
      }

      const navigate = (event: KeyboardEvent) => {
        focusNeighbor(node, event)
      }

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          node.addEventListener("pointerover", show)
          node.addEventListener("pointerleave", clear)
          node.addEventListener("focusin", show)
          node.addEventListener("focusout", clear)
          node.addEventListener("keydown", navigate)
        }),
        () =>
          Effect.sync(() => {
            node.removeEventListener("pointerover", show)
            node.removeEventListener("pointerleave", clear)
            node.removeEventListener("focusin", show)
            node.removeEventListener("focusout", clear)
            node.removeEventListener("keydown", navigate)
            clear()
          })
      )
    })
  )
)

const position = (g: Geometry, cell: number, badgeCount?: number) => {
  const inset = badgeCount === undefined ? 0 : 3
  const width = badgeCount === undefined ? g.cw : Math.min(g.cw - 2 * inset, 16 + 10 * String(badgeCount).length)
  const height = badgeCount === undefined ? g.ch : 22

  return {
    right: `${n((100 * (g.width - x0(g, cell) - g.cw + inset)) / g.width)}%`,
    top: `${n((100 * (y0(g, cell) + inset)) / g.height)}%`,
    width: `${n((100 * width) / g.width)}%`,
    height: `${n((100 * height) / g.height)}%`,
  }
}

export const WallControls = (h: Pen, g: Geometry, view: StepView, pins: readonly number[]) => {
  const cells = g.cells.filter(
    (cell) => isInteriorWall(cell) && (view.snapshot.cells[cell] !== "R" || pins.includes(cell))
  )

  return cells.map((cell) => {
    const pinned = pins.includes(cell)
    const coord = cellName("dungeon", cell)
    const hint = pinned ? "Click to remove wall" : "Click to place wall"

    return h.button
      .key(`wall-${cell}`)
      .class("plate-hit", "wall-hit")
      .attrs({
        type: "button",
        tabindex: cell === cells[0] ? "0" : "-1",
        "aria-pressed": pinned ? "true" : "false",
        "aria-label": `${pinned ? "Remove" : "Place"} wall at ${coord}`,
        "data-wall": n(cell),
        "data-readout": `${coord} · ${hint}`,
      })
      .style(position(g, cell))
      .on("click", SheetWorkspaceMessage.ToggledWall({ cell }))
  })
}

export const ConflictControls = (h: Pen, g: Geometry, report: SolveReport, view: StepView) => {
  const cells = g.cells.filter((cell) => (view.heat[cell] ?? 0) > 0)
  const badgeOnly = g.sheet === "dungeon"

  return cells.map((cell) => {
    const count = view.heat[cell] ?? 0
    const coord = cellName(g.sheet, cell)
    const summary = `${coord} · ${count} conflict${count === 1 ? "" : "s"}`
    const step = firstConflictStep(report, cell)

    if (step < 0) {
      return null
    }

    return h.button
      .key(`conflict-${cell}`)
      .class("plate-hit", "conflict-hit", badgeOnly && "is-badge", count > 9 && "is-hot")
      .attrs({
        type: "button",
        tabindex: cell === cells[0] ? "0" : "-1",
        "aria-label": `${summary} · Go to step ${step + 1}`,
        "data-conflict": n(cell),
        "data-readout": summary,
      })
      .style(position(g, cell, badgeOnly ? count : undefined))
      .on("click", SheetWorkspaceMessage.ScrubbedReplay({ index: step }))
      .children(h.span.class("heat-pill", "mono").children(`×${count}`))
  })
}
