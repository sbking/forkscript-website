import { Command, Component, Mount, UiSchema, UiStruct } from "@effect/ui"
import { ToggleGroup, Toolbar } from "@effect/ui-kit"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Effect, Option, Result, Schema } from "effect"

import { previewBoard } from "#domain/Board"
import { EditorTool, EditorTools, ProofReport } from "#domain/GameState"
import { checkLevel, CustomLevelId, Level, LevelShape, PatrolTrack } from "#domain/Level"
import { plural, telemetry } from "#domain/Timeline"

import { paintSwatch } from "../canvas/Renderer.ts"
import { ForkGameVm } from "../services/ForkGameVm.ts"
import { SoundCue, SoundEngine } from "../services/SoundEngine.ts"
import { MoveTape } from "./ForesightPanel.ts"
import { GameStage } from "./GameStage.ts"

/** A palette entry: a tile to paint, or the patrol tool that lays a sentinel's track one tile at a time. */
export const PaletteTool = Schema.Union([EditorTool, Schema.Literal("patrol")])
export type PaletteTool = typeof PaletteTool.Type
const isPaletteTool = Schema.is(PaletteTool)

/** Every palette entry with its name, in the order the palette draws them. */
const paletteTools: ReadonlyArray<readonly [PaletteTool, string]> = [...EditorTools, ["patrol", "Patrol track"]]

/**
 * The editor's messages. Each stepper button is its own fact, and the palette reports the tools its toggle group
 * asked to press.
 */
export const LevelEditorMessage = UiSchema.TaggedEnum({
  ToggledPalette: { tools: Schema.Array(Schema.String) },
  ClickedNarrower: {},
  ClickedWider: {},
  ClickedShorter: {},
  ClickedTaller: {},
  ClickedFewerTurns: {},
  ClickedMoreTurns: {},
  ClickedEarlierPhase: {},
  ClickedLaterPhase: {},
  ClickedNewPatrol: {},
  ClickedClearPatrols: {},
  RequestedPaintBoard: { tile: Schema.Int },
  RequestedProve: {},
  SucceededProveLevel: { revision: Schema.Int, report: ProofReport },
  FailedProveLevel: { revision: Schema.Int, kind: Schema.Literals(["invalid", "vm"]), message: Schema.String },
  RequestedPlay: {},
  RequestedClose: {},
})
export type LevelEditorMessage = typeof LevelEditorMessage.Type

/**
 * The editor reports each edit, so its parent can keep the draft when the editor goes away and hand it back as
 * `initialLevel`, and asks its parent to play the level it holds, or to leave.
 */
export const LevelEditorEvents = UiSchema.TaggedEnum({
  Edited: { level: LevelShape },
  RequestedPlay: { level: LevelShape },
  RequestedClose: {},
})
export type LevelEditorEvents = typeof LevelEditorEvents.Type

/**
 * The level to start from, whether sounds play, and whether the editor's keys are live: its parent turns them off
 * while a dialog is open over it, so Escape closes the dialog and nothing else.
 */
export const LevelEditorProps = Schema.Struct({
  initialLevel: LevelShape,
  sound: Schema.Boolean,
  shortcuts: Schema.Boolean,
})
export type LevelEditorProps = typeof LevelEditorProps.Type

/**
 * Proves a custom level in the real ForkScript VM: Foresight from its opening board. `revision` names the draft it
 * proves, so a proof that answers after an edit is recognised as stale.
 */
export class ProveLevel extends Command.Service<ProveLevel>()("forkgame/ProveLevel", {
  args: { level: Level, revision: Schema.Int },
  success: LevelEditorMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const vm = yield* ForkGameVm
      return ({ level, revision }) =>
        vm.proveLevel(level, Option.none()).pipe(
          Effect.match({
            onSuccess: (report) => LevelEditorMessage.SucceededProveLevel({ revision, report }),
            onFailure: (error) =>
              LevelEditorMessage.FailedProveLevel({
                revision,
                kind: error._tag === "InvalidLevelError" ? "invalid" : "vm",
                message: error.message,
              }),
          })
        )
    })
  )
}

