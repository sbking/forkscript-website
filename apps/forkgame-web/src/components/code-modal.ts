import { Command, Component, Mount, UiSchema } from "@effect/ui"
import { Dialog, Tabs } from "@effect/ui-kit"
import { Html } from "@effect/ui/html"
import { Function, Effect, Schema } from "effect"

import { highlightLines, isFocalLine } from "#domain/highlight"
import { SaveLinks } from "#services/save-links"

export const PuzzleLoopSource = `const Game = Fx.define<{ nextMove(board: Board): Move }>("Game")

function playLevel(level: Level): Outcome {
  const grid = level.tiles.split("")
  const crates = level.boxes.slice()
  const collapsed: number[] = []
  const history: Move[] = []
  const width = level.width
  const delta = { N: -width, S: width, E: 1, W: -1, WAIT: 0 }
  let player = level.start
  let turnsLeft = level.maxTurns
  let board = snapshotState()

  while (turnsLeft > 0) {
    // Pause here. Each fork resumes with its own move.
    const move = Game.nextMove(board)

    applyMove(delta[move])
    const hitPatrol = board.sentinels.includes(player)
    history.push(move)
    turnsLeft--
    board = snapshotState()

    const ended = checkOutcome(hitPatrol)
    if (ended) return ended
  }
  return end("timeout", "out_of_turns")

  function applyMove(step: number): void {
    const target = adjacent(player, step)
    if (step === 0 || target < 0) return
    if (isSolidTile(grid[target])) return
    if (grid[target] === Tile.Door && !board.doorsOpen) return

    const box = crates.indexOf(target)
    if (box >= 0) {
      const behind = adjacent(target, step)
      if (behind < 0 || !isPushableFloor(grid[behind])) return
      if (crates.includes(behind)) return
      crates[box] = behind // Only this fork moves the crate.
    }
    if (grid[player] === Tile.Crumble) {
      grid[player] = Tile.Pit
      collapsed.push(player)
    }
    player = target
  }

  function checkOutcome(hitPatrol: boolean): Outcome | null {
    if (grid[player] === Tile.Pit) return end("dead", "pit")
    if (board.beams.includes(player)) return end("dead", "laser")
    if (hitPatrol || board.sentinels.includes(player)) {
      return end("dead", "sentinel")
    }
    if (grid[player] === Tile.Goal) return end("win", "goal")
    return null
  }

  function end(outcome: Outcome["outcome"], reason: Reason) {
    return { outcome, reason, moves: history, board }
  }

  function adjacent(from: number, step: number): number {
    const to = from + step
    const wraps = Math.abs(step) === 1 &&
      Math.floor(from / width) !== Math.floor(to / width)
    return to < 0 || to >= grid.length || wraps ? -1 : to
  }

  function snapshotState(): Board {
    const turn = history.length
    const doorsOpen = level.switches.every(
      tile => tile === player || crates.includes(tile)
    )
    const beams: number[] = []
    for (const [origin, step] of level.emitters) {
      let tile = adjacent(origin, step)
      while (tile >= 0 && grid[tile] !== Tile.Wall) {
        if (crates.includes(tile)) break
        if (grid[tile] === Tile.Door && !doorsOpen) break
        if (!beams.includes(tile)) beams.push(tile)
        tile = adjacent(tile, step)
      }
    }
    const phases = level.patrols.map(
      p => (turn + p.phase) % p.route.length
    )
    const sentinels = level.patrols.map(
      (p, i) => p.route[phases[i] ?? 0] ?? -1
    )
    const byIndex = (a: number, b: number) => a - b
    return {
      player, doorsOpen, beams, sentinels, phases,
      turn, turnsLeft,
      crates: crates.slice().sort(byIndex),
      pits: collapsed.slice().sort(byIndex)
    }
  }
}

const Tile = {
  Floor: ".", Wall: "#", Door: "D", Switch: "S",
  Crumble: "C", Pit: "X", Goal: "G",
  LaserNorth: "^", LaserSouth: "v", LaserEast: ">", LaserWest: "<"
} as const

const isSolidTile = (tile: string | undefined): boolean =>
  tile === Tile.Wall ||
  tile === Tile.LaserNorth || tile === Tile.LaserSouth ||
  tile === Tile.LaserEast || tile === Tile.LaserWest

const isPushableFloor = (tile: string | undefined): boolean =>
  tile === Tile.Floor ||
  tile === Tile.Switch || tile === Tile.Crumble

type Move = "N" | "S" | "E" | "W" | "WAIT"
type Reason =
  | "goal" | "pit" | "laser" | "sentinel" | "out_of_turns"

interface Outcome {
  outcome: "win" | "dead" | "timeout"
  reason: Reason
  moves: Move[]
  board: Board
  game?: undefined
}

interface Board {
  player: number
  crates: number[]
  pits: number[]
  doorsOpen: boolean
  beams: number[]
  sentinels: number[]
  phases: number[]
  turn: number
  turnsLeft: number
}

interface Level {
  width: number
  tiles: string
  start: number
  boxes: readonly number[]
  switches: readonly number[]
  emitters: readonly (readonly [number, number])[]
  patrols: readonly { route: readonly number[], phase: number }[]
  maxTurns: number
}`

