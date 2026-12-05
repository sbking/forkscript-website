import { Command, Component, Mount, UiSchema } from "@effect/ui"
import { Dialog, Tabs } from "@effect/ui-kit"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"

import { highlightLines, isFocalLine } from "#domain/Highlight"

import { SaveLinks } from "../services/SaveLinks.ts"
import { codeExplainEntry, ExplainButton } from "./Explain.ts"

/**
 * Simplified, runnable ForkScript example of the puzzle's game loop (`Game` and `playLevel` in
 * `src/guest/game.guest.ts`, with types and save-inspection handshake omitted and helpers factored below the loop so
 * the pause at `Game.nextMove(board)` reads at a glance).
 */
export const PuzzleLoopSource = `const Game = Fx.define("Game")

const Tile = {
  Floor: ".", Wall: "#", Door: "D", Switch: "S", Crumble: "C", Pit: "X", Goal: "G",
  LaserNorth: "^", LaserSouth: "v", LaserEast: ">", LaserWest: "<"
}
const isSolidTile = (tile) =>
  tile === Tile.Wall || tile === Tile.LaserNorth || tile === Tile.LaserSouth ||
  tile === Tile.LaserEast || tile === Tile.LaserWest
const isPushableFloor = (tile) =>
  tile === Tile.Floor || tile === Tile.Switch || tile === Tile.Crumble

function playLevel(level) {
  const grid = level.tiles.split("")
  const crates = level.boxes.slice()
  const collapsed = []
  const history = []
  const width = level.width
  const delta = { N: -width, S: width, E: 1, W: -1, WAIT: 0 }
  let player = level.start
  let turnsLeft = level.maxTurns
  let board = snapshotState()

  while (turnsLeft > 0) {
    // Pause for a move. ForkScript can fork this exact turn.
    const move = Game.nextMove(board)

    const prevSentinels = board.sentinels
    applyMove(delta[move])
    history.push(move)
    turnsLeft--
    board = snapshotState()

    const ended = checkOutcome(prevSentinels)
    if (ended) return ended
  }
  return end("timeout", "out_of_turns")

  function applyMove(step) {
    const target = adjacent(player, step)
    if (step === 0 || target < 0) return
    if (isSolidTile(grid[target])) return
    if (grid[target] === Tile.Door && !board.doorsOpen) return

    const box = crates.indexOf(target)
    if (box >= 0) {
      const behind = adjacent(target, step)
      if (behind < 0 || !isPushableFloor(grid[behind])) return
      if (crates.includes(behind)) return
      crates[box] = behind // mutate in place; forks stay isolated
    }
    if (grid[player] === Tile.Crumble) {
      grid[player] = Tile.Pit // crumbling floor falls away behind you
      collapsed.push(player)
    }
    player = target
  }

  function checkOutcome(prevSentinels) {
    if (grid[player] === Tile.Pit) return end("dead", "pit")
    if (board.beams.includes(player)) return end("dead", "laser")
    if (prevSentinels.includes(player) || board.sentinels.includes(player)) {
      return end("dead", "sentinel")
    }
    if (grid[player] === Tile.Goal) return end("win", "goal")
    return null
  }

  function end(outcome, reason) {
    return { outcome, reason, moves: history }
  }

  function adjacent(from, step) {
    const to = from + step
    const wraps = Math.abs(step) === 1 &&
      Math.floor(from / width) !== Math.floor(to / width)
    return to < 0 || to >= grid.length || wraps ? -1 : to
  }

  function snapshotState() {
    const turn = history.length
    const onSwitch = (t) => t === player || crates.includes(t)
    const doorsOpen = level.switches.every(onSwitch)
    const beams = []
    for (const [origin, step] of level.emitters) {
      let tile = adjacent(origin, step)
      while (tile >= 0 && grid[tile] !== Tile.Wall && !crates.includes(tile)) {
        if (grid[tile] === Tile.Door && !doorsOpen) break
        if (!beams.includes(tile)) beams.push(tile)
        tile = adjacent(tile, step)
      }
    }
    const phases = level.patrols.map((p) => (turn + p.phase) % p.route.length)
    const sentinels = level.patrols.map((p, i) => p.route[phases[i]])
    const byIdx = (a, b) => a - b
    return {
      player, doorsOpen, beams, sentinels, phases, turn,
      crates: crates.slice().sort(byIdx),
      pits: collapsed.slice().sort(byIdx)
    }
  }
}`

