import { Dialog, Tabs } from "@effect/ui-kit"
import { Match, Predicate } from "effect"
import { constUndefined } from "effect/Function"

import { HighlightedRows } from "#domain/highlight"
import {
  crashDetail,
  isReplyLost,
  isWorkerCrash,
  mayHaveExecuted,
  RUNNER_FAILED_NO_WORKER,
  RUST_API_UNREACHABLE,
} from "#domain/sim"
import type { AutotuneReport, SimFailed, SimRun, VmEngine, VmKind } from "#domain/sim"

import { AppMessage } from "../app-message.ts"
import { parityMatched } from "../app-state.ts"
import type { EngineExcerpt, ParityState } from "../app-state.ts"
import { simEngineTypeScript } from "../guest/sim.guest.bundle.ts"
import { bytes, count, ms, vmKindLabel } from "./view-format.ts"
import type { H, Shown } from "./view-format.ts"

export const SEGMENTS = 26

const gaugeZone = (index: number) => {
  if (index < SEGMENTS * 0.6) {
    return "ok"
  }

  return index < SEGMENTS * 0.85 ? "warn" : "hot"
}

export const SegmentGauge = (
  h: H,
  options: {
    readonly id: string
    readonly label: string
    readonly fraction: number
    readonly readout: string
    readonly fault: boolean
  }
) => {
  const fraction = Math.max(0, Math.min(1, options.fraction))
  const lit = fraction <= 0 ? 0 : Math.max(1, Math.ceil(fraction * SEGMENTS))
  const width = 6
  const gap = 2

  return h.div
    .class("gauge")
    .attrs({ id: options.id, "data-lit": String(lit) })
    .children(
      h.div.class("gauge-label").children(options.label),
      h.svg
        .class("gauge-bar")
        .attrs({
          viewBox: `0 0 ${SEGMENTS * (width + gap) - gap} 14`,
          role: "img",
          "aria-label": `${options.label}: ${options.readout}`,
          preserveAspectRatio: "none",
        })
        .children(
          Array.from({ length: SEGMENTS }, (_, i) => {
            const zone = gaugeZone(i)
            const on = i < lit

            return h.rect.class("seg", `seg-${zone}`, on && "is-on", on && options.fault && "is-fault").attrs({
              x: String(i * (width + gap)),
              y: "0",
              width: String(width),
              height: "14",
              rx: "0.5",
            })
          })
        ),
      h.div.class("gauge-readout").children(options.readout)
    )
}

export const notExecuted = (failure: SimFailed): boolean =>
  failure.reason === "compile" ||
  (failure.reason === "engine" && failure.elapsedMs === 0 && !isWorkerCrash(failure) && !mayHaveExecuted(failure))

export const startedWithoutReport = (failure: SimFailed): boolean => isWorkerCrash(failure) || mayHaveExecuted(failure)

export const NO_REPORT_RETURNED = "No report returned"

export const UNKNOWN_SANDBOX_CRASHED = "Unknown (sandbox crashed)"

export const UNKNOWN_RUNNER_FAILED = "Unknown (runner failed after start)"

export const UNKNOWN_REPLY_LOST = "Unknown (server reply unreadable)"

export const REPLY_LOST_NO_SANDBOX =
  "The server did not return a readable reply, so your edit may have run there, and this browser could not start an isolated sandbox to run it again."

export const runnerFailedNote = (failure: SimFailed): string => {
  if (isReplyLost(failure)) {
    return REPLY_LOST_NO_SANDBOX
  }

  return failure.message === RUNNER_FAILED_NO_WORKER
    ? "The server's Rust runner started this edit, then failed without a report, and this browser couldn't start an isolated sandbox to run it again."
    : "The server's Rust runner started this run, then failed without a report."
}

export type RustStatus = "available" | "unreachable" | "missing" | "unknown"

const knownRunRustStatus = (run: SimRun | null): RustStatus | null => {
  if (run === null) {
    return null
  }

  if (run.vmKind === "rust-native" || run.rustAvailable) {
    return "available"
  }

  if (run.vmKind === "server-ts" || run.fallback?.startsWith("Rust runner unavailable") === true) {
    return "missing"
  }

  return null
}

