import { Mount, UiSchema } from "@effect/ui"
import { Html, HtmlSubscription } from "@effect/ui/html"
import { Effect, Match, Queue, Schema, Stream } from "effect"

import type { Work } from "#domain/catalog"
import { workById, WorkIdSchema } from "#domain/catalog"
import type { PatchRun, PatchWiring } from "#domain/patchbay"
import {
  formatTracePath,
  isAStar,
  meanBalanceOf,
  PatchRunSchema,
  PatchWiringSchema,
  peakTraceOf,
  programSpecs,
  resolvePatch,
  searchCounts,
  searchOutcome,
} from "#domain/patchbay"

import type { CrtRenderState } from "../render/crt-webgl.ts"
import { createCrtRenderer } from "../render/crt-webgl.ts"

const CrtPointerEvent = UiSchema.TaggedEnum({
  Hover: { traceId: Schema.NullOr(Schema.Int) },
  Select: { traceId: Schema.NullOr(Schema.Int) },
})

type CrtPointerEventValue = typeof CrtPointerEvent.Type

const CrtMountArgs = {
  wiring: PatchWiringSchema,
  run: Schema.NullOr(PatchRunSchema),
  budgetLimit: Schema.Int,
  hoveredTraceId: Schema.NullOr(Schema.Int),
  selectedTraceId: Schema.NullOr(Schema.Int),
  clock: Schema.Finite,
  reducedMotion: Schema.Boolean,
}

const toRenderState = (args: {
  readonly wiring: PatchWiring
  readonly run: PatchRun | null
  readonly budgetLimit: number
  readonly hoveredTraceId: number | null
  readonly selectedTraceId: number | null
  readonly clock: number
  readonly reducedMotion: boolean
}): CrtRenderState => ({
  resolved: resolvePatch(args.wiring),
  run: args.run,
  budgetLimit: args.budgetLimit,
  hoveredTraceId: args.hoveredTraceId,
  selectedTraceId: args.selectedTraceId,
  clock: args.clock,
  reducedMotion: args.reducedMotion,
})

const MountCrtCanvas = Mount.makeStream(
  "MountCrtCanvas",
  { args: CrtMountArgs },
  (node: HTMLCanvasElement, initial, changes) =>
    Stream.callback<CrtPointerEventValue>(
      Effect.fnUntraced(function* attachCrt(queue) {
        const renderer = yield* Effect.acquireRelease(
          Effect.sync(() => createCrtRenderer(node)),
          (instance) =>
            Effect.sync(() => {
              instance.dispose()
            })
        )

        let current = toRenderState(initial)
        renderer.render(current)

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const observer = new ResizeObserver(() => {
              renderer.resize()
              renderer.render(current)
            })

            observer.observe(node)

            return observer
          }),
          (observer) =>
            Effect.sync(() => {
              observer.disconnect()
            })
        )

        const onMove = (event: PointerEvent) => {
          const hit = renderer.traceAt(event.clientX, event.clientY, current)
          Queue.offerUnsafe(queue, CrtPointerEvent.Hover({ traceId: hit }))
        }

        const onDown = (event: PointerEvent) => {
          const hit = renderer.traceAt(event.clientX, event.clientY, current)
          Queue.offerUnsafe(queue, CrtPointerEvent.Select({ traceId: hit }))
        }

        const onLeave = () => {
          Queue.offerUnsafe(queue, CrtPointerEvent.Hover({ traceId: null }))
        }

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            node.addEventListener("pointermove", onMove)
            node.addEventListener("pointerdown", onDown)
            node.addEventListener("pointerleave", onLeave)
          }),
          () =>
            Effect.sync(() => {
              node.removeEventListener("pointermove", onMove)
              node.removeEventListener("pointerdown", onDown)
              node.removeEventListener("pointerleave", onLeave)
            })
        )

        yield* Stream.runForEach(changes, (nextArgs) =>
          Effect.sync(() => {
            current = toRenderState(nextArgs)
            renderer.render(current)
          })
        ).pipe(Effect.forkScoped)
      })
    )
)

export const CrtScopePropsSchema = Schema.Struct({
  wiring: PatchWiringSchema,
  run: Schema.NullOr(PatchRunSchema),
  waiting: Schema.Boolean,
  failure: Schema.NullOr(Schema.String),
  budgetLimit: Schema.Int,
  hoveredTraceId: Schema.NullOr(Schema.Int),
  selectedTraceId: Schema.NullOr(Schema.Int),
  hoveredCartridge: Schema.NullOr(WorkIdSchema),
})