/**
 * Simplified opening-board breadth-first search mirroring Foresight's core fork-and-resume loop in
 * `src/guest/game.guest.ts`, without ghost sampling, budgets, or cancellation.
 */
export const FutureSearchSource = `function solve(level) {
  // Run playLevel to its first pause.
  const capture = Fx.handler(Game, {
    nextMove: (board, game) => ({ board, game })
  })
  const root = Fx.use(capture).run(playLevel, level)
  const seen = new Set([fingerprint(root.board)])
  const queue = [{ turn: root, moves: [] }]
  let deadEnds = 0
  for (let i = 0; i < queue.length; i++) {
    const { turn, moves } = queue[i]
    for (const move of ["WAIT", "N", "S", "E", "W"]) {
      // Fork an isolated copy of this paused turn.
      const next = turn.game.resume(move)
      const path = [...moves, move]
      if (next.outcome === "win") {
        return { solvable: true, moves: path, uniqueBoards: seen.size, deadEnds }
      }
      if (next.outcome !== undefined) { deadEnds++; continue }
      const key = fingerprint(next.board)
      if (seen.has(key)) continue
      seen.add(key)
      queue.push({ turn: next, moves: path })
    }
  }
  return { solvable: false, uniqueBoards: seen.size, deadEnds }
}

const fingerprint = (b) =>
  JSON.stringify([b.player, b.crates, b.pits, b.phases])`

/** The dialog's two views of the code. */
export const CodeTab = Schema.Literals(["loop", "search"])
export type CodeTab = typeof CodeTab.Type

const sources: Readonly<Record<CodeTab, string>> = { loop: PuzzleLoopSource, search: FutureSearchSource }

/** How many lines a tab's code runs to, for the status bar caption. */
const lineCount = (tab: CodeTab) => sources[tab].split("\n").length

/**
 * Fallback threshold for SSR / non-layout test environments before ResizeObserver measures the actual viewport:
 * 30 lines fits whole on 1440×900; live browsers update `data-more-below` dynamically on mount, resize, and scroll.
 */
const linesInWindow = 30

const tabs = [{ value: "loop" }, { value: "search" }] as const

/** Tracks real vertical overflow on the `<pre class="code">` viewport and updates the enclosing `.code-frame`. */
export const ObserveCodeOverflow = Mount.make(
  "ObserveCodeOverflow",
  { args: { tab: CodeTab } },
  (node: HTMLPreElement) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const frame = node.closest(".code-frame")
        if (!(frame instanceof HTMLElement)) return () => {}
        const sync = () => {
          if (node.clientHeight === 0) return
          const canScroll = node.scrollHeight > node.clientHeight + 2
          const moreBelow = canScroll && node.scrollTop + node.clientHeight < node.scrollHeight - 2
          frame.dataset.canScroll = canScroll ? "true" : "false"
          frame.dataset.moreBelow = moreBelow ? "true" : "false"
        }
        sync()
        const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame(sync) : 0
        node.addEventListener("scroll", sync, { passive: true })
        const observer = typeof ResizeObserver === "function" ? new ResizeObserver(sync) : null
        observer?.observe(node)
        const inner = node.firstElementChild
        if (inner !== null) observer?.observe(inner)
        return () => {
          if (raf !== 0 && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf)
          node.removeEventListener("scroll", sync)
          observer?.disconnect()
        }
      }),
      (cleanup) => Effect.sync(cleanup)
    ).pipe(Effect.as(Component.noop))
)

