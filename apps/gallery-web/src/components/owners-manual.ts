import { Component, Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Effect } from "effect"

import { works } from "#domain/catalog"
import {
  AuthorProfile,
  CargoInstallCommand,
  CratesPackage,
  ForkScriptRepository,
  NpmInstallCommand,
  NpmPackage,
} from "#domain/install"
import type { HandlerKind, PatchWiring, ProgramId, ProgramSpec } from "#domain/patchbay"
import { formatBudgetValue, programSpecs, resolvePatch } from "#domain/patchbay"

import type { CopyTarget } from "../app-message.ts"
import { MountCopyButton } from "./copy-button.ts"
import { LinkMarks } from "./link-marks.ts"

export interface OwnersManualMessages<Msg> {
  readonly onStep: (delta: number) => Msg
  readonly onJumpStep: (step: number) => Msg
  readonly onDismiss: () => Msg
  readonly onToggleMonteCarlo: () => Msg
  readonly onToggleLimitCap: () => Msg
  readonly onToggleTrace: () => Msg
  readonly onOpenServiceBay: () => Msg
  readonly onCopied: (target: CopyTarget) => Msg
}

export interface OwnersManualArgs<Msg> {
  readonly step: number
  readonly isPortrait: boolean
  readonly programId: ProgramId
  readonly wiring: PatchWiring
  readonly handlerExpression: string
  readonly budgetLimit: number
  readonly previousLimit: number | null
  readonly boostLimit: number
  readonly traceScope: boolean
  readonly copiedTarget: CopyTarget | null
  readonly messages: OwnersManualMessages<Msg>
}

const chapters = [
  { id: "overview", number: "01", name: "Overview" },
  { id: "plain-code", number: "02", name: "Plain code" },
  { id: "patch-cables", number: "03", name: "Patch cables" },
  { id: "prune-trace", number: "04", name: "Prune & trace" },
  { id: "apps-install", number: "05", name: "10 apps & install" },
] as const

const lastStep = chapters.length - 1

const supportMatrix = "https://github.com/sbking/forkscript/blob/main/interpreter-support.md"

const psychoScript = "https://github.com/anomalyco/psychoscript"

const ariaBool = (flag: boolean): "true" | "false" => (flag ? "true" : "false")

const HoldManualFocus = Mount.make("HoldManualFocus", {}, (card: HTMLElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      card.focus({ preventScroll: true })
    }),
    () =>
      Effect.sync(() => {
        requestAnimationFrame(() => {
          if (document.activeElement === null || document.activeElement === document.body) {
            document.querySelector<HTMLElement>("#owner-manual")?.focus({ preventScroll: true })
          }
        })
      })
  ).pipe(Effect.as(Component.noop))
)

const outboundLink = <Msg>(h: Html.H<Msg>, id: string, href: string, label: string) =>
  h.a.class("om-link").attrs({ id, href, target: "_blank", rel: "noopener noreferrer" }).children(label)

const heapCells = <Msg>(h: Html.H<Msg>, y: number, written: number) =>
  [0, 1, 2].map((cell) =>
    h.rect
      .key(`cell-${y}-${cell}`)
      .class("om-cell", cell === written && "is-own")
      .attrs({ x: String(276 + cell * 19), y: String(y - 6.5), width: "13", height: "13" })
  )