const rustFailureStatus = (failure: SimFailed | null): RustStatus | null => {
  if (failure === null) {
    return null
  }

  if (failure.fallback?.startsWith(RUST_API_UNREACHABLE) === true) {
    return "unreachable"
  }

  return failure.vmKind === "rust-native" || failure.rustAvailable ? "available" : null
}

export const rustStatusOf = (shown: Shown, engine: VmEngine): RustStatus => {
  const known = knownRunRustStatus(shown.run)

  if (known !== null) {
    return known
  }

  if (engine !== "rust") {
    return "unknown"
  }

  const failed = rustFailureStatus(shown.failure)

  if (failed !== null) {
    return failed
  }

  const rustRun = shown.run?.request.engine === "rust" ? shown.run : null

  if (rustRun === null) {
    return "unknown"
  }

  return rustRun.fallback?.startsWith(RUST_API_UNREACHABLE) === true ? "unreachable" : "missing"
}

export const ranOf = (shown: Shown): { readonly kind: VmKind | null; readonly elapsedMs: number | null } => {
  const { failure } = shown

  if (failure !== null) {
    return notExecuted(failure)
      ? { kind: null, elapsedMs: null }
      : { kind: failure.vmKind, elapsedMs: startedWithoutReport(failure) ? null : failure.elapsedMs }
  }

  return shown.run === null
    ? { kind: null, elapsedMs: null }
    : { kind: shown.run.vmKind, elapsedMs: shown.run.elapsedMs }
}

const pendingOrNotExecuted = (shown: Shown): string => (shown.failure === null ? "pending" : "Not executed")

export const engineIndicatorText = (shown: Shown): string => {
  if (shown.failure !== null && isReplyLost(shown.failure)) {
    return `Ran on: unconfirmed · ${NO_REPORT_RETURNED}`
  }

  const { elapsedMs, kind } = ranOf(shown)

  if (kind === null) {
    return shown.failure === null ? "Ran on: pending" : "Not executed"
  }

  const time = elapsedMs === null ? "" : ` · ${ms(elapsedMs)} ms`
  const after = shown.failure !== null && startedWithoutReport(shown.failure) ? ` · ${NO_REPORT_RETURNED}` : time

  return `Ran on: ${vmKindLabel[kind]}${after}`
}

const runtimeName = (kind: VmKind, status: RustStatus): string => {
  if (kind === "rust-native" || kind === "server-ts" || status === "unreachable") {
    return vmKindLabel[kind]
  }

  return `${vmKindLabel[kind]} (TypeScript VM)`
}

export const NO_SERVER_REPORT = "No usable simulation report came back from the server"

export const unreachableNote = (kind: VmKind): string => {
  if (kind === "browser-ts-worker") {
    return `${NO_SERVER_REPORT}, so this run executed locally in an isolated browser sandbox.`
  }

  if (kind === "browser-ts-inline") {
    return `${NO_SERVER_REPORT} and background sandboxes are unavailable, so this bundled template ran in the browser page.`
  }

  return kind === "server-ts" ? "Ran on the server's TypeScript VM." : "Ran in the server's isolated Rust VM process."
}

export const UNREACHABLE_NO_SANDBOX = `${NO_SERVER_REPORT}, and this browser could not start an isolated sandbox for your edit.`

export const UNREACHABLE_SANDBOX_CRASHED = `${NO_SERVER_REPORT}, and the browser sandbox crashed: `

const unreachableEngineNote = (failure: SimFailed): string => {
  if (isWorkerCrash(failure)) {
    return `${UNREACHABLE_SANDBOX_CRASHED}${crashDetail(failure)}`
  }

  return isReplyLost(failure) ? REPLY_LOST_NO_SANDBOX : UNREACHABLE_NO_SANDBOX
}