/** The editor's sounds: a paint tick, a proof's chime. */
export class PlayEditorSound extends Command.Service<PlayEditorSound>()("forkgame/PlayEditorSound", {
  args: { cue: SoundCue, arg: Schema.NullOr(Schema.Finite) },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const sound = yield* SoundEngine
      return ({ arg, cue }) => sound.play(cue, arg ?? undefined)
    })
  )
}

/** Draws a palette tile with the board's own art. */
export const PaintSwatch = Mount.make(
  "PaintSwatch",
  { args: { symbol: Schema.String } },
  (node: HTMLCanvasElement, { symbol }) => Effect.sync(() => paintSwatch(node, symbol)).pipe(Effect.as(Component.noop))
)

/**
 * The level being painted, the tool in hand, the last proof, and `hint`: why the last paint was refused (such as a
 * patrol tile that isn't beside its track's end), shown until the next edit.
 */
export const LevelEditorModel = Schema.Struct({
  grid: Schema.Array(Schema.String),
  maxTurns: Schema.Int,
  tracks: Schema.Array(PatrolTrack),
  activeTrack: Schema.NullOr(Schema.Int),
  tool: PaletteTool,
  proof: Schema.NullOr(ProofReport),
  error: Schema.NullOr(Schema.String),
  errorKind: Schema.Literals(["invalid", "vm"]),
  hint: Schema.NullOr(Schema.String),
  proving: Schema.Boolean,
  revision: Schema.Int,
})
export type LevelEditorModel = typeof LevelEditorModel.Type

const LevelEditorDef = Html.component({
  name: "LevelEditor",
  props: LevelEditorProps,
  model: LevelEditorModel,
  message: LevelEditorMessage,
  events: LevelEditorEvents,
  // After Back no proof is running (restore re-runs only `init`'s Commands), so the editor mustn't wait for one.
  restore: (model) => UiStruct.evolve(model, { proving: false }),
})

const tileWalkable = (grid: ReadonlyArray<string>, [row, column]: readonly [number, number]) =>
  ".CSG".includes(grid[row]?.[column] ?? "#")

/**
 * The patrol tracks a grid still has room for: a track any of whose tiles is now a wall, a hazard, or off the board
 * is dropped, and the track in hand follows its place in the list (or is put down, if it was dropped).
 */
const walkableTracks = (
  grid: ReadonlyArray<string>,
  tracks: ReadonlyArray<PatrolTrack>,
  activeTrack: number | null
): Pick<LevelEditorModel, "tracks" | "activeTrack"> => {
  const kept = tracks.flatMap((track, index) =>
    track.path.every((point) => tileWalkable(grid, point)) ? [{ track, index }] : []
  )
  if (kept.length === tracks.length) return { tracks, activeTrack }
  const at = kept.findIndex(({ index }) => index === activeTrack)
  return { tracks: kept.map(({ track }) => track), activeTrack: at === -1 ? null : at }
}

/** A level with the editor's grid and turn limit, and the given patrols. */
const levelWith = (model: LevelEditorModel, tracks: ReadonlyArray<PatrolTrack>): LevelShape => ({
  id: CustomLevelId,
  name: "Custom",
  par: null,
  maxTurns: model.maxTurns,
  grid: model.grid,
  ...(tracks.length > 0 ? { tracks } : {}),
})

/**
 * The draft the editor reports to its parent, every patrol in it: one still being laid (one tile so far) too, so
 * leaving the editor and coming back keeps it. It is no level to play yet: Prove and Play refuse it (see `checkDraft`).
 */
const draftLevel = (model: LevelEditorModel): LevelShape =>
  levelWith(
    model,
    model.tracks.filter((track) => track.path.every((point) => tileWalkable(model.grid, point)))
  )

/** The level the editor's board draws: the draft's finished patrols only, as a 1-tile one has no route to walk. */
const boardLevel = (model: LevelEditorModel): LevelShape =>
  levelWith(model, draftLevel(model).tracks?.filter((track) => track.path.length >= 2) ?? [])

/** The steppers' limits, as `checkLevel` holds a level to them. */
const sizeLimits = { min: 6, max: 8 } as const
const turnLimits = { min: 1, max: 256 } as const

/** Why the draft can't be proved or played while a patrol has only one tile. */
const unfinishedPatrolNote = "Finish or clear the 1-tile patrol (a patrol needs at least 2 tiles)"

const hasUnfinishedPatrol = (model: LevelEditorModel) => model.tracks.some((track) => track.path.length < 2)

