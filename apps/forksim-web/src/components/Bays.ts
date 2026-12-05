/**
 * The lab's instrument bays, each a stateless view over the runs the page shows: the gate annunciator in the header,
 * the 50-cell stress matrix with its legend and parameter strip, the Auto-Tune sweep, the Selected Case panel, and
 * the Inspect Engine dialog that holds everything about the VM itself (engine switch, confinement gauges, branch
 * telemetry, the parity check and the guest program's handler code).
 */
import { Dialog, Tabs, ToggleGroup } from "@effect/ui-kit"
import { Schema } from "effect"

import { AppMessage } from "../AppMessage.ts"
import { type DomainMeta } from "../domain/Domains.ts"
import {
  type AutotuneReport,
  type Candidate,
  crashDetail,
  isReplyLost,
  isWorkerCrash,
  mayHaveExecuted,
  type RuleVariant,
  RUNNER_FAILED_NO_WORKER,
  RUST_API_UNREACHABLE,
  type ScenarioResult,
  type SimFailed,
  type SimRun,
  type StressReport,
  type VmEngine,
  type VmKind,
} from "../domain/Sim.ts"
import { simEngineTypeScript } from "../guest/sim.guest.bundle.ts"
import { ExplainTrigger } from "./Explain.ts"
import { HighlightedRows } from "./Highlight.ts"
import {
  bytes,
  cellValue,
  checkName,
  checkValue,
  count,
  type Gate,
  gateCaption,
  gateText,
  gateTone,
  groupDollars,
  type H,
  isConfinement,
  marginWords,
  MINUS,
  ms,
  ranOffPage,
  readoutCheck,
  type Shown,
  toneOf,
  traceText,
  vmKindLabel,
} from "./View.ts"

// ---------------------------------------------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------------------------------------------

export const Annunciator = (h: H, gate: Gate, explainActive: boolean = false) =>
  h.div
    .class("annunciator")
    .attrs({ "data-gate": gate._tag.toLowerCase(), "data-tone": gateTone(gate) })
    .children(
      h.div
        .class("annunciator-bezel")
        .children(
          h.span.class("annunciator-led").attr("aria-hidden", "true"),
          h.output
            .class("annunciator-text")
            .attrs({ id: "gate", role: "status", "aria-live": "polite" })
            .children(gateText(gate)),
          ExplainTrigger(h, { topic: "gate", active: explainActive, label: "Merge Gate", compact: true })
        ),
      h.p.class("annunciator-sub").attr("id", "gate-caption").children(gateCaption(gate))
    )

// ---------------------------------------------------------------------------------------------------------------
// Inspect Engine: gauges, engine indicator, telemetry, parity and handler code
// ---------------------------------------------------------------------------------------------------------------

export const SEGMENTS = 26

/** A hardware LED bar: `fraction` of `SEGMENTS` lit, green to amber to vermilion along its length. */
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
            const zone = i < SEGMENTS * 0.6 ? "ok" : i < SEGMENTS * 0.85 ? "warn" : "hot"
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

/**
 * A compile error, or an engine that refused the run before it began (no time on the clock), never reached a VM:
 * there was no isolation boundary to report and no world to count. A browser sandbox that said it was ready, took the
 * run and then crashed is not one: the run did start, and only its report is missing (see `isWorkerCrash`). Nor is a
 * Rust runner whose process started and then failed (see `mayHaveExecuted`): the rule may have run there.
 */
export const notExecuted = (failure: SimFailed): boolean =>
  failure.reason === "compile" ||
  (failure.reason === "engine" && failure.elapsedMs === 0 && !isWorkerCrash(failure) && !mayHaveExecuted(failure))

/**
 * Whether a run started and then ended with no report and no time it can vouch for: a browser sandbox that crashed,
 * or a Rust runner that failed after its process started.
 */
export const startedWithoutReport = (failure: SimFailed): boolean => isWorkerCrash(failure) || mayHaveExecuted(failure)

/** What a run whose sandbox crashed returned, in place of a time or a count: nothing to measure. */
export const NO_REPORT_RETURNED = "No report returned"

/** What a crashed sandbox left of the cases' state: unknowable from the page, though nothing was ever merged. */
export const UNKNOWN_SANDBOX_CRASHED = "Unknown (sandbox crashed)"

/** The same, for a Rust runner that started the run and then failed without a report. */
export const UNKNOWN_RUNNER_FAILED = "Unknown (runner failed after start)"

/** The same, for an edit sent to the server whose reply never arrived readable: it may have run there. */
export const UNKNOWN_REPLY_LOST = "Unknown (server reply unreadable)"

/**
 * What the page says of an edit sent to the server whose reply never arrived readable, with no sandbox to run it in
 * again: it may have run on the server, so never "no report came back" alone, and never "not run".
 */
export const REPLY_LOST_NO_SANDBOX =
  "The server did not return a readable reply, so your edit may have run there, and this browser could not start an isolated sandbox to run it again."

/** What the Runtime card says of a Rust runner that started the run and then failed without a report. */
export const runnerFailedNote = (failure: SimFailed): string =>
  isReplyLost(failure)
    ? REPLY_LOST_NO_SANDBOX
    : failure.message === RUNNER_FAILED_NO_WORKER
      ? "The server's Rust runner started this edit, then failed without a report, and this browser couldn't start an isolated sandbox to run it again."
      : "The server's Rust runner started this run, then failed without a report."

/**
 * What the run on screen tells about this host's native Rust runner, for a page that asked for Rust:
 *
 * - `available`: a run or failure came back from the Rust runner, or the server said it has one.
 * - `unreachable`: the server's API never answered, so the run (or the failure) fell back to the browser. Whether
 *   the host has a Rust runner is unknown, and nothing claims it hasn't.
 * - `missing`: the server answered, and it has no Rust runner.
 * - `unknown`: the page asked for the TypeScript VM, nothing has landed yet, or a failure can't tell.
 */
export type RustStatus = "available" | "unreachable" | "missing" | "unknown"

export const rustStatusOf = (shown: Shown, engine: VmEngine): RustStatus => {
  if (engine !== "rust") return "unknown"
  const failure = shown.failure
  if (failure?.fallback?.startsWith(RUST_API_UNREACHABLE) === true) return "unreachable"
  if (failure !== null && (failure.vmKind === "rust-native" || failure.rustAvailable)) return "available"
  const run = shown.run?.request.engine === "rust" ? shown.run : null
  if (run === null) return "unknown"
  if (run.fallback?.startsWith(RUST_API_UNREACHABLE) === true) return "unreachable"
  return run.vmKind === "rust-native" || run.rustAvailable ? "available" : "missing"
}

/**
 * Where the run on screen happened, and how long it took: the latest failure's when there is one (a compile error, or
 * an engine that refused the run before it started, reads `Not executed`), else the run's. `null` while pending.
 */
const ranOf = (shown: Shown): { readonly kind: VmKind | null; readonly elapsedMs: number | null } => {
  const failure = shown.failure
  if (failure !== null) {
    // A crashed sandbox (or a runner that failed after it started) ran the rule, but returned no time to show.
    return notExecuted(failure)
      ? { kind: null, elapsedMs: null }
      : { kind: failure.vmKind, elapsedMs: startedWithoutReport(failure) ? null : failure.elapsedMs }
  }
  return shown.run === null
    ? { kind: null, elapsedMs: null }
    : { kind: shown.run.vmKind, elapsedMs: shown.run.elapsedMs }
}

/** What stands in for the runtime's name when nothing ran: a run still pending, or one that never started. */
const pendingOrNotExecuted = (shown: Shown): string => (shown.failure === null ? "pending" : "Not executed")

/**
 * The engine indicator's line: where the run on screen happened and how long it took; `Not executed` for a run that
 * never started, and `No report returned` for one whose sandbox crashed after it took the run.
 */
export const engineIndicatorText = (shown: Shown): string => {
  // Whether the server ran it, and where, is unknown: never "Ran on" a runtime that may not have.
  if (shown.failure !== null && isReplyLost(shown.failure)) return `Ran on: unconfirmed · ${NO_REPORT_RETURNED}`
  const { elapsedMs, kind } = ranOf(shown)
  if (kind === null) return shown.failure === null ? "Ran on: pending" : "Not executed"
  const after =
    shown.failure !== null && startedWithoutReport(shown.failure)
      ? ` · ${NO_REPORT_RETURNED}`
      : elapsedMs === null
        ? ""
        : ` · ${ms(elapsedMs)} ms`
  return `Ran on: ${vmKindLabel[kind]}${after}`
}