const unreachableNotExecutedNote = (failure: SimFailed): string => {
  if (failure.reason === "engine") {
    return unreachableEngineNote(failure)
  }

  const where = failure.vmKind === "browser-ts-inline" ? "the browser page" : "an isolated browser sandbox"

  return `Not executed · ${NO_SERVER_REPORT}, so validation ran in ${where}.`
}

export const NO_SANDBOX_FOR_EDITS = "Background sandboxes are unavailable in this browser, so edits cannot run here."

export const EDITS_SANDBOX_IF_SUPPORTED =
  "Your edits run in an isolated browser sandbox when supported by this browser."

const EDITS_IN_SANDBOX = "Your edits run in an isolated browser sandbox."

export const runtimeNote = (
  shown: Shown,
  kind: VmKind | null,
  status: RustStatus,
  workerSupported: boolean | null = null
): string => {
  const edits = editsNote[sandboxSupportOf(shown, workerSupported)]
  const { failure } = shown

  if (failure?.reason === "engine" && failure.fallback === RUST_API_UNREACHABLE) {
    return unreachableEngineNote(failure)
  }

  if (failure !== null && isWorkerCrash(failure)) {
    return `The browser sandbox crashed: ${crashDetail(failure)}`
  }

  if (failure !== null && mayHaveExecuted(failure)) {
    return runnerFailedNote(failure)
  }

  if (status === "unreachable") {
    if (kind !== null) {
      return unreachableNote(kind)
    }

    if (shown.failure !== null) {
      return unreachableNotExecutedNote(shown.failure)
    }
  }

  if (kind === null) {
    if (failure === null) {
      return "The first run is on its way."
    }

    return failure.reason === "engine"
      ? "Not executed · The engine refused the run before it started, so your edit did not run."
      : `Not executed · The rule was stopped before it started. ${edits}`
  }

  if (kind === "server-ts") {
    return `Initial templates ran on the server's TypeScript VM. ${edits}`
  }

  if (kind === "browser-ts-worker") {
    return "Ran in an isolated browser sandbox."
  }

  if (kind === "browser-ts-inline") {
    return "This browser couldn't start a background sandbox, so the bundled template ran in the browser page, under the same time budget."
  }

  return "Ran in the server's isolated Rust VM process."
}

export const runtimeReadout = (shown: Shown, status: RustStatus, workerSupported: boolean | null = null) => {
  const { elapsedMs, kind } = ranOf(shown)

  if (shown.failure !== null && isReplyLost(shown.failure)) {
    const runtime = "Active runtime: Unconfirmed (server reply unreadable)"

    return { active: runtime, runtime, time: null, note: runtimeNote(shown, kind, status, workerSupported) }
  }

  const runtime = `Active runtime: ${kind === null ? pendingOrNotExecuted(shown) : runtimeName(kind, status)}`
  const time = kind === null || elapsedMs === null ? null : ` · ${ms(elapsedMs)} ms`

  return { active: `${runtime}${time ?? ""}`, runtime, time, note: runtimeNote(shown, kind, status, workerSupported) }
}

export const offersEngineChoice = (status: RustStatus, engine: VmEngine): boolean =>
  status === "available" || (engine === "ts" && status === "unknown")

export const runtimeHealthy = (shown: Shown): boolean =>
  shown.failure === null &&
  shown.run !== null &&
  (shown.run.vmKind === "rust-native" || shown.run.vmKind === "server-ts")

const RuntimeCard = (h: H, shown: Shown, status: RustStatus, workerSupported: boolean | null) => {
  const { note, runtime, time } = runtimeReadout(shown, status, workerSupported)
  const healthy = runtimeHealthy(shown)

  return h.section
    .class("engine-card")
    .attrs({ "aria-labelledby": "engine-vm-title", "data-rust": status })
    .children(
      h.h3.class("engine-card-title").attr("id", "engine-vm-title").children("Runtime"),
      h.div
        .class("engine", "engine-runtime")
        .attrs({ "data-vm": ranOf(shown).kind ?? "none", "data-healthy": String(healthy) })
        .children(
          h.span.class("engine-led", healthy ? "led-emerald" : "led-amber").attr("aria-hidden", "true"),
          h.span
            .class("engine-text")
            .attr("id", "vm-indicator")
            .children(runtime, time !== null && h.span.class("engine-time").children(time))
        ),
      h.p
        .class("engine-note")
        .attrs({ id: "engine-note", title: engineChoiceNote(shown, workerSupported) })
        .children(note)
    )
}