export const CodeModalMessage = UiSchema.TaggedEnum({
  SelectedTab: { value: Schema.String },
  RequestedCopy: {},
  CompletedCopy: { tab: CodeTab, copied: Schema.Boolean },
  ToggledExplain: {},
  ClosedExplain: {},
  RequestedCloseDialog: {},
})
export type CodeModalMessage = typeof CodeModalMessage.Type

/** The dialog asks its parent to close it. */
export const CodeModalEvents = UiSchema.TaggedEnum({
  RequestedClose: {},
})
export type CodeModalEvents = typeof CodeModalEvents.Type

export const CodeModalProps = Schema.Struct({ open: Schema.Boolean })
export type CodeModalProps = typeof CodeModalProps.Type

/** The tab on screen, whether its code was just copied, and whether its inline explainer card is open. */
export const CodeModalModel = Schema.Struct({
  tab: CodeTab,
  copied: Schema.NullOr(CodeTab),
  explainOpen: Schema.Boolean,
})
export type CodeModalModel = typeof CodeModalModel.Type

/** Copies a tab's code to the clipboard, reporting whether it worked. */
export class CopyCode extends Command.Service<CopyCode>()("forkgame/CopyCode", {
  args: { tab: CodeTab, text: Schema.String },
  success: CodeModalMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const links = yield* SaveLinks
      return ({ tab, text }) =>
        Effect.map(links.copy(text), (copied) => CodeModalMessage.CompletedCopy({ tab, copied }))
    })
  )
}

const isCodeTab = Schema.is(CodeTab)

/** Leading-space hanging indent for wrapped mobile lines, clamped so deeply nested lines keep a readable measure. */
const hangIndentCh = (line: string): number => Math.min((line.match(/^ */)?.[0].length ?? 0) + 2, 10)

/** One highlighted source: a numbered gutter per row, per-line hanging indent on wrap, and focal ForkScript accents. */
const CodeBlock = <M>(h: Html.H<M>, tab: CodeTab, source: string, label: string) => {
  const rawLines = source.split("\n")
  return h.div.class("code-viewport").children(
    h.pre
      .class("code")
      .attrs({ "aria-label": label, tabindex: "0" })
      .onMount(ObserveCodeOverflow({ tab }))
      .children(
        h.code.children(
          highlightLines(source).map((tokens, line) =>
            h.span
              .key(`line-${line}`)
              .class("code-line", isFocalLine(tokens) && "is-focal")
              .attr("style", `--hang: ${hangIndentCh(rawLines[line] ?? "")}ch`)
              .children(
                h.span
                  .class("ln")
                  .attr("aria-hidden", "true")
                  .children(String(line + 1)),
                h.span.class("lc").children(
                  tokens.length === 0
                    ? " "
                    : tokens.map((token, index) =>
                        h.span
                          .key(`t-${index}`)
                          .class(token.kind === "" ? null : `tk-${token.kind}`)
                          .children(token.text)
                      )
                )
              )
          )
        )
      )
  )
}

/**
 * The Code dialog: simplified runnable ForkScript examples of the puzzle's rules and opening-board search,
 * highlighted, with a Copy button. The page opens it from its Code button or the I key; Esc closes it.
 */