/**
 * The level Prove and Play take: the draft, once every patrol in it is finished and it passes the level checks. The
 * draft keeps an unfinished patrol, so it is refused here first, with a note that says how to finish it.
 */
const checkDraft = (model: LevelEditorModel): Result.Result<Level, string> =>
  hasUnfinishedPatrol(model) ? Result.fail(unfinishedPatrolNote) : checkLevel(draftLevel(model))

/** The track the Phase stepper and the patrol summary speak for: the one in hand, else the last one laid. */
const selectedTrack = (model: LevelEditorModel) => {
  const index = model.activeTrack ?? model.tracks.length - 1
  return { index, track: model.tracks[index] }
}

const sound = (enabled: boolean, cue: SoundCue, arg: number | null = null) =>
  enabled ? [PlayEditorSound.make({ cue, arg })] : []

type LevelChange = Partial<Pick<LevelEditorModel, "grid" | "maxTurns" | "tracks" | "activeTrack">>

/**
 * An edit: the level changes, the proof and any note are stale, and the board cuts to the new one. A grid edit that
 * walls over (or cuts off) a patrol tile drops that patrol, so the patrols listed are the ones the draft plays.
 */
const applyEdit = (model: LevelEditorModel, change: LevelChange): LevelEditorModel => {
  const edited = UiStruct.evolve(model, {
    ...change,
    proof: null,
    error: null,
    hint: null,
    revision: (revision) => revision + 1,
  })
  return change.grid === undefined
    ? edited
    : UiStruct.evolve(edited, walkableTracks(edited.grid, edited.tracks, edited.activeTrack))
}

/** What an edit needs of an update's `$`: the Model, the props, and a step to the next Model. */
interface EditorStepper {
  readonly model: LevelEditorModel
  readonly props: LevelEditorProps
  readonly set: (model: LevelEditorModel) => Component.Step<LevelEditorModel, LevelEditorMessage, LevelEditorEvents>
}

/**
 * Takes an edit with its sound, and reports the draft it leaves. A proof still running is for the draft before the
 * edit: it is interrupted, and should it answer anyway, its revision no longer matches.
 */
const committed = ($: EditorStepper, change: LevelChange, cue: SoundCue) => {
  const next = UiStruct.evolve(applyEdit($.model, change), { proving: false })
  return $.set(next)
    .run(...($.model.proving ? [Command.interrupt(ProveLevel)] : []), ...sound($.props.sound, cue))
    .emit(LevelEditorEvents.Edited({ level: draftLevel(next) }))
}

/** A refused edit: a buzz, and the note saying why. */
const refused = ($: EditorStepper, hint: string) =>
  $.set(UiStruct.evolve($.model, { hint })).run(...sound($.props.sound, "deny"))

const gridWidth = (grid: ReadonlyArray<string>) => grid[0]?.length ?? 0

const paint = LevelEditorDef.update("RequestedPaintBoard", ($, { tile }) => {
  const width = gridWidth($.model.grid)
  if (width === 0) return $.model
  const row = Math.floor(tile / width)
  const column = tile % width
  const rowText = $.model.grid[row]
  if (rowText === undefined) return $.model
  const { tool } = $.model
  if (tool === "patrol") {
    const point: readonly [number, number] = [row, column]
    if (!tileWalkable($.model.grid, point)) {
      return refused($, "Patrols only walk on floor, switches, crumbling tiles, or the goal")
    }
    const active = $.model.activeTrack === null ? undefined : $.model.tracks[$.model.activeTrack]
    if (active === undefined) {
      return committed(
        $,
        {
          tracks: [...$.model.tracks, { path: [point], phase: 0 }],
          activeTrack: $.model.tracks.length,
        },
        "paint"
      )
    }
    const last = active.path.at(-1)
    if (last === undefined || (last[0] === row && last[1] === column)) return $.model
    if (active.path.length >= 64) return refused($, "A patrol track holds at most 64 tiles")
    if (Math.abs(last[0] - row) + Math.abs(last[1] - column) !== 1) {
      return refused(
        $,
        `A patrol steps one tile at a time: pick a tile beside row ${last[0] + 1}, column ${last[1] + 1}`
      )
    }
    return committed(
      $,
      {
        tracks: $.model.tracks.map((track, index) =>
          index === $.model.activeTrack ? { ...track, path: [...track.path, point] } : track
        ),
      },
      "paint"
    )
  }
  if (rowText[column] === tool) return $.model
  const cleared = tool === "@" || tool === "G" ? $.model.grid.map((line) => line.replaceAll(tool, ".")) : $.model.grid
  return committed(
    $,
    {
      grid: cleared.map((line, r) => (r === row ? line.slice(0, column) + tool + line.slice(column + 1) : line)),
    },
    "paint"
  )
})