export type CrtScopeProps = typeof CrtScopePropsSchema.Type

const CrtScopeModelSchema = Schema.Struct({
  clock: Schema.Finite,
  reducedMotion: Schema.Boolean,
})

const CrtScopeMessage = UiSchema.TaggedEnum({
  Ticked: { delta: Schema.Finite },
  ChangedMotion: { reduce: Schema.Boolean },
  PointerEvent: { event: CrtPointerEvent },
})

export const CrtScopeEvents = UiSchema.TaggedEnum({
  HoveredTrace: { traceId: Schema.NullOr(Schema.Int) },
  SelectedTrace: { traceId: Schema.NullOr(Schema.Int) },
})

const modeTitle = (wiring: PatchWiring): string => {
  const resolved = resolvePatch(wiring)

  if (resolved.status !== "patched") {
    return "STANDBY"
  }

  switch (resolved.handler) {
    case "branchAll": {
      return "BRANCH ALL"
    }

    case "monteCarlo": {
      return "MONTE CARLO"
    }

    case "singleRun": {
      return "SINGLE RUN"
    }

    default: {
      return "BRANCH ALL"
    }
  }
}

const cartridgeTelemetry = (work: Work) => ({
  badge: `${work.label} · ${work.category}`,
  detail: work.preview,
  action: "CLICK CARTRIDGE TO LAUNCH →",
})