/** The VM engine indicator: where the run on screen happened, how long it took, and any fallback. */
export const EngineIndicator = (h: H, shown: Shown) => {
  const { kind } = ranOf(shown)
  const fallback = shown.failure === null ? (shown.run?.fallback ?? null) : null
  return h.div
    .class("engine")
    .attrs({ "data-vm": kind ?? "none" })
    .children(
      h.span.class("engine-led", kind === "rust-native" ? "led-emerald" : "led-amber").attr("aria-hidden", "true"),
      h.span.class("engine-text").attr("id", "vm-indicator").children(engineIndicatorText(shown)),
      fallback !== null && h.span.class("engine-fallback").attr("id", "vm-fallback").children(fallback)
    )
}

/** The active runtime as the Runtime card names it, where no engine can be chosen. */
const runtimeName = (kind: VmKind, status: RustStatus): string =>
  kind === "rust-native"
    ? "Rust Native"
    : kind === "server-ts"
      ? "Server TypeScript VM"
      : status === "unreachable"
        ? // The note underneath says what came back from the server, so the name carries no guess at why.
          vmKindLabel[kind]
        : `${vmKindLabel[kind]} (TypeScript VM)`

/**
 * How the page tells that the server's API gave it nothing to use: no answer, an error status, a body cut short or one
 * that isn't a reply all take the same path, so none is told as a server that never responded.
 */
export const NO_SERVER_REPORT = "No usable simulation report came back from the server"

/**
 * Where a run went when the server's API didn't answer, named by where it really ran (`vmKind`), never by where it
 * might have: an inline run is never passed off as an isolated sandbox. Whether the host has Rust stays unsaid.
 */
export const unreachableNote = (kind: VmKind): string =>
  kind === "browser-ts-worker"
    ? `${NO_SERVER_REPORT}, so this run executed locally in an isolated browser sandbox.`
    : kind === "browser-ts-inline"
      ? `${NO_SERVER_REPORT} and background sandboxes are unavailable, so this bundled template ran in the browser page.`
      : kind === "server-ts"
        ? "Ran on the server's TypeScript VM."
        : "Ran in the server's isolated Rust VM process."

/**
 * An edit the browser refused after the server's API went quiet: no background sandbox could start, so it ran nowhere.
 * Never told as "your edits run in an isolated sandbox": here there was none.
 */
export const UNREACHABLE_NO_SANDBOX = `${NO_SERVER_REPORT}, and this browser could not start an isolated sandbox for your edit.`

/**
 * A browser sandbox that had answered runs and then crashed, after the server's API went quiet: it started, so it is
 * never told as one that couldn't start. The crash's own words follow.
 */
export const UNREACHABLE_SANDBOX_CRASHED = `${NO_SERVER_REPORT}, and the browser sandbox crashed: `

/**
 * Why an `engine` failure came to the browser for want of the API: a crash, an edit whose reply was lost (it may have
 * run on the server), or a refusal.
 */
const unreachableEngineNote = (failure: SimFailed): string =>
  isWorkerCrash(failure)
    ? `${UNREACHABLE_SANDBOX_CRASHED}${crashDetail(failure)}`
    : isReplyLost(failure)
      ? REPLY_LOST_NO_SANDBOX
      : UNREACHABLE_NO_SANDBOX

/** The same, for a failure that never reached a VM: where it was validated (compiled) before it stopped. */
const unreachableNotExecutedNote = (failure: SimFailed): string =>
  failure.reason === "engine"
    ? unreachableEngineNote(failure)
    : failure.vmKind === "browser-ts-inline"
      ? `Not executed · ${NO_SERVER_REPORT}, so validation ran in the browser page.`
      : `Not executed · ${NO_SERVER_REPORT}, so validation ran in an isolated browser sandbox.`

/** Where edits run, told for a browser that can't start a sandbox: nowhere, rather than in a sandbox it can't start. */
export const NO_SANDBOX_FOR_EDITS = "Background sandboxes are unavailable in this browser, so edits cannot run here."

/** Where edits run, told before a sandbox in this browser has answered a run: having `Worker` alone proves nothing. */
export const EDITS_SANDBOX_IF_SUPPORTED =
  "Your edits run in an isolated browser sandbox when supported by this browser."

/** Where edits run, told once a sandbox in this browser has answered a run. */
const EDITS_IN_SANDBOX = "Your edits run in an isolated browser sandbox."

/**
 * The Runtime card's line under the active runtime: what ran where, in plain words. `workerSupported` is whether this
 * browser has `Worker` (`null` until the page has looked). Where edits run is told by the same rule as the engine
 * chooser's TS line: unavailable without `Worker` or once a sandbox failed to start here, conditional until a sandbox
 * in this browser has answered a run (a `worker-src 'none'` policy keeps `Worker` and blocks every worker), and only
 * then a plain promise.
 */
export const runtimeNote = (
  shown: Shown,
  kind: VmKind | null,
  status: RustStatus,
  workerSupported: boolean | null = null
): string => {
  const edits = editsNote[sandboxSupportOf(shown, workerSupported)]
  const failure = shown.failure
  if (failure?.reason === "engine" && failure.fallback === RUST_API_UNREACHABLE) return unreachableEngineNote(failure)
  // A sandbox that started and then crashed: said as a crash, in its own words, never as a refusal.
  if (failure !== null && isWorkerCrash(failure)) return `The browser sandbox crashed: ${crashDetail(failure)}`
  // A runner that started the run and then failed: it may have run, so it is never told as a refusal.
  if (failure !== null && mayHaveExecuted(failure)) return runnerFailedNote(failure)
  if (status === "unreachable") {
    if (kind !== null) return unreachableNote(kind)
    if (shown.failure !== null) return unreachableNotExecutedNote(shown.failure)
  }
  if (kind === null) {
    return failure === null
      ? "The first run is on its way."
      : failure.reason === "engine"
        ? "Not executed · The engine refused the run before it started, so your edit did not run."
        : `Not executed · The rule was stopped before it started. ${edits}`
  }
  return kind === "server-ts"
    ? `Initial templates ran on the server's TypeScript VM. ${edits}`
    : kind === "browser-ts-worker"
      ? "Ran in an isolated browser sandbox."
      : kind === "browser-ts-inline"
        ? "This browser couldn't start a background sandbox, so the bundled template ran in the browser page, under the same time budget."
        : "Ran in the server's isolated Rust VM process."
}

/** The Runtime card's lines: the runtime that really ran, its time, and a plain note on what ran where. */
export const runtimeReadout = (
  shown: Shown,
  status: RustStatus,
  workerSupported: boolean | null = null
): {
  readonly active: string
  readonly runtime: string
  readonly time: string | null
  readonly note: string
} => {
  const { elapsedMs, kind } = ranOf(shown)
  if (shown.failure !== null && isReplyLost(shown.failure)) {
    const runtime = "Active runtime: Unconfirmed (server reply unreadable)"
    return { active: runtime, runtime, time: null, note: runtimeNote(shown, kind, status, workerSupported) }
  }
  const runtime = `Active runtime: ${kind === null ? pendingOrNotExecuted(shown) : runtimeName(kind, status)}`
  const time = kind === null || elapsedMs === null ? null : ` · ${ms(elapsedMs)} ms`
  return { active: `${runtime}${time ?? ""}`, runtime, time, note: runtimeNote(shown, kind, status, workerSupported) }
}

/**
 * Whether the dialog offers a choice of engine and the parity check: where Rust can run (a host with a Rust runner),
 * or on a page that asked for the TypeScript VM and can ask for Rust again. Elsewhere the Runtime card names what ran.
 */
export const offersEngineChoice = (status: RustStatus, engine: VmEngine): boolean =>
  status === "available" || engine === "ts"

/**
 * Whether the Runtime card's LED is green: a report came back from a server VM (the Rust runner's process or the
 * server's TypeScript VM). Amber is kept for a run that fell back to the browser, a failure, and a pending run.
 */
export const runtimeHealthy = (shown: Shown): boolean =>
  shown.failure === null &&
  shown.run !== null &&
  (shown.run.vmKind === "rust-native" || shown.run.vmKind === "server-ts")

/**
 * The Runtime card, where no engine can be chosen: on a host without a native Rust runner, and while the server's
 * API can't be reached. It names the runtime that really ran, with no switch to a VM that can't run.
 */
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
          // The time stays whole: a long runtime name wraps before it, never leaving `ms` alone on a line.
          h.span
            .class("engine-text")
            .attr("id", "vm-indicator")
            .children(runtime, time !== null && h.span.class("engine-time").children(time))
        ),
      h.p.class("engine-note").attr("id", "engine-note").children(note)
    )
}