const resizeWidth = (delta: 1 | -1) =>
  LevelEditorDef.update(($) => {
    const width = gridWidth($.model.grid) + delta
    return width < sizeLimits.min || width > sizeLimits.max
      ? refused($, "A level is 6–8 tiles wide")
      : committed($, { grid: $.model.grid.map((line) => (delta > 0 ? `${line}#` : line.slice(0, -1))) }, "tick")
  })

const resizeHeight = (delta: 1 | -1) =>
  LevelEditorDef.update(($) => {
    const height = $.model.grid.length + delta
    const width = gridWidth($.model.grid)
    return height < sizeLimits.min || height > sizeLimits.max
      ? refused($, "A level is 6–8 tiles tall")
      : committed($, { grid: delta > 0 ? [...$.model.grid, "#".repeat(width)] : $.model.grid.slice(0, -1) }, "tick")
  })

/** A turn-limit step; one past the limits changes nothing, so it is refused and the proof stands. */
const changeTurns = (delta: 1 | -1) =>
  LevelEditorDef.update(($) => {
    const maxTurns = Math.max(turnLimits.min, Math.min(turnLimits.max, $.model.maxTurns + delta))
    return maxTurns === $.model.maxTurns ? refused($, "Turn limit is 1–256") : committed($, { maxTurns }, "tick")
  })

const shiftPhase = (delta: 1 | -1) =>
  LevelEditorDef.update(($) => {
    const { index, track } = selectedTrack($.model)
    if (track === undefined || track.path.length < 2) return refused($, "Lay a patrol of two tiles or more first")
    const period = 2 * (track.path.length - 1)
    return committed(
      $,
      {
        tracks: $.model.tracks.map((entry, at) =>
          at === index ? { ...entry, phase: ((((entry.phase ?? 0) + delta) % period) + period) % period } : entry
        ),
      },
      "tick"
    )
  })

const prove = LevelEditorDef.update("RequestedProve", ($) =>
  $.model.proving
    ? $.model
    : Result.match(checkDraft($.model), {
        onFailure: (message) =>
          $.evolve({ proof: null, error: message, errorKind: "invalid" }).run(...sound($.props.sound, "unknown")),
        onSuccess: (level) =>
          $.evolve({ proof: null, error: null, errorKind: "invalid", proving: true }).run(
            ProveLevel.make({ level, revision: $.model.revision })
          ),
      })
)

const play = LevelEditorDef.update("RequestedPlay", ($) =>
  Result.match(checkDraft($.model), {
    onFailure: (message) =>
      $.evolve({ proof: null, error: message, errorKind: "invalid" }).run(...sound($.props.sound, "unknown")),
    onSuccess: (level) => {
      const par = $.model.proof?.solvable === true ? ($.model.proof.optimalMoves ?? []).length : null
      const playable: Level = { ...level, par }
      return $.emit(LevelEditorEvents.RequestedPlay({ level: playable }))
    },
  })
)

/** What the proof block says. */
const proofSummary = (model: LevelEditorModel) => {
  const { error, proof, proving } = model
  if (proving)
    return {
      mode: "busy",
      verdict: "Proving…",
      detail: "exploring possible futures from this starting board",
      small: null,
    }
  if (error !== null) {
    return {
      mode: "unknown",
      verdict: model.errorKind === "vm" ? "Proof failed" : "Invalid level",
      detail: error,
      small: null,
    }
  }
  if (proof === null) {
    return {
      mode: "idle",
      verdict: "—",
      detail: "Paint tiles, then prove whether this level is solvable.",
      small: null,
    }
  }
  if (proof.solvable) {
    return {
      mode: "win",
      verdict: `Solvable · par ${(proof.optimalMoves ?? []).length}`,
      detail: telemetry(proof.stats),
      small: `${plural(proof.stats.uniqueBoards, "unique board")} · ${plural(proof.stats.deadEndsPruned, "dead end")}`,
    }
  }
  return proof.stats.truncated
    ? { mode: "unknown", verdict: "Unknown", detail: `search budget hit after ${telemetry(proof.stats)}`, small: null }
    : {
        mode: "lock",
        verdict: "Unsolvable",
        detail: telemetry(proof.stats),
        small: `exhaustive within ${plural(model.maxTurns, "turn")}`,
      }
}

