import type { Html } from "@effect/ui/html"

import type {
  BranchMode,
  InputJackId,
  JackId,
  OutputJackId,
  PatchRun,
  PatchWiring,
  ProgramId,
  SingleBias,
} from "#domain/patchbay"
import {
  branchModeDescription,
  branchModeLabel,
  branchModes,
  cableConnectedToInput,
  DefaultBudgetLimit,
  DefaultSamples,
  handlerExpression,
  isCompatibleConnection,
  MaxBudgetLimit,
  MaxSamples,
  MinBudgetLimit,
  MinSamples,
  programIds,
  programSpecs,
  resolvePatch,
} from "#domain/patchbay"
import type { HighlightedLine } from "#domain/syntax"
import { highlightTypeScript } from "#domain/syntax"

import type { AppMessageType } from "../app-message.ts"
import { AppMessage } from "../app-message.ts"
import { programSources } from "../guest/patchbay.guest.bundle.ts"
import { CableStage } from "./cable-stage.ts"
import { RotaryKnob } from "./rotary-knob.ts"

type H = Html.H<AppMessageType>

const ariaBool = (flag: boolean): "true" | "false" => (flag ? "true" : "false")

const Screws = (h: H) => [
  h.span.key("stl").class("screw", "s-tl").attr("aria-hidden", "true"),
  h.span.key("str").class("screw", "s-tr").attr("aria-hidden", "true"),
  h.span.key("sbl").class("screw", "s-bl").attr("aria-hidden", "true"),
  h.span.key("sbr").class("screw", "s-br").attr("aria-hidden", "true"),
]

const JackSocket = (
  h: H,
  options: {
    readonly id: JackId
    readonly label: string
    readonly ariaLabel: string
    readonly pluggedColor: "orange" | "cyan" | null
    readonly selected: boolean
    readonly targetable: boolean
  }
) =>
  h.div.class("jack-cell").children(
    h.span.class("jack-label").children(options.label),
    h.button
      .class(
        "jack-btn",
        options.pluggedColor !== null && `is-plugged-${options.pluggedColor}`,
        options.selected && "is-selected",
        options.targetable && "is-targetable"
      )
      .attrs({
        type: "button",
        id: `jack-${options.id}`,
        "data-jack": options.id,
        "aria-label": options.ariaLabel,
        "aria-pressed": ariaBool(options.selected),
      })
      .on("keydown", (event) =>
        event.key === "Enter" || event.key === " " ? AppMessage.ClickedJack({ jackId: options.id }) : undefined
      )
      .children(
        h.span.class("jack-nut").attr("aria-hidden", "true"),
        h.span.class("jack-ring").attr("aria-hidden", "true"),
        h.span.class("jack-bore").attr("aria-hidden", "true")
      )
  )

const lineGlowClass = (
  role: HighlightedLine["role"],
  isPatched: boolean,
  capActive: boolean,
  hasClips: boolean
): string | null => {
  if (role === "pick" && isPatched) {
    return "is-line-pick"
  }

  if (role === "post" && capActive) {
    return hasClips ? "is-line-clip" : "is-line-post"
  }

  if (role === "load" && isPatched) {
    return "is-line-load"
  }

  return null
}