const ForkFigure = <Msg>(h: Html.H<Msg>) =>
  h.figure.class("om-figure").children(
    h.svg
      .attrs({
        viewBox: "0 0 440 250",
        role: "img",
        "aria-label":
          "Code runs to Fx.pick() and pauses. The paused moment resumes as fork A and fork B, each writing its own heap cell, and a third path is pruned.",
      })
      .children(
        h.path.class("om-wire", "is-signal").attr("d", "M181 126H196L252 52H380M181 126H380"),
        h.path.class("om-wire", "is-prune").attr("d", "M181 126H196L252 200H318"),
        h.path.class("om-wire", "is-prune-stop").attr("d", "M324 193L338 207M338 193L324 207"),
        h.path.class("om-wire", "is-ink").attr("d", "M26 126H158"),
        h.path.class("om-tick").attr("d", "M58 120V132M86 120V132M114 120V132M142 120V132"),
        h.circle.class("om-node", "is-open").attrs({ cx: "19", cy: "126", r: "6" }),
        h.circle.class("om-node", "is-open").attrs({ cx: "170", cy: "126", r: "12" }),
        h.path.class("om-tick", "is-pause").attr("d", "M167 121V131M173 121V131"),
        ...heapCells(h, 52, 2),
        ...heapCells(h, 126, 1),
        h.circle.class("om-node", "is-signal").attrs({ cx: "386", cy: "52", r: "6" }),
        h.circle.class("om-node", "is-signal").attrs({ cx: "386", cy: "126", r: "6" }),
        h.svgText.class("om-text", "is-strong").attrs({ x: "13", y: "102" }).children("code → Fx.pick()"),
        h.svgText.class("om-text", "is-strong").attrs({ x: "276", y: "36" }).children("fork A"),
        h.svgText.class("om-text", "is-strong").attrs({ x: "276", y: "110" }).children("fork B"),
        h.svgText.class("om-text", "is-strong", "is-prune").attrs({ x: "350", y: "205" }).children("prune"),
        h.rect.class("om-cell").attrs({ x: "13", y: "226", width: "13", height: "13" }),
        h.svgText.class("om-text").attrs({ x: "34", y: "237" }).children("shared memory"),
        h.rect.class("om-cell", "is-own").attrs({ x: "214", y: "226", width: "13", height: "13" }),
        h.svgText.class("om-text").attrs({ x: "235", y: "237" }).children("written by this fork")
      ),
    h.figcaption.children(h.b.children("FIG. 1"), " One paused call, three answers: two resume, one is dropped.")
  )

const CodeFigure = <Msg>(h: Html.H<Msg>, spec: ProgramSpec) =>
  h.figure.class("om-figure").children(
    h.svg
      .attrs({
        viewBox: "0 0 380 100",
        role: "img",
        "aria-label": `${spec.fnName} runs, pauses at ${spec.effectName}.${spec.forkMethod}, asks the handler, then resumes on the next line.`,
      })
      .children(
        h.path.class("om-wire", "is-ink").attr("d", "M10 68H148M314 68H362"),
        h.path.class("om-wire", "is-ink").attr("d", "M356 62L363 68L356 74"),
        h.path.class("om-wire", "is-teal").attr("d", "M156 59V30H184M280 30H306V59"),
        h.path.class("om-wire", "is-teal").attr("d", "M177 24L184 30L177 36M300 52L306 59L312 52"),
        h.rect.class("om-block").attrs({ x: "186", y: "13", width: "94", height: "34" }),
        h.circle.class("om-node", "is-open").attrs({ cx: "156", cy: "68", r: "8" }),
        h.path.class("om-tick", "is-pause").attr("d", "M154 64V72M158 64V72"),
        h.circle.class("om-node", "is-signal").attrs({ cx: "306", cy: "68", r: "6" }),
        h.svgText.class("om-text", "is-strong").attrs({ x: "10", y: "54" }).children(`${spec.fnName}()`),
        h.svgText
          .class("om-text", "is-strong")
          .attrs({ x: "233", y: "35", "text-anchor": "middle" })
          .children("handler"),
        h.svgText
          .class("om-text")
          .attrs({ x: "156", y: "94", "text-anchor": "middle" })
          .children(`${spec.effectName}.${spec.forkMethod}()`),
        h.svgText.class("om-text").attrs({ x: "306", y: "94", "text-anchor": "middle" }).children("resume")
      )
  )

interface HandlerJack {
  readonly handler: HandlerKind
  readonly label: string
  readonly y: number
}

const handlerJacks: readonly HandlerJack[] = [
  { handler: "branchAll", label: "BRANCH ALL", y: 20 },
  { handler: "monteCarlo", label: "MONTE CARLO", y: 54 },
  { handler: "singleRun", label: "SINGLE RUN", y: 88 },
]

const cableSag = (fromX: number, toY: number): string => `M${fromX} 54C${fromX + 30} 82 192 ${toY + 22} 226 ${toY}`

