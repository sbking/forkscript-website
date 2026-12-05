import { Component, Mount, UiSchema } from "@effect/ui"
import { Popover, Switch, ToggleGroup } from "@effect/ui-kit"
import { Html } from "@effect/ui/html"
import { scenarios } from "@forkscript-website/forkcheck-core"
import { Effect, Queue, Schema, Stream } from "effect"

/**
 * The model editor pane: the scenario picker and variant toggle, the model's description, a code editor (a
 * transparent `textarea` over a highlighted copy, with a line gutter), and one footer with the diff note, the Run
 * Check button and an Options popover that holds live checking, the search order and the search budget.
 *
 * A component: it owns the caret, which only it reads, so a caret move re-renders the editor and nothing else. The
 * studio owns everything a check depends on (the source, the variant, the budget, whether checks run live) and
 * hears the editor's requests as events. The highlight is memoized on the source, so a caret move or a drag
 * elsewhere never re-tokenizes it.
 *
 * The view renders the code, its highlight, every line mark and the live stack pins, so the server ships a readable
 * editor. A pin marks the line each spawned actor is on at the selected trace event, in its swimlane lane color:
 * solid while it runs, outlined while it is suspended in `m.yield` or `m.waitUntil`, dimmed once it is done. The
 * pins sit in a zero-width layer stuck to the scroll area's right edge, one 24px row per line, so they never change
 * a line's height or push the code sideways. While any pin shows, the code takes trailing room as wide as the widest
 * row of pins, so scrolling right uncovers the end of a long line. Pins on the line being edited fade and let clicks
 * through to the code. The
 * `AttachEditor` mount adds what needs the DOM: Tab and Shift+Tab indentation, auto-indent on Enter, comment
 * toggling, Cmd/Ctrl+Enter to run, caret tracking, and scrolling to a line on request. Edits go through
 * `execCommand("insertText")`, so the browser's own undo keeps working and the `input` event reports the text.
 */
import { EXPLAIN_EDITOR, walkthroughOf } from "#domain/ExplainContent"
import { highlightLines, type Token } from "#domain/Highlight"
import { laneToneOf, memoizeLast, scenarioOf, SearchOptions, Strategy, StudioFrame, Variant } from "#domain/StudioState"

import { ExplainPopover, WalkthroughPopover } from "./Explain.ts"

/**
 * A request to scroll the editor to a line. Each new `seq` is a new request; `0` is none. The editor's mount acts
 * on a `seq` it hasn't seen since it mounted: a fresh mount (a reload, Back) takes the current `seq` as seen, so it
 * never replays an old request, and a repeated request needs a new `seq`.
 */
export const RevealRequest = Schema.Struct({
  line: Schema.Int,
  focus: Schema.Boolean,
  seq: Schema.Int,
})
export type RevealRequest = typeof RevealRequest.Type

export const noReveal: RevealRequest = { line: 0, focus: false, seq: 0 }

/** What the mount reports: the caret, or the run shortcut. */
export type EditorSignal =
  | { readonly _tag: "MovedCaret"; readonly line: number; readonly column: number; readonly focused: boolean }
  | { readonly _tag: "PressedRunShortcut" }

const INDENT = "  "

interface Selection {
  readonly start: number
  readonly end: number
  readonly lines: ReadonlyArray<string>
}

const selectedLines = (input: HTMLTextAreaElement): Selection => {
  const value = input.value
  const start = value.lastIndexOf("\n", input.selectionStart - 1) + 1
  const tail =
    input.selectionEnd > input.selectionStart && value[input.selectionEnd - 1] === "\n"
      ? input.selectionEnd - 1
      : input.selectionEnd
  const found = value.indexOf("\n", tail)
  const end = found < 0 ? value.length : found
  return { start, end, lines: value.slice(start, end).split("\n") }
}

/** Replaces a range through the browser's editing commands, so undo works and an `input` event follows. */
const replaceRange = (
  input: HTMLTextAreaElement,
  start: number,
  end: number,
  text: string,
  select?: { readonly start: number; readonly end: number }
) => {
  input.focus()
  input.setSelectionRange(start, end)
  if (!document.execCommand("insertText", false, text)) {
    input.setRangeText(text, start, end, "end")
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }
  if (select !== undefined) input.setSelectionRange(select.start, select.end)
}

const rewriteLines = (input: HTMLTextAreaElement, change: (line: string) => string) => {
  const { end, lines, start } = selectedLines(input)
  const next = lines.map(change)
  const text = next.join("\n")
  if (text === lines.join("\n")) return
  const before = input.selectionStart
  const multi = lines.length > 1 || before !== input.selectionEnd
  const caret = Math.max(start, before + next[0]!.length - lines[0]!.length)
  replaceRange(input, start, end, text, multi ? { start, end: start + text.length } : { start: caret, end: caret })
}