const CodeModule = (
  h: H,
  options: {
    readonly programId: ProgramId
    readonly wiring: PatchWiring
    readonly run: PatchRun | null
    readonly audioEnabled: boolean
    readonly selectedOutput: OutputJackId | null
  }
) => {
  const resolved = resolvePatch(options.wiring)
  const isPatched = resolved.status === "patched"
  const capActive = resolved.status === "patched" && resolved.middleware === "budgetCap"
  const hasClips = capActive && options.run !== null && options.run.result.clippedCount > 0
  const lines = highlightTypeScript(programSources[options.programId])
  const setupRuns = options.run?.result.setupRuns ?? 1

  return h.section
    .class("rack-module", "mod-code")
    .attrs({ id: "mod-code", "aria-label": "Guest program module" })
    .children(
      ...Screws(h),
      h.div.class("mod-head", "mod-head-code").children(
        h.span.class("mod-title").children("PROGRAM"),
        h.div
          .class("prog-tabs")
          .attrs({ role: "tablist", "aria-label": "Guest programs" })
          .children(
            programIds.map((pid) => {
              const spec = programSpecs[pid]
              const active = pid === options.programId

              return h.button
                .key(pid)
                .class("prog-tab", active && "is-active")
                .attrs({
                  type: "button",
                  role: "tab",
                  id: `prog-${pid}`,
                  "data-program": pid,
                  "aria-selected": ariaBool(active),
                })
                .on("click", AppMessage.SelectedProgram({ programId: pid }))
                .children(h.span.class("prog-no").children(spec.code), h.span.children(spec.label))
            })
          )
      ),
      h.div.class("code-bezel").children(
        h.div.class("code-glass", isPatched && "is-live").children(
          h.div.class("code-status-row").children(
            h.span.class("code-effect-tag").children(`EFFECT · ${programSpecs[options.programId].effectName}`),
            h.span
              .class("code-setup-pip")
              .attrs({ "data-setup-runs": String(setupRuns) })
              .children(`setup ${setupRuns}×`)
          ),
          h.pre
            .class("code-pre")
            .attrs({ id: "code-view", tabindex: "0" })
            .children(
              h.code.class("code-lines").children(
                lines.map((line) => {
                  const glowClass = lineGlowClass(line.role, isPatched, capActive, hasClips)

                  return h.span
                    .key(`ln-${options.programId}-${line.lineNo}`)
                    .class("code-line", glowClass)
                    .attrs({ "data-line": String(line.lineNo), "data-role": line.role })
                    .children(
                      h.span
                        .class("code-num")
                        .attr("aria-hidden", "true")
                        .children(String(line.lineNo).padStart(2, "0")),
                      h.span
                        .class("code-body")
                        .children(
                          line.tokens.map((tok) => h.span.key(tok.id).class(`tok-${tok.kind}`).children(tok.text))
                        )
                    )
                })
              )
            )
        )
      ),
      h.div.class("code-foot").children(
        h.div.class("audio-switch-unit").children(
          h.span.class("switch-caption").children("AUDIO"),
          h.button
            .class("toggle-bat", options.audioEnabled && "is-on")
            .attrs({
              type: "button",
              id: "audio-toggle",
              role: "switch",
              "aria-checked": ariaBool(options.audioEnabled),
              "aria-label": options.audioEnabled ? "Audio feedback on" : "Audio feedback off",
            })
            .on("click", AppMessage.ToggledAudio())
            .children(
              h.span.class("toggle-nut").attr("aria-hidden", "true"),
              h.span.class("toggle-lever").attr("aria-hidden", "true")
            ),
          h.span.class("led-dot", options.audioEnabled ? "is-amber" : "is-off").attr("aria-hidden", "true"),
          h.span.class("switch-state").children(options.audioEnabled ? "ON" : "OFF")
        ),
        h.div.class("code-out-bay").children(
          h.button
            .class("micro-btn")
            .attrs({
              type: "button",
              id: "reset-patch",
              title: "Restore default CODE -> BUDGET CAP -> BRANCH ALL wiring",
            })
            .on("click", AppMessage.ResetDefaultPatch())
            .children("DEFAULT PATCH"),
          JackSocket(h, {
            id: "code-out",
            label: "EFFECT OUT",
            ariaLabel:
              options.wiring.orange === null
                ? "Code effect output jack, unplugged"
                : `Code effect output jack, patched to ${options.wiring.orange}`,
            pluggedColor: options.wiring.orange === null ? null : "orange",
            selected: options.selectedOutput === "code-out",
            targetable: false,
          })
        )
      )
    )
}

const ledSegments = [5, 4, 3, 2, 1, 0]

const ledTone = (seg: number): string => {
  if (seg >= 4) {
    return "is-crimson"
  }

  return seg >= 2 ? "is-amber" : "is-emerald"
}