const CableFigure = <Msg>(h: Html.H<Msg>, wiring: PatchWiring) => {
  const resolved = resolvePatch(wiring)
  const handler = resolved.status === "patched" ? resolved.handler : null
  const live = handlerJacks.find((jack) => jack.handler === handler)
  const capped = wiring.orange === "cap-in"
  const destination = live === undefined ? "nothing yet" : live.label

  return h.figure.class("om-figure").children(
    h.svg
      .attrs({
        viewBox: "0 0 380 108",
        role: "img",
        "aria-label": `Live patch: CODE${capped ? ", then BUDGET CAP," : ""} into ${destination}.`,
      })
      .children(
        capped
          ? h.path.class("om-cable", "is-signal").attr("d", "M28 54C50 74 80 74 102 56")
          : h.path.class("om-wire", "is-ghost").attr("d", "M40 54H102"),
        live === undefined
          ? null
          : h.path.class("om-cable", capped ? "is-teal" : "is-signal").attr("d", cableSag(capped ? 158 : 28, live.y)),
        h.rect.class("om-block", !capped && "is-idle").attrs({ x: "102", y: "39", width: "56", height: "30" }),
        h.svgText
          .class("om-text", capped ? "is-strong" : "is-muted")
          .attrs({ x: "130", y: "59", "text-anchor": "middle" })
          .children("CAP"),
        h.circle.class("om-jack").attrs({ cx: "28", cy: "54", r: "9" }),
        h.svgText.class("om-text", "is-strong").attrs({ x: "28", y: "84", "text-anchor": "middle" }).children("CODE"),
        ...handlerJacks.map((jack) =>
          h.g.key(jack.handler).children(
            h.circle.class("om-jack", jack === live && "is-live").attrs({ cx: "226", cy: String(jack.y), r: "9" }),
            h.svgText
              .class("om-text", jack === live ? "is-strong" : "is-muted")
              .attrs({ x: "246", y: String(jack.y + 5) })
              .children(jack.label)
          )
        )
      )
  )
}

export interface RunPoint {
  readonly step: number
  readonly level: number
}

export interface PrunedRun {
  readonly kept: readonly RunPoint[]
  readonly dropped: readonly RunPoint[]
}

export const pruneRun = (levels: readonly number[], limit: number): PrunedRun => {
  const points = levels.map((level, step): RunPoint => ({ step, level }))
  const cut = levels.findIndex((level) => level < limit)
  const before = points[cut - 1]
  const after = points[cut]

  if (before === undefined || after === undefined) {
    return { kept: points, dropped: [] }
  }

  const along = (before.level - limit) / (before.level - after.level)
  const edge: RunPoint = { step: before.step + along, level: limit }

  return { kept: [...points.slice(0, cut), edge], dropped: [edge, ...points.slice(cut)] }
}

const sampleRuns = [
  { id: "steady", levels: [1, 0.93, 0.86, 0.79, 0.73] },
  { id: "careful", levels: [1, 0.86, 0.71, 0.59, 0.49] },
  { id: "greedy", levels: [1, 0.79, 0.62, 0.44, 0.29] },
  { id: "reckless", levels: [1, 0.7, 0.48, 0.32, 0.11] },
] as const

const plotX = (step: number): number => 14 + step * 71

const plotY = (level: number): number => 98 - level * 84

const plotLine = (points: readonly RunPoint[]): string =>
  points.map(({ step, level }) => `${plotX(step).toFixed(1)},${plotY(level).toFixed(1)}`).join(" ")

const RunTrace = <Msg>(h: Html.H<Msg>, id: string, run: PrunedRun) => {
  const [edge] = run.dropped

  if (edge === undefined) {
    const endY = plotY(run.kept.at(-1)?.level ?? 0)

    return h.g
      .key(id)
      .children(
        h.polyline.class("om-run").attr("points", plotLine(run.kept)),
        h.circle.class("om-node", "is-signal").attrs({ cx: "298", cy: endY.toFixed(1), r: "4.5" })
      )
  }

  const stop = `translate(${plotX(edge.step).toFixed(1)} ${plotY(edge.level).toFixed(1)})`

  return h.g
    .key(id)
    .children(
      h.polyline.class("om-run", "is-ghost").attr("points", plotLine(run.dropped)),
      h.polyline.class("om-run", "is-pruned").attr("points", plotLine(run.kept)),
      h.path.class("om-wire", "is-prune-stop").attrs({ d: "M-5 -5L5 5M5 -5L-5 5", transform: stop })
    )
}

