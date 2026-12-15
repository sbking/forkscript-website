import { Dialog } from "@effect/ui-kit"
import { Function, Match } from "effect"

import type { EngineMode, EngineReport } from "#domain/engine"

import { AppMessage } from "../app-message.ts"
import { probDeclarationSource, probEngineSource } from "../guest/prob.guest.bundle.ts"
import { CodeListing } from "./code.ts"
import { count } from "./plate.ts"
import type { H } from "./plate.ts"

export interface CodeExcerpt {
  readonly title: string
  readonly start: number
  readonly lines: readonly string[]
}

const engineLines = probEngineSource.split("\n")

const dedent = (lines: readonly string[]): readonly string[] => {
  let margin = Infinity

  for (const line of lines) {
    if (line.trim() === "") {
      continue
    }

    const indent = /^ */u.exec(line)?.[0].length ?? 0

    if (indent < margin) {
      margin = indent
    }
  }

  if (!Number.isFinite(margin) || margin === 0) {
    return lines
  }

  return lines.map((line) => (line.length >= margin ? line.slice(margin) : line))
}

export const excerpt = (title: string, opening: string, closing: string): CodeExcerpt => {
  const start = engineLines.findIndex((line) => line.trimStart().startsWith(opening))

  if (start === -1) {
    return { title, start: 1, lines: [`// ${opening} is missing from the engine bundle`] }
  }

  const end = engineLines.findIndex((line, index) => index > start && line === closing)
  const lines = dedent(engineLines.slice(start, end === -1 ? start + 1 : end + 1))

  return { title, start: start + 1, lines }
}

const declarationExcerpt = (title: string): CodeExcerpt => {
  const start = engineLines.findIndex((line) => line.trimStart().startsWith("const Prob = Fx.define"))

  return { title, start: start + 1, lines: dedent(probDeclarationSource.split("\n")) }
}

export const handlerExcerpt = (mode: EngineMode): CodeExcerpt =>
  Match.value(mode).pipe(
    Match.when("exact", () => excerpt("The Exact solver: try every value", "function exactClauses(", "}")),
    Match.when("importance", () =>
      excerpt("The Importance solver: one random value per run", "function importanceClauses(", "}")
    ),
    Match.when("smc", () =>
      excerpt("The particle filter: pause every copy at each observation", "function smcClauses(", "}")
    ),
    Match.exhaustive
  )

export const fullEngine = (): readonly CodeExcerpt[] => [
  declarationExcerpt("What a prob.* call asks the solver for"),
  excerpt("The model, wrapped so cleanup always runs", "function body(", "  }"),
  excerpt("Exact: try every value of every choice", "function exactClauses(", "}"),
  excerpt("Importance: one random value per run, weighted", "function importanceClauses(", "}"),
  excerpt("Particles: pause every copy at each observation", "function smcClauses(", "}"),
  excerpt("Particles: drop, clone and resume the copies", "function runSmc(", "}"),
  excerpt("Particles: an error in one copy stops the waiting ones", "function advanceAll(", "}"),
]

const CodeBlock = (h: H, code: CodeExcerpt) =>
  h.figure.class("code").children(
    h.figcaption.class("code-title").children(code.title, h.span.class("code-where").children(`line ${code.start}`)),
    CodeListing(h, {
      start: code.start,
      lines: code.lines,
      label: `${code.title}, from line ${code.start}`,
    })
  )

export const solverTitle: Record<EngineMode, string> = {
  exact: "EXACT",
  importance: "IMPORTANCE",
  smc: "PARTICLES",
}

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

const Explainer = (h: H) =>
  h.ul
    .class("how-list")
    .children(
      h.li.children(
        h.strong.children("Your model is ordinary code. "),
        "Each ",
        h.code.children("prob.flip"),
        ", ",
        h.code.children("prob.categorical"),
        " or ",
        h.code.children("prob.uniformInt"),
        " call is an uncertain choice; each ",
        h.code.children("prob.observe"),
        " or ",
        h.code.children("prob.factor"),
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
      Settled: Function.constUndefined,
    },
    view: (dialog) =>
      h.span.children(
        dialog
          .trigger(h.button.class("link-btn", "colophon-how").attrs({ id: "colophon-how", type: "button" }))
          .children("How ForkScript runs this →"),
        dialog
          .portal(h.div.class("dialog-portal"))
          ?.children(
            dialog.backdrop(h.div.class("dialog-backdrop")),
            dialog
              .viewport(h.div.class("dialog-viewport"))
              .children(
                dialog
                  .popup(h.div.class("dialog-popup"))
                  .children(
                    h.div
                      .class("dialog-head")
                      .children(
                        h.div.children(
                          h.p
                            .class("dialog-kicker")
                            .children(`HOW IT WORKS · NOW RUNNING ${solverTitle[options.mode]}`),
                          dialog.title(h.h2.class("dialog-title")).children("How ForkScript runs this model")
                        ),
                        dialog.close(h.button.class("btn").attr("id", "close-engine")).children("Close")
                      ),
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
