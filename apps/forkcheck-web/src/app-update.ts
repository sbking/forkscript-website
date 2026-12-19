import { Command } from "@effect/ui"
import { findScenario } from "@forkscript-website/forkcheck-core"
import { Option } from "effect"

import { quickstart } from "#domain/guide-content"
import type { Sound } from "#domain/sound-patches"
import {
  bundledSource,
  failingPathOf,
  isAncestor,
  keyOf,
  openingSelection,
  pathOf,
  stepAt,
  traceOf,
} from "#domain/studio-state"
import type { Run, Trace } from "#domain/studio-state"

import {
  CopyText,
  ExpandPrefix,
  ExpireCopy,
  InspectPath,
  navigate,
  NextTick,
  ProbePrefix,
  RunCheck,
} from "./app-commands.ts"
import { AppDef, currentRun } from "./app-state.ts"
import type { AppModel } from "./app-state.ts"
import { searchOf } from "./routes.ts"

const cue = (model: AppModel, sound: Sound) => ({ seq: model.audio.seq + 1, cue: sound })

const verdictSound = (run: Run): Sound => {
  if (run.result.status === "COUNTEREXAMPLE") {
    return "violation"
  }

  return run.result.status === "PASS" && run.result.metrics.completed > 0 ? "verified" : "step"
}

const stepSound = (view: Trace): Sound => {
  if (view.event?.kind === "assert") {
    return "violation"
  }

  if (view.index === view.trace.length - 1 && view.spine?.terminal.kind === "pass") {
    return "verified"
  }

  return view.event?.kind === "step" ? "step" : "fork"
}

const stop = { playing: false, copy: null, notice: null, pending: null }

const check = (debounce = false, replayPath?: readonly number[]) =>
  AppDef.update(($) => {
    const { source, options } = $.model
    const request = $.model.checkId + 1

    return $.evolve({ ...stop, checking: true, checkId: request, sliceId: $.model.sliceId + 1, failure: null }).run(
      RunCheck.make({
        request,
        source,
        options: replayPath === undefined ? options : { ...options, replayPath },
        debounce,
      }),
      Command.interrupt(InspectPath),
      Command.interrupt(ExpandPrefix),
      Command.interrupt(ProbePrefix)
    )
  })

const selectedStep = (index: number, auto = false, focus: string | null = null) =>
  AppDef.update(($) => {
    const { model } = $
    const run = currentRun(model, $.queries.initial)
    const trace = traceOf(run, { ...model.selection, step: index, focus })
    const playing = auto && trace.index < trace.trace.length - 1
    const tick = model.tick + 1

    return $.evolve({
      ...stop,
      playing,
      tick,
      sliceId: model.sliceId + 1,
      selection: { ...model.selection, step: trace.index, focus },
      reveal: { line: 0, request: model.reveal.request },
      audio: cue(model, stepSound(trace)),
    }).run(...(playing ? [NextTick.make({ tick })] : []))
  })

const changedRoute = AppDef.update("ChangedRoute", ($, { route }) => {
  const before = searchOf($.model.route)
  const after = searchOf(route)
  const options = { ...$.model.options, findAll: after.findAll }

  if (after.model !== before.model || after.variant !== before.variant) {
    const replayPath =
      before.model === after.model && after.variant === "fixed"
        ? failingPathOf(currentRun($.model, $.queries.initial), $.model.selection)
        : undefined

    return $.combine(
      (draft) =>
        draft.evolve({
          route,
          options,
          source: bundledSource(after.model, after.variant),
          useInitial: false,
          run: null,
          selection: openingSelection,
          reveal: { line: 0, request: draft.model.reveal.request },
          guide: null,
        }),
      check(false, replayPath)
    )
  }

  if (after.findAll !== before.findAll) {
    return $.combine((draft) => draft.evolve({ route, options }), check())
  }

  return $.evolve({ route })
})

const chooseNode = AppDef.update("SelectedNode", ($, { key }) => {
  const { model } = $
  const run = currentRun(model, $.queries.initial)

  if (run === null || model.pending === key) {
    return model
  }

  const { spine } = traceOf(run, model.selection)

  if (spine !== null && isAncestor(key, keyOf(spine.terminal.branchPath))) {
    return $.combine(selectedStep(stepAt(spine, key), false, key))
  }

  const request = model.sliceId + 1
  const path = run.result.prefixStats[key]?.failPath ?? model.selection.stats[key]?.failPath ?? pathOf(key)

  return $.evolve({ ...stop, pending: key, sliceId: request }).run(
    InspectPath.make({ request, key, source: run.source, path, maxDepth: run.options.maxDepth })
  )
})