export const timeGauge = (h: H, shown: Shown) => {
  const run = shown.run
  const failure = shown.failure
  const timeoutMs = failure?.timeoutMs ?? run?.timeoutMs ?? 450
  const skipped = failure !== null && notExecuted(failure)
  const crashed = failure !== null && startedWithoutReport(failure)
  const elapsed = skipped || crashed ? 0 : (failure?.elapsedMs ?? run?.elapsedMs ?? 0)
  const confined = failure?.reason === "timeout"
  const ops = failure === null ? (run?.report.stats.ops ?? 0) : 0
  return SegmentGauge(h, {
    id: "gauge-time",
    label: "Time budget",
    fraction: confined ? 1 : elapsed / timeoutMs,
    readout: skipped
      ? `Not executed · ${count(timeoutMs)} ms budget`
      : crashed
        ? `${NO_REPORT_RETURNED} · ${count(timeoutMs)} ms budget`
        : confined
          ? `${ms(elapsed)} / ${count(timeoutMs)} ms · budget exceeded`
          : failure !== null
            ? `${ms(elapsed)} / ${count(timeoutMs)} ms · no report`
            : `${ms(elapsed)} / ${count(timeoutMs)} ms · ${count(ops)} handler ops`,
    fault: confined,
  })
}

/**
 * The report's size against the output cap, and the heap cap only where a VM enforced one: the Rust VM's
 * `Limits.max_heap_bytes` on a `rust-native` run. A TypeScript VM run, a failure and a pending run advertise none.
 */