export const timeGauge = (h: H, shown: Shown) => {
  const { run } = shown
  const { failure } = shown
  const timeoutMs = failure?.timeoutMs ?? run?.timeoutMs ?? 450
  const skipped = failure !== null && notExecuted(failure)
  const crashed = failure !== null && startedWithoutReport(failure)
  const elapsed = skipped || crashed ? 0 : (failure?.elapsedMs ?? run?.elapsedMs ?? 0)
  const confined = failure?.reason === "timeout"
  const ops = failure === null ? (run?.report.stats.ops ?? 0) : 0
  const budget = `${count(timeoutMs)} ms`

  const readout = () => {
    if (skipped) {
      return `Not executed · ${budget} budget`
    }

    if (crashed) {
      return `${NO_REPORT_RETURNED} · ${budget} budget`
    }

    const time = `${ms(elapsed)} / ${budget}`

    if (confined) {
      return `${time} · budget exceeded`
    }

    return failure === null ? `${time} · ${count(ops)} handler ops` : `${time} · no report`
  }

  return SegmentGauge(h, {
    id: "gauge-time",
    label: "Time budget",
    fraction: confined ? 1 : elapsed / timeoutMs,
    readout: readout(),
    fault: confined,
  })
}

export const memoryReadout = (shown: Shown): string => {
  const run = shown.failure === null ? shown.run : null
  const max = bytes(run?.maxOutputBytes ?? 2 * 1024 * 1024)

  if (shown.failure !== null) {
    return `No report / ${max} output cap`
  }

  if (run === null) {
    return `pending / ${max} output cap`
  }

  const used = `${bytes(run.outputBytes)} / ${max}`

  return run.maxHeapBytes === null
    ? `${used} output cap`
    : `${used} output · ${bytes(run.maxHeapBytes).replace(".0 ", " ")} heap cap`
}

export const memoryGauge = (h: H, shown: Shown) => {
  const run = shown.failure === null ? shown.run : null
  const max = run?.maxOutputBytes ?? 2 * 1024 * 1024

  return SegmentGauge(h, {
    id: "gauge-memory",
    label: run?.maxHeapBytes === null || run === null ? "Output size" : "Output / heap",
    fraction: (run?.outputBytes ?? 0) / max,
    readout: memoryReadout(shown),
    fault: shown.failure?.reason === "heap" || shown.failure?.reason === "output",
  })
}

export const parityText = (state: ParityState): string =>
  Match.value(state).pipe(
    Match.tagsExhaustive({
      Idle: () => "Verify Rust ↔ TS parity",
      Running: () => "PARITY · RUNNING THE OTHER VM…",
      Unavailable: ({ message }) => `PARITY · ${message}`,
      Checked: (parity) => {
        const scenarios = `${parity.identical}/${parity.total} SCENARIOS`

        const telemetry =
          parity.statsIdentical && parity.verdictIdentical
            ? "STATS/VERDICT ✓"
            : `STATS/VERDICT ✗${parity.statsIdentical ? "" : " · TELEMETRY DIFFERS"}${parity.verdictIdentical ? "" : " · VERDICT DIFFERS"}`

        const ok = parityMatched(parity)

        return `RUST ↔ TS ${ok ? "✓" : "✗"} ${scenarios} · ${telemetry} · RUST ${ms(parity.rustMs)} ms · ${vmKindLabel[
          parity.tsKind
        ].toUpperCase()} ${ms(parity.tsMs)} ms`
      },
    })
  )

const parityStatus = (parity: ParityState) => {
  if (!Predicate.isTagged(parity, "Checked")) {
    return parity._tag.toLowerCase()
  }

  return parityMatched(parity) ? "checked" : "mismatch"
}