/** Handles a key the editor treats specially; returns whether it did. */
const editKey = (input: HTMLTextAreaElement, event: KeyboardEvent, onRun: () => void): boolean => {
  const command = event.metaKey || event.ctrlKey
  if (command && event.key === "Enter") {
    onRun()
    return true
  }
  if (event.key === "Escape") {
    input.blur()
    return false
  }
  if (event.key === "Tab" && !command && !event.altKey) {
    const multi = input.value.slice(input.selectionStart, input.selectionEnd).includes("\n")
    if (event.shiftKey) rewriteLines(input, (line) => line.replace(/^ {1,2}|^\t/, ""))
    else if (multi) rewriteLines(input, (line) => (line === "" ? line : INDENT + line))
    else replaceRange(input, input.selectionStart, input.selectionEnd, INDENT)
    return true
  }
  if (command && event.key === "/") {
    const content = selectedLines(input).lines.filter((line) => line.trim() !== "")
    const commented = content.length > 0 && content.every((line) => /^\s*\/\//.test(line))
    rewriteLines(input, (line) =>
      line.trim() === "" ? line : commented ? line.replace(/^(\s*)\/\/ ?/, "$1") : line.replace(/^(\s*)/, "$1// ")
    )
    return true
  }
  if (event.key === "Enter" && !command && !event.shiftKey && !event.altKey && !event.isComposing) {
    const value = input.value
    const at = input.selectionStart
    const line = value.slice(value.lastIndexOf("\n", at - 1) + 1, at)
    const indent = /^[ \t]*/.exec(line)?.[0] ?? ""
    const opens = /[{[(]\s*$/.test(line)
    const closes = opens && /^[}\])]/.test(value.slice(input.selectionEnd))
    const text = `\n${indent}${opens ? INDENT : ""}${closes ? `\n${indent}` : ""}`
    const caret = at + 1 + indent.length + (opens ? INDENT.length : 0)
    replaceRange(input, at, input.selectionEnd, text, { start: caret, end: caret })
    return true
  }
  return false
}

/**
 * Scrolls the editor to a line, always back at the left margin: a line is revealed from its first column, so the
 * sticky gutter never covers the start of the code. A caret placed after the scroll can make the browser nudge the
 * area sideways to show it; the margin is put back once more on the next frame.
 */
export const revealLine = (scroll: HTMLElement, input: HTMLTextAreaElement, request: RevealRequest, retry = true) => {
  // On a phone the request can arrive with the Code view still hidden: reveal once it has laid out.
  if (scroll.clientHeight === 0 && retry && typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => revealLine(scroll, input, request, false))
    return
  }
  // On a phone the page scrolls: bring the editor itself into view first.
  const box = scroll.getBoundingClientRect()
  if (box.height > 0 && (box.top < 0 || box.top > window.innerHeight - 96)) scroll.scrollIntoView({ block: "start" })
  const lineHeight = Number.parseFloat(getComputedStyle(input).lineHeight) || 24
  scroll.scrollTo({ top: Math.max(0, (request.line - 1) * lineHeight - scroll.clientHeight / 3), left: 0 })
  input.scrollLeft = 0
  if (request.focus) {
    const offset =
      input.value
        .split("\n")
        .slice(0, request.line - 1)
        .join("\n").length + (request.line > 1 ? 1 : 0)
    input.focus({ preventScroll: true })
    input.setSelectionRange(offset, offset)
  }
  scroll.scrollLeft = 0
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      scroll.scrollLeft = 0
      input.scrollLeft = 0
    })
  }
}

/**
 * Marks the editor while code runs past the visible right edge (`data-more-right`), so a soft fade there says the
 * line goes on instead of looking cut off.
 */
const markOverflow = (scroll: HTMLElement) => {
  const editor = scroll.parentElement
  if (editor === null) return
  const more = scroll.scrollWidth - scroll.clientWidth - scroll.scrollLeft > 1
  if (more) editor.setAttribute("data-more-right", "")
  else editor.removeAttribute("data-more-right")
}

/**
 * Adds the editing keys, caret tracking and line reveal to the editor's scroll container.
 *
 * It also puts back the server-rendered source as the textarea's default text. Hydration adopts a server textarea,
 * writes its controlled `value` (unchanged, so skipped), then drops the element's text child, and the browser resets
 * a field the user hasn't touched to its now-empty default. Restoring the default text leaves a value the user typed
 * before hydration alone.
 */
/** Where an edit stands against the verdict on screen: waiting for Run Check, being checked, or checked. */
export type EditState = "unchecked" | "running" | "checked"

/**
 * The blurb over an edited model: the starter's description and its bug or fix no longer describe the code. It says
 * what the verdict beside it covers: an edit nothing has checked (live checking off) asks for Run Check, never claims
 * a check is running or shows the edit's results.
 */
export const editedBlurb = (name: string, state: EditState): string =>
  state === "unchecked"
    ? `Edited copy of ${name}. Click Run Check to check your edits, or Reset to restore.`
    : state === "running"
      ? `Edited copy of ${name}. Checking your code below.`
      : `Edited copy of ${name}. Showing results for your code. Use Reset to restore.`

/**
 * Keeps the blurb whole in its two lines: marks it `data-tight` while its text at the width's type size would run past
 * them, and the stylesheet sets that blurb a step smaller. Measured again as the blurb resizes or its text changes, so
 * every other scenario keeps the larger type.
 */
export const FitBlurb = Mount.make("FitBlurb", {}, (blurb: HTMLElement) =>
  Effect.callback<typeof Component.noop>(() => {
    const fit = () => {
      const text = blurb.querySelector<HTMLElement>(".blurb-text")
      if (text === null) return
      blurb.removeAttribute("data-tight")
      if (text.scrollHeight > text.clientHeight + 1) blurb.setAttribute("data-tight", "")
    }
    fit()
    const resized = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : null
    resized?.observe(blurb)
    const edited = new MutationObserver(fit)
    edited.observe(blurb, { subtree: true, childList: true, characterData: true })
    void document.fonts?.ready.then(fit)
    return Effect.sync(() => {
      resized?.disconnect()
      edited.disconnect()
    })
  })
)