const BudgetCapModule = (
  h: H,
  options: {
    readonly wiring: PatchWiring
    readonly budgetLimit: number
    readonly run: PatchRun | null
    readonly selectedOutput: OutputJackId | null
  }
) => {
  const resolved = resolvePatch(options.wiring)
  const capActive = resolved.status === "patched" && resolved.middleware === "budgetCap"
  const capPluggedIn = cableConnectedToInput(options.wiring, "cap-in") ?? null
  const capThruPlugged = options.wiring.cyan === null ? null : "cyan"
  const totalTraces = options.run?.result.traces.length ?? 0
  const clipped = capActive ? (options.run?.result.clippedCount ?? 0) : 0
  const clipRatio = totalTraces > 0 ? clipped / totalTraces : 0
  const litLeds = capActive ? Math.max(clipped > 0 ? 1 : 0, Math.round(clipRatio * ledSegments.length)) : 0

  return h.section
    .class("rack-module", "mod-cap", !capActive && "is-bypassed")
    .attrs({ id: "mod-cap", "aria-label": "Budget Cap middleware module" })
    .children(
      ...Screws(h),
      h.div
        .class("mod-head")
        .children(h.span.class("mod-title").children("BUDGET CAP"), h.span.class("mod-sub").children("MIDDLEWARE")),
      h.div.class("mod-body-col").children(
        h.div.class("cap-center").children(
          h.div
            .class("led-bar")
            .attrs({ "aria-label": `${clipped} branches clipped` })
            .children(
              ledSegments.map((seg) => h.span.key(`led-${seg}`).class("led-seg", seg < litLeds && ledTone(seg)))
            ),
          RotaryKnob(h, {
            key: "limit-knob",
            props: {
              id: "knob-limit",
              label: "LIMIT",
              tone: "crimson",
              value: options.budgetLimit,
              min: MinBudgetLimit,
              max: MaxBudgetLimit,
              step: 1,
              unit: "",
              dimmed: !capActive,
            },
            onEmit: {
              Changed: ({ value }) => AppMessage.ChangedBudgetLimit({ value }),
            },
          })
        ),
        h.div.class("cap-jack-pair").children(
          JackSocket(h, {
            id: "cap-in",
            label: "IN",
            ariaLabel: capPluggedIn === null ? "Budget Cap input jack, empty" : "Budget Cap input jack, connected",
            pluggedColor: capPluggedIn,
            selected: false,
            targetable: options.selectedOutput !== null && isCompatibleConnection(options.selectedOutput, "cap-in"),
          }),
          JackSocket(h, {
            id: "cap-thru",
            label: "THRU",
            ariaLabel:
              options.wiring.cyan === null
                ? "Budget Cap thru output jack, unplugged"
                : `Budget Cap thru output jack, patched to ${options.wiring.cyan}`,
            pluggedColor: capThruPlugged,
            selected: options.selectedOutput === "cap-thru",
            targetable: false,
          })
        )
      )
    )
}

const HandlerJack = (
  h: H,
  id: InputJackId,
  label: string,
  wiring: PatchWiring,
  selectedOutput: OutputJackId | null
) => {
  const plugged = cableConnectedToInput(wiring, id) ?? null

  return JackSocket(h, {
    id,
    label,
    ariaLabel: plugged === null ? `${label} handler input jack, empty` : `${label} handler input jack, connected`,
    pluggedColor: plugged,
    selected: false,
    targetable: selectedOutput !== null && isCompatibleConnection(selectedOutput, id),
  })
}