/**
 * Enter on a focused button or link is that control's own, as a click is: set with `{ preventDefault: true }` on its
 * `keydown`, this sends the control's click `message` and cancels the key. The editor's document Enter (Prove
 * Solvable) then finds the key taken (`defaultPrevented`) and leaves it, so it proves only with no control focused.
 */
export const enterClicks =
  <M>(message: M) =>
  (key: Html.KeyPayload): M | undefined =>
    key.key === "Enter" && !key.shift && !key.ctrl && !key.alt && !key.meta && !key.composing ? message : undefined

/** A labelled − value + stepper; each button is disabled where its update would only refuse. */
const Stepper = <M>(
  h: Html.H<M>,
  label: string,
  value: string,
  less: { readonly message: M; readonly enabled: boolean },
  more: { readonly message: M; readonly enabled: boolean }
) =>
  h.div
    .class("stepper")
    .attr("role", "group")
    .attr("aria-label", label)
    .children(
      h.span(label),
      h.button
        .attrs({
          type: "button",
          "aria-label": `Fewer ${label.toLowerCase()}`,
          disabled: less.enabled ? undefined : "",
        })
        .on("click", less.message)
        .on("keydown", enterClicks(less.message), { preventDefault: true })
        .children("−"),
      h.b.attr("aria-live", "polite").children(value),
      h.button
        .attrs({
          type: "button",
          "aria-label": `More ${label.toLowerCase()}`,
          disabled: more.enabled ? undefined : "",
        })
        .on("click", more.message)
        .on("keydown", enterClicks(more.message), { preventDefault: true })
        .children("+")
    )

/** The tile palette: a toolbar (one tab stop, arrow keys between tools) holding one toggle group of tools. */
const Palette = LevelEditorDef.fragment((h, tool: PaletteTool) =>
  Toolbar(h, {
    props: { items: paletteTools.map(([value]) => ({ value })), loopFocus: true },
    view: (toolbar) =>
      ToggleGroup(h, {
        props: { value: [tool], items: paletteTools.map(([value]) => ({ value })) },
        onEmit: ({ value }) => LevelEditorMessage.ToggledPalette({ tools: value }),
        view: (toggleGroup) =>
          toolbar.root(h.div.class("palette").attr("aria-label", "Tiles")).children(
            toggleGroup.root(h.div.class("palette-group").attr("aria-label", "Tile to paint")).children(
              paletteTools.map(([value, name]) =>
                toolbar
                  .button({
                    element: toggleGroup.item({
                      element: h.button
                        .key(`tool-${value}`)
                        .class(tool === value && "on", value === "patrol" && "patrol")
                        .attrs({ type: "button", title: name, "aria-label": name })
                        .on("keydown", enterClicks(LevelEditorMessage.ToggledPalette({ tools: [value] })), {
                          preventDefault: true,
                        }),
                      value,
                    }),
                    value,
                  })
                  .children(
                    value === "patrol"
                      ? h.span.class("patrol-glyph").attr("aria-hidden", "true").children("⟲")
                      : h.canvas.attr("aria-hidden", "true").onMount(PaintSwatch({ symbol: value }))
                  )
              )
            )
          ),
      }),
  })
)