export const AttachEditor = Mount.makeStream(
  "AttachEditor",
  { args: { reveal: RevealRequest, source: Schema.String } },
  (node: HTMLElement, { reveal: initial, source }, changes) =>
    Stream.callback<EditorSignal>(
      Effect.fnUntraced(function* (queue) {
        const input = node.querySelector("textarea")
        if (input === null) return
        if (input.defaultValue === "" && source !== "") input.defaultValue = source
        let last = ""
        const caret = () => {
          const value = input.value
          const at = input.selectionStart
          const line = value.slice(0, at).split("\n").length
          const column = at - value.lastIndexOf("\n", at - 1)
          const focused = document.activeElement === input && input.selectionStart === input.selectionEnd
          const signature = `${line}:${column}:${focused}`
          if (signature === last) return
          last = signature
          Queue.offerUnsafe(queue, { _tag: "MovedCaret", line, column, focused })
        }
        const onKeyDown = (event: KeyboardEvent) => {
          if (editKey(input, event, () => Queue.offerUnsafe(queue, { _tag: "PressedRunShortcut" }))) {
            event.preventDefault()
          }
        }
        const onSelectionChange = () => {
          if (document.activeElement === input) caret()
        }
        const caretEvents = ["keyup", "click", "focus", "blur", "select", "input"] as const
        const overflow = () => markOverflow(node)
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            input.addEventListener("keydown", onKeyDown)
            for (const type of caretEvents) input.addEventListener(type, caret)
            document.addEventListener("selectionchange", onSelectionChange)
            node.addEventListener("scroll", overflow, { passive: true })
            input.addEventListener("input", overflow)
            const observer = typeof ResizeObserver === "function" ? new ResizeObserver(overflow) : null
            observer?.observe(node)
            const code = node.querySelector(".ed-hl")
            if (code !== null) observer?.observe(code)
            overflow()
            return observer
          }),
          (observer) =>
            Effect.sync(() => {
              input.removeEventListener("keydown", onKeyDown)
              for (const type of caretEvents) input.removeEventListener(type, caret)
              document.removeEventListener("selectionchange", onSelectionChange)
              node.removeEventListener("scroll", overflow)
              input.removeEventListener("input", overflow)
              observer?.disconnect()
            })
        )
        // The request current at mount was made for an earlier mount, or restored from history: it is done.
        let lastSeq = initial.seq
        yield* Stream.runForEach(changes, ({ reveal }) =>
          Effect.sync(() => {
            if (reveal.seq === lastSeq || reveal.seq === 0) return
            lastSeq = reveal.seq
            revealLine(node, input, reveal)
            caret()
            markOverflow(node)
          })
        ).pipe(Effect.forkScoped)
      })
    )
)

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

/** The diff note under the editor: how many lines differ from the other variant, and where the first one is. */
export const DiffNote = Schema.Struct({ count: Schema.Int, against: Variant, firstLine: Schema.Int })
export type DiffNote = typeof DiffNote.Type

export const EditorPaneProps = Schema.Struct({
  /** The scenario the picker shows. */
  scenario: Schema.String,
  variant: Variant,
  source: Schema.String,
  edited: Schema.Boolean,
  /** The lines that differ from the other variant, marked in the gutter. */
  diffLines: Schema.Array(Schema.Int),
  diffNote: Schema.NullOr(DiffNote),
  errorLine: Schema.NullOr(Schema.Int),
  /** The model line of the selected trace event, marked in the gutter; `0` for none. */
  traceLine: Schema.Int,
  /** Every spawned actor's frame at the selected trace event: where its stack pin goes. */
  frames: Schema.Array(StudioFrame),
  /** The lane order pins are colored by, so an actor's pin matches its swimlane lane. */
  actors: Schema.Array(Schema.String),
  reveal: RevealRequest,
  live: Schema.Boolean,
  /** Whether a check of the editor's text is on its way (or about to start, while live checking waits on typing). */
  running: Schema.Boolean,
  /**
   * Whether the verdict on screen is for other text than the editor's: an edit nothing has checked yet. With live
   * checking off, the footer asks for a Run Check instead of claiming one runs.
   */
  stale: Schema.Boolean,
  options: SearchOptions,
  /** Whether the run shortcut reads ⌘↵ (Apple platforms) or Ctrl ↵. */
  apple: Schema.Boolean,
})
export type EditorPaneProps = typeof EditorPaneProps.Type

export const EditorCaret = Schema.Struct({ line: Schema.Int, column: Schema.Int, focused: Schema.Boolean })
export type EditorCaret = typeof EditorCaret.Type

export const EditorExplainTopic = Schema.Literals(["walkthrough", "editor"])
export type EditorExplainTopic = typeof EditorExplainTopic.Type

