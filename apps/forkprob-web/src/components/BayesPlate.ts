import { ToggleGroup } from "@effect/ui-kit"

/**
 * FIG. 03: Bayes' theorem two ways. The medical base-rate test (prevalence, sensitivity, false-positive rate, one or
 * two positive results) and Monty Hall (three or four doors, the player's pick, the host's bias). Each outcome's
 * prior stands as a dashed outline behind its posterior bar.
 *
 * The prior and the closed-form check describe the bundled model. A run of the user's edited code is drawn as its
 * own posterior, outcome by outcome, with neither laid over it.
 */
import { analyticSick, bayesPrior, type BayesState, openedDoor } from "#domain/Demos"
import type { EngineReport } from "#domain/Engine"

import { AppMessage, type BayesSlider, type ExplainTopic } from "../AppMessage.ts"
import { ExplainButton, scenarioQuestion } from "./Explain.ts"
import { CaptionHead, exhaustedNote, type H, pct, posteriorState, unavailableNote } from "./Plate.ts"

/** What the figure says under an edited model's posterior. */
export const customBayesNote = "Custom model posterior — prior comparison applies to the default model."

export const medicalBaseRateDisclaimer =
  "Educational Bayes' theorem illustration assuming conditionally independent tests — not medical or diagnostic advice. Do not use to interpret real clinical test results."

const Slider = (
  h: H,
  options: {
    readonly field: BayesSlider
    readonly label: string
    readonly value: number
    readonly min: number
    readonly max: number
    readonly step: number
    readonly shown: string
  }
) =>
  h.label.class("slider", "slider-wide").children(
    h.span.class("slider-label").children(options.label, " ", h.strong.children(options.shown)),
    h.input
      .attrs({
        id: `slider-${options.field}`,
        type: "range",
        min: String(options.min),
        max: String(options.max),
        step: String(options.step),
        "aria-label": options.label,
      })
      .value(String(options.value))
      .on("input", ({ value }) => AppMessage.MovedBayesSlider({ field: options.field, value }))
  )

const Segmented = (
  h: H,
  options: {
    readonly key: string
    readonly label: string
    readonly value: string
    readonly items: ReadonlyArray<{ readonly value: string; readonly text: string }>
    readonly onToggle: (value: ReadonlyArray<string>) => AppMessage
  }
) =>
  ToggleGroup(h, {
    key: options.key,
    props: { value: [options.value], items: options.items.map(({ value }) => ({ value })) },
    onEmit: ({ value }) => options.onToggle(value),
    view: (toggleGroup) =>
      toggleGroup
        .root(h.div.class("seg").attrs({ id: `seg-${options.key}`, "aria-label": options.label }))
        .children(
          options.items.map((item) =>
            toggleGroup
              .item({ element: h.button.key(item.value).attr("data-value", item.value), value: item.value })
              .children(item.text)
          )
        ),
  })

