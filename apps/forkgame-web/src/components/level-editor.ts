import { Command, Component, Mount, UiSchema, UiStruct } from "@effect/ui"
import { ToggleGroup, Toolbar } from "@effect/ui-kit"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Function, Effect, Option, Predicate, Result, Schema } from "effect"

import { paintSwatch } from "#canvas/swatch"
import { PlaySound } from "#commands/play-sound"
import { previewBoard } from "#domain/board"
import { EditorToolSchema, EditorTools, ProofReportSchema } from "#domain/game-state"
import { checkLevel, CustomLevelId, LevelSchema, LevelDraftSchema, PatrolTrackSchema } from "#domain/level"
import type { Level, LevelDraft, PatrolTrack } from "#domain/level"
import { plural, telemetry } from "#domain/timeline"
import { ForkGameVm } from "#services/fork-game-vm"
import type { SoundCue } from "#services/sound-engine"

import { MoveTape } from "./foresight-panel.ts"
import { GameStage } from "./game-stage.ts"

export const PaletteToolSchema = Schema.Union([EditorToolSchema, Schema.Literal("patrol")])

export type PaletteTool = typeof PaletteToolSchema.Type

const isPaletteTool = Schema.is(PaletteToolSchema)

const paletteTools: readonly (readonly [PaletteTool, string])[] = [...EditorTools, ["patrol", "Patrol track"]]

export const LevelEditorMessageSchema = UiSchema.TaggedEnum({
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
  SucceededProveLevel: { revision: Schema.Int, report: ProofReportSchema },
  FailedProveLevel: { revision: Schema.Int, kind: Schema.Literals(["invalid", "vm"]), message: Schema.String },
  RequestedPlay: {},
  RequestedClose: {},
})

export type LevelEditorMessage = typeof LevelEditorMessageSchema.Type

export const LevelEditorEventsSchema = UiSchema.TaggedEnum({
  Edited: { level: LevelDraftSchema },
  RequestedPlay: { level: LevelDraftSchema },
  RequestedClose: {},
})

export type LevelEditorEvents = typeof LevelEditorEventsSchema.Type

export const LevelEditorPropsSchema = Schema.Struct({
  initialLevel: LevelDraftSchema,
  sound: Schema.Boolean,
  shortcuts: Schema.Boolean,
})

export type LevelEditorProps = typeof LevelEditorPropsSchema.Type

export class ProveLevel extends Command.Service<ProveLevel>()("forkgame/ProveLevel", {
  args: { level: LevelSchema, revision: Schema.Int },
  success: LevelEditorMessageSchema,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* runProveLevel() {
      const vm = yield* ForkGameVm

      return ({ level, revision }) =>
        vm.proveLevel(level, Option.none()).pipe(
          Effect.match({
            onSuccess: (report) => LevelEditorMessageSchema.SucceededProveLevel({ revision, report }),
            onFailure: (error) =>
              LevelEditorMessageSchema.FailedProveLevel({
                revision,
                kind: Predicate.isTagged(error, "InvalidLevelError") ? "invalid" : "vm",
                message: error.message,
              }),
          })
        )
    })
  )
}

export const PaintSwatch = Mount.make(
  "PaintSwatch",
  { args: { symbol: Schema.String } },
  (node: HTMLCanvasElement, { symbol }) =>
    Effect.sync(() => {
      paintSwatch(node, symbol)
    }).pipe(Effect.as(Component.noop))
)

export const LevelEditorModelSchema = Schema.Struct({
  grid: Schema.Array(Schema.String),
  maxTurns: Schema.Int,
  tracks: Schema.Array(PatrolTrackSchema),
  activeTrack: Schema.NullOr(Schema.Int),
  tool: PaletteToolSchema,
  proof: Schema.NullOr(ProofReportSchema),
  error: Schema.NullOr(Schema.String),
  errorKind: Schema.Literals(["invalid", "vm"]),
  hint: Schema.NullOr(Schema.String),
  proving: Schema.Boolean,
  revision: Schema.Int,
})