export const EditorPaneModel = Schema.Struct({
  caret: EditorCaret,
  /** Whether the Options popover is open. */
  optionsOpen: Schema.Boolean,
  /** Which inline explanation popover in the editor pane is open, if any. */
  explain: Schema.NullOr(EditorExplainTopic),
  /**
   * What the budget fields hold while the user types in them, before the value is committed (on change, blur, Enter
   * or Done). `null` shows the studio's budget, so the fields follow `props.options` whenever nobody is typing.
   */
  maxBranchesDraft: Schema.NullOr(Schema.String),
  maxDepthDraft: Schema.NullOr(Schema.String),
})
export type EditorPaneModel = typeof EditorPaneModel.Type

export const EditorPaneMessage = UiSchema.TaggedEnum({
  MovedCaret: { line: Schema.Int, column: Schema.Int, focused: Schema.Boolean },
  /** Cmd/Ctrl+Enter in the editor, and the Run button. */
  RequestedRun: {},
  ChangedScenarioSelect: { model: Schema.String },
  ToggledVariantGroup: { value: Schema.Array(Schema.String) },
  ClickedReset: {},
  UpdatedSource: { source: Schema.String },
  ClickedDiffNote: {},
  ToggledLiveSwitch: { checked: Schema.Boolean },
  RequestedOpenOptions: {},
  RequestedCloseOptions: {},
  RequestedOpenExplain: { topic: EditorExplainTopic },
  RequestedCloseExplain: { topic: EditorExplainTopic },
  ClickedActorPin: { line: Schema.Int },
  ToggledStrategyGroup: { value: Schema.Array(Schema.String) },
  TypedMaxBranches: { value: Schema.String },
  TypedMaxDepth: { value: Schema.String },
  ChangedMaxBranches: { value: Schema.String },
  ChangedMaxDepth: { value: Schema.String },
  PressedBudgetEnter: {},
})
export type EditorPaneMessage = typeof EditorPaneMessage.Type

/** What the editor asks of the studio, which owns the source, the variant and the budget. */
export const EditorPaneEvents = UiSchema.TaggedEnum({
  PickedScenario: { model: Schema.String },
  PickedVariant: { variant: Variant },
  RequestedReset: {},
  Edited: { source: Schema.String },
  RequestedReveal: { line: Schema.Int },
  RequestedRun: {},
  ToggledLive: { live: Schema.Boolean },
  PickedStrategy: { strategy: Strategy },
  EnteredMaxBranches: { value: Schema.String },
  EnteredMaxDepth: { value: Schema.String },
})
export type EditorPaneEvents = typeof EditorPaneEvents.Type

const EditorPaneDef = Html.component({
  name: "EditorPane",
  props: EditorPaneProps,
  model: EditorPaneModel,
  message: EditorPaneMessage,
  events: EditorPaneEvents,
  // The caret is where the DOM's focus and selection were: after Back the editor starts from `init`.
  restore: false,
})

const highlighted = memoizeLast(highlightLines)

/** What the studio is, in one line under the scenario bar on a phone. */
export const MOBILE_TAGLINE = "Explores schedules of mutable TypeScript actors."

const isVariant = Schema.is(Variant)
const isStrategy = Schema.is(Strategy)

const TokenSpan = <M>(h: Html.H<M>, token: Token) =>
  token.kind === "" ? token.text : h.span.class(`t-${token.kind}`).children(token.text)