const LimitFigure = <Msg>(h: Html.H<Msg>, spec: ProgramSpec, budgetLimit: number) => {
  const limit = Math.min(1, Math.max(0, budgetLimit / spec.startValue))
  const runs = sampleRuns.map(({ id, levels }) => ({ id, run: pruneRun(levels, limit) }))
  const pruned = runs.filter(({ run }) => run.dropped.length > 0).length
  const limitY = plotY(limit)
  const value = formatBudgetValue(spec.id, budgetLimit)
  const labelY = Math.min(88, Math.max(20, limitY + 4))

  return h.figure.class("om-figure").children(
    h.svg
      .attrs({
        viewBox: "0 0 380 112",
        role: "img",
        "aria-label": `Four sample runs spend their ${spec.metricLabel} against a limit of ${value}. The limit prunes ${pruned} of them.`,
      })
      .children(
        h.path.class("om-tick").attr("d", "M14 10V98H298M85 94V98M156 94V98M227 94V98M298 94V98"),
        ...runs.map(({ id, run }) => RunTrace(h, id, run)),
        h.path.class("om-wire", "is-limit").attr("d", `M14 ${limitY.toFixed(1)}H304`),
        h.svgText
          .class("om-text", "is-strong", "is-signal")
          .attrs({ x: "312", y: labelY.toFixed(1) })
          .children("LIMIT"),
        h.svgText
          .class("om-text", "is-strong")
          .attrs({ x: "312", y: (labelY + 16).toFixed(1) })
          .children(value)
      )
  )
}