export type LevelEditorModel = typeof LevelEditorModelSchema.Type

const LevelEditorDef = Html.component({
  name: "LevelEditor",
  props: LevelEditorPropsSchema,
  model: LevelEditorModelSchema,
  message: LevelEditorMessageSchema,
  events: LevelEditorEventsSchema,

  restore: (model) => UiStruct.evolve(model, { proving: false }),
})

const tileWalkable = (grid: readonly string[], [row, column]: readonly [number, number]) =>
  ".CSG".includes(grid[row]?.[column] ?? "#")

const walkableTracks = (
  grid: readonly string[],
  tracks: readonly PatrolTrack[],
  activeTrack: number | null
): Pick<LevelEditorModel, "tracks" | "activeTrack"> => {
  const kept = tracks.flatMap((track, index) =>
    track.path.every((point) => tileWalkable(grid, point)) ? [{ track, index }] : []
  )

  if (kept.length === tracks.length) {
    return { tracks, activeTrack }
  }

  const at = kept.findIndex(({ index }) => index === activeTrack)

  return { tracks: kept.map(({ track }) => track), activeTrack: at === -1 ? null : at }
}

const levelWith = (model: LevelEditorModel, tracks: readonly PatrolTrack[]): LevelDraft => {
  const draft = { id: CustomLevelId, name: "Custom", par: null, maxTurns: model.maxTurns, grid: model.grid }

  return tracks.length === 0 ? draft : { ...draft, tracks }
}

const draftLevel = (model: LevelEditorModel): LevelDraft =>
  levelWith(
    model,
    model.tracks.filter((track) => track.path.every((point) => tileWalkable(model.grid, point)))
  )

const boardLevel = (model: LevelEditorModel): LevelDraft =>
  levelWith(model, draftLevel(model).tracks?.filter((track) => track.path.length >= 2) ?? [])

const sizeLimits = { min: 6, max: 8 } as const

const turnLimits = { min: 1, max: 256 } as const

const unfinishedPatrolNote = "Finish or clear the 1-tile patrol (a patrol needs at least 2 tiles)"

const hasUnfinishedPatrol = (model: LevelEditorModel) => model.tracks.some((track) => track.path.length < 2)

const checkDraft = (model: LevelEditorModel): Result.Result<Level, string> =>
  hasUnfinishedPatrol(model) ? Result.fail(unfinishedPatrolNote) : checkLevel(draftLevel(model))

const selectedTrack = (model: LevelEditorModel) => {
  const index = model.activeTrack ?? model.tracks.length - 1

  return { index, track: model.tracks[index] }
}

const sound = (enabled: boolean, cue: SoundCue, arg: number | null = null) =>
  enabled ? [PlaySound.make({ cue, arg, delayMs: 0 })] : []

type LevelChange = Partial<Pick<LevelEditorModel, "grid" | "maxTurns" | "tracks" | "activeTrack">>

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

interface EditorStepper {
  readonly model: LevelEditorModel
  readonly props: LevelEditorProps
  readonly set: (model: LevelEditorModel) => Component.Step<LevelEditorModel, LevelEditorMessage, LevelEditorEvents>
}

const committed = ($: EditorStepper, change: LevelChange, cue: SoundCue) => {
  const next = UiStruct.evolve(applyEdit($.model, change), { proving: false })

  return $.set(next)
    .run(...($.model.proving ? [Command.interrupt(ProveLevel)] : []), ...sound($.props.sound, cue))
    .emit(LevelEditorEventsSchema.Edited({ level: draftLevel(next) }))
}

const refused = ($: EditorStepper, hint: string) =>
  $.set(UiStruct.evolve($.model, { hint })).run(...sound($.props.sound, "deny"))

const gridWidth = (grid: readonly string[]) => grid[0]?.length ?? 0