const Chevron = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "0 0 10 10", "aria-hidden": "true" }).children(
    h.path.attrs({
      d: "M2 3.75 5 6.75l3-3",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.4",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    })
  )

const lineClasses = (props: EditorPaneProps, diffLines: ReadonlySet<number>, caret: EditorCaret, line: number) => [
  diffLines.has(line) && "is-diff",
  props.errorLine === line && "is-error",
  caret.focused && caret.line === line && "is-active",
  props.traceLine === line && "is-trace",
]

const variants = ["buggy", "fixed"] as const
const strategies = ["bfs", "dfs"] as const

const HeadBar = EditorPaneDef.fragment((h, model: EditorPaneModel) => {
  const props = h.props
  const scenario = scenarioOf(props.scenario)
  return h.div
    .class("pane-head")
    .attrs({ "data-rhythm-surface": "chrome", "data-rhythm-label": "editor-head" })
    .children(
      h.label.class("select").children(
        h.span.class("visually-hidden").children("Scenario"),
        h.select
          .id("model")
          .value(scenario.meta.id)
          .on("change", ({ value }) => EditorPaneMessage.ChangedScenarioSelect({ model: value }))
          .children(
            scenarios.map((entry) => h.option.key(entry.meta.id).attr("value", entry.meta.id).children(entry.meta.name))
          ),
        Chevron(h)
      ),
      ToggleGroup(h, {
        key: "variant",
        props: { value: [props.variant], items: variants.map((value) => ({ value })) },
        onEmit: ({ value }) => EditorPaneMessage.ToggledVariantGroup({ value }),
        view: (toggleGroup) =>
          toggleGroup
            .root(h.div.class("seg", "seg-variant").attrs({ id: "variant", "aria-label": "Variant" }))
            .children(
              variants.map((variant) =>
                toggleGroup
                  .item({ element: h.button.key(variant).attr("data-variant", variant), value: variant })
                  .children(variant === "buggy" ? "Buggy" : "Fixed")
              )
            ),
      }),
      h.span.class("grow"),
      props.edited && h.span.class("file", "is-edited").attr("title", "You changed this model").children("Edited"),
      h.button
        .class("text-btn")
        .attrs({
          id: "reset",
          type: "button",
          title: "Discard your edits and restore the bundled model",
          hidden: props.edited ? undefined : "",
        })
        .on("click", EditorPaneMessage.ClickedReset())
        .children("Reset"),
      ExplainPopover(h, {
        key: "explain-editor",
        id: "explain-editor",
        open: model.explain === "editor",
        ariaLabel: "Explain the model code and ForkScript API",
        content: EXPLAIN_EDITOR,
        side: "bottom",
        align: "end",
        onOpen: EditorPaneMessage.RequestedOpenExplain({ topic: "editor" }),
        onClose: EditorPaneMessage.RequestedCloseExplain({ topic: "editor" }),
      })
    )
})

const statusText: Record<StudioFrame["status"], string> = {
  running: "running",
  yielded: "suspended at check.yield",
  waiting: "blocked in check.waitUntil",
  done: "done",
}

/** A pin's tooltip: the actor, what it is doing, its line, and its captured locals. */
export const pinTitle = (frame: StudioFrame): string => {
  const locals = (frame.locals ?? []).map((local) => `${local.name}: ${local.value}`)
  return [`${frame.actor} · ${statusText[frame.status]} · Ln ${frame.line}`, ...locals].join("\n")
}

/** The frames with a known line, grouped by line in lane order, live actors before finished ones. */
export const pinRows = (
  frames: ReadonlyArray<StudioFrame>,
  actors: ReadonlyArray<string>
): ReadonlyArray<{ readonly line: number; readonly frames: ReadonlyArray<StudioFrame> }> => {
  const byLine = new Map<number, Array<StudioFrame>>()
  for (const frame of frames) {
    if (frame.line <= 0) continue
    const row = byLine.get(frame.line) ?? []
    row.push(frame)
    byLine.set(frame.line, row)
  }
  const rank = (frame: StudioFrame) => (frame.status === "done" ? 1000 : 0) + Math.max(0, actors.indexOf(frame.actor))
  return [...byLine.entries()]
    .sort(([a], [b]) => a - b)
    .map(([line, row]) => ({ line, frames: row.sort((a, b) => rank(a) - rank(b)) }))
}

/** A pin's width: 7px padding and a 1px border each side, a 6px dot, a 5px gap, and its name in 11.5px monospace. */
export const pinWidth = (frame: StudioFrame): number => Math.ceil(16 + 6 + 5 + frame.actor.length * 6.9)

/**
 * The trailing room the code needs so its longest line can scroll clear of the pins: the widest row of pins, its
 * 4px gaps, and the row's 12px inset, with 8px to spare. 0 without pins.
 */
export const pinPadOf = (rows: ReturnType<typeof pinRows>): number =>
  rows.reduce(
    (widest, row) =>
      Math.max(
        widest,
        row.frames.reduce((width, frame) => width + pinWidth(frame), 0) + 4 * (row.frames.length - 1) + 20
      ),
    0
  )

/**
 * The live stack pins, one 24px row per pinned line, in a layer stuck to the visible right edge of the code. A row
 * on the focused caret's line fades and lets the pointer through, so a click there places the caret.
 */
const Pins = EditorPaneDef.fragment((h, caret: EditorCaret, rows: ReturnType<typeof pinRows>) => {
  const props = h.props
  return h.div
    .class("ed-pins")
    .attrs({ id: "ed-pins", role: "group", "aria-label": "Live actor stacks" })
    .children(
      rows.map((row) =>
        h.div
          .key(String(row.line))
          .class("ed-pin-row", caret.focused && caret.line === row.line && "is-caret-line")
          .style({ "--pin-line": String(row.line - 1) })
          .children(
            row.frames.map((frame) =>
              h.button
                .key(String(frame.actorId))
                .class("ed-pin", laneToneOf(props.actors, frame.actor), `is-${frame.status}`)
                .attrs({
                  type: "button",
                  title: pinTitle(frame),
                  "data-actor": frame.actor,
                  "data-actor-id": String(frame.actorId),
                  "data-status": frame.status,
                  "data-line": String(frame.line),
                  "aria-label": `${frame.actor} ${statusText[frame.status]} on line ${frame.line}`,
                })
                .on("click", EditorPaneMessage.ClickedActorPin({ line: frame.line }))
                .children(h.i.class("lane-dot"), frame.actor)
            )
          )
      )
    )
})

const Code = EditorPaneDef.fragment((h, caret: EditorCaret) => {
  const props = h.props
  const lines = highlighted(props.source)
  const diffLines = new Set(props.diffLines)
  const rows = pinRows(props.frames, props.actors)
  const pinPad = pinPadOf(rows)
  return h.div
    .class("editor")
    .id("editor")
    .style(pinPad === 0 ? {} : { "--pin-pad": `${pinPad}px` })
    .children(
      h.div
        .class("ed-scroll")
        .attrs({ "data-rhythm-surface": "scroll", "data-rhythm-label": "editor" })
        .onMount(
          AttachEditor({ reveal: props.reveal, source: props.source }).pipe(
            Mount.map((signal) =>
              signal._tag === "PressedRunShortcut"
                ? EditorPaneMessage.RequestedRun()
                : EditorPaneMessage.MovedCaret({ line: signal.line, column: signal.column, focused: signal.focused })
            )
          )
        )
        .children(
          h.div
            .class("ed-gutter")
            .attrs({ "aria-hidden": "true", "data-rhythm-audit": "true" })
            .children(
              lines.map((_, index) =>
                h.div.class("ed-num", ...lineClasses(props, diffLines, caret, index + 1)).children(String(index + 1))
              )
            ),
          h.div.class("ed-code").children(
            h.pre
              .class("ed-hl")
              .attrs({ "aria-hidden": "true", "data-rhythm-audit": "true" })
              .children(
                lines.map((tokens, index) =>
                  h.div
                    .class("ed-line", ...lineClasses(props, diffLines, caret, index + 1))
                    .children(tokens.length === 0 ? "​" : tokens.map((token) => TokenSpan(h, token)))
                )
              ),
            h.textarea
              .class("ed-input")
              .attrs({
                spellcheck: "false",
                autocapitalize: "off",
                autocomplete: "off",
                autocorrect: "off",
                wrap: "off",
                "aria-label": "TypeScript model source",
              })
              .value(props.source)
              .on("input", ({ value }) => EditorPaneMessage.UpdatedSource({ source: value }))
          ),
          Pins(h, caret, rows)
        )
    )
})

const OptionsIcon = <M>(h: Html.H<M>) =>
  h.svg.attrs({ viewBox: "0 0 16 16", "aria-hidden": "true" }).children(
    h.path.attrs({
      d: "M2.5 4.5h7M12.5 4.5h1M2.5 11.5h1M6.5 11.5h7",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.4",
      "stroke-linecap": "round",
    }),
    h.circle.attrs({ cx: "11", cy: "4.5", r: "1.6", fill: "none", stroke: "currentColor", "stroke-width": "1.4" }),
    h.circle.attrs({ cx: "5", cy: "11.5", r: "1.6", fill: "none", stroke: "currentColor", "stroke-width": "1.4" })
  )

/**
 * The Options popover: live checking, the search order and the search budget. Out of the way until asked for;
 * Escape, a press outside, or its Done button close it.
 */
const budgetEnter = ({ key }: { readonly key: string }) =>
  key === "Enter" ? EditorPaneMessage.PressedBudgetEnter() : undefined

const SearchOptionsPopover = EditorPaneDef.fragment((h, model: EditorPaneModel) => {
  const props = h.props
  const open = model.optionsOpen
  return Popover(h, {
    key: "search-options",
    props: { open, id: "search-options", side: "top", align: "end", sideOffset: 8, collisionPadding: 12 },
    onEmit: {
      RequestedOpen: () => EditorPaneMessage.RequestedOpenOptions(),
      RequestedClose: () => EditorPaneMessage.RequestedCloseOptions(),
      Settled: () => undefined,
    },
    view: (popover) =>
      h.span.class("opt-anchor").children(
        popover
          .trigger({
            element: h.button.class("opt-btn").attrs({ id: "search-options-btn", type: "button" }),
          })
          .children(OptionsIcon(h), h.span.children("Options")),
        popover.portal(h.div.class("opt-portal").attr("data-rhythm-ignore", "true"))?.children(
          popover.positioner(h.div.class("opt-positioner")).children(
            popover.popup(h.div.class("opt-popup")).children(
              popover.title(h.h2.class("opt-title")).children("Search options"),
              h.div.class("opt-row").children(
                Switch(h, {
                  props: { checked: props.live },
                  onToggle: ({ checked }) => EditorPaneMessage.ToggledLiveSwitch({ checked }),
                  view: (parts) =>
                    h.label
                      .class("switch")
                      .attrs({ id: "live-wrap" })
                      .children(
                        parts
                          .root(h.button.class("switch-track").id("live"))
                          .children(parts.thumb(h.span.class("switch-thumb"))),
                        h.span.children("Live check")
                      ),
                }),
                h.span.class("opt-hint").children("Check again as you type")
              ),
              h.div.class("opt-row").children(
                h.span.class("opt-label").children("Search order"),
                ToggleGroup(h, {
                  key: "strategy",
                  props: { value: [props.options.strategy], items: strategies.map((value) => ({ value })) },
                  onEmit: ({ value }) => EditorPaneMessage.ToggledStrategyGroup({ value }),
                  view: (toggleGroup) =>
                    toggleGroup
                      .root(h.div.class("seg", "seg-sm").attrs({ id: "strategy", "aria-label": "Search order" }))
                      .children(
                        strategies.map((strategy) =>
                          toggleGroup
                            .item({
                              element: h.button.key(strategy).attrs({
                                "data-strategy": strategy,
                                title:
                                  strategy === "bfs"
                                    ? "Breadth first: finds the shortest failing path within budget"
                                    : "Depth first: follows each path to its end before the next",
                              }),
                              value: strategy,
                            })
                            .children(strategy.toUpperCase())
                        )
                      ),
                })
              ),
              // Each field keeps what is typed in it as a draft, and commits it on change (which blur fires), Enter
              // or Done, so a half-typed number never snaps back to the budget.
              h.label.class("opt-row", "field").children(
                h.span.class("opt-label").children("Max branches"),
                h.input
                  .attrs({ id: "max-branches", type: "number", inputmode: "numeric", min: "1", step: "1" })
                  .value(model.maxBranchesDraft ?? String(props.options.maxBranches))
                  .on("input", ({ value }) => EditorPaneMessage.TypedMaxBranches({ value }))
                  .on("change", ({ value }) => EditorPaneMessage.ChangedMaxBranches({ value }))
                  .on("keydown", budgetEnter)
              ),
              h.label.class("opt-row", "field").children(
                h.span.class("opt-label").children("Max depth"),
                h.input
                  .attrs({ id: "max-depth", type: "number", inputmode: "numeric", min: "0", step: "1" })
                  .value(model.maxDepthDraft ?? String(props.options.maxDepth))
                  .on("input", ({ value }) => EditorPaneMessage.TypedMaxDepth({ value }))
                  .on("change", ({ value }) => EditorPaneMessage.ChangedMaxDepth({ value }))
                  .on("keydown", budgetEnter)
              ),
              h.div
                .class("opt-foot")
                .children(popover.close(h.button.class("opt-done").attr("id", "search-options-done")).children("Done"))
            )
          )
        )
      ),
  })
})

/** The diff note's count: `1 line highlighted`, `3 lines highlighted`. */
export const highlightedCount = (count: number): string => `${count} ${count === 1 ? "line" : "lines"} highlighted`

/**
 * The editor's one footer: on the left, how the model differs from its other variant (a jump to the first changed
 * line), or how an edit is being checked; on the right, Run Check and the Options popover. Run Check stays quiet
 * while live checking keeps the verdict current, and stands out once a press is what the verdict needs.
 */
const Foot = EditorPaneDef.fragment((h, model: EditorPaneModel) => {
  const props = h.props
  const note = props.diffNote
  const primary = props.edited || !props.live
  return h.div
    .class("editor-foot")
    .attrs({ "data-rhythm-surface": "chrome", "data-rhythm-label": "editor-foot", "data-rhythm-dock-align": "" })
    .children(
      props.edited
        ? h.span
            .class("edit-note")
            .attr("id", "edit-note")
            .children(
              props.running
                ? "Checking your edit…"
                : props.stale
                  ? "Edited · click Run Check"
                  : props.live
                    ? "Edited, checks as you type"
                    : "Edited, live check off"
            )
        : note !== null &&
            h.button
              .class("text-btn", "diffnote")
              .attrs({ id: "diffnote", type: "button" })
              .on("click", EditorPaneMessage.ClickedDiffNote())
              // The gutter marks what the fix changes and the statement a changed comment explains, which may read the
              // same in both variants: the note counts the highlighted lines, not lines whose text differs.
              .attrs({
                "aria-label": `${highlightedCount(note.count)}, compared with ${note.against}`,
                title: `Lines the ${note.against} variant changes, with the code their comments explain`,
              })
              .children(
                h.span.class("label-desktop").children(highlightedCount(note.count)),
                // A phone keeps the note, Run Check and Options on one row.
                h.span.class("label-mobile").children(highlightedCount(note.count))
              ),
      h.span.class("grow"),
      h.button
        .class("run", primary && "is-primary")
        .attrs({ id: "run", type: "button", title: `Check this model now (${props.apple ? "⌘↵" : "Ctrl ↵"})` })
        .on("click", EditorPaneMessage.RequestedRun())
        .children(
          h.span.id("run-label").children(props.running ? "Running…" : "Run Check"),
          h.kbd.id("run-kbd").children(props.apple ? "⌘↵" : "Ctrl ↵")
        ),
      SearchOptionsPopover(h, model)
    )
})

/** The one chosen value of a single-choice toggle group, or `undefined` when its pressed item was pressed again. */
const chosen = <A extends string>(value: ReadonlyArray<string>, is: (value: unknown) => value is A): A | undefined => {
  const first = value[0]
  return first !== undefined && is(first) ? first : undefined
}

/** A typed budget the studio would take: a whole number at or above `minimum`, else `null`. */
export const budgetValue = (draft: string, minimum: number): number | null => {
  const parsed = Number(draft)
  return draft.trim() !== "" && Number.isFinite(parsed) && Math.trunc(parsed) >= minimum ? Math.trunc(parsed) : null
}

const anyUpdate = EditorPaneDef.update(($) => $.model)
type Up = Parameters<typeof anyUpdate>[0]

/**
 * Commits the budget drafts (with `patch` applied first): each valid one that differs from the studio's budget is
 * entered, which checks again, and every draft clears, so the fields show the studio's budget once more. An invalid
 * draft is dropped and the field shows the budget it had.
 */
const commitBudget = (
  $: Up,
  patch: { readonly optionsOpen?: boolean; readonly maxBranchesDraft?: string; readonly maxDepthDraft?: string }
) => {
  const branchesDraft = patch.maxBranchesDraft ?? $.model.maxBranchesDraft
  const depthDraft = patch.maxDepthDraft ?? $.model.maxDepthDraft
  const options = $.props.options
  const branches = branchesDraft === null ? null : budgetValue(branchesDraft, 1)
  const depth = depthDraft === null ? null : budgetValue(depthDraft, 0)
  const events: Array<EditorPaneEvents> = []
  if (branches !== null && branches !== options.maxBranches) {
    events.push(EditorPaneEvents.EnteredMaxBranches({ value: String(branches) }))
  }
  if (depth !== null && depth !== options.maxDepth) {
    events.push(EditorPaneEvents.EnteredMaxDepth({ value: String(depth) }))
  }
  const next = $.evolve({
    optionsOpen: patch.optionsOpen ?? $.model.optionsOpen,
    maxBranchesDraft: null,
    maxDepthDraft: null,
  })
  return events.length === 0 ? next : next.emit(...events)
}

export const EditorPane = EditorPaneDef.make({
  init: () => ({
    caret: { line: 1, column: 1, focused: false },
    optionsOpen: false,
    explain: null,
    maxBranchesDraft: null,
    maxDepthDraft: null,
  }),
  update: {
    MovedCaret: ($, caret) => $.evolve({ caret: { line: caret.line, column: caret.column, focused: caret.focused } }),
    RequestedRun: ($) => $.emit(EditorPaneEvents.RequestedRun()),
    ChangedScenarioSelect: ($, { model }) => $.emit(EditorPaneEvents.PickedScenario({ model })),
    ToggledVariantGroup: ($, { value }) => {
      const variant = chosen(value, isVariant)
      return variant === undefined || variant === $.props.variant
        ? $.model
        : $.emit(EditorPaneEvents.PickedVariant({ variant }))
    },
    ClickedReset: ($) => $.emit(EditorPaneEvents.RequestedReset()),
    UpdatedSource: ($, { source }) => $.emit(EditorPaneEvents.Edited({ source })),
    ClickedDiffNote: ($) =>
      $.props.diffNote === null
        ? $.model
        : $.emit(EditorPaneEvents.RequestedReveal({ line: $.props.diffNote.firstLine })),
    ToggledLiveSwitch: ($, { checked }) => $.emit(EditorPaneEvents.ToggledLive({ live: checked })),
    // Opening starts from the studio's budget; closing (Escape, a press outside, Done) commits what was typed.
    RequestedOpenOptions: ($) =>
      $.evolve({ optionsOpen: true, explain: null, maxBranchesDraft: null, maxDepthDraft: null }),
    RequestedCloseOptions: ($) => commitBudget($, { optionsOpen: false }),
    RequestedOpenExplain: ($, { topic }) => $.evolve({ explain: topic, optionsOpen: false }),
    RequestedCloseExplain: ($, { topic }) => ($.model.explain === topic ? $.evolve({ explain: null }) : $.model),
    ClickedActorPin: ($, { line }) => $.emit(EditorPaneEvents.RequestedReveal({ line })),
    ToggledStrategyGroup: ($, { value }) => {
      const strategy = chosen(value, isStrategy)
      return strategy === undefined || strategy === $.props.options.strategy
        ? $.model
        : $.emit(EditorPaneEvents.PickedStrategy({ strategy }))
    },
    TypedMaxBranches: ($, { value }) => $.evolve({ maxBranchesDraft: value }),
    TypedMaxDepth: ($, { value }) => $.evolve({ maxDepthDraft: value }),
    ChangedMaxBranches: ($, { value }) => commitBudget($, { maxBranchesDraft: value }),
    ChangedMaxDepth: ($, { value }) => commitBudget($, { maxDepthDraft: value }),
    PressedBudgetEnter: ($) => commitBudget($, {}),
  },
  view: (h, model) => {
    const props = h.props
    const scenario = scenarioOf(props.scenario)
    const variantSource = props.variant === "buggy" ? scenario.buggy : scenario.fixed
    // The starter's description and its bug or fix describe the bundled model, not the user's edit of it.
    const editedNote = editedBlurb(
      scenario.meta.name,
      props.running ? "running" : props.stale ? "unchecked" : "checked"
    )
    return h.section
      .class("pane", "pane-editor")
      .attr("aria-label", "Model editor")
      .children(
        HeadBar(h, model),
        // A phone shows the scenario bar first: on the Trace view, one line under it says what the studio is.
        h.p.class("mobile-tagline").children(MOBILE_TAGLINE),
        h.div
          .class("blurb-band")
          .attrs({
            "data-rhythm-surface": "chrome",
            "data-rhythm-label": "blurb",
            "data-rhythm-snap": "",
          })
          .children(
            h.p
              .class("blurb")
              .attrs({
                title: props.edited
                  ? editedNote
                  : `${scenario.meta.blurb} ${props.variant === "buggy" ? "Buggy" : "Fixed"}: ${variantSource.summary}`,
              })
              .onMount(FitBlurb())
              .children(
                props.edited
                  ? h.span.class("blurb-text").children(h.span.class("blurb-variant", "is-edited").children(editedNote))
                  : h.span
                      .class("blurb-text")
                      .children(
                        h.span.id("blurb").children(scenario.meta.blurb),
                        " ",
                        h.span
                          .class("blurb-variant", props.variant === "buggy" ? "is-buggy" : "is-fixed")
                          .children(
                            h.b.children(props.variant === "buggy" ? "Buggy: " : "Fixed: "),
                            variantSource.summary
                          )
                      )
              ),
            WalkthroughPopover(h, {
              open: model.explain === "walkthrough",
              walkthrough: walkthroughOf(scenario.meta.id),
              edited: props.edited,
              onOpen: EditorPaneMessage.RequestedOpenExplain({ topic: "walkthrough" }),
              onClose: EditorPaneMessage.RequestedCloseExplain({ topic: "walkthrough" }),
            })
          ),
        Code(h, model.caret),
        Foot(h, model)
      )
  },
})