const Parity = (h: H, parity: ParityState) =>
  h.div
    .class("parity")
    .attrs({
      "data-parity": parityStatus(parity),
    })
    .children(
      Predicate.isTagged(parity, "Idle")
        ? h.button
            .class("key", "key-ghost")
            .attrs({ id: "engine-verify-parity", type: "button" })
            .disabled(!parity.available)
            .on("click", AppMessage.ClickedVerifyParity())
            .children(parityText(parity))
        : h.span
            .class("parity-status")
            .attrs({ id: "parity-status", role: "status", "aria-live": "polite" })
            .children(parityText(parity))
    )

const Telemetry = (h: H, run: SimRun | null, sweepStats: AutotuneReport["stats"] | null) => {
  const stats = run?.report.mode === "stress" ? run.report.stats : null
  const NONE = "n/a"
  const value = (n: number | undefined) => (n === undefined ? NONE : count(n))

  const rows: readonly (readonly [string, string, string])[] = [
    ["setup", "Setup passes", value(stats?.setupRuns)],
    ["worlds", "Isolated forks", value(stats?.worldsForked)],
    ["aborts", "Aborted forks", value(stats?.aborts)],
    ["finally", "Cleanup handlers run", value(stats?.finallyRuns)],
    ["leaks", "State isolation leaks", value(stats?.cowLeaks)],
    ["ops", "Handler operations", value(stats?.ops)],
  ]

  return [
    h.dl
      .class("telemetry-grid")
      .attr("id", "telemetry")
      .children(
        rows.map(([key, label, text]) =>
          h.div
            .class("telemetry-row")
            .key(key)
            .children(h.dt.children(label), h.dd.attr("data-readout", key).children(text))
        )
      ),
    sweepStats !== null &&
      h.p
        .class("telemetry-sweep")
        .attr("id", "sweep-telemetry")
        .children(
          h.span.class("telemetry-sweep-label").children("Last Auto-Tune"),
          h.span
            .class("telemetry-sweep-value")
            .children(
              `${count(sweepStats.worldsForked)} forks · ${count(sweepStats.aborts)} aborted · ${count(sweepStats.finallyRuns)} cleanups`
            )
        ),
  ]
}

const engineLines = simEngineTypeScript.split("\n")

export interface CodeExcerpt {
  readonly title: string
  readonly start: number
  readonly lines: readonly string[]
}

export const excerpt = (title: string, opening: string, closing: string): CodeExcerpt => {
  const start = engineLines.findIndex((line) => line.trimStart().startsWith(opening))

  if (start === -1) {
    return { title, start: 1, lines: [`// ${opening} is missing from the engine bundle`] }
  }

  const end = engineLines.findIndex((line, index) => index > start && line === closing)

  return { title, start: start + 1, lines: engineLines.slice(start, end === -1 ? start + 1 : end + 1) }
}

export const handlerExcerpts = (): readonly CodeExcerpt[] => [
  excerpt("The Sim effect", "const Sim = Fx.define<{", '  }>("Sim")'),
  excerpt("Shared telemetry: Fx.shared", "const stats = Fx.shared(", "  })"),
  excerpt("Forking handler: choose, guard, trace", "function simClauses(", "  }"),
  excerpt("Setup and branching with Sim.choose", "function body(", "  const worlds = Fx.use(handler).run(body)"),
]

export const excerptTabs: readonly {
  readonly value: EngineExcerpt
  readonly label: string
  readonly index: number
}[] = [
  { value: "handler", label: "Handler", index: 2 },
  { value: "setup", label: "Setup & forks", index: 3 },
  { value: "effect", label: "Effect", index: 0 },
  { value: "telemetry", label: "Telemetry", index: 1 },
]

const excerptTabItems = excerptTabs.map(({ value }) => ({ value }))