export const FutureSearchSource = `function solve(level: Level): ForesightResult {
  // Capture the first pause, then search one turn at a time.
  const capture = Fx.handler(Game, {
    return: (ended: Outcome): Turn => ended,
    nextMove: (board, game) => ({ board, game })
  })
  const root = Fx.use(capture).run(playLevel, level)
  if (!root.game) throw Error("A level needs a turn")

  const moves: Move[] = ["WAIT", "N", "S", "E", "W"]
  const seen = Fx.shared(new Set([fingerprint(root.board)]))
  const queue: Paused[] = [root]
  let deadEnds = 0
  for (const turn of queue) {
    for (const move of moves) {
      // Each continuation resumes from the same board.
      const next = turn.game.resume(move)

      if (!next.game) {
        if (next.outcome === "win") {
          return {
            solvable: true, moves: next.moves,
            uniqueBoards: seen.value.size, deadEnds
          }
        }
        deadEnds++
        continue
      }
      const key = fingerprint(next.board)
      if (seen.value.has(key)) continue
      seen.value.add(key)
      queue.push(next)
    }
  }
  return {
    solvable: false, uniqueBoards: seen.value.size, deadEnds
  }
}

const fingerprint = (b: Board): string =>
  JSON.stringify([b.player, b.crates, b.pits, b.phases])

type Turn = Paused | Outcome

interface Paused {
  board: Board
  game: Continuation<Move, Turn>
}

interface ForesightResult {
  solvable: boolean
  moves?: Move[]
  uniqueBoards: number
  deadEnds: number
}`

export const CodeTabSchema = Schema.Literals(["loop", "search"])

export type CodeTab = typeof CodeTabSchema.Type

const sources: Readonly<Record<CodeTab, string>> = { loop: PuzzleLoopSource, search: FutureSearchSource }

const lineCount = (tab: CodeTab) => sources[tab].split("\n").length

const linesInWindow = 30

const tabs = [{ value: "loop" }, { value: "search" }] as const

export const ObserveCodeOverflow = Mount.make(
  "ObserveCodeOverflow",
  { args: { tab: CodeTabSchema } },
  (node: HTMLPreElement) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const frame = node.closest(".code-frame")

        if (!(frame instanceof HTMLElement)) {
          return null
        }

        const sync = () => {
          if (node.clientHeight === 0) {
            return
          }

          const canScroll = node.scrollHeight > node.clientHeight + 2
          const moreBelow = canScroll && node.scrollTop + node.clientHeight < node.scrollHeight - 2
          frame.dataset.canScroll = canScroll ? "true" : "false"
          frame.dataset.moreBelow = moreBelow ? "true" : "false"
        }

        sync()
        const raf = requestAnimationFrame(sync)
        node.addEventListener("scroll", sync, { passive: true })
        const observer = new ResizeObserver(sync)
        observer.observe(node)
        const inner = node.firstElementChild

        if (inner !== null) {
          observer.observe(inner)
        }

        return () => {
          cancelAnimationFrame(raf)
          node.removeEventListener("scroll", sync)
          observer.disconnect()
        }
      }),
      (cleanup) => Effect.sync(() => cleanup?.())
    ).pipe(Effect.as(Component.noop))
)