const LiveExpression = <Msg>(h: Html.H<Msg>, expression: string) =>
  h.p
    .class("om-expression")
    .attr("aria-live", "polite")
    .children(
      h.code.children(
        expression.split(/(?<!Fx)(?=\.(?:use|run)\()/u).map((segment) => h.span.key(segment).children(segment))
      )
    )

const ChapterHeading = <Msg>(h: Html.H<Msg>, step: number, lead: string) => {
  const chapter = chapters[step] ?? chapters[0]

  return [
    h.h2.class("om-title").children(h.span.class("om-title-number").children(chapter.number), ` ${chapter.name}`),
    h.p.class("om-lead").children(lead),
  ] as const
}

const installLines = [
  { target: "npm", label: "TypeScript", command: NpmInstallCommand },
  { target: "cargo", label: "Rust", command: CargoInstallCommand },
] as const

const projectLinks = [
  { id: "guide-github-link", href: ForkScriptRepository, label: "GitHub", mark: LinkMarks.github },
  { id: "guide-npm-link", href: NpmPackage, label: "npm", mark: LinkMarks.npm },
  { id: "guide-crates-link", href: CratesPackage, label: "crates.io", mark: LinkMarks.crates },
  { id: "guide-author-link", href: AuthorProfile, label: "@sbkingio", mark: LinkMarks.x },
] as const

const GetIt = <Msg>(h: Html.H<Msg>, args: OwnersManualArgs<Msg>) =>
  h.section
    .class("om-get")
    .attr("aria-label", "Install and links")
    .children(
      ...installLines.map(({ target, label, command }) => {
        const copied = args.copiedTarget === target

        return h.div
          .key(target)
          .class("om-get-line")
          .children(
            h.span.class("om-get-label").children(label),
            h.code.children(command),
            h.button
              .class("om-copy", copied && "is-copied")
              .attrs({
                type: "button",
                id: `guide-copy-${target}`,
                "aria-label": copied ? `Copied ${command}` : `Copy ${command}`,
              })
              .onMount(MountCopyButton({ text: command, target }).pipe(Mount.map(args.messages.onCopied)))
              .children(copied ? "Copied" : "Copy")
          )
      }),
      h.nav
        .key("links")
        .class("om-get-links")
        .attr("aria-label", "Project links")
        .children(
          projectLinks.map(({ id, href, label, mark }) =>
            h.a
              .key(id)
              .class("om-get-link")
              .attrs({ id, href, target: "_blank", rel: "noopener noreferrer" })
              .children(
                h.svg.attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" }).children(h.path.attr("d", mark)),
                h.span.children(label)
              )
          )
        )
    )

const Overview = <Msg>(h: Html.H<Msg>, args: OwnersManualArgs<Msg>) =>
  h.div
    .class("om-spread")
    .children(
      h.section
        .class("om-leaf", "is-verso")
        .children(
          h.h2.class("manual-cover-title", "om-cover-title").children("OWNER'S MANUAL"),
          h.p.class("om-band").children(h.span.children("FORKSCRIPT MODEL FS-02"), " ", h.span.children("VM REV 2.0")),
          h.p
            .class("om-lead")
            .children(
              "ForkScript adds multi-shot algebraic effects to JavaScript and TypeScript. Running code can pause mid-loop, and that same moment can be resumed as many times as you like."
            ),
          GetIt(h, args),
          h.dl
            .class("om-specs")
            .children(
              h.div.children(
                h.dt.children("Effects"),
                h.dd.children(
                  "Code calls an effect and waits. The handler can resume it zero times to prune, once to step, or many times to fork."
                )
              ),
              h.div.children(
                h.dt.children("Handlers"),
                h.dd.children(
                  "Swappable guest-level handlers decide how a program runs. Change the handler and the program keeps its source."
                )
              ),
              h.div.children(
                h.dt.children("Timelines"),
                h.dd.children(
                  "Objects the program creates are isolated per fork, copy-on-write in the Rust VM. Shared cells stay shared on purpose."
                )
              )
            )
        ),
      h.section
        .class("om-leaf", "is-recto")
        .children(
          ForkFigure(h),
          h.dl
            .class("om-specs")
            .children(
              h.div.children(
                h.dt.children("Engines"),
                h.dd.children("One VM in TypeScript and one in pure Rust, run against the same conformance suites.")
              ),
              h.div.children(
                h.dt.children("Sandbox"),
                h.dd.children(
                  "A confined ES/TS subset with async/await, classes, generators, Map and Set. No eval, Proxy or #private. No fetch, fs or timers unless the host provides them. ",
                  outboundLink(h, "guide-support-matrix-link", supportMatrix, "Support matrix ↗")
                )
              )
            ),
          h.button
            .class("om-service")
            .attrs({ type: "button", id: "guide-open-service-bay" })
            .on("click", args.messages.onOpenServiceBay())
            .children(
              h.span.class("om-service-ask").children("Deploying with Effect?"),
              " ",
              h.span.children("Open the Alchemy Installation Guide →")
            )
        )
    )

const PlainCode = <Msg>(h: Html.H<Msg>, args: OwnersManualArgs<Msg>) => {
  const spec = programSpecs[args.programId]
  const call = `${spec.effectName}.${spec.forkMethod}`

  return h.section
    .class("om-page")
    .children(
      ...ChapterHeading(
        h,
        1,
        args.isPortrait
          ? `Tap CODE / SRC above to read ${spec.fnName}. It never mentions branching.`
          : `The function on the left, ${spec.fnName}, never mentions branching.`
      ),
      CodeFigure(h, spec),
      h.p
        .class("om-detail")
        .children(
          "It is plain JavaScript: no recursion, no manual cloning, no undo stack. At ",
          h.code.children(call),
          " it pauses and asks the patched handler what to do next. ",
          h.code.children(`${spec.effectName}.${spec.recordMethod}`),
          " pauses the same way to report each step."
        )
    )
}

const PatchCables = <Msg>(h: Html.H<Msg>, args: OwnersManualArgs<Msg>) =>
  h.section
    .class("om-page")
    .children(
      ...ChapterHeading(h, 2, "Move one cable to change how the code runs."),
      CableFigure(h, args.wiring),
      LiveExpression(h, args.handlerExpression),
      h.p
        .class("om-detail")
        .children(
          "BRANCH ALL explores every path; A* goes best-first. MONTE CARLO samples. SINGLE RUN steps and rewinds. Watch the fork count."
        )
    )

const PruneTrace = <Msg>(h: Html.H<Msg>, args: OwnersManualArgs<Msg>) => {
  const spec = programSpecs[args.programId]

  return h.section
    .class("om-page")
    .children(
      ...ChapterHeading(h, 3, "Forks that fall below LIMIT are dropped."),
      LimitFigure(h, spec, args.budgetLimit),
      LiveExpression(h, args.handlerExpression),
      h.p
        .class("om-detail")
        .children(
          "The orange cable does it mid-loop, so ",
          h.code.children(spec.fnName),
          " needs no if-check. TRACE records every step."
        )
    )
}

const AppsInstall = <Msg>(h: Html.H<Msg>, isPortrait: boolean) =>
  h.section
    .class("om-page")
    .children(
      ...ChapterHeading(
        h,
        4,
        isPortrait
          ? "Ten full apps run on this VM. Tap a cartridge in the rack below to boot it."
          : "Ten full apps run on this VM. Click a cartridge in the walnut rack to boot it."
      ),
      h.ol
        .class("om-apps")
        .children(
          works.map((work) =>
            h.li
              .key(work.id)
              .children(
                h.span.class("om-chip").style({ backgroundColor: work.accent }).attr("aria-hidden", "true"),
                h.span.class("om-app-name").children(work.name),
                " ",
                h.span.class("om-app-kind").children(work.category)
              )
          )
        ),
      h.dl
        .class("om-install")
        .children(
          h.div.children(h.dt.children("TypeScript"), h.dd.children(h.code.children(NpmInstallCommand))),
          h.div.children(h.dt.children("Rust"), h.dd.children(h.code.children(CargoInstallCommand)))
        ),
      h.p
        .class("om-detail")
        .children(
          isPortrait
            ? "Scroll past the rack for copy buttons and the MIT specification plate."
            : "The sticky note by the rack copies either line."
        )
    )

const ChapterPage = <Msg>(h: Html.H<Msg>, step: number, args: OwnersManualArgs<Msg>) => {
  if (step === 0) {
    return Overview(h, args)
  }

  if (step === 1) {
    return PlainCode(h, args)
  }

  if (step === 2) {
    return PatchCables(h, args)
  }

  if (step === 3) {
    return PruneTrace(h, args)
  }

  return AppsInstall(h, args.isPortrait)
}

const CableControl = <Msg>(h: Html.H<Msg>, args: OwnersManualArgs<Msg>) => {
  const resolved = resolvePatch(args.wiring)
  const sampling = resolved.status === "patched" && resolved.handler === "monteCarlo"

  return h.div
    .key("cable-control")
    .class("om-controls")
    .children(
      h.button
        .class("om-control", "is-teal")
        .attrs({ type: "button", id: "guide-action-mc" })
        .on("click", args.messages.onToggleMonteCarlo())
        .children(
          h.span.class("om-led", sampling && "is-lit").attr("aria-hidden", "true"),
          sampling ? "Replug to BRANCH ALL" : "Replug to MONTE CARLO"
        )
    )
}

const LimitControl = <Msg>(h: Html.H<Msg>, args: OwnersManualArgs<Msg>) => {
  const { boostLimit, budgetLimit, messages, previousLimit, programId, traceScope } = args
  const boosted = previousLimit !== null && budgetLimit === boostLimit

  const limitLabel = boosted
    ? `Restore LIMIT to ${formatBudgetValue(programId, previousLimit)}`
    : `Raise LIMIT to ${formatBudgetValue(programId, boostLimit)}`

  return h.div
    .key("limit-control")
    .class("om-controls")
    .children(
      h.button
        .class("om-control", "is-signal")
        .attrs({ type: "button", id: "guide-action-cap" })
        .on("click", messages.onToggleLimitCap())
        .children(h.span.class("om-led", boosted && "is-lit").attr("aria-hidden", "true"), limitLabel),
      h.button
        .class("om-control", "is-teal", "is-switch")
        .attrs({ type: "button", id: "guide-action-trace", "aria-pressed": ariaBool(traceScope) })
        .on("click", messages.onToggleTrace())
        .children(
          h.span.class("om-led", traceScope && "is-lit").attr("aria-hidden", "true"),
          "TRACE",
          h.span
            .class("om-switch-state")
            .attr("aria-hidden", "true")
            .children(traceScope ? "ON" : "OFF")
        )
    )
}

const LiveControls = <Msg>(h: Html.H<Msg>, step: number, args: OwnersManualArgs<Msg>) => {
  if (step === 2) {
    return CableControl(h, args)
  }

  return step === 3 ? LimitControl(h, args) : null
}

const ChapterTabs = <Msg>(h: Html.H<Msg>, step: number, args: OwnersManualArgs<Msg>) =>
  h.header.class("om-tabs").children(
    h.nav.attr("aria-label", "Owner's Manual chapters").children(
      chapters.map((chapter, index) =>
        h.button
          .key(chapter.id)
          .class("om-tab")
          .attrs({
            type: "button",
            id: `guide-step-${index}`,
            "aria-label": `${chapter.number} ${chapter.name}`,
            "aria-current": index === step ? "page" : undefined,
          })
          .on("click", args.messages.onJumpStep(index))
          .children(
            h.span.class("om-tab-number").children(chapter.number),
            h.span.class("om-tab-name").children(chapter.name)
          )
      )
    ),
    h.button
      .class("om-close")
      .attrs({
        type: "button",
        id: "guide-close-btn",
        "aria-label": `${args.isPortrait ? "Close" : "Esc: close"} ForkScript Owner's Manual`,
        "aria-keyshortcuts": "Escape",
      })
      .on("click", args.messages.onDismiss())
      .children(args.isPortrait ? "[ CLOSE ]" : "[ ESC ]")
  )

const PrimaryAction = <Msg>(h: Html.H<Msg>, step: number, messages: OwnersManualMessages<Msg>) => {
  const next = chapters[step + 1]

  if (next === undefined) {
    return h.button
      .key("done")
      .class("om-turn", "is-primary")
      .attrs({ type: "button", id: "guide-done-btn" })
      .on("click", messages.onDismiss())
      .children("Done")
  }

  return h.button
    .key("next")
    .class("om-turn", "is-primary")
    .attrs({ type: "button", id: "guide-next-btn" })
    .on("click", messages.onStep(1))
    .children(
      step === 0 ? "Walk the hardware →" : ["Next", h.span.class("om-turn-name").children(`: ${next.name}`), " →"]
    )
}

const PageTurn = <Msg>(h: Html.H<Msg>, step: number, messages: OwnersManualMessages<Msg>) =>
  h.footer.class("om-foot").children(
    step === 0
      ? h.p
          .key("colophon")
          .class("om-colophon")
          .children(
            "Independent, MIT-licensed fork of ",
            outboundLink(h, "guide-psychoscript-link", psychoScript, "PsychoScript"),
            "."
          )
      : h.button
          .key("back")
          .class("om-turn")
          .attrs({ type: "button", id: "guide-prev-btn" })
          .on("click", messages.onStep(-1))
          .children("← Back"),
    PrimaryAction(h, step, messages)
  )

export const OwnersManual = <Msg>(h: Html.H<Msg>, args: OwnersManualArgs<Msg>) => {
  const step = Math.max(0, Math.min(lastStep, args.step))
  const chapter = chapters[step] ?? chapters[0]
  const isCover = step === 0

  return h.div
    .class("owners-manual", args.isPortrait && "is-portrait", isCover && "is-cover")
    .attrs({
      id: "guide-overlay",
      role: "dialog",
      "aria-modal": "false",
      "aria-label": "FORKSCRIPT OWNER'S MANUAL",
      "data-step": String(step + 1),
    })
    .children(
      h.svg
        .class("om-scrim")
        .attrs({ id: "guide-spotlight-svg", "aria-hidden": "true" })
        .children(
          h.path.attrs({ id: "guide-mask-path", "fill-rule": "evenodd", d: "" }).on("click", args.messages.onDismiss())
        ),
      h.div.class("om-spotlight").attrs({ id: "guide-spotlight-frame", "aria-hidden": "true" }),
      h.article
        .class("om-card")
        .attrs({ id: "guide-tour-card", tabindex: "-1" })
        .onMount(HoldManualFocus())
        .children(
          ChapterTabs(h, step, args),
          h.div
            .key(chapter.id)
            .class("om-body")
            .attrs({ role: "region", tabindex: "0", "aria-label": chapter.name })
            .children(ChapterPage(h, step, args)),
          LiveControls(h, step, args),
          PageTurn(h, step, args.messages)
        )
    )
}