export const BayesPlate = (
  h: H,
  options: {
    readonly state: BayesState
    readonly report: EngineReport | null
    readonly failed: boolean
    /** Whether the run on screen is of the user's edited code, not the bundled model. */
    readonly edited: boolean
    /** Active inline explain popover topic, if any. */
    readonly activeExplain?: ExplainTopic | null
  }
) => {
  const { state, report } = options
  const prior = bayesPrior(state)
  // Until a run for these inputs arrives, when it failed, or when no path survived it, there is no posterior to draw:
  // the controls and the prior stay, and the posterior column says which it is instead of showing 0%.
  const status = posteriorState(report, options.failed)
  const ready = status === "ready" && report !== null
  const posterior = new Map((ready ? report.posterior : []).map((entry) => [entry.key, entry.prob]))
  const rows = prior.map((entry) => ({
    key: entry.key,
    prior: entry.prob,
    post: ready ? (posterior.get(JSON.stringify(entry.key)) ?? 0) : null,
  }))
  const vmSick = posterior.get(JSON.stringify("Sick")) ?? 0
  const analytic = analyticSick(state)
  const unavailable = report === null ? unavailableNote(status) : exhaustedNote(report)
  const custom = options.edited
  const customRows = custom && ready ? report.posterior.slice(0, 8) : []
  return h.div.class("fig", "fig-bayes").children(
    // An edited model need not be either bundled problem: its caption claims no prior it may not have.
    CaptionHead(
      h,
      "FIG. 03",
      custom
        ? "Custom model posterior"
        : state.kind === "medical"
          ? "Base-rate test: prior vs. posterior"
          : "Monty Hall: prior vs. posterior",
      {
        topic: "primary",
        label: "Explain prior vs. posterior bars",
        active: options.activeExplain === "primary",
      }
    ),
    !custom && h.p.class("scenario-lead").attr("id", "scenario-lead").children(scenarioQuestion("bayes", state.kind)),
    h.div.class("bayes-controls").children(
      h.div.class("bayes-controls-head").children(
        Segmented(h, {
          key: "bayes-kind",
          label: "Problem",
          value: state.kind,
          items: [
            { value: "medical", text: "Medical Base-Rate Test" },
            { value: "monty", text: "Monty Hall" },
          ],
          onToggle: (value) => AppMessage.ToggledBayesKind({ value }),
        }),
        ExplainButton(h, {
          topic: "evidence",
          label: "Explain the Bayes and Monty Hall controls",
          active: options.activeExplain === "evidence",
        })
      ),
      state.kind === "medical"
        ? h.div.class("control-grid").children(
            Slider(h, {
              field: "prevalence",
              label: "Prevalence",
              value: state.prevalence,
              min: 0.001,
              max: 0.2,
              step: 0.001,
              shown: pct(state.prevalence),
            }),
            Slider(h, {
              field: "sensitivity",
              label: "Sensitivity",
              value: state.sensitivity,
              min: 0.5,
              max: 0.999,
              step: 0.001,
              shown: pct(state.sensitivity),
            }),
            Slider(h, {
              field: "falsePositive",
              label: "False-positive rate",
              value: state.falsePositive,
              min: 0.005,
              max: 0.2,
              step: 0.005,
              shown: pct(state.falsePositive),
            }),
            Segmented(h, {
              key: "positives",
              label: "Positive tests observed",
              value: String(state.positives),
              items: [
                { value: "1", text: "1 positive test" },
                { value: "2", text: "2 positive tests" },
              ],
              onToggle: (value) => AppMessage.ToggledPositives({ value }),
            })
          )
        : h.div.class("control-grid").children(
            Segmented(h, {
              key: "doors",
              label: "Doors",
              value: String(state.doors),
              items: [
                { value: "3", text: "3 doors" },
                { value: "4", text: "4 doors" },
              ],
              onToggle: (value) => AppMessage.ToggledDoors({ value }),
            }),
            Segmented(h, {
              key: "pick",
              label: "Your pick",
              value: String(state.pick),
              items: Array.from({ length: state.doors }, (_, door) => ({
                value: String(door),
                text: `Pick ${door + 1}`,
              })),
              onToggle: (value) => AppMessage.ToggledPick({ value }),
            }),
            Slider(h, {
              field: "hostBias",
              label: "Host prefers lowest goat door",
              value: state.hostBias,
              min: 0,
              max: 1,
              step: 0.05,
              shown: pct(state.hostBias),
            }),
            h.p.class("control-note").children(`The host opened Door ${openedDoor(state) + 1}, showing a goat.`)
          )
    ),
    custom
      ? h.div
          .class("bars", "is-custom")
          .attrs({ id: "bayes-bars", role: "list" })
          .children(
            h.div
              .class("bars-head")
              .children(
                h.span.children("OUTCOME"),
                h.span.children("POSTERIOR"),
                h.span.class("bars-num").children("POSTERIOR")
              ),
            customRows.map((entry) => {
              const name = typeof entry.value === "string" ? entry.value : entry.key
              return h.div
                .class("bar-row")
                .key(entry.key)
                .attrs({ role: "listitem", "data-outcome": name })
                .children(
                  h.span.class("bar-label").children(name),
                  h.span
                    .class("bar-track")
                    .children(h.span.class("bar-post").style({ width: `${(entry.prob * 100).toFixed(2)}%` })),
                  h.span
                    .class("bars-num")
                    .children(h.strong.class("bar-post-num").attr("data-posterior", name).children(pct(entry.prob)))
                )
            })
          )
      : h.div
          .class("bars")
          .attrs({ id: "bayes-bars", role: "list" })
          .children(
            h.div
              .class("bars-head")
              .children(
                h.span.children("OUTCOME"),
                h.span.children("PRIOR (DASHED) VS. POSTERIOR"),
                h.span.class("bars-num").children("PRIOR → POSTERIOR")
              ),
            rows.map((row) =>
              h.div
                .class("bar-row")
                .key(row.key)
                .attrs({ role: "listitem", "data-outcome": row.key })
                .children(
                  h.span.class("bar-label").children(row.key),
                  h.span
                    .class("bar-track")
                    .children(
                      h.span.class("bar-prior").style({ width: `${(row.prior * 100).toFixed(2)}%` }),
                      row.post !== null && h.span.class("bar-post").style({ width: `${(row.post * 100).toFixed(2)}%` })
                    ),
                  h.span.class("bars-num").children(
                    h.span.class("muted").children(pct(row.prior)),
                    " → ",
                    h.strong
                      .class("bar-post-num", row.post === null && "muted")
                      .attr("data-posterior", row.key)
                      .children(row.post === null ? "—" : pct(row.post))
                  )
                )
            )
          ),
    !custom &&
      h.p
        .class("legend", "bayes-legend")
        .attr("aria-hidden", "true")
        .children(
          h.span.class("legend-prior").children("prior"),
          " ",
          h.span.class("legend-post", "legend-bar").children("posterior")
        ),
    custom && ready
      ? h.p
          .class("check-line", "is-custom")
          .attrs({ id: "bayes-check", "data-posterior-state": "custom" })
          .children(customBayesNote)
      : !ready
        ? h.p
            .class(status === "pending" ? "check-line" : "plate-alert", status === "pending" && "is-pending")
            .attrs({ id: "bayes-check", "data-posterior-state": status })
            .children(
              state.kind === "medical" && !options.edited
                ? `Bayes' theorem gives P(sick | ${state.positives === 1 ? "+" : "+,+"}) = ${pct(analytic)}. `
                : "",
              unavailable
            )
        : state.kind === "medical"
          ? h.p
              .class("check-line")
              .id("bayes-check")
              .children(
                "Bayes' theorem gives P(sick | ",
                state.positives === 1 ? "+" : "+,+",
                `) = ${pct(analytic)}. ForkScript's `,
                report.mode === "exact"
                  ? "exact solver"
                  : report.mode === "smc"
                    ? "particle filter"
                    : "importance sampler",
                ` gives ${pct(vmSick)}.`,
                report.mode === "exact" && Math.abs(vmSick - analytic) < 1e-9
                  ? h.span.class("check-ok").children(" Identical.")
                  : ""
              )
          : h.p
              .class("check-line")
              .id("bayes-check")
              .children(
                `Staying with Door ${state.pick + 1} wins ${pct(posterior.get(JSON.stringify(`Door ${state.pick + 1}`)) ?? 0)} of the surviving paths.`
              ),
    state.kind === "medical" &&
      h.p.class("bayes-disclaimer").attr("data-disclaimer", "medical-base-rate").children(medicalBaseRateDisclaimer)
  )
}