const paint = LevelEditorDef.update("RequestedPaintBoard", ($, { tile }) => {
  const width = gridWidth($.model.grid)

  if (width === 0) {
    return $.model
  }

  const row = Math.floor(tile / width)
  const column = tile % width
  const rowText = $.model.grid[row]

  if (rowText === undefined) {
    return $.model
  }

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

    if (last === undefined || (last[0] === row && last[1] === column)) {
      return $.model
    }

    if (active.path.length >= 64) {
      return refused($, "A patrol track holds at most 64 tiles")
    }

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

  if (rowText[column] === tool) {
    return $.model
  }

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

const changeTurns = (delta: 1 | -1) =>
  LevelEditorDef.update(($) => {
    const maxTurns = Math.max(turnLimits.min, Math.min(turnLimits.max, $.model.maxTurns + delta))

    return maxTurns === $.model.maxTurns ? refused($, "Turn limit is 1–256") : committed($, { maxTurns }, "tick")
  })

const shiftPhase = (delta: 1 | -1) =>
  LevelEditorDef.update(($) => {
    const { index, track } = selectedTrack($.model)

    if (track === undefined || track.path.length < 2) {
      return refused($, "Lay a patrol of two tiles or more first")
    }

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

      return $.emit(LevelEditorEventsSchema.RequestedPlay({ level: playable }))
    },
  })
)

