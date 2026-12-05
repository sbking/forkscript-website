import { Dialog } from "@effect/ui-kit"

/**
 * How it works: what the solvers do with the model's `p.*` calls, in plain words first and then as the code itself.
 *
 * Two surfaces share it. The How it works dialog, opened from the companion plate, the footer or a phone's masthead,
 * explains the three solvers, counts what this run did, and shows the whole engine. The `?plate=peek` plate, kept for
 * links made before the dialog existed, gives the same plain-words overview and counts, with the engine's code one click
 * away in the dialog rather than inline. The code is cut from the engine bundle the page ships (types stripped, lines
 * numbered as in its source) and highlighted like the model.
 */
import type { EngineMode, EngineReport } from "#domain/Engine"

import { AppMessage } from "../AppMessage.ts"
import { probDeclarationSource, probEngineSource } from "../guest/prob.guest.bundle.ts"
import { CodeListing } from "./Code.ts"
import { count, type H } from "./Plate.ts"

export interface CodeExcerpt {
  readonly title: string
  /** The first line's number in the engine's source. */
  readonly start: number
  readonly lines: ReadonlyArray<string>
}

const engineLines = probEngineSource.split("\n")

/** Removes the shared leading spaces of non-empty lines so excerpts sit flush against their gutter. */
const dedent = (lines: ReadonlyArray<string>): ReadonlyArray<string> => {
  let margin = Infinity
  for (const line of lines) {
    if (line.trim() === "") continue
    const indent = /^ */.exec(line)?.[0].length ?? 0
    if (indent < margin) margin = indent
  }
  if (!Number.isFinite(margin) || margin === 0) return lines
  return lines.map((line) => (line.length >= margin ? line.slice(margin) : line))
}

/** The lines from the one starting with `opening` (after indentation) to the next line that is exactly `closing`. */
export const excerpt = (title: string, opening: string, closing: string): CodeExcerpt => {
  const start = engineLines.findIndex((line) => line.trimStart().startsWith(opening))
  if (start < 0) return { title, start: 1, lines: [`// ${opening} is missing from the engine bundle`] }
  const end = engineLines.findIndex((line, index) => index > start && line === closing)
  const lines = dedent(engineLines.slice(start, end < 0 ? start + 1 : end + 1))
  // A line that held only types is blank after stripping; it stays, so the numbering stays the source's.
  return { title, start: start + 1, lines }
}

const declarationExcerpt = (title: string): CodeExcerpt => {
  const start = engineLines.findIndex((line) => line.trimStart().startsWith("const Prob = Fx.define"))

  return { title, start: start + 1, lines: dedent(probDeclarationSource.split("\n")) }
}

export const handlerExcerpt = (mode: EngineMode): CodeExcerpt =>
  mode === "exact"
    ? excerpt("The Exact solver: try every value", "function exactClauses(", "}")
    : mode === "importance"
      ? excerpt("The Importance solver: one random value per run", "function importanceClauses(", "}")
      : excerpt("The particle filter: pause every copy at each observation", "function smcClauses(", "}")

export const fullEngine = (): ReadonlyArray<CodeExcerpt> => [
  declarationExcerpt("What a p.* call asks the solver for"),
  excerpt("The model, wrapped so cleanup always runs", "function body(", "  }"),
  excerpt("Exact: try every value of every choice", "function exactClauses(", "}"),
  excerpt("Importance: one random value per run, weighted", "function importanceClauses(", "}"),
  excerpt("Particles: pause every copy at each observation", "function smcClauses(", "}"),
  excerpt("Particles: drop, clone and resume the copies", "function runSmc(", "}"),
  excerpt("Particles: an error in one copy stops the waiting ones", "function advanceAll(", "}"),
]

const CodeBlock = (h: H, code: CodeExcerpt, id?: string) =>
  h.figure.class("code").children(
    h.figcaption.class("code-title").children(code.title, h.span.class("code-where").children(`line ${code.start}`)),
    CodeListing(h, {
      start: code.start,
      lines: code.lines,
      ...(id === undefined ? {} : { id }),
      label: `${code.title}, from line ${code.start}`,
    })
  )

export const solverTitle: Record<EngineMode, string> = {
  exact: "EXACT",
  importance: "IMPORTANCE",
  smc: "PARTICLES",
}

/** What this run did, counted by the engine as it ran. */
const RunCounts = (h: H, report: EngineReport | null, prefix: "peek" | "run") =>
  h.dl
    .class("peek-proof")
    .children(
      h.dt.children("BRANCHES FOLLOWED"),
      h.dd.id(`${prefix}-resumes`).children(count(report?.resumes ?? 0)),
      h.dt.children("PATHS STOPPED"),
      h.dd.id(`${prefix}-aborts`).children(count(report?.aborts ?? 0)),
      h.dt.children("CLEANUPS RUN"),
      h.dd.id(`${prefix}-finally`).children(count(report?.finallyRuns ?? 0)),
      h.dt.children("ERROR HANDLERS HIT"),
      h.dd.id(`${prefix}-catch`).children(count(report?.catchRuns ?? 0))
    )