const BranchAllModule = (
  h: H,
  options: {
    readonly branchMode: BranchMode
    readonly wiring: PatchWiring
    readonly run: PatchRun | null
    readonly selectedOutput: OutputJackId | null
  }
) => {
  const resolved = resolvePatch(options.wiring)
  const active = resolved.status === "patched" && resolved.handler === "branchAll"
  const count = active && options.run !== null ? options.run.result.forks : null

  return h.section
    .class("rack-module", "mod-handler", "mod-branch", active && "is-active")
    .attrs({ id: "mod-branch", "aria-label": "Branch All handler module" })
    .children(
      ...Screws(h),
      h.div
        .class("mod-head")
        .children(h.span.class("mod-title").children("BRANCH"), h.span.class("mod-sub").children("ALL")),
      h.div.class("mod-body-col").children(
        h.span.class("led-dot", active ? "is-cyan" : "is-off").attr("aria-hidden", "true"),
        h.svg
          .class("mod-glyph")
          .attrs({ viewBox: "0 0 44 48", "aria-hidden": "true" })
          .children(
            h.path.attrs({
              d: "M22 4 V18 M22 18 C22 26 10 26 10 38 M22 18 C22 26 34 26 34 38 M22 18 V40",
              fill: "none",
              stroke: "currentColor",
              "stroke-width": "2.2",
              "stroke-linecap": "round",
            }),
            h.circle.attrs({ cx: "10", cy: "40", r: "2.6", fill: "currentColor" }),
            h.circle.attrs({ cx: "22", cy: "42", r: "2.6", fill: "currentColor" }),
            h.circle.attrs({ cx: "34", cy: "40", r: "2.6", fill: "currentColor" })
          ),
        h.div
          .class("mod-readout")
          .children(
            h.span.class("mod-readout-val").children(count === null ? "—" : String(count)),
            h.span.class("mod-readout-lbl").children("FORKS")
          ),
        h.div
          .class("bias-stack")
          .attrs({ role: "group", "aria-label": "Branch search mode" })
          .children(
            ...branchModes.map((mode) =>
              h.button
                .key(mode)
                .class("bias-btn", mode === options.branchMode && "is-lit")
                .attrs({
                  type: "button",
                  id: `branch-${mode}`,
                  "aria-pressed": ariaBool(mode === options.branchMode),
                  "aria-label": branchModeDescription(mode),
                })
                .on("click", AppMessage.SelectedBranchMode({ mode }))
                .children(branchModeLabel(mode))
            )
          ),
        HandlerJack(h, "branch-in", "IN", options.wiring, options.selectedOutput)
      )
    )
}

const MonteCarloModule = (
  h: H,
  options: {
    readonly wiring: PatchWiring
    readonly samples: number
    readonly selectedOutput: OutputJackId | null
  }
) => {
  const resolved = resolvePatch(options.wiring)
  const active = resolved.status === "patched" && resolved.handler === "monteCarlo"

  return h.section
    .class("rack-module", "mod-handler", "mod-mc", active && "is-active")
    .attrs({ id: "mod-mc", "aria-label": "Monte Carlo sampler handler module" })
    .children(
      ...Screws(h),
      h.div
        .class("mod-head")
        .children(h.span.class("mod-title").children("MONTE"), h.span.class("mod-sub").children("CARLO")),
      h.div.class("mod-body-col").children(
        h.span.class("led-dot", active ? "is-amber" : "is-off").attr("aria-hidden", "true"),
        RotaryKnob(h, {
          key: "samples-knob",
          props: {
            id: "knob-samples",
            label: "SAMPLES",
            tone: "silver",
            value: options.samples,
            min: MinSamples,
            max: MaxSamples,
            step: 4,
            unit: "×",
            dimmed: !active,
          },
          onEmit: {
            Changed: ({ value }) => AppMessage.ChangedSamples({ value }),
          },
        }),
        h.button
          .class("micro-btn", "micro-btn-sm")
          .attrs({ type: "button", id: "reseed-mc" })
          .attr("disabled", active ? undefined : "")
          .on("click", AppMessage.ReseededMonteCarlo())
          .children("RESEED"),
        HandlerJack(h, "mc-in", "IN", options.wiring, options.selectedOutput)
      )
    )
}