const proofSummary = (model: LevelEditorModel) => {
  const { error, proof, proving } = model

  if (proving) {
    return {
      mode: "busy",
      verdict: "Proving…",
      detail: "exploring possible futures from this starting board",
      small: null,
    }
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

export const enterClicks =
  <M>(message: M) =>
  (key: Html.KeyPayload): M | undefined =>
    key.key === "Enter" && !key.shift && !key.ctrl && !key.alt && !key.meta && !key.composing ? message : undefined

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

const Palette = LevelEditorDef.fragment((h, tool: PaletteTool) =>
  Toolbar(h, {
    props: { items: paletteTools.map(([value]) => ({ value })), loopFocus: true },
    view: (toolbar) =>
      ToggleGroup(h, {
        props: { value: [tool], items: paletteTools.map(([value]) => ({ value })) },
        onEmit: ({ value }) => LevelEditorMessageSchema.ToggledPalette({ tools: value }),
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
                        .on("keydown", enterClicks(LevelEditorMessageSchema.ToggledPalette({ tools: [value] })), {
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
            RequestedMove: Function.constUndefined,
            RequestedPaint: ({ tile }) => LevelEditorMessageSchema.RequestedPaintBoard({ tile }),
          },
        })
      ),
    h.aside.class("panel").children(
      h.section
        .class("block", "editor")
        .attr("data-state", summary.mode)
        .children(
          h.div.class("label").children(h.span("LEVEL EDITOR"), h.kbd("E")),
          Palette(h, model.tool),
          h.div
            .class("steppers")
            .children(
              Stepper(
                h,
                "Width",
                String(width),
                { message: LevelEditorMessageSchema.ClickedNarrower(), enabled: width > sizeLimits.min },
                { message: LevelEditorMessageSchema.ClickedWider(), enabled: width < sizeLimits.max }
              ),
              Stepper(
                h,
                "Height",
                String(height),
                { message: LevelEditorMessageSchema.ClickedShorter(), enabled: height > sizeLimits.min },
                { message: LevelEditorMessageSchema.ClickedTaller(), enabled: height < sizeLimits.max }
              ),
              Stepper(
                h,
                "Turns",
                String(model.maxTurns),
                { message: LevelEditorMessageSchema.ClickedFewerTurns(), enabled: model.maxTurns > turnLimits.min },
                { message: LevelEditorMessageSchema.ClickedMoreTurns(), enabled: model.maxTurns < turnLimits.max }
              ),
              Stepper(
                h,
                "Phase",
                phased ? String(track.phase ?? 0) : "—",
                { message: LevelEditorMessageSchema.ClickedEarlierPhase(), enabled: phased },
                { message: LevelEditorMessageSchema.ClickedLaterPhase(), enabled: phased }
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
              .on("click", LevelEditorMessageSchema.ClickedNewPatrol())
              .on("keydown", enterClicks(LevelEditorMessageSchema.ClickedNewPatrol()), { preventDefault: true })
              .children("New patrol"),
            h.button
              .class("key", "small")
              .attrs({ type: "button", disabled: model.tracks.length === 0 ? "" : undefined })
              .on("click", LevelEditorMessageSchema.ClickedClearPatrols())
              .on("keydown", enterClicks(LevelEditorMessageSchema.ClickedClearPatrols()), { preventDefault: true })
              .children("Clear")
          ),
          h.p
            .class("editor-hint")
            .attrs({ role: "status", hidden: model.hint === null ? "" : undefined })
            .children(model.hint ?? ""),
          h.div.class("ed-actions").children(
            h.button
              .class("key", "primary")
              .attrs({ type: "button", "aria-keyshortcuts": "Enter", disabled: model.proving ? "" : undefined })
              .on("click", LevelEditorMessageSchema.RequestedProve())
              .on("keydown", enterClicks(LevelEditorMessageSchema.RequestedProve()), { preventDefault: true })
              .children(h.kbd("↵"), h.span("Prove Solvable")),
            h.button
              .class("key")
              .attrs({ type: "button", "aria-keyshortcuts": "P" })
              .on("click", LevelEditorMessageSchema.RequestedPlay())
              .on("keydown", enterClicks(LevelEditorMessageSchema.RequestedPlay()), { preventDefault: true })
              .children(h.kbd("P"), h.span("Play it"))
          ),
          h.div.class("verdict").attr("aria-live", "polite").children(summary.verdict),
          h.div.class("telemetry").children(summary.detail, summary.small !== null && h.small(summary.small)),
          MoveTape(h, model.proof?.solvable === true ? (model.proof.optimalMoves ?? []) : [])
        )
    )
  )
})

export const LevelEditorNoDeps = LevelEditorDef.make({
  init: ($) => {
    const { tracks } = walkableTracks($.props.initialLevel.grid, $.props.initialLevel.tracks ?? [], null)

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

    ClickedNewPatrol: ($) =>
      hasUnfinishedPatrol($.model)
        ? refused($, "Finish or clear the current 1-tile patrol first")
        : $.evolve({ activeTrack: null, tool: "patrol", hint: null }).run(...sound($.props.sound, "tick")),

    ClickedClearPatrols: ($) =>
      $.model.tracks.length === 0 ? $.model : committed($, { tracks: [], activeTrack: null }, "tick"),
    RequestedPaintBoard: paint,
    RequestedProve: prove,

    SucceededProveLevel: ($, { report, revision }) =>
      revision === $.model.revision
        ? $.evolve({ proof: report, proving: false, revision: (current) => current + 1 }).run(
            ...(report.solvable
              ? sound($.props.sound, "foresight", (report.optimalMoves ?? []).length)
              : sound($.props.sound, report.stats.truncated ? "unknown" : "unwinnable"))
          )
        : $.model,
    FailedProveLevel: ($, { kind, message, revision }) =>
      revision === $.model.revision
        ? $.evolve({ proving: false, error: message, errorKind: kind }).run(...sound($.props.sound, "unknown"))
        : $.model,
    RequestedPlay: play,
    RequestedClose: ($) => $.emit(LevelEditorEventsSchema.RequestedClose()),
  },

  subscriptions: ({ props }) => [
    props.shortcuts &&
      HtmlSubscription.shortcuts([
        { key: "Enter", message: LevelEditorMessageSchema.RequestedProve() },
        { key: "p", message: LevelEditorMessageSchema.RequestedPlay() },
        { key: "e", message: LevelEditorMessageSchema.RequestedClose() },
        { key: "Escape", message: LevelEditorMessageSchema.RequestedClose() },
      ]),
  ],
  view: editorView,
})

export const LevelEditor = LevelEditorNoDeps.pipe(Component.provide([ProveLevel.layer, PlaySound.layer]))