const CodeBlock = (h: H, code: CodeExcerpt) => {
  const sourceLines = code.lines.map((line) => (line.startsWith("  ") ? line.slice(2) : line))
  const source = sourceLines.join("\n")

  return h.figure.class("code").children(
    h.figcaption
      .class("code-title")
      .children(code.title, h.span.class("code-where").children(`sim.guest.ts:${code.start}`)),
    h.div.class("code-frame").children(
      h.div
        .class("code-body")
        .attrs({ tabindex: "0", "aria-label": code.title })
        .children(
          h.pre.class("code-pre").children(
            HighlightedRows(h, source, null).map((row, index) => {
              const text = sourceLines[index] ?? ""
              const indent = text.length - text.trimStart().length

              return h.div
                .class("code-line")
                .style({ "--indent": String(indent) })
                .children(
                  h.span
                    .class("code-num")
                    .attr("aria-hidden", "true")
                    .children(String(code.start + index)),
                  row
                )
            })
          )
        )
    )
  )
}

export const browserSandboxUnavailable = (shown: Shown, workerSupported: boolean | null): boolean => {
  if (workerSupported === false) {
    return true
  }

  const { failure } = shown

  if (failure !== null) {
    return (
      failure.vmKind === "browser-ts-inline" ||
      failure.message === RUNNER_FAILED_NO_WORKER ||
      isReplyLost(failure) ||
      (failure.reason === "engine" &&
        failure.vmKind === "browser-ts-worker" &&
        failure.elapsedMs === 0 &&
        !isWorkerCrash(failure))
    )
  }

  return shown.run?.vmKind === "browser-ts-inline"
}

export const SANDBOX_UNAVAILABLE =
  "Background sandboxes are unavailable in this browser; bundled templates run in the browser page, and edited rules cannot run without one."

export const SANDBOX_IF_SUPPORTED =
  "TS Sandbox runs rules in an isolated browser sandbox when supported; otherwise bundled templates run in the browser page."

export const browserSandboxConfirmed = (shown: Shown): boolean => {
  const { failure } = shown

  if (failure !== null) {
    return failure.vmKind === "browser-ts-worker" && !notExecuted(failure)
  }

  return shown.run?.vmKind === "browser-ts-worker"
}

type SandboxSupport = "unknown" | "unavailable" | "isolated"

const sandboxSupportOf = (shown: Shown, workerSupported: boolean | null): SandboxSupport => {
  if (browserSandboxUnavailable(shown, workerSupported)) {
    return "unavailable"
  }

  return workerSupported === true && browserSandboxConfirmed(shown) ? "isolated" : "unknown"
}

const tsHint: Record<SandboxSupport, string> = {
  unknown: SANDBOX_IF_SUPPORTED,
  unavailable: SANDBOX_UNAVAILABLE,
  isolated: "Run in an isolated sandbox in this browser",
}

const editsNote: Record<SandboxSupport, string> = {
  unknown: EDITS_SANDBOX_IF_SUPPORTED,
  unavailable: NO_SANDBOX_FOR_EDITS,
  isolated: EDITS_IN_SANDBOX,
}

const tsNote: Record<SandboxSupport, string> = {
  unknown: SANDBOX_IF_SUPPORTED,
  unavailable: SANDBOX_UNAVAILABLE,
  isolated: "TS Sandbox runs it in an isolated sandbox in this browser.",
}

export const tsSandboxHint = (shown: Shown, workerSupported: boolean | null): string =>
  tsHint[sandboxSupportOf(shown, workerSupported)]

export const engineChoiceNote = (shown: Shown, workerSupported: boolean | null): string =>
  `Rust Native runs the rule in the server's isolated Rust VM process. ${
    tsNote[sandboxSupportOf(shown, workerSupported)]
  } Verify parity runs the same 50 cases on both and compares them.`