export const memoryReadout = (shown: Shown): string => {
  const run = shown.failure === null ? shown.run : null
  const max = bytes(run?.maxOutputBytes ?? 2 * 1024 * 1024)
  if (shown.failure !== null) return `No report / ${max} output cap`
  if (run === null) return `pending / ${max} output cap`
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

export type ParityState =
  | { readonly _tag: "Idle"; readonly available: boolean }
  | { readonly _tag: "Running" }
  | { readonly _tag: "Unavailable"; readonly message: string }
  | {
      readonly _tag: "Checked"
      /** Scenario parity: how many of the scenario results came out identical on both VMs. */
      readonly identical: number
      readonly total: number
      /** Telemetry parity: the `Fx.shared` stats. */
      readonly statsIdentical: boolean
      /** The verdict: violations and the summed objective. */
      readonly verdictIdentical: boolean
      readonly tsKind: VmKind
      readonly rustMs: number
      readonly tsMs: number
    }

/** The parity readout's text. */
export const parityText = (parity: ParityState): string => {
  switch (parity._tag) {
    case "Idle":
      return "Verify Rust ↔ TS parity"
    case "Running":
      return "PARITY · RUNNING THE OTHER VM…"
    case "Unavailable":
      return `PARITY · ${parity.message}`
    case "Checked": {
      const scenarios = `${parity.identical}/${parity.total} SCENARIOS`
      const telemetry =
        parity.statsIdentical && parity.verdictIdentical
          ? "STATS/VERDICT ✓"
          : `STATS/VERDICT ✗${parity.statsIdentical ? "" : " · TELEMETRY DIFFERS"}${parity.verdictIdentical ? "" : " · VERDICT DIFFERS"}`
      const ok = parity.identical === parity.total && parity.statsIdentical && parity.verdictIdentical
      return `RUST ↔ TS ${ok ? "✓" : "✗"} ${scenarios} · ${telemetry} · RUST ${ms(parity.rustMs)} ms · ${vmKindLabel[
        parity.tsKind
      ].toUpperCase()} ${ms(parity.tsMs)} ms`
    }
  }
}

/** The parity check: shown only where there is a Rust VM to compare with, so it is never a dead key. */
const Parity = (h: H, parity: ParityState) =>
  h.div
    .class("parity")
    .attrs({
      "data-parity":
        parity._tag === "Checked"
          ? parity.identical === parity.total && parity.statsIdentical && parity.verdictIdentical
            ? "checked"
            : "mismatch"
          : parity._tag.toLowerCase(),
    })
    .children(
      parity._tag === "Idle"
        ? h.button
            .class("key", "key-ghost")
            .attrs({ id: "verify-parity", type: "button" })
            .disabled(!parity.available)
            .on("click", AppMessage.ClickedVerifyParity())
            .children(parityText(parity))
        : h.span
            .class("parity-status")
            .attrs({ id: "parity-status", role: "status", "aria-live": "polite" })
            .children(parityText(parity))
    )

/** The stress pass's fork counters, each named for what it counts; the last Auto-Tune sweep's on a line of its own. */
const Telemetry = (h: H, run: SimRun | null, sweepStats: AutotuneReport["stats"] | null) => {
  const stats = run?.report.mode === "stress" ? run.report.stats : null
  const NONE = "n/a"
  const value = (n: number | undefined) => (n === undefined ? NONE : count(n))
  const rows: ReadonlyArray<readonly [string, string, string]> = [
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
  readonly lines: ReadonlyArray<string>
}

/** The engine lines from the one starting with `opening` (after indentation) to the next line exactly `closing`. */
export const excerpt = (title: string, opening: string, closing: string): CodeExcerpt => {
  const start = engineLines.findIndex((line) => line.trimStart().startsWith(opening))
  if (start < 0) return { title, start: 1, lines: [`// ${opening} is missing from the engine bundle`] }
  const end = engineLines.findIndex((line, index) => index > start && line === closing)
  return { title, start: start + 1, lines: engineLines.slice(start, end < 0 ? start + 1 : end + 1) }
}

export const handlerExcerpts = (): ReadonlyArray<CodeExcerpt> => [
  excerpt("The Sim effect", "const Sim = Fx.define<{", '  }>("Sim")'),
  excerpt("Shared telemetry: Fx.shared", "const stats = Fx.shared(", "  })"),
  excerpt("Forking handler: choose, guard, trace", "function simClauses(", "  }"),
  excerpt(
    "Setup & forks: one setup, then Sim.choose",
    "function body(",
    "  const worlds = Fx.use(Fx.handler(Sim, simClauses)).run(body)"
  ),
]

/** Which handler excerpt Inspect Engine shows: the forking handler first, where `k.resume` and `k.abort` live. */
export const EngineExcerpt = Schema.Literals(["handler", "setup", "effect", "telemetry"])
export type EngineExcerpt = typeof EngineExcerpt.Type

/** The excerpt tabs in reading order, each naming its excerpt in `handlerExcerpts()`. */
export const excerptTabs: ReadonlyArray<{
  readonly value: EngineExcerpt
  readonly label: string
  readonly index: number
}> = [
  { value: "handler", label: "Forking handler", index: 2 },
  { value: "setup", label: "Setup & forks", index: 3 },
  { value: "effect", label: "The Sim effect", index: 0 },
  { value: "telemetry", label: "Shared telemetry", index: 1 },
]
const excerptTabItems = excerptTabs.map(({ value }) => ({ value }))

/**
 * An excerpt with its line numbers, highlighted like the editor. The engine's two-space base indent is dropped. Each
 * number shares a row with its line, so a long line wraps under itself and never clips, and the numbers stay in step.
 */
const CodeBlock = (h: H, code: CodeExcerpt) => {
  const sourceLines = code.lines.map((line) => (line.startsWith("  ") ? line.slice(2) : line))
  const source = sourceLines.join("\n")
  return h.figure.class("code").children(
    h.figcaption
      .class("code-title")
      .children(code.title, h.span.class("code-where").children(`sim.guest.ts:${code.start}`)),
    // The frame fades the excerpt's bottom edge while there is more to scroll to.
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

/**
 * Whether this browser can't start a background sandbox: it has no `Worker` at all (known once the page has
 * hydrated), or the run on screen shows it: a bundled template that ran in the page, or an edit refused before any
 * time passed. A sandbox that started and later crashed is not one: it says nothing about starting the next.
 */
export const browserSandboxUnavailable = (shown: Shown, workerSupported: boolean | null): boolean => {
  if (workerSupported === false) return true
  const failure = shown.failure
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

/** What TS Sandbox does here, told honestly where no background sandbox could start. */
export const SANDBOX_UNAVAILABLE =
  "Background sandboxes are unavailable in this browser; bundled templates run in the browser page, and edited rules cannot run without one."

/**
 * What TS Sandbox does before the page knows a sandbox can start here: on the server, until hydration, and in a browser
 * with `Worker` until a sandbox has answered a run.
 */
export const SANDBOX_IF_SUPPORTED =
  "TS Sandbox runs rules in an isolated browser sandbox when supported; otherwise bundled templates run in the browser page."

/**
 * Whether a browser sandbox has answered the run on screen: a run it returned, or a failure it reported after it
 * started (a compile error, a confinement, a crash). Having `Worker` proves nothing on its own: a Content Security
 * Policy such as `worker-src 'none'` leaves the constructor in place and still blocks every worker from starting.
 */
export const browserSandboxConfirmed = (shown: Shown): boolean => {
  const failure = shown.failure
  if (failure !== null) return failure.vmKind === "browser-ts-worker" && !notExecuted(failure)
  return shown.run?.vmKind === "browser-ts-worker"
}

/** How TS Sandbox reads in this browser: not yet confirmed, unavailable, or an isolated sandbox that answered. */
type SandboxSupport = "unknown" | "unavailable" | "isolated"

const sandboxSupportOf = (shown: Shown, workerSupported: boolean | null): SandboxSupport =>
  browserSandboxUnavailable(shown, workerSupported)
    ? "unavailable"
    : workerSupported === true && browserSandboxConfirmed(shown)
      ? "isolated"
      : "unknown"

const tsHint: Record<SandboxSupport, string> = {
  unknown: SANDBOX_IF_SUPPORTED,
  unavailable: SANDBOX_UNAVAILABLE,
  isolated: "Run in an isolated sandbox in this browser",
}

/** Where the Runtime card says edits run, by the same rule (see `runtimeNote`). */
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

const engineItems = (
  support: SandboxSupport
): ReadonlyArray<{ readonly value: VmEngine; readonly label: string; readonly hint: string }> => [
  { value: "rust", label: "Rust Native", hint: "Run on the server's Rust VM through the API" },
  { value: "ts", label: "TS Sandbox", hint: tsHint[support] },
]

/** The TS Sandbox key's tooltip, from what the page knows of this browser's workers and what the run on screen shows. */
export const tsSandboxHint = (shown: Shown, workerSupported: boolean | null): string =>
  tsHint[sandboxSupportOf(shown, workerSupported)]

/**
 * The engine switch's note. Its TS Sandbox line is told from what the page knows: conditional until a browser
 * sandbox has answered a run; where no background sandbox can start (no `Worker`, a template that ran in the page, or
 * an edit refused), it never claims an isolated one.
 */
export const engineChoiceNote = (shown: Shown, workerSupported: boolean | null): string =>
  `Rust Native runs the rule in the server's isolated Rust VM process. ${
    tsNote[sandboxSupportOf(shown, workerSupported)]
  } Verify parity runs the same 50 cases on both and compares them.`

/** The engine switch and where the run on screen happened: only where there is a choice to make. */
const EngineCard = (h: H, engine: VmEngine, shown: Shown, workerSupported: boolean | null) =>
  h.section
    .class("engine-card")
    .attrs({ "aria-labelledby": "engine-vm-title" })
    .children(
      h.h3.class("engine-card-title").attr("id", "engine-vm-title").children("VM engine"),
      ToggleGroup(h, {
        key: "engine",
        props: { value: [engine], items: engineItems("unknown").map(({ value }) => ({ value })) },
        onEmit: ({ value }) => AppMessage.ToggledVmEngine({ value }),
        view: (toggleGroup) =>
          toggleGroup
            .root(h.div.class("switch", "switch-engine").attrs({ id: "engine-switch", "aria-label": "VM engine" }))
            .children(
              engineItems(sandboxSupportOf(shown, workerSupported)).map((item) =>
                toggleGroup
                  .item({
                    element: h.button.key(item.value).attrs({ "data-engine": item.value, title: item.hint }),
                    value: item.value,
                  })
                  .children(h.span.class("switch-led").attr("aria-hidden", "true"), item.label)
              )
            ),
      }),
      EngineIndicator(h, shown),
      h.p.class("engine-note").attr("id", "engine-note").children(engineChoiceNote(shown, workerSupported))
    )

/**
 * The Inspect Engine dialog, opened from the header: which runtime ran the matrix, its time and memory budgets, the
 * fork telemetry, the Rust ↔ TS parity check where there is a Rust VM to compare with, and the guest program's
 * handler code.
 */
export const EngineDialog = (
  h: H,
  options: {
    readonly open: boolean
    readonly engine: VmEngine
    readonly shown: Shown
    readonly sweepStats: AutotuneReport["stats"] | null
    readonly parity: ParityState
    /** The handler excerpt on show. */
    readonly excerpt: EngineExcerpt
    /** Whether this browser has `Worker`: `null` until the page has hydrated and looked. */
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
      Settled: () => undefined,
    },
    view: (dialog) =>
      h.span.class("dialog-host").children(
        dialog
          .trigger(h.button.class("key", "key-ghost", "key-inspect").attrs({ id: "open-engine", type: "button" }))
          .children("Inspect Engine"),
        dialog.portal(h.div.class("dialog-portal"))?.children(
          dialog.backdrop(h.div.class("dialog-backdrop")),
          dialog.viewport(h.div.class("dialog-viewport")).children(
            dialog.popup(h.div.class("dialog-popup")).children(
              h.div
                .class("dialog-head")
                .children(
                  dialog.title(h.h2.class("dialog-title")).children("Inspect Engine"),
                  dialog.close(h.button.class("key", "key-ghost").attr("id", "close-engine")).children("Close")
                ),
              h.div.class("dialog-body").children(
                dialog
                  .description(h.p.class("dialog-desc"))
                  .children(
                    "How the simulation runs: setup builds the 50 cases once, and ForkScript forks the program 50 times ",
                    "from that point so each case runs in its own isolated memory. Every figure below comes from the ",
                    "active run."
                  ),
                h.div
                  .class("engine-grid")
                  .children(
                    choosing
                      ? EngineCard(h, options.engine, shown, options.workerSupported)
                      : RuntimeCard(h, shown, status, options.workerSupported),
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
                  .class("engine-card")
                  .attrs({ "aria-labelledby": "engine-telemetry-title" })
                  .children(
                    h.h3
                      .class("engine-card-title")
                      .attr("id", "engine-telemetry-title")
                      .children("Fork telemetry · this run"),
                    Telemetry(h, run, options.sweepStats),
                    choosing && Parity(h, options.parity)
                  ),
                // One excerpt at a time, at full height: the forking handler first. Left and Right (Home and End)
                // move between the tabs, as WAI-ARIA tabs with automatic activation do.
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
                        h.h3
                          .class("engine-card-title")
                          .attr("id", "engine-code-title")
                          .children("The VM handler, from sim.guest.ts"),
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

// ---------------------------------------------------------------------------------------------------------------
// 50 Scenarios: the matrix, its legend, the parameter strip and the run's stat line
// ---------------------------------------------------------------------------------------------------------------

/** Why the matrix has no report, and how to get one back. */
export interface MatrixFault {
  readonly headline: string
  readonly detail: string
  /** The template the Restore template button puts back. */
  readonly variant: RuleVariant
}

/** What the matrix's fault card asks of the visitor after the sandbox stopped a run: one step, no recap. */
const RERUN = "Edit the rule or restore the template to re-run."

/**
 * The matrix's fault card for a run that produced no report. A sandbox stop is said once per surface: the header
 * names the limit, this card the stop and the way back, the case panel the details.
 */
export const matrixFaultOf = (failure: SimFailed, variant: RuleVariant): MatrixFault =>
  isWorkerCrash(failure)
    ? {
        headline: "The browser sandbox crashed",
        detail: `It took the run, then stopped without a report (${crashDetail(failure)}). Run again, or restore the template.`,
        variant,
      }
    : isReplyLost(failure)
      ? { headline: "The server's reply was lost", detail: failure.message, variant }
      : mayHaveExecuted(failure)
        ? { headline: "The Rust runner failed after it started", detail: failure.message, variant }
        : failure.reason === "timeout"
          ? { headline: `Run stopped at ${count(failure.timeoutMs)} ms`, detail: RERUN, variant }
          : failure.reason === "heap"
            ? { headline: "Run stopped at the memory limit", detail: RERUN, variant }
            : failure.reason === "output"
              ? { headline: "Run stopped at the output size limit", detail: RERUN, variant }
              : {
                  headline:
                    failure.reason === "compile"
                      ? "The rule doesn't compile"
                      : failure.reason === "engine"
                        ? "The engine couldn't run the rule"
                        : "The rule failed and returned no report",
                  detail: `${/[.!?]$/.test(failure.message) ? failure.message : `${failure.message}.`} Fix the rule or restore the template to run all 50 cases again.`,
                  variant,
                }

/**
 * The one-click recovery: the domain's current template, back in the editor and running. After a stop it is the
 * screen's one filled primary action.
 */
export const RestoreTemplateKey = (h: H, id: string, variant: RuleVariant) =>
  h.button
    .class("key", "key-restore", "key-recover")
    .attrs({ id, type: "button", title: `Put the ${variant} template back and run it` })
    .on("click", AppMessage.PickedPolicyRule({ variant }))
    .children("Restore template")

export const StressMatrix = (
  h: H,
  options: {
    readonly report: StressReport | null
    readonly selected: number
    readonly stale: boolean
    /** Why there is no report, when the last run produced none. */
    readonly fault: MatrixFault | null
  }
) => {
  const report = options.report
  const fault = options.fault
  if (report === null) {
    return h.div
      .class("matrix", "matrix-empty")
      .attrs({ id: "matrix", "data-fault": String(fault !== null) })
      .children(
        Array.from({ length: 50 }, (_, i) =>
          h.div
            .class("cell", "cell-idle")
            .key(`idle${i}`)
            .children(
              h.span.class("cell-id").children(`S${String(i + 1).padStart(2, "0")}`),
              h.span.class("cell-value").children("··")
            )
        ),
        fault !== null &&
          h.div
            .class("matrix-overlay")
            .attrs({ id: "matrix-fault", role: "note" })
            .children(
              h.strong.class("matrix-overlay-title").children(fault.headline),
              h.span.class("matrix-overlay-detail").children(fault.detail),
              RestoreTemplateKey(h, "matrix-restore", fault.variant)
            )
      )
  }
  return h.div
    .class("matrix")
    .attrs({
      id: "matrix",
      role: "group",
      "aria-label": `50 cases, ${report.violations} violations`,
      "data-stale": String(options.stale),
    })
    .children(
      report.scenarios.map((scenario) => {
        const check = readoutCheck(scenario)
        const tone = toneOf(scenario)
        const selected = scenario.index === options.selected
        return h.button
          .class("cell", `cell-${tone}`, selected && "is-selected")
          .key(scenario.id)
          .attrs({
            type: "button",
            "data-cell": scenario.id,
            "data-tone": tone,
            "aria-pressed": selected ? "true" : "false",
            "aria-label": `${scenario.id} ${scenario.label}: ${tone === "fail" ? "violation" : tone === "near" ? "pass, near limit" : "pass"}`,
            title: `${scenario.id} · ${scenario.label}`,
          })
          .on("click", AppMessage.ClickedScenarioCell({ index: scenario.index }))
          .children(
            h.span.class("cell-id").children(scenario.id),
            h.span
              .class("cell-value")
              .children(scenario.error !== null ? "THROW" : check === undefined ? "n/a" : cellValue(check))
          )
      })
    )
}

/** What a matrix cell reads out, in one line: the domain's first check, or the rule a failing case broke. */
export const cellCaption = (meta: DomainMeta): string => `Cells show ${meta.cellNoun}, or failing rule`

/** The legend for the report on screen; while the first report is on its way, a line that says so. */
export const MatrixLegend = (h: H, report: StressReport | null, meta: DomainMeta) => {
  if (report === null) {
    return h.div.class("legend", "legend-empty").attr("id", "legend").children("Running the 50 cases…")
  }
  const fails = report.violations
  const near = report.scenarios.filter((s) => s.pass && s.near).length
  const pass = report.scenarios.length - fails - near
  return h.div
    .class("legend")
    .attr("id", "legend")
    .children(
      h.span.class("legend-item", "tone-pass").children(h.i.attr("aria-hidden", "true"), `${pass} pass`),
      h.span.class("legend-item", "tone-near").children(h.i.attr("aria-hidden", "true"), `${near} near limit`),
      h.span
        .class("legend-item", "tone-fail")
        .children(h.i.attr("aria-hidden", "true"), `${fails} ${fails === 1 ? "violation" : "violations"}`),
      h.span
        .class("legend-metric")
        .attr("id", "legend-metric")
        .children(`${meta.metricLabel}: `, h.strong.children(meta.formatMetric(report.objective)))
    )
}

const paramText = (meta: DomainMeta, value: number) => `${value}${meta.paramUnit}`

/**
 * The tunable parameter's seven values as one row of pills: the active one lit amber, and, once a sweep has run,
 * each marked with how it fared. With no report on screen (the sandbox stopped the run, or the rule doesn't compile)
 * the strip dims and its pills rest: another value would only re-run the same broken rule.
 */
export const ParamStrip = (
  h: H,
  meta: DomainMeta,
  current: number,
  sweep: AutotuneReport | null,
  stopped: boolean,
  explainActive: boolean = false
) =>
  h.div
    .class("param-strip", stopped && "is-stopped")
    .attrs({
      id: "param-strip",
      role: "group",
      "aria-labelledby": "param-strip-label",
      "data-stopped": String(stopped),
      // A unit longer than a sign (` rps`, `%/h`): on a phone the name then takes its own row, so the values fit whole.
      "data-long-unit": String(meta.paramUnit.length > 1),
    })
    .children(
      h.span
        .class("param-strip-head")
        .children(
          h.span.class("param-strip-label").attr("id", "param-strip-label").children(meta.paramLabel),
          ExplainTrigger(h, { topic: "params", active: explainActive, label: meta.paramLabel, compact: true })
        ),
      h.div.class("param-pills").children(
        meta.candidates.map((value) => {
          const result = sweep?.candidates.find((candidate) => candidate.value === value)
          const tone =
            result === undefined ? "idle" : value === sweep?.optimal ? "optimal" : result.pass ? "pass" : "fail"
          return h.button
            .class("pill", `pill-${tone}`, value === current && "is-current")
            .key(`p${value}`)
            .attrs({
              type: "button",
              "data-candidate": String(value),
              "aria-pressed": value === current ? "true" : "false",
              title:
                value === current
                  ? `${meta.paramLabel} ${paramText(meta, value)} (active)`
                  : `Run all 50 cases with ${meta.paramLabel.toLowerCase()} ${paramText(meta, value)}`,
            })
            .disabled(stopped)
            .on("click", AppMessage.ClickedCandidate({ value }))
            .children(paramText(meta, value))
        })
      )
    )

/**
 * The run's one human stat line, `1 setup · 50 isolated forks · 12 ms`, counted from the run that produced the matrix:
 * never claimed for a run still on its way, or one that returned no report.
 */
export const RunStats = (h: H, shown: Shown) => {
  const run = shown.run
  const stats = run?.report.mode === "stress" ? run.report.stats : null
  return h.p
    .class("run-stats")
    .attrs({ id: "run-stats" })
    .children(
      shown.waiting
        ? "Simulating…"
        : shown.failure !== null
          ? "No report returned."
          : stats === null || run === null
            ? ""
            : `${count(stats.setupRuns)} setup · ${count(stats.worldsForked)} isolated forks · ${ms(run.elapsedMs)} ms`
    )
}

/**
 * Phones only, under the legend: the fork story in one line, counted from the report on screen, where wider screens
 * show How it works and the run's stat line, in the same words (`1 setup · 50 isolated forks · 48 ms`).
 */
export const ForkNote = (h: H, report: StressReport, elapsedMs: number | null) =>
  h.p.class("fork-note").attr("id", "fork-note").children(forkNoteText(report, elapsedMs))

/** The fork note's line: `1 setup · 50 isolated forks · 48 ms`, worded and timed as the desktop stat line is. */
export const forkNoteText = (report: StressReport, elapsedMs: number | null): string =>
  `${count(report.stats.setupRuns)} setup · ${count(report.stats.worldsForked)} isolated forks${
    elapsedMs === null ? "" : ` · ${ms(elapsedMs)} ms`
  }`

/**
 * Under the legend when every case passes on the Buggy template: the gate opened only because the parameter was
 * tuned down, and the Fixed rule is what keeps a higher value safe. "Switch to Fixed" is the switch itself.
 */
export const PassingOnBuggyNote = (h: H, meta: DomainMeta, current: number) =>
  h.p
    .class("legend-note")
    .attr("id", "buggy-pass-note")
    .children(
      `Passing via the ${paramText(meta, current)} ${meta.paramLabel.toLowerCase()} on the Buggy rule. `,
      h.button
        .class("inline-link")
        .attrs({ id: "switch-to-fixed", type: "button", title: "Load the fixed rule and run it" })
        .on("click", AppMessage.PickedPolicyRule({ variant: "fixed" }))
        .children("Switch to Fixed"),
      ` ${meta.fixedGain}`
    )

/** What the visitor is looking at, in three short steps. */
export const HowItWorks = (h: H, meta: DomainMeta) =>
  h.ol
    .class("how")
    .attrs({ "aria-label": "How the lab runs your rule" })
    .children(
      h.li.children(h.strong.children("Setup runs once."), ` It builds ${meta.caseNoun}.`),
      h.li.children(
        h.strong.children("ForkScript forks 50 times."),
        " Each fork gets its own copy of memory, so nothing leaks between cases."
      ),
      h.li.children(
        h.strong.children("Every fork runs your rule."),
        " A case that breaks a rule turns red and closes the merge gate."
      )
    )

/**
 * The case `step` cases away from `current`: through the failing cases while any case fails, else through all of
 * them, wrapping at either end. From a case outside that list (a passing case picked while others fail), the next is
 * the first one after it, and the previous the last one before it.
 */
export const steppedCase = (report: StressReport, current: number, step: 1 | -1): number => {
  const failing = report.scenarios.filter((scenario) => !scenario.pass).map((scenario) => scenario.index)
  const list = (failing.length > 0 ? failing : report.scenarios.map((scenario) => scenario.index)).toSorted(
    (a, b) => a - b
  )
  if (list.length === 0) return current
  const at = list.indexOf(current)
  if (at >= 0) return list[(at + step + list.length) % list.length] ?? current
  const after = list.find((index) => index > current)
  const before = list.findLast((index) => index < current)
  return step === 1 ? (after ?? list[0] ?? current) : (before ?? list.at(-1) ?? current)
}

/**
 * The selected cell in one row under the matrix, shown on phones only: there the Selected Case panel is a screen
 * further down, so a tapped cell reads out here at once, with a link down to it. Its ‹ and › keys step through the
 * failing cases (every case, once all pass), thumb-sized, so a phone never has to hit a 31 px tile.
 */
export const SelectedCellBar = (h: H, report: StressReport, scenario: ScenarioResult) => {
  const tone = toneOf(scenario)
  const check = readoutCheck(scenario)
  const value = scenario.error !== null ? "THROW" : check === undefined ? "n/a" : checkValue(check)
  const noun = report.violations > 0 ? "failing case" : "case"
  const stepKey = (step: 1 | -1) =>
    h.button
      .class("cell-readout-step")
      .key(step === 1 ? "next" : "prev")
      .attrs({
        id: step === 1 ? "cell-next" : "cell-prev",
        type: "button",
        "aria-label": `${step === 1 ? "Next" : "Previous"} ${noun}`,
        title: `${step === 1 ? "Next" : "Previous"} ${noun}`,
      })
      .on("click", AppMessage.ClickedScenarioCell({ index: steppedCase(report, scenario.index, step) }))
      .children(step === 1 ? "›" : "‹")
  return h.div
    .class("cell-readout")
    .attrs({ id: "cell-readout", "data-tone": tone })
    .children(
      h.span
        .class("cell-readout-text")
        .attrs({ role: "status", "aria-live": "polite" })
        .children(
          h.strong.class("cell-readout-id").children(scenario.id),
          ` · ${value} · `,
          h.span.class("cell-readout-verdict").children(verdictText(scenario))
        ),
      h.span
        .class("cell-readout-steps")
        .attrs({ role: "group", "aria-label": `Step through ${noun}s` })
        .children(stepKey(-1), stepKey(1)),
      h.a.class("cell-readout-link").attrs({ href: "#bay-probe" }).children("Inspect ↓")
    )
}

// ---------------------------------------------------------------------------------------------------------------
// Auto-Tune
// ---------------------------------------------------------------------------------------------------------------

/** A candidate's objective, its unit word (`savings`) in a span narrow screens drop. */
const ObjectiveText = (h: H, text: string) => {
  const space = text.indexOf(" ")
  return space < 0 ? text : [text.slice(0, space), h.span.class("candidate-unit").children(text.slice(space))]
}

const ROW = 34
const DIAGRAM_W = 112
const ROOT_W = 58

export const AutoTunePanel = (
  h: H,
  options: {
    readonly meta: DomainMeta
    readonly current: number
    readonly report: AutotuneReport | null
    readonly waiting: boolean
    /** The sweep's failure: it returned no report, and none is coming. */
    readonly failure: SimFailed | null
    readonly elapsedMs: number | null
  }
) => {
  const { meta, report } = options
  const candidates = meta.candidates
  const height = candidates.length * ROW
  const rootY = height / 2
  const resultOf = (value: number) => report?.candidates.find((candidate) => candidate.value === value)
  const optimal = report?.optimal ?? null
  const first = candidates[0] ?? 0
  const last = candidates[candidates.length - 1] ?? 0
  // A failed sweep reads as failed before anything reads as running: it returned no report, and none is coming.
  const failure = options.failure
  const failed = failure !== null
  const status =
    failure !== null
      ? failure.reason === "compile"
        ? "Rule doesn't compile"
        : "Sweep stopped"
      : options.waiting || report === null
        ? `Running ${candidates.length} × 50 cases…`
        : optimal === null
          ? "No value passes all 50"
          : `Optimal: ${paramText(meta, optimal)}`
  const setupText = failed ? "stopped" : report === null ? "running" : `${count(report.stats.setupRuns)} run`
  const applied = optimal !== null && optimal === options.current
  const toneOfCandidate = (value: number) => {
    const result = resultOf(value)
    return result === undefined ? "idle" : value === optimal ? "optimal" : result.pass ? "pass" : "fail"
  }
  return h.section
    .class("sweep")
    .attrs({
      id: "sweep",
      "aria-labelledby": "sweep-title",
      "data-state": failed ? "failed" : options.waiting || report === null ? "running" : "done",
    })
    .children(
      h.header.class("sweep-head").children(
        h.h3
          .class("sweep-title")
          .attr("id", "sweep-title")
          .children(`${meta.paramLabel} sweep (${paramText(meta, first)} to ${paramText(meta, last)})`),
        h.span
          .class("sweep-status", optimal !== null && !options.waiting && "is-optimal")
          .attrs({
            id: "sweep-status",
            role: "status",
            "aria-live": "polite",
          })
          .children(status)
      ),
      h.p
        .class("sweep-lede")
        .children(
          `Setup runs once, then forks into ${candidates.length} ${meta.paramLabel.toLowerCase()} values, and each `,
          "value forks across all 50 cases. The highest-scoring setting that passes every case is marked optimal."
        ),
      failure !== null &&
        h.p.class("sweep-failure").attrs({ id: "sweep-failure", role: "alert" }).children(failure.message),
      // The branches stretch with the rows (the column's height is shared with its neighbours), so the diagram scales
      // vertically only, its strokes unscaled; the Setup node is HTML, so its text never stretches with it.
      h.div.class("sweep-body").children(
        h.svg
          .class("sweep-diagram")
          .attrs({
            viewBox: `0 0 ${DIAGRAM_W} ${height}`,
            width: String(DIAGRAM_W),
            height: String(height),
            preserveAspectRatio: "none",
            role: "img",
            "aria-label": `Setup runs once, then the program forks into ${candidates.length} values`,
          })
          .children(
            candidates.map((value, i) => {
              const y = i * ROW + ROW / 2
              return h.path
                .class("branch", `branch-${toneOfCandidate(value)}`)
                .key(`b${i}`)
                .attrs({
                  d: `M${ROOT_W} ${rootY} C ${ROOT_W + 26} ${rootY}, ${ROOT_W + 30} ${y}, ${DIAGRAM_W} ${y}`,
                })
            })
          ),
        h.div
          .class("init-node")
          .attr("aria-hidden", "true")
          .children(
            h.span.class("init-text").children("Setup"),
            h.span.class("init-sub").attr("data-readout", "init-setup").children(setupText)
          ),
        h.ol
          .class("candidates")
          .attrs({ "aria-label": `${meta.paramLabel} values` })
          .children(
            candidates.map((value) => {
              const result = resultOf(value)
              const tone = toneOfCandidate(value)
              return h.li.key(`c${value}`).children(
                h.button
                  .class("candidate", `candidate-${tone}`, value === options.current && "is-current")
                  .attrs({
                    type: "button",
                    "data-candidate": String(value),
                    "aria-pressed": value === options.current ? "true" : "false",
                    title:
                      value === options.current
                        ? `${meta.paramLabel} ${paramText(meta, value)} (active)`
                        : `Run all 50 cases with ${meta.paramLabel.toLowerCase()} ${paramText(meta, value)}`,
                  })
                  .on("click", AppMessage.ClickedCandidate({ value }))
                  .children(
                    h.span.class("candidate-value").children(paramText(meta, value)),
                    h.span
                      .class("candidate-viol")
                      .children(
                        result === undefined
                          ? failed
                            ? "unavailable"
                            : "running"
                          : result.pass
                            ? "50/50 pass"
                            : `${result.violations} ${result.violations === 1 ? "violation" : "violations"}`
                      ),
                    // The badge sits by the verdict, so every objective ends on the row's one right-hand rail.
                    // The value in force wears a quieter amber `Current` in the same column, unless it is the optimum.
                    tone === "optimal"
                      ? h.span.class("candidate-badge").children("Optimal")
                      : value === options.current &&
                          h.span.class("candidate-badge", "candidate-badge-current").children("Current"),
                    h.span
                      .class("candidate-obj")
                      .children(result === undefined ? "" : ObjectiveText(h, meta.formatCandidate(result.objective)))
                  )
              )
            })
          )
      ),
      h.div.class("sweep-foot").children(
        h.button
          .class("key", "key-apply", applied && "is-applied")
          .attrs({ id: "apply-optimal", type: "button" })
          .disabled(optimal === null || applied || options.waiting)
          .on("click", AppMessage.ClickedApplyOptimal())
          .children(
            optimal === null
              ? "Apply optimal"
              : applied
                ? `Optimal applied (${paramText(meta, optimal)})`
                : `Apply optimal (${paramText(meta, optimal)})`
          ),
        // Counted from the report that came back, and only then: a failed sweep and a pending one claim no runs.
        h.span
          .class("sweep-stats")
          .attrs({ id: "sweep-stats" })
          .children(
            failed
              ? "No report returned"
              : options.waiting || report === null
                ? "Running sweep…"
                : `${count(report.stats.setupRuns)} setup · ${count(report.candidates.length)} values × 50 cases${
                    options.elapsedMs === null ? "" : ` · ${ms(options.elapsedMs)} ms`
                  }`
          )
      ),
      !failed && !options.waiting && report !== null && TradeoffCard(h, meta, options.current, report)
    )
}

/** One side of the tradeoff: a parameter value, its verdict over the 50 cases, and its objective. */
const TradeoffSide = (h: H, meta: DomainMeta, role: string, key: string, candidate: Candidate) =>
  h.div
    .class("tradeoff-side", candidate.pass ? "is-pass" : "is-fail")
    .attrs({ "data-side": key })
    .children(
      h.span.class("tradeoff-role").children(`${role} (${paramText(meta, candidate.value)})`),
      h.strong
        .class("tradeoff-verdict")
        .children(
          candidate.pass
            ? "50/50 pass"
            : `${candidate.violations} ${candidate.violations === 1 ? "violation" : "violations"}`
        ),
      h.span.class("tradeoff-objective").children(meta.formatCandidate(candidate.objective))
    )

/** An objective difference in the candidate's own words, unsigned: `$1,010 savings`, `3.2% P&L`, `778 pts`. */
const objectiveDelta = (meta: DomainMeta, delta: number): string =>
  meta.formatCandidate(Math.abs(delta)).replace(/^\+/, "")

/**
 * What the sweep's answer costs: the value in force (or the default, once the optimum is applied) next to the
 * optimum, with what moving between them gains or gives up. When no value passes, the value with the fewest
 * violations stands in, and the note says tuning can't fix this rule.
 */
const TradeoffCard = (h: H, meta: DomainMeta, current: number, report: AutotuneReport) => {
  const of = (value: number | null) => (value === null ? undefined : report.candidates.find((c) => c.value === value))
  const optimal = of(report.optimal)
  const fewest = report.candidates.reduce<Candidate | undefined>(
    (best, c) => (best === undefined || c.violations < best.violations ? c : best),
    undefined
  )
  const now = of(current)
  // With no value passing, the fewest-violations value is worth showing only when it beats the one in force.
  const target =
    optimal ?? (fewest !== undefined && now !== undefined && fewest.violations < now.violations ? fewest : undefined)
  const reference =
    optimal === undefined
      ? now
      : of(current !== optimal.value ? current : meta.defaultParam !== optimal.value ? meta.defaultParam : null)
  const note = (): string => {
    if (optimal === undefined) {
      const best = fewest === undefined ? "" : ` (the fewest violations any value gets is ${fewest.violations})`
      return `No ${meta.paramLabel.toLowerCase()} passes all 50 cases${best}, so tuning can't fix this rule. Load the Fixed rule, or edit it.`
    }
    if (target === undefined) return ""
    const value = paramText(meta, target.value)
    if (reference === undefined) return `${value} is the default and already the best value that passes every case.`
    const delta = optimal.objective - reference.objective
    const moved =
      delta === 0
        ? ""
        : delta < 0
          ? ` and gives up ${objectiveDelta(meta, delta)}`
          : ` and gains ${objectiveDelta(meta, delta)}`
    return reference.pass
      ? `${value} also passes every case${moved}.`
      : `${value} clears all ${reference.violations} ${reference.violations === 1 ? "violation" : "violations"}${moved}.`
  }
  return h.section
    .class("tradeoff")
    .attrs({ id: "tradeoff", "aria-labelledby": "tradeoff-title" })
    .children(
      h.h4.class("tradeoff-title").attr("id", "tradeoff-title").children("Tradeoff"),
      h.div
        .class("tradeoff-sides", (reference === undefined || target === undefined) && "is-single")
        .children(
          reference !== undefined &&
            TradeoffSide(h, meta, current === reference.value ? "Current" : "Default", "reference", reference),
          reference !== undefined &&
            target !== undefined &&
            h.span.class("tradeoff-arrow").attr("aria-hidden", "true").children("→"),
          target !== undefined &&
            TradeoffSide(h, meta, optimal === undefined ? "Fewest violations" : "Optimal", "target", target)
        ),
      h.p.class("tradeoff-note").attr("id", "tradeoff-note").children(note())
    )
}

// ---------------------------------------------------------------------------------------------------------------
// Selected Case
// ---------------------------------------------------------------------------------------------------------------

const verdictText = (scenario: ScenarioResult): string => {
  const tone = toneOf(scenario)
  return tone === "fail" ? "FAIL" : tone === "near" ? "NEAR LIMIT" : "PASS"
}

/** The selected case's verdict, in the Selected Case header: the case's heading below gets the panel's full width. */
export const VerdictPill = (h: H, scenario: ScenarioResult) =>
  h.span
    .class("verdict", `verdict-${toneOf(scenario)}`)
    .attr("id", "probe-verdict")
    .children(verdictText(scenario))

/**
 * A payload value as text: the readouts' minus sign on negative amounts (`−2.40%`, `−$1.00`) and thousands
 * separators on dollars (`$42,000/mo`).
 */
const valueText = (value: string | number | boolean) =>
  typeof value === "boolean"
    ? value
      ? "yes"
      : "no"
    : groupDollars((typeof value === "number" ? String(value) : value).replace(/(^|[\s(])-(?=[\d$.])/g, `$1${MINUS}`))

/** Each key and value share a row of their own, so a long key never squeezes another row's value. */
const KeyValues = (
  h: H,
  id: string,
  title: string,
  rows: ReadonlyArray<{ readonly key: string; readonly value: string | number | boolean }>
) =>
  h.div
    .class("kv")
    .attr("id", id)
    .children(
      h.h4.class("probe-label").children(title),
      h.dl.class("kv-list").children(
        rows.map((row, index) =>
          h.div
            .class("kv-row")
            .key(`r${index}`)
            .children(h.dt.children(row.key), h.dd.children(valueText(row.value)))
        )
      )
    )

/** Why a run produced no report, as the case panel reads it out. */
export const confinementReason = (failure: SimFailed): string =>
  failure.reason === "timeout"
    ? "Time limit"
    : failure.reason === "heap"
      ? "Memory limit"
      : failure.reason === "output"
        ? "Output size limit"
        : failure.reason === "compile"
          ? `Compile error${failure.line === null ? "" : ` · line ${failure.line}`}`
          : isWorkerCrash(failure)
            ? "Sandbox crashed"
            : isReplyLost(failure)
              ? "Server reply unreadable"
              : mayHaveExecuted(failure)
                ? "Runner failed after start"
                : failure.reason === "engine"
                  ? "Engine unavailable"
                  : `Runtime error${failure.line === null ? "" : ` · line ${failure.line}`}`

/**
 * The Sandbox row: where the policy ran, as a fact about the path, not a measurement. A Rust run is a child process,
 * a worker run is a sandbox off the page's thread, and the TypeScript VM in the page or the server is held by its
 * budget.
 */
export const sandboxReadout = (failure: SimFailed): string =>
  notExecuted(failure)
    ? "Not executed"
    : isReplyLost(failure)
      ? "Server (unconfirmed)"
      : failure.vmKind === "rust-native"
        ? "Isolated process"
        : failure.vmKind === "browser-ts-worker"
          ? "Browser sandbox"
          : failure.vmKind === "browser-ts-inline"
            ? "Browser page"
            : "Server sandbox"

/**
 * The State impact row. A stopped run's forks are thrown away whole, so nothing it did is kept. A run that never
 * started says so, and an engine that crashed mid-run doesn't claim the VM aborted it.
 */
export const stateImpactReadout = (failure: SimFailed): string =>
  notExecuted(failure)
    ? "Execution did not start"
    : isWorkerCrash(failure)
      ? UNKNOWN_SANDBOX_CRASHED
      : isReplyLost(failure)
        ? UNKNOWN_REPLY_LOST
        : mayHaveExecuted(failure)
          ? UNKNOWN_RUNNER_FAILED
          : failure.reason === "engine"
            ? "Unavailable"
            : "None (run aborted)"

/** The Elapsed row: the run's time against its budget, or that a crashed sandbox or a failed runner returned none. */
export const elapsedReadout = (failure: SimFailed): string =>
  startedWithoutReport(failure) ? NO_REPORT_RETURNED : `${ms(failure.elapsedMs)} ms / ${count(failure.timeoutMs)} ms`

/** The stop's badge, in the gate's plain words: `TIMED OUT` at the time limit, `STOPPED` at memory or output. */
export const stopBadge = (failure: SimFailed): string =>
  failure.reason === "timeout" ? "TIMED OUT" : isConfinement(failure) ? "STOPPED" : "FAULT"

/** What happened to a run that returned no report, in the reader's words, ending on that fact. */
export const confinementNote = (failure: SimFailed): string => {
  switch (failure.reason) {
    case "timeout":
      return `The run exceeded its ${count(failure.timeoutMs)} ms budget. No report was returned.`
    case "heap":
      return "The rule used more memory than the sandbox allows. No report was returned."
    case "output":
      return "The rule's output grew past the sandbox's size limit. No report was returned."
    case "compile":
      return "The rule doesn't compile, so it never ran. No report was returned."
    case "engine":
      return isWorkerCrash(failure)
        ? "The browser sandbox took the run, then crashed before it finished. No report was returned."
        : isReplyLost(failure)
          ? "The server's reply never arrived readable, so the rule may have run there. No report was returned."
          : mayHaveExecuted(failure)
            ? "The Rust runner took the run, then failed before it finished. No report was returned."
            : "The engine couldn't run the rule. No report was returned."
    case "runtime":
      return "The rule threw before the run could finish. No report was returned."
  }
}

/**
 * The case panel when the last run produced no report: the details of the stop (why, how long against the budget,
 * where it ran, what it left behind) and the way back that isn't already on screen. The matrix's fault card carries
 * Restore template whenever it shows, so this panel offers it only when the card is out of view (the Auto-Tune tab).
 */
export const ConfinementReadout = (h: H, failure: SimFailed, variant: RuleVariant, restoreInMatrix: boolean) => {
  const confined = isConfinement(failure)
  // A run that never started has no time on its clock and no sandbox to report; one whose sandbox crashed has a
  // sandbox, but no time it can vouch for.
  const ran = !notExecuted(failure)
  const timed = ran && !startedWithoutReport(failure)
  const fraction = Math.max(0, Math.min(1, failure.elapsedMs / Math.max(1, failure.timeoutMs)))
  const restore = !restoreInMatrix
  const loadFixed = variant !== "fixed"
  return h.div
    .class("probe", "probe-confined")
    .attrs({ id: "probe", "data-confined": String(confined), "data-reason": failure.reason })
    .children(
      h.div
        .class("confine-head")
        .children(
          h.span.class("confine-led").attr("aria-hidden", "true"),
          h.strong.class("confine-title").children(confined ? "Sandbox stop details" : "Why no report came back"),
          h.span.class("verdict", "verdict-fail").attr("id", "probe-verdict").children(stopBadge(failure))
        ),
      h.p.class("confine-note").attr("id", "confine-note").children(confinementNote(failure)),
      h.dl
        .class("confine-grid")
        .attr("id", "confinement")
        .children(
          h.div
            .class("confine-row")
            .children(
              h.dt.children("Reason"),
              h.dd.class("is-fault").attr("data-readout", "reason").children(confinementReason(failure))
            ),
          ran &&
            h.div.class("confine-row").children(
              h.dt.children("Elapsed"),
              h.dd
                .class(failure.reason === "timeout" && "is-fault")
                .attr("data-readout", "elapsed")
                .children(elapsedReadout(failure))
            ),
          h.div
            .class("confine-row")
            .children(h.dt.children("Sandbox"), h.dd.attr("data-readout", "sandbox").children(sandboxReadout(failure))),
          h.div
            .class("confine-row")
            .children(
              h.dt.children("State impact"),
              h.dd.attr("data-readout", "state").children(stateImpactReadout(failure))
            )
        ),
      timed &&
        h.div
          .class("confine-budget")
          .attrs({ role: "img", "aria-label": `${ms(failure.elapsedMs)} of ${failure.timeoutMs} ms budget used` })
          .children(h.span.class("confine-budget-fill").style({ width: `${Math.round(fraction * 100)}%` })),
      failure.line !== null && h.p.class("confine-line").children(`Line ${failure.line}: ${failure.message}`),
      (restore || loadFixed) &&
        h.div.class("confine-actions", !(restore && loadFixed) && "is-single").children(
          restore && RestoreTemplateKey(h, "probe-restore", variant),
          loadFixed &&
            h.button
              .class("key", "key-ghost")
              .attrs({ id: "probe-load-fixed", type: "button", title: "Load the fixed rule and run it" })
              .on("click", AppMessage.PickedPolicyRule({ variant: "fixed" }))
              .children("Load fixed rule")
        )
    )
}

/**
 * What a sandbox stop left untouched, each a fact of how the run was confined, with a plain line under it. Only a run
 * off the page's thread (`ranOffPage`) claims the page stayed responsive; an in-page or server TypeScript VM run says
 * just that the sandbox stopped at its limit.
 */
export const protectedFacts = (
  edited: boolean,
  vmKind: VmKind,
  reason: SimFailed["reason"] = "timeout"
): ReadonlyArray<{ readonly fact: string; readonly detail: string }> => [
  ranOffPage(vmKind)
    ? {
        fact: "UI stayed responsive while the sandbox hit its limit",
        detail: "Only the sandboxed run stopped; the page kept running.",
      }
    : {
        fact: `The sandbox stopped at its ${reason === "heap" ? "memory" : reason === "output" ? "output size" : "time"} limit`,
        detail: "The run hit its budget and stopped automatically.",
      },
  {
    fact: "The original cases stayed unchanged",
    detail: "The run's forks were discarded whole, and nothing was merged.",
  },
  {
    fact: `${edited ? "Your edit" : "Your rule"} stayed intact so you can fix or restore`,
    detail: "It is still in the editor, exactly as you left it.",
  },
]

/**
 * Under a sandbox stop's details: what the stop protected. Only for a real confinement (time, memory or output),
 * where the VM stopped the run in its sandbox and threw its forks away whole.
 */
export const ProtectedSummary = (h: H, edited: boolean, failure: SimFailed) =>
  h.section
    .class("protected")
    .attrs({ id: "protected", "aria-labelledby": "protected-title" })
    .children(
      h.h4.class("probe-label").attr("id", "protected-title").children("What stayed protected"),
      h.ul.class("protected-list").children(
        protectedFacts(edited, failure.vmKind, failure.reason).map(({ detail, fact }) =>
          h.li
            .class("protected-item")
            .key(fact)
            .children(
              h.span.class("protected-check").attr("aria-hidden", "true").children("✓"),
              h.span
                .class("protected-body")
                .children(
                  h.span.class("protected-text").children(fact),
                  h.span.class("protected-detail").children(detail)
                )
            )
        )
      )
    )

export const ScenarioProbe = (
  h: H,
  options: {
    readonly scenario: ScenarioResult | null
    readonly run: SimRun | null
    /** The last run's failure: the panel reads out its confinement instead of a case. */
    readonly failure: SimFailed | null
    readonly variant: RuleVariant
    /** Whether the matrix's fault card, with its own Restore template key, is on screen. */
    readonly restoreInMatrix: boolean
    /** Whether the rule that ran is the visitor's edit rather than a template. */
    readonly edited: boolean
  }
) => {
  const { scenario, run } = options
  if (options.failure !== null) {
    return [
      ConfinementReadout(h, options.failure, options.variant, options.restoreInMatrix),
      isConfinement(options.failure) && ProtectedSummary(h, options.edited, options.failure),
    ]
  }
  if (scenario === null || run === null || run.report.mode !== "stress") {
    return h.div
      .class("probe", "probe-empty")
      .attr("id", "probe")
      .children(
        h.p
          .class("probe-note")
          .children("No result to inspect yet. Run 50 Cases, or pick the Fixed rule, to bring the matrix back.")
      )
  }
  const tone = toneOf(scenario)
  return h.div
    .class("probe")
    .attrs({ id: "probe", "data-cell": scenario.id, "data-tone": tone })
    .children(
      h.div
        .class("probe-head")
        .children(
          h.p
            .class("probe-heading")
            .children(
              h.span.class("probe-id").children(scenario.id),
              h.span.class("probe-sep").attr("aria-hidden", "true").children(" · "),
              h.span.class("probe-title").children(scenario.label)
            )
        ),
      h.div
        .class("probe-grid")
        .children(
          KeyValues(h, "probe-input", "Input", scenario.input),
          KeyValues(h, "probe-output", "Output", scenario.output)
        ),
      h.div
        .class("margins")
        .attr("id", "probe-margins")
        .children(
          h.h4.class("probe-label").children("Rule checks"),
          scenario.error !== null && h.p.class("margin-error").children(`The rule threw: ${scenario.error}`),
          scenario.checks.map((check) =>
            h.div
              .class("margin-row", check.pass ? "is-pass" : "is-fail")
              .key(check.name)
              .children(
                h.span.class("margin-led").attr("aria-hidden", "true"),
                h.span
                  .class("margin-name")
                  .children(
                    `${checkName(check.name)} ${check.op === ">=" ? "≥" : "≤"} ${checkValue(check, check.limit)}`
                  ),
                h.span.class("margin-actual").children(checkValue(check)),
                h.span.class("margin-delta").children(marginWords(check))
              )
          )
        ),
      h.div.class("trace").children(
        h.h4.class("probe-label").children("Execution trace"),
        h.ol
          .class("trace-list")
          .attr("id", "probe-trace")
          .children(
            scenario.trace.map((line, i) =>
              h.li.key(`t${i}`).children(
                h.span
                  .class("trace-step")
                  .attr("aria-hidden", "true")
                  .children(String(i + 1).padStart(2, "0")),
                h.span.class("trace-text").attr("title", traceText(line)).children(traceText(line))
              )
            )
          )
      )
    )
}