export const CodeModalMessageSchema = UiSchema.TaggedEnum({
  SelectedTab: { value: Schema.String },
  RequestedCopy: {},
  CompletedCopy: { tab: CodeTabSchema, copied: Schema.Boolean },
  RequestedCloseDialog: {},
})

export type CodeModalMessage = typeof CodeModalMessageSchema.Type

export const CodeModalEventsSchema = UiSchema.TaggedEnum({
  RequestedClose: {},
})

export type CodeModalEvents = typeof CodeModalEventsSchema.Type

export const CodeModalPropsSchema = Schema.Struct({ open: Schema.Boolean })

export type CodeModalProps = typeof CodeModalPropsSchema.Type

export const CodeModalModelSchema = Schema.Struct({
  tab: CodeTabSchema,
  copied: Schema.NullOr(CodeTabSchema),
})

export type CodeModalModel = typeof CodeModalModelSchema.Type

export class CopyCode extends Command.Service<CopyCode>()("forkgame/CopyCode", {
  args: { tab: CodeTabSchema, text: Schema.String },
  success: CodeModalMessageSchema,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runCopyCode() {
      const links = yield* SaveLinks

      return ({ tab, text }) =>
        Effect.map(links.copy(text), (copied) => CodeModalMessageSchema.CompletedCopy({ tab, copied }))
    })
  )
}

const isCodeTab = Schema.is(CodeTabSchema)

const sourceLines = (source: string) =>
  highlightLines(source).map((tokens, index) => ({
    number: index + 1,
    focal: isFocalLine(tokens),
    tokens: tokens.map((token, column) => ({ ...token, column })),
  }))

const CodeBlock = <M>(h: Html.H<M>, tab: CodeTab, source: string, label: string) =>
  h.div.class("code-viewport").children(
    h.pre
      .class("code")
      .attrs({ "aria-label": label, tabindex: "0" })
      .onMount(ObserveCodeOverflow({ tab }))
      .children(
        h.code.children(
          sourceLines(source).map(({ tokens, number, focal }) =>
            h.span
              .key(`${tab}-${number}`)
              .class("code-line", focal && "is-focal")
              .children(
                h.span.class("ln").attr("aria-hidden", "true").children(String(number)),
                h.span.class("lc").children(
                  tokens.length === 0
                    ? " "
                    : tokens.map((token) =>
                        h.span
                          .key(`t-${token.column}`)
                          .class(token.kind === "" ? null : `tk-${token.kind}`)
                          .children(token.text)
                      )
                )
              )
          )
        )
      )
  )