/** The plain-words explanation the dialog opens with. */
const Explainer = (h: H) =>
  h.ul
    .class("how-list")
    .children(
      h.li.children(
        h.strong.children("Your model is ordinary code. "),
        "Each ",
        h.code.children("p.flip"),
        ", ",
        h.code.children("p.categorical"),
        " or ",
        h.code.children("p.uniformInt"),
        " call is an uncertain choice; each ",
        h.code.children("p.observe"),
        " or ",
        h.code.children("p.factor"),
        " is evidence. At every one of these calls, ForkScript pauses the model and asks the solver what happens next."
      ),
      h.li.children(
        h.strong.children("Exact "),
        "continues the paused model once for every possible value, so every path runs to its end, or stops the moment ",
        "the evidence rules it out. Nothing is sampled: the probabilities are exact."
      ),
      h.li.children(
        h.strong.children("Importance "),
        "continues it once with a random value, hundreds of times over, and weighs each run by how well it matches ",
        "the evidence."
      ),
      h.li.children(
        h.strong.children("Particles "),
        "runs many copies side by side; when effective sample size drops too low it drops the unlikely copies and clones the ",
        "likely ones, mid-loop."
      ),
      h.li.children(
        h.strong.children("Why the model never changes. "),
        "The solver sits around the model rather than inside it, so switching solvers swaps that wrapper, not a line ",
        "of your code. A stopped path still runs its cleanup code, and never trips its error handlers."
      )
    )

/**
 * The `?plate=peek` plate: the plain-words overview and this run's counts. The engine's code stays in the dialog, one
 * click away, so the plate reads like the rest of the page.
 */
export const HandlerPeek = (h: H, options: { readonly mode: EngineMode; readonly report: EngineReport | null }) =>
  h.div
    .class("peek")
    .children(
      h.p.class("peek-kicker").children(`HOW IT WORKS · ${solverTitle[options.mode]} SOLVER`),
      h.h3.class("peek-title").children("How ForkScript runs this"),
      Explainer(h),
      h.h4.class("dialog-section").children("THIS RUN"),
      RunCounts(h, options.report, "peek"),
      h.button
        .class("btn")
        .attrs({ id: "inspect-engine", type: "button" })
        .on("click", AppMessage.RequestedOpenEngineDialog())
        .children("Inspect Engine Excerpts")
    )

/**
 * The How it works dialog, with its trigger: a quiet button the caller places. Other buttons on the page open it by
 * sending `RequestedOpenEngineDialog`; focus returns to whichever had it.
 */
export const EngineDialog = (
  h: H,
  options: {
    readonly mode: EngineMode
    readonly report: EngineReport | null
    readonly open: boolean
  }
) => {
  const engine = fullEngine()
  return Dialog(h, {
    key: "engine",
    props: { open: options.open, modal: true },
    onEmit: {
      RequestedOpen: () => AppMessage.RequestedOpenEngineDialog(),
      RequestedClose: () => AppMessage.RequestedCloseEngineDialog(),
      Settled: () => undefined,
    },
    view: (dialog) =>
      h.div.class("dialog-host").children(
        dialog
          .trigger(h.button.class("how-btn").attrs({ id: "how-it-works", type: "button" }))
          .children(h.span.class("how-icon").attr("aria-hidden", "true").children("?"), "How it works"),
        dialog.portal(h.div.class("dialog-portal"))?.children(
          dialog.backdrop(h.div.class("dialog-backdrop")),
          dialog.viewport(h.div.class("dialog-viewport")).children(
            dialog.popup(h.div.class("dialog-popup")).children(
              h.div
                .class("dialog-head")
                .children(
                  h.div.children(
                    h.p.class("dialog-kicker").children(`HOW IT WORKS · NOW RUNNING ${solverTitle[options.mode]}`),
                    dialog.title(h.h2.class("dialog-title")).children("How ForkScript runs this model")
                  ),
                  dialog.close(h.button.class("btn").attr("id", "close-engine")).children("Close")
                ),
              // The head stays put with Close in reach; only the body scrolls, inside the scrim's margin.
              h.div
                .class("dialog-body")
                .children(
                  dialog
                    .description(h.p.class("dialog-desc"))
                    .children(
                      "The model code stays unchanged when you switch solvers. Below is how each solver handles uncertain ",
                      "choices, what this run executed, and seven excerpts from the engine source: the Prob effect, ",
                      "the model wrapper, and all three solvers."
                    ),
                  Explainer(h),
                  h.h3.class("dialog-section").children("THIS RUN"),
                  RunCounts(h, options.report, "run"),
                  h.h3.class("dialog-section").children("ENGINE EXCERPTS, AS THE PAGE RUNS THEM"),
                  h.div.class("dialog-code").children(engine.map((code) => CodeBlock(h, code)))
                )
            )
          )
        )
      ),
  })
}