const SingleRunModule = (
  h: H,
  options: {
    readonly wiring: PatchWiring
    readonly singleBias: SingleBias
    readonly selectedOutput: OutputJackId | null
  }
) => {
  const resolved = resolvePatch(options.wiring)
  const active = resolved.status === "patched" && resolved.handler === "singleRun"

  return h.section
    .class("rack-module", "mod-handler", "mod-single", active && "is-active")
    .attrs({ id: "mod-single", "aria-label": "Single Run baseline handler module" })
    .children(
      ...Screws(h),
      h.div
        .class("mod-head")
        .children(h.span.class("mod-title").children("SINGLE"), h.span.class("mod-sub").children("RUN")),
      h.div.class("mod-body-col").children(
        h.span.class("led-dot", active ? "is-emerald" : "is-off").attr("aria-hidden", "true"),
        h.div.class("bias-stack").children(
          h.span.class("bias-label").children("POLICY"),
          h.button
            .class("bias-btn", options.singleBias === "low" && "is-lit")
            .attrs({
              type: "button",
              id: "bias-low",
              "aria-pressed": ariaBool(options.singleBias === "low"),
            })
            .on("click", AppMessage.ToggledSingleBias({ bias: "low" }))
            .children("SAFE"),
          h.button
            .class("bias-btn", options.singleBias === "high" && "is-lit")
            .attrs({
              type: "button",
              id: "bias-high",
              "aria-pressed": ariaBool(options.singleBias === "high"),
            })
            .on("click", AppMessage.ToggledSingleBias({ bias: "high" }))
            .children("BOLD")
        ),
        HandlerJack(h, "single-in", "IN", options.wiring, options.selectedOutput)
      )
    )
}

export interface PatchBayViewInput {
  readonly programId: ProgramId
  readonly wiring: PatchWiring
  readonly budgetLimit: number
  readonly samples: number
  readonly branchMode: BranchMode
  readonly singleBias: SingleBias
  readonly audioEnabled: boolean
  readonly selectedOutput: OutputJackId | null
  readonly run: PatchRun | null
}

export const PatchBay = (h: H, input: PatchBayViewInput) => {
  const expr = handlerExpression({
    wiring: input.wiring,
    programId: input.programId,
    budgetLimit: input.budgetLimit,
    samples: input.samples,
    branchMode: input.branchMode,
    singleBias: input.singleBias,
  })

  const resolved = resolvePatch(input.wiring)

  return h.div.class("rack-bay-wrap").children(
    h.div
      .class("rack-bay")
      .attrs({
        id: "rack-bay",
        "data-default-limit": String(DefaultBudgetLimit),
        "data-default-samples": String(DefaultSamples),
      })
      .children(
        CodeModule(h, {
          programId: input.programId,
          wiring: input.wiring,
          run: input.run,
          audioEnabled: input.audioEnabled,
          selectedOutput: input.selectedOutput,
        }),
        BudgetCapModule(h, {
          wiring: input.wiring,
          budgetLimit: input.budgetLimit,
          run: input.run,
          selectedOutput: input.selectedOutput,
        }),
        BranchAllModule(h, {
          branchMode: input.branchMode,
          wiring: input.wiring,
          run: input.run,
          selectedOutput: input.selectedOutput,
        }),
        MonteCarloModule(h, {
          wiring: input.wiring,
          samples: input.samples,
          selectedOutput: input.selectedOutput,
        }),
        SingleRunModule(h, {
          wiring: input.wiring,
          singleBias: input.singleBias,
          selectedOutput: input.selectedOutput,
        }),
        CableStage(h, {
          key: "cable-stage",
          props: {
            wiring: input.wiring,
            selectedOutput: input.selectedOutput,
          },
          onEmit: {
            Connected: ({ from, to }) => AppMessage.ConnectedCable({ from, to }),
            Disconnected: ({ cableId }) => AppMessage.DisconnectedCable({ cableId }),
            ClickedJack: ({ jackId }) => AppMessage.ClickedJack({ jackId }),
          },
        })
      ),
    h.div
      .class("etched-strip", resolved.status !== "patched" && "is-standby")
      .attrs({ id: "handler-readout", "aria-live": "polite" })
      .children(
        h.span.class("etched-label").children("PIPELINE"),
        h.code.class("etched-expr").attr("id", "handler-expr").children(expr),
        h.span.class("etched-hint").children("Drag plugs or tap jacks to repatch")
      )
  )
}