const editorView = LevelEditorDef.view((h, model) => {
  const level = boardLevel(model)
  const summary = proofSummary(model)
  const win =
    model.proof?.solvable === true ? model.proof.ghostPaths.find((ghost) => ghost.outcome === "win") : undefined
  const { index: activeTrack, track } = selectedTrack(model)
  // A phase needs a patrol of two tiles or more, as `shiftPhase` does.
  const phased = track !== undefined && track.path.length >= 2
  const width = gridWidth(model.grid)
  const height = model.grid.length
  return h.div.class("stage-editor").children(
    h.section
      .class("board")
      .attr("aria-label", "Level editor board")
      .children(
        GameStage(h, {
          key: "editor",
          props: {
            interactive: true,
            paused: !h.props.shortcuts,
            scene: {
              level,
              board: previewBoard(level),
              status: "playing",
              reason: null,
              cue: { seq: model.revision, kind: "snap", move: null, from: null },
              insight: win === undefined ? null : win.trail,
              ghosts: null,
              softlock: false,
              editing: true,
            },
          },
          onEmit: {
            RequestedMove: () => undefined,
            RequestedPaint: ({ tile }) => LevelEditorMessage.RequestedPaintBoard({ tile }),
          },
        })
      ),
    h.aside.class("panel").children(
      h.section
        .class("block", "editor")
        .attr("data-state", summary.mode)
        .children(
          h.div.class("label").children(h.span("EDIT SANDBOX"), h.kbd("E")),
          Palette(h, model.tool),
          h.div
            .class("steppers")
            .children(
              Stepper(
                h,
                "Width",
                String(width),
                { message: LevelEditorMessage.ClickedNarrower(), enabled: width > sizeLimits.min },
                { message: LevelEditorMessage.ClickedWider(), enabled: width < sizeLimits.max }
              ),
              Stepper(
                h,
                "Height",
                String(height),
                { message: LevelEditorMessage.ClickedShorter(), enabled: height > sizeLimits.min },
                { message: LevelEditorMessage.ClickedTaller(), enabled: height < sizeLimits.max }
              ),
              Stepper(
                h,
                "Turns",
                String(model.maxTurns),
                { message: LevelEditorMessage.ClickedFewerTurns(), enabled: model.maxTurns > turnLimits.min },
                { message: LevelEditorMessage.ClickedMoreTurns(), enabled: model.maxTurns < turnLimits.max }
              ),
              Stepper(
                h,
                "Phase",
                phased ? String(track.phase ?? 0) : "—",
                { message: LevelEditorMessage.ClickedEarlierPhase(), enabled: phased },
                { message: LevelEditorMessage.ClickedLaterPhase(), enabled: phased }
              )
            ),
          h.div.class("patrols").children(
            h.span
              .class("patrols-summary")
              .children(
                model.tracks.length === 0
                  ? "No patrols. Pick ⟲ and click a path of floor tiles."
                  : `${plural(model.tracks.length, "patrol")} · track ${activeTrack + 1}: ${
                      phased ? `${track.path.length} tiles` : "1 tile — pick an adjacent floor tile to finish"
                    }`
              ),
            h.button
              .class("key", "small")
              .attr("type", "button")
              .on("click", LevelEditorMessage.ClickedNewPatrol())
              .on("keydown", enterClicks(LevelEditorMessage.ClickedNewPatrol()), { preventDefault: true })
              .children("New patrol"),
            h.button
              .class("key", "small")
              .attrs({ type: "button", disabled: model.tracks.length === 0 ? "" : undefined })
              .on("click", LevelEditorMessage.ClickedClearPatrols())
              .on("keydown", enterClicks(LevelEditorMessage.ClickedClearPatrols()), { preventDefault: true })
              .children("Clear")
          ),
          h.p
            .class("editor-hint")
            .attrs({ role: "status", hidden: model.hint === null ? "" : undefined })
            .children(model.hint ?? ""),
          h.div.class("ed-actions").children(
            // Off while a proof runs: Enter does nothing then either (see `prove`).
            h.button
              .class("key", "primary")
              .attrs({ type: "button", "aria-keyshortcuts": "Enter", disabled: model.proving ? "" : undefined })
              .on("click", LevelEditorMessage.RequestedProve())
              .on("keydown", enterClicks(LevelEditorMessage.RequestedProve()), { preventDefault: true })
              .children(h.kbd("↵"), h.span("Prove Solvable")),
            h.button
              .class("key")
              .attrs({ type: "button", "aria-keyshortcuts": "P" })
              .on("click", LevelEditorMessage.RequestedPlay())
              .on("keydown", enterClicks(LevelEditorMessage.RequestedPlay()), { preventDefault: true })
              .children(h.kbd("P"), h.span("Play it"))
          ),
          h.div.class("verdict").attr("aria-live", "polite").children(summary.verdict),
          h.div.class("telemetry").children(summary.detail, summary.small !== null && h.small(summary.small)),
          MoveTape(h, model.proof?.solvable === true ? (model.proof.optimalMoves ?? []) : [])
        )
    )
  )
})