export const CrtScope = Html.component({
  name: "CrtScope",
  props: CrtScopePropsSchema,
  model: CrtScopeModelSchema,
  message: CrtScopeMessage,
  events: CrtScopeEvents,
  restore: false,
}).make({
  init: () => ({ clock: 0, reducedMotion: false }),
  update: {
    Ticked: ($, { delta }) => $.evolve({ clock: (clock) => clock + Math.min(delta, 50) }),
    ChangedMotion: ($, { reduce }) => $.evolve({ reducedMotion: reduce }),
    PointerEvent: ($, { event }) =>
      Match.value(event).pipe(
        Match.tag("Hover", ({ traceId }) => $.emit(CrtScopeEvents.HoveredTrace({ traceId }))),
        Match.tag("Select", ({ traceId }) => $.emit(CrtScopeEvents.SelectedTrace({ traceId }))),
        Match.exhaustive
      ),
  },
  subscriptions: ({ model }) => [
    HtmlSubscription.onMediaQuery("(prefers-reduced-motion: reduce)", (reduce) =>
      CrtScopeMessage.ChangedMotion({ reduce })
    ),
    !model.reducedMotion && HtmlSubscription.onAnimationFrame((delta) => CrtScopeMessage.Ticked({ delta })),
  ],
  view: (h, model) => {
    const { props } = h
    const resolved = resolvePatch(props.wiring)
    const { run } = props
    const mode = run !== null && isAStar(run.request) ? "A* SEARCH" : modeTitle(props.wiring)
    const hoveredWork = workById(props.hoveredCartridge)
    const focusId = props.hoveredTraceId ?? props.selectedTraceId

    const focusedTrace =
      run === null || focusId === null ? undefined : run.result.traces.find((trace) => trace.id === focusId)

    const peak = run === null ? undefined : peakTraceOf(run.result.traces)
    const mean = run === null ? undefined : meanBalanceOf(run.result.traces)
    const spec = run === null ? undefined : programSpecs[run.request.programId]

    const topStats = (() => {
      if (resolved.status !== "patched") {
        return [
          h.span.key("mode").class("crt-pill", "is-standby").children(mode),
          h.span.key("hint").class("crt-stat").children(resolved.reason),
        ]
      }

      if (props.failure !== null) {
        return [
          h.span.key("mode").class("crt-pill", "is-clip").children("FAULT"),
          h.span.key("err").class("crt-stat").children(props.failure),
        ]
      }

      if (run === null) {
        return [
          h.span.key("mode").class("crt-pill").children(mode),
          h.span.key("wait").class("crt-stat").children("ACQUIRING TRACE…"),
        ]
      }

      if (isAStar(run.request)) {
        return [
          h.span.key("mode").class("crt-pill").children(mode),
          h.span.key("forks").class("crt-stat").attr("data-crt-stat", "forks").children(searchCounts(run)),
          h.span.key("peak").class("crt-stat", "is-peak").attr("data-crt-stat", "peak").children(searchOutcome(run)),
        ]
      }

      const isMc = run.request.handler === "monteCarlo"

      const rightStat = (() => {
        if (isMc && mean !== undefined) {
          return h.span.key("mean").class("crt-stat", "is-peak").children(`MEAN ${mean}`)
        }

        if (peak === undefined) {
          return null
        }

        return h.span
          .key("peak")
          .class("crt-stat", "is-peak")
          .attrs({ "data-crt-stat": "peak" })
          .children(`PEAK ${peak.balance}`)
      })()

      return [
        h.span
          .key("mode")
          .class("crt-pill", resolved.handler === "monteCarlo" && "is-mc")
          .children(mode),
        h.span
          .key("setup")
          .class("crt-stat", "is-setup")
          .attrs({ "data-crt-stat": "setup" })
          .children(`SETUP ${run.result.setupRuns}×`),
        h.span
          .key("branches")
          .class("crt-stat")
          .attrs({ "data-crt-stat": "branches" })
          .children(
            isMc
              ? `${run.result.settledCount}/${run.result.traces.length} ROLLOUTS`
              : `${run.result.settledCount}/${run.result.traces.length} OK`
          ),
        run.result.clippedCount > 0
          ? h.span
              .key("clipped")
              .class("crt-stat", "is-clip")
              .attrs({ "data-crt-stat": "clipped" })
              .children(`${run.result.clippedCount} CLIPPED`)
          : null,
        rightStat,
      ]
    })()

    const bottomReadout = (() => {
      if (hoveredWork !== undefined) {
        const preview = cartridgeTelemetry(hoveredWork)

        return h.div
          .class("crt-bottom", "is-cartridge")
          .attr("id", "crt-telemetry")
          .children(
            h.span.class("crt-cart-badge").children(preview.badge),
            h.span.class("crt-cart-text").children(preview.detail),
            h.span.class("crt-cart-cta").children(preview.action)
          )
      }

      if (focusedTrace !== undefined && spec !== undefined) {
        return h.div
          .class("crt-bottom", "is-inspect")
          .attr("id", "crt-telemetry")
          .children(
            h.span
              .class("crt-trace-tag", focusedTrace.status === "clipped" && "is-clip")
              .children(focusedTrace.status === "clipped" ? `CLIP @ STEP ${focusedTrace.clipAt ?? 0}` : "BRANCH STATE"),
            h.span
              .class("crt-trace-detail")
              .children(
                `setup: ${focusedTrace.setupRuns}  ·  ${spec.metricLabel}: ${focusedTrace.balance}  ·  log: [${formatTracePath(focusedTrace.log)}]`
              )
          )
      }

      if (resolved.status !== "patched") {
        return h.div
          .class("crt-bottom")
          .attr("id", "crt-telemetry")
          .children(h.span.class("crt-trace-detail").children(resolved.reason))
      }

      if (run === null) {
        return h.div
          .class("crt-bottom")
          .attr("id", "crt-telemetry")
          .children(h.span.class("crt-trace-detail").children("Running ForkScript VM…"))
      }

      return h.div
        .class("crt-bottom")
        .attr("id", "crt-telemetry")
        .children(
          h.span.class("crt-trace-tag").children("LIVE VM"),
          h.span
            .class("crt-trace-detail", "crt-hint-desktop")
            .children(
              `Hover trace to inspect state  ·  ${run.result.forks} forks  ·  ${Math.max(1, Math.round(run.elapsedMs))}ms`
            ),
          h.span.class("crt-trace-detail", "crt-hint-mobile").children("Tap trace to inspect")
        )
    })()

    return h.div
      .class("crt-bezel")
      .attrs({
        id: "crt-scope",
        "data-mode": resolved.status === "patched" ? resolved.handler : "standby",
        "data-middleware": resolved.status === "patched" ? resolved.middleware : "none",
      })
      .children(
        h.div.class("crt-cavity").children(
          h.canvas
            .class("crt-canvas")
            .attrs({
              id: "crt-canvas",
              role: "img",
              "aria-label": `Phosphor oscilloscope showing ${mode}`,
            })
            .onMount(
              MountCrtCanvas({
                wiring: props.wiring,
                run: props.run,
                budgetLimit: props.budgetLimit,
                hoveredTraceId: props.hoveredTraceId,
                selectedTraceId: props.selectedTraceId,
                clock: model.clock,
                reducedMotion: model.reducedMotion,
              }).pipe(Mount.map((event) => CrtScopeMessage.PointerEvent({ event })))
            ),
          h.div.class("crt-glass-overlay").children(h.div.class("crt-top-hud").children(topStats), bottomReadout)
        )
      )
  },
})