export const CodeModalNoDeps = Html.component({
  name: "CodeModal",
  props: CodeModalPropsSchema,
  model: CodeModalModelSchema,
  message: CodeModalMessageSchema,
  events: CodeModalEventsSchema,

  restore: false,
}).make({
  init: () => ({ tab: "loop", copied: null }),
  update: {
    SelectedTab: ($, { value }) => (isCodeTab(value) ? $.evolve({ tab: value, copied: null }) : $.model),
    RequestedCopy: ($) => $.set($.model).run(CopyCode.make({ tab: $.model.tab, text: sources[$.model.tab] })),
    CompletedCopy: ($, { copied, tab }) => $.evolve({ copied: copied && tab === $.model.tab ? tab : null }),
    RequestedCloseDialog: ($) => $.evolve({ tab: "loop", copied: null }).emit(CodeModalEventsSchema.RequestedClose()),
  },
  view: (h, model) => {
    const lines = lineCount(model.tab)

    return Dialog(h, {
      props: { open: h.props.open },
      onEmit: {
        RequestedOpen: Function.constUndefined,
        RequestedClose: () => CodeModalMessageSchema.RequestedCloseDialog(),
        Settled: Function.constUndefined,
      },
      view: (dialog) =>
        h.div.class("seal-host").children(
          dialog.portal(h.div)?.children(
            dialog.backdrop(h.div.class("seal-backdrop")),
            dialog.viewport(h.div.class("seal-viewport")).children(
              dialog.popup(h.div.class("seal-popup", "code-popup")).children(
                h.div
                  .class("label", "modal-head")
                  .children(
                    h.span("FORKSCRIPT SOURCE"),
                    h.span
                      .class("modal-dismiss")
                      .children(
                        h.kbd.class("modal-esc-hint").attr("aria-hidden", "true").children("Esc"),
                        dialog
                          .close(h.button.class("modal-close").attrs({ type: "button", "aria-label": "Close" }))
                          .children("×")
                      )
                  ),
                dialog.title(h.h2.class("seal-title")).children("How ForkScript drives this vault"),
                dialog
                  .description(h.p.class("seal-lede", "code-lede"))
                  .children(
                    "Ordinary imperative puzzle code that yields to ",
                    h.code("Game.nextMove(board)"),
                    " each turn. ForkScript keeps every paused continuation live with isolated copy-on-write state — powering instant branching, Foresight search, and portable links with zero ",
                    h.code("undoMove()"),
                    " boilerplate."
                  ),
                Tabs(h, {
                  props: { value: model.tab, tabs },
                  onEmit: { Selected: ({ value }) => CodeModalMessageSchema.SelectedTab({ value }) },
                  view: (codeTabs) =>
                    codeTabs.root(h.div.class("code-tabs")).children(
                      h.div
                        .class("code-frame")
                        .attrs({
                          "data-can-scroll": lines > linesInWindow ? "true" : "false",
                          "data-more-below": lines > linesInWindow ? "true" : "false",
                        })
                        .children(
                          h.div.class("code-bar").children(
                            codeTabs
                              .list(h.div.class("code-tablist").attr("aria-label", "Code views"))
                              .children(
                                codeTabs
                                  .tab({ element: h.button.class("code-tab"), value: "loop" })
                                  .children("Puzzle Loop"),
                                codeTabs
                                  .tab({ element: h.button.class("code-tab"), value: "search" })
                                  .children("Future Search")
                              ),
                            h.div.class("code-bar-actions").children(
                              h.button
                                .class("key", "small", "code-copy", model.copied !== null && "on")
                                .attrs({ type: "button", "aria-live": "polite" })
                                .on("click", CodeModalMessageSchema.RequestedCopy())
                                .children(model.copied === null ? "Copy" : "Copied ✓")
                            )
                          ),
                          codeTabs
                            .panel({ element: h.div.class("code-panel"), value: "loop" })
                            ?.children(CodeBlock(h, "loop", PuzzleLoopSource, "Puzzle loop code")),
                          codeTabs
                            .panel({ element: h.div.class("code-panel"), value: "search" })
                            ?.children(CodeBlock(h, "search", FutureSearchSource, "Future search code")),
                          h.div
                            .class("code-foot")
                            .children(
                              h.span.class("code-note").children("Runnable ForkScript rules & breadth-first handler"),
                              h.span
                                .class("code-count")
                                .attr("aria-hidden", "true")
                                .children(`${lines} lines`, h.span.class("code-scroll-cue").children(" · scroll ↓"))
                            )
                        )
                    ),
                })
              )
            )
          )
        ),
    })
  },
})

export const CodeModal = CodeModalNoDeps.pipe(Component.provide([CopyCode.layer]))