export const EngineDialog = (
  h: H,
  options: {
    readonly open: boolean
    readonly engine: VmEngine
    readonly shown: Shown
    readonly sweepStats: AutotuneReport["stats"] | null
    readonly parity: ParityState
    readonly excerpt: EngineExcerpt
    readonly workerSupported: boolean | null
  }
) => {
  const { shown } = options
  const excerpts = handlerExcerpts()
  const run = shown.failure === null ? shown.run : null
  const status = rustStatusOf(shown, options.engine)
  const choosing = offersEngineChoice(status, options.engine)

  return Dialog(h, {
    key: "engine",
    props: { open: options.open, modal: true },
    onEmit: {
      RequestedOpen: () => AppMessage.RequestedOpenEngineDialog(),
      RequestedClose: () => AppMessage.RequestedCloseEngineDialog(),
      Settled: constUndefined,
    },
    view: (dialog) =>
      h.span.class("dialog-host").children(
        dialog
          .trigger(
            h.button
              .class("key", "key-ghost", "key-inspect")
              .attrs({ id: "open-engine", type: "button", "aria-label": "Inspect Engine" })
          )
          .children(h.span.children(h.span.class("inspect-verb").children("Inspect "), "Engine")),
        dialog.portal(h.div.class("dialog-portal"))?.children(
          dialog.backdrop(h.div.class("dialog-backdrop")),
          dialog.viewport(h.div.class("dialog-viewport")).children(
            dialog.popup(h.div.class("dialog-popup", "engine-dialog")).children(
              h.div
                .class("dialog-head")
                .children(
                  dialog.title(h.h2.class("dialog-title")).children("Inspect Engine"),
                  dialog.close(h.button.class("key", "key-ghost").attr("id", "close-engine")).children("Close")
                ),
              h.div.class("dialog-body").children(
                dialog
                  .description(h.p.class("dialog-desc", "sr-only"))
                  .children("Runtime, sandbox budgets, fork telemetry and the TypeScript source for this run."),
                h.div
                  .class("engine-grid")
                  .children(
                    RuntimeCard(h, shown, status, options.workerSupported),
                    h.section
                      .class("engine-card")
                      .attrs({ "aria-labelledby": "engine-budget-title" })
                      .children(
                        h.h3.class("engine-card-title").attr("id", "engine-budget-title").children("Sandbox budgets"),
                        timeGauge(h, shown),
                        memoryGauge(h, shown)
                      )
                  ),
                h.section
                  .class("engine-card", "telemetry-card")
                  .attrs({ "aria-labelledby": "engine-telemetry-title" })
                  .children(
                    h.h3
                      .class("engine-card-title")
                      .attr("id", "engine-telemetry-title")
                      .children("Fork telemetry · this run"),
                    Telemetry(h, run, options.sweepStats),
                    choosing && Parity(h, options.parity)
                  ),
                Tabs(h, {
                  key: "engine-code",
                  props: { value: options.excerpt, tabs: excerptTabItems, activateOnFocus: true },
                  onEmit: { Selected: ({ value }) => AppMessage.SelectedEngineExcerpt({ value }) },
                  view: (tabs) =>
                    tabs
                      .root(
                        h.section
                          .class("engine-code")
                          .attrs({ "aria-labelledby": "engine-code-title", "data-excerpt": options.excerpt })
                      )
                      .children(
                        h.h3.class("engine-card-title").attr("id", "engine-code-title").children("sim.guest.ts"),
                        tabs
                          .list(h.div.class("code-tabs").attrs({ id: "code-tabs", "aria-label": "Handler excerpts" }))
                          .children(
                            excerptTabs.map((tab) =>
                              tabs
                                .tab({
                                  element: h.button
                                    .class("code-tab")
                                    .key(tab.value)
                                    .attr("data-excerpt-tab", tab.value),
                                  value: tab.value,
                                })
                                .children(tab.label)
                            )
                          ),
                        excerptTabs.map((tab) => {
                          const code = excerpts[tab.index]

                          return (
                            code !== undefined &&
                            tabs
                              .panel({
                                element: h.div.class("code-panel").key(tab.value).attr("data-excerpt-panel", tab.value),
                                value: tab.value,
                              })
                              ?.children(CodeBlock(h, code))
                          )
                        })
                      ),
                })
              )
            )
          )
        )
      ),
  })
}