/**
 * The level editor: a tile palette painted onto the board, patrol tracks laid tile by tile, the grid's size and the
 * turn limit, and a proof of solvability from the real ForkScript VM.
 */
export const LevelEditorNoDeps = LevelEditorDef.make({
  init: ($) => {
    const { tracks } = walkableTracks($.props.initialLevel.grid, $.props.initialLevel.tracks ?? [], null)
    // A draft left with a patrol half laid comes back with it in hand, so the next tile painted finishes it.
    const unfinished = tracks.findIndex((track) => track.path.length < 2)
    return {
      grid: $.props.initialLevel.grid,
      maxTurns: $.props.initialLevel.maxTurns,
      tracks,
      activeTrack: unfinished === -1 ? null : unfinished,
      tool: unfinished === -1 ? "#" : "patrol",
      proof: null,
      error: null,
      errorKind: "invalid",
      hint: null,
      proving: false,
      revision: 0,
    }
  },
  update: {
    ToggledPalette: ($, { tools }) => {
      // A single-choice group asks for no tool when its pressed one is pressed again: keep the tool in hand.
      const tool = tools.find(isPaletteTool)
      return tool === undefined || tool === $.model.tool
        ? $.model
        : $.evolve({ tool, hint: null }).run(...sound($.props.sound, "tick"))
    },
    ClickedNarrower: resizeWidth(-1),
    ClickedWider: resizeWidth(1),
    ClickedShorter: resizeHeight(-1),
    ClickedTaller: resizeHeight(1),
    ClickedFewerTurns: changeTurns(-1),
    ClickedMoreTurns: changeTurns(1),
    ClickedEarlierPhase: shiftPhase(-1),
    ClickedLaterPhase: shiftPhase(1),
    // One patrol is laid at a time: a 1-tile one is finished or cleared before the next begins.
    ClickedNewPatrol: ($) =>
      hasUnfinishedPatrol($.model)
        ? refused($, "Finish or clear the current 1-tile patrol first")
        : $.evolve({ activeTrack: null, tool: "patrol", hint: null }).run(...sound($.props.sound, "tick")),
    // With no patrols there is nothing to clear: the proof of the draft stands.
    ClickedClearPatrols: ($) =>
      $.model.tracks.length === 0 ? $.model : committed($, { tracks: [], activeTrack: null }, "tick"),
    RequestedPaintBoard: paint,
    RequestedProve: prove,
    // A proof answers only for the draft it proved; one for a draft since edited changes nothing.
    SucceededProveLevel: ($, { report, revision }) =>
      revision !== $.model.revision
        ? $.model
        : $.evolve({ proof: report, proving: false, revision: (current) => current + 1 }).run(
            ...(report.solvable
              ? sound($.props.sound, "foresight", (report.optimalMoves ?? []).length)
              : sound($.props.sound, report.stats.truncated ? "unknown" : "unwinnable"))
          ),
    FailedProveLevel: ($, { kind, message, revision }) =>
      revision !== $.model.revision
        ? $.model
        : $.evolve({ proving: false, error: message, errorKind: kind }).run(...sound($.props.sound, "unknown")),
    RequestedPlay: play,
    RequestedClose: ($) => $.emit(LevelEditorEvents.RequestedClose()),
  },
  // The editor's keys, while its parent says they're live (not under a dialog). They never fire while a modal is
  // open either: a document shortcut skips modals unless its row says otherwise.
  subscriptions: ({ props }) => [
    props.shortcuts &&
      HtmlSubscription.shortcuts([
        { key: "Enter", message: LevelEditorMessage.RequestedProve() },
        { key: "p", message: LevelEditorMessage.RequestedPlay() },
        { key: "e", message: LevelEditorMessage.RequestedClose() },
        { key: "Escape", message: LevelEditorMessage.RequestedClose() },
      ]),
  ],
  view: editorView,
})

/** The editor with its Commands; it reads the Forkgame VM and the sound engine from above. */
export const LevelEditor = LevelEditorNoDeps.pipe(Component.provide([ProveLevel.layer, PlayEditorSound.layer]))