export const CodeModalNoDeps = Html.component({
  name: "CodeModal",
  props: CodeModalProps,
  model: CodeModalModel,
  message: CodeModalMessage,
  events: CodeModalEvents,
  // A dialog's state belongs to the moment: after Back it starts closed, on its first tab.
  restore: false,
}).make({
  init: () => ({ tab: "loop", copied: null, explainOpen: false }),
  update: {
    SelectedTab: ($, { value }) => (isCodeTab(value) ? $.evolve({ tab: value, copied: null }) : $.model),
    RequestedCopy: ($) => $.set($.model).run(CopyCode.make({ tab: $.model.tab, text: sources[$.model.tab] })),
    CompletedCopy: ($, { copied, tab }) => $.evolve({ copied: copied && tab === $.model.tab ? tab : null }),
    ToggledExplain: ($) => $.evolve({ explainOpen: (open) => !open }),
    ClosedExplain: ($) => $.evolve({ explainOpen: false }),
    RequestedCloseDialog: ($) => $.evolve({ explainOpen: false }).emit(CodeModalEvents.RequestedClose()),
  },
  view: (h, model) => {
    const lines = lineCount(model.tab)
    const explain = codeExplainEntry(model.tab)
    return Dialog(h, {
      props: { open: h.props.open },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => CodeModalMessage.RequestedCloseDialog(),
        Settled: () => undefined,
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
                    h.span("INSPECT THE CODE"),
                    h.span
                      .class("modal-dismiss")
                      .children(
                        h.kbd.class("modal-esc-hint").attr("aria-hidden", "true").children("Esc"),
                        dialog
                          .close(h.button.class("modal-close").attrs({ type: "button", "aria-label": "Close" }))
                          .children("×")
                      )
                  ),
                dialog.title(h.h2.class("seal-title")).children("How ForkScript runs this board"),
                dialog
                  .description(h.p.class("seal-lede", "code-lede"))
                  .children(
                    "Ordinary mutable game code that pauses at ",
                    h.code("Game.nextMove(board)"),
                    " on every turn. ForkScript keeps each paused turn live in memory, so rewinding, searching futures, ",
                    "and sharing links work without writing ",
                    h.code("undoMove()"),
                    "."
                  ),
                Tabs(h, {
                  props: { value: model.tab, tabs },
                  onEmit: { Selected: ({ value }) => CodeModalMessage.SelectedTab({ value }) },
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
                              ExplainButton(h, {
                                topic: "code",
                                label: "Explain this ForkScript example",
                                active: model.explainOpen,
                                onClick: CodeModalMessage.ToggledExplain(),
                                compact: true,
                              }),
                              h.button
                                .class("key", "small", "code-copy", model.copied !== null && "on")
                                .attrs({ type: "button", "aria-live": "polite" })
                                .on("click", CodeModalMessage.RequestedCopy())
                                .children(model.copied !== null ? "Copied ✓" : "Copy")
                            )
                          ),
                          model.explainOpen &&
                            h.section
                              .class("code-explain")
                              .attrs({ "aria-label": explain.title, "data-explain-topic": "code" })
                              .children(
                                h.div
                                  .class("code-explain-head")
                                  .children(
                                    h.div
                                      .class("explain-pop-titles")
                                      .children(
                                        h.p.class("explain-pop-eyebrow").children(explain.eyebrow),
                                        h.h3.class("code-explain-title").children(explain.title)
                                      ),
                                    h.button
                                      .class("explain-pop-close")
                                      .attrs({ type: "button", "aria-label": "Close code explanation" })
                                      .on("click", CodeModalMessage.ClosedExplain())
                                      .children("×")
                                  ),
                                h.div
                                  .class("code-explain-grid")
                                  .children(
                                    h.div
                                      .class("explain-pop-section")
                                      .children(
                                        h.h4.class("explain-pop-label").children("WHAT YOU'RE LOOKING AT"),
                                        h.p.class("explain-pop-text").children(explain.lookingAt)
                                      ),
                                    h.div
                                      .class("explain-pop-section")
                                      .children(
                                        h.h4.class("explain-pop-label").children("WHAT FORKSCRIPT IS DOING HERE"),
                                        h.p.class("explain-pop-text").children(explain.forkscript)
                                      ),
                                    h.div
                                      .class("explain-pop-section", "is-try")
                                      .children(
                                        h.h4.class("explain-pop-label").children("TRY THIS"),
                                        h.p.class("explain-pop-text").children(explain.tryThis)
                                      )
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
                              h.span
                                .class("code-note")
                                .children(
                                  h.span
                                    .class("code-note-full")
                                    .children("Simplified, runnable example (rules + opening-board search)"),
                                  h.span.class("code-note-short").children("Simplified, runnable example")
                                ),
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

/** The Code dialog with its copy Command; the clipboard comes from the page's `SaveLinks`. */
export const CodeModal = CodeModalNoDeps.pipe(Component.provide([CopyCode.layer]))