const expand = AppDef.update("ExpandedNode", ($, { key }) => {
  const { model } = $
  const run = currentRun(model, $.queries.initial)

  if (run === null || model.pending === key) {
    return model
  }

  const request = model.sliceId + 1
  const slice = { request, key, source: run.source, path: pathOf(key), maxDepth: run.options.maxDepth }
  const known = run.result.prefixStats[key]
  const probe = !run.options.findAll && (known === undefined || known.pass + known.fail === 0)

  return $.evolve({ ...stop, pending: key, sliceId: request, audio: cue(model, "fork") }).run(
    ExpandPrefix.make(slice),
    ...(probe ? [ProbePrefix.make(slice)] : [])
  )
})

const decisionsOf = (run: Run | null, trace: Trace) =>
  JSON.stringify(trace.spine?.terminal.decisions ?? run?.result.counterexamples[0]?.decisions ?? [])

export const update = {
  ChangedRoute: changedRoute,
  SelectedModel: AppDef.update("SelectedModel", ($, { id }) => {
    const search = searchOf($.model.route)

    return Option.isNone(findScenario(id))
      ? $.model
      : $.set($.model).run(navigate({ ...search, model: id, variant: "buggy" }))
  }),
  SelectedVariant: AppDef.update("SelectedVariant", ($, { variant }) =>
    $.set($.model).run(navigate({ ...searchOf($.model.route), variant }))
  ),
  SelectedView: AppDef.update("SelectedView", ($, { tab, treeMode, code }) => {
    const search = searchOf($.model.route)

    return $.evolve({ audio: cue($.model, "step"), reveal: { line: 0, request: $.model.reveal.request } }).run(
      navigate({ ...search, tab, code, treeMode: treeMode ?? search.treeMode })
    )
  }),
  ToggledFindAll: AppDef.update("ToggledFindAll", ($) => {
    const search = searchOf($.model.route)

    return $.set($.model).run(navigate({ ...search, findAll: !search.findAll }))
  }),
  SelectedStrategy: AppDef.update("SelectedStrategy", ($, { strategy }) =>
    $.combine((draft) => draft.evolve({ options: { ...draft.model.options, strategy } }), check())
  ),
  EditedSource: AppDef.update("EditedSource", ($, { source, run }) => {
    const refresh = $.model.live || run === true

    const changes = {
      ...stop,
      source,
      checking: false,
      checkId: $.model.checkId + 1,
      sliceId: $.model.sliceId + 1,
      failure: null,
    }

    return refresh
      ? $.combine((draft) => draft.evolve(changes), check(run !== true))
      : $.evolve(changes).run(Command.interrupt(RunCheck))
  }),
  ToggledLive: AppDef.update("ToggledLive", ($) => {
    const live = !$.model.live
    const run = currentRun($.model, $.queries.initial)

    return live && run?.source !== $.model.source
      ? $.combine((draft) => draft.evolve({ live }), check())
      : $.evolve({ live })
  }),
  RequestedCheck: AppDef.update("RequestedCheck", ($) => $.combine(check())),
  ResetSource: AppDef.update("ResetSource", ($) => {
    const { model, variant } = searchOf($.model.route)

    return $.combine((draft) => draft.evolve({ source: bundledSource(model, variant) }), check())
  }),
  Checked: AppDef.update("Checked", ($, { request, run }) =>
    request === $.model.checkId
      ? $.evolve({
          ...stop,
          run,
          useInitial: false,
          checking: false,
          selection: openingSelection,
          failure: null,
          audio: cue($.model, verdictSound(run)),
          reveal: { line: 0, request: $.model.reveal.request },
          sliceId: $.model.sliceId + 1,
        })
      : $.model
  ),
  FailedCheck: AppDef.update("FailedCheck", ($, { request, message, line }) =>
    request === $.model.checkId
      ? $.evolve({
          ...stop,
          checking: false,
          useInitial: false,
          failure: { message, line },
          run: null,
          selection: openingSelection,
          reveal: { line: line ?? 0, request: $.model.reveal.request + 1 },
          sliceId: $.model.sliceId + 1,
        })
      : $.model
  ),
  SelectedStep: AppDef.update("SelectedStep", ($, { index }) => $.combine(selectedStep(index))),
  MovedStep: AppDef.update("MovedStep", ($, { delta }) => {
    const view = traceOf(currentRun($.model, $.queries.initial), $.model.selection)

    return $.combine(selectedStep(view.index + delta))
  }),
  ToggledPlayback: AppDef.update("ToggledPlayback", ($) => {
    const { index, trace } = traceOf(currentRun($.model, $.queries.initial), $.model.selection)

    return $.model.playing
      ? $.evolve({ playing: false }).run(Command.interrupt(NextTick))
      : $.combine(selectedStep(index === trace.length - 1 ? 0 : index, true))
  }),
  PlaybackTick: AppDef.update("PlaybackTick", ($, { tick }) => {
    if (!$.model.playing || tick !== $.model.tick) {
      return $.model
    }

    return $.combine(selectedStep(($.model.selection.step ?? 0) + 1, true))
  }),
  SelectedNode: chooseNode,
  Inspected: AppDef.update("Inspected", ($, { request, key, spine }) => {
    if (request !== $.model.sliceId) {
      return $.model
    }

    const selection = { ...$.model.selection, spine, step: stepAt(spine, key), focus: key }
    const view = traceOf(currentRun($.model, $.queries.initial), selection)

    return $.evolve({
      ...stop,
      selection,
      audio: cue($.model, stepSound(view)),
      reveal: { line: 0, request: $.model.reveal.request },
    })
  }),
  ExpandedNode: expand,
  Expanded: AppDef.update("Expanded", ($, { request, key, nodes }) => {
    if (request !== $.model.sliceId) {
      return $.model
    }

    const { selection } = $.model
    const extra = new Map(selection.extra.map((node) => [node.key, node]))

    for (const node of nodes) {
      if (node.kind !== "pending" || !extra.has(node.key)) {
        extra.set(node.key, node)
      }
    }

    return $.evolve({
      pending: null,
      selection: { ...selection, extra: [...extra.values()], expanded: [...selection.expanded, key] },
    })
  }),
  Probed: AppDef.update("Probed", ($, { request, stats }) =>
    request === $.model.sliceId
      ? $.evolve({ selection: { ...$.model.selection, stats: { ...$.model.selection.stats, ...stats } } })
      : $.model
  ),
  FailedSlice: AppDef.update("FailedSlice", ($, { request, message }) =>
    request === $.model.sliceId ? $.evolve({ pending: null, notice: message }) : $.model
  ),
  Zoomed: AppDef.update("Zoomed", ($, { scale, fit }) =>
    $.evolve({ selection: { ...$.model.selection, zoom: Math.min(3, Math.max(0.5, scale)), fit: fit === true } })
  ),
  RequestedLine: AppDef.update("RequestedLine", ($, { line }) => {
    const run = currentRun($.model, $.queries.initial)

    if (run === null || run.source !== $.model.source) {
      return $.model
    }

    return $.evolve({
      reveal: { line, request: $.model.reveal.request + 1 },
      playing: false,
    }).run(navigate({ ...searchOf($.model.route), code: true }))
  }),
  RequestedCopy: AppDef.update("RequestedCopy", ($, { target }) => {
    const run = currentRun($.model, $.queries.initial)
    const text = target === "replay" ? decisionsOf(run, traceOf(run, $.model.selection)) : quickstart[target]

    return $.evolve({ copy: null, notice: null }).run(Command.interrupt(ExpireCopy), CopyText.make({ target, text }))
  }),
  Copied: AppDef.update("Copied", ($, { target, text }) => {
    const run = currentRun($.model, $.queries.initial)

    const current =
      target === "replay" ? text === decisionsOf(run, traceOf(run, $.model.selection)) : $.model.guide === "quickstart"

    return current ? $.evolve({ copy: { target, success: true } }).run(ExpireCopy.make()) : $.model
  }),
  CopyFailed: AppDef.update("CopyFailed", ($, { target, message }) =>
    target === "replay" ? $.evolve({ copy: null, notice: message }) : $.evolve({ copy: { target, success: false } })
  ),
  ClearedCopy: AppDef.update("ClearedCopy", ($) => $.evolve({ copy: null })),
  SelectedGuide: AppDef.update("SelectedGuide", ($, { section }) =>
    $.evolve({ guide: section, playing: false, copy: null }).run(Command.interrupt(CopyText))
  ),
  ToggledSound: AppDef.update("ToggledSound", ($) => $.evolve({ sound: !$.model.sound, audio: cue($.model, "step") })),
  LoadedSound: AppDef.update("LoadedSound", ($, { enabled }) => $.evolve({ sound: enabled })),
}
