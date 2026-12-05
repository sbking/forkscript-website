/**
 * The Generator Code tab's editor and ForkScript handler inspector:
 * - `<sheet>.js`: an editable transparent `textarea` over a syntax-highlighted copy of the generator, with per-line
 *   aligned gutters, soft line wrapping (zero horizontal clipping on mobile), Run/Reset actions, and live diagnostics.
 * - `solver.handler.js`: a read-only view of the exact ForkScript solver handler (`Fx.define`, `Fx.handler`,
 *   `Fx.use`, `k.resume`, `k.abort`, `Fx.shared`) executing underneath every solve.
 *
 * The App owns the editable generator source (each sheet's draft) and hears every edit as an event; the editor owns
 * only its caret, active file view, and clipboard copy outcome.
 */
import { Mount, Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Queue, Schema, Stream } from "effect"

import { ExplainPopover } from "#components/Explain"
import { explainTopicContent } from "#domain/ExplainContent"
import { highlightLines, type Token } from "#domain/Highlight"
import { SheetId } from "#domain/Sheet"
import { SolveErrorKind } from "#domain/Solve"
import { solverCode } from "#domain/SolverSource"

const INDENT = "  "

const sheetFilenames: Readonly<Record<string, string>> = {
  dungeon: "dungeon.js",
  wfc: "pipes.js",
  pcb: "circuit.js",
  roster: "roster.js",
}

const filenameFor = (sheet: string): string => sheetFilenames[sheet] ?? `${sheet}.js`

/** Replaces a range through the browser's editing commands, so undo works and an `input` event follows. */
const replaceRange = (
  input: HTMLTextAreaElement,
  start: number,
  end: number,
  text: string,
  selStart?: number,
  selEnd?: number
) => {
  input.focus()
  input.setSelectionRange(start, end)
  if (!input.ownerDocument.execCommand("insertText", false, text)) {
    input.setRangeText(text, start, end, "end")
    input.dispatchEvent(new Event("input", { bubbles: true }))
  }
  if (selStart !== undefined) input.setSelectionRange(selStart, selEnd ?? selStart)
}

/**
 * The selected lines' range. When a selection ends right after a newline (`selectionEnd` sits at column 0 of the
 * following unselected line), exclude that following line so Tab/Shift+Tab only touch selected lines.
 */
const lineRange = (input: HTMLTextAreaElement) => {
  const value = input.value
  const start = input.selectionStart === 0 ? 0 : value.lastIndexOf("\n", input.selectionStart - 1) + 1
  const endOffset =
    input.selectionEnd > input.selectionStart && value[input.selectionEnd - 1] === "\n"
      ? input.selectionEnd - 1
      : input.selectionEnd
  const found = value.indexOf("\n", endOffset)
  const end = found < 0 ? value.length : found
  return { start, end, lines: value.slice(start, end).split("\n") }
}

/** Handles a key the editor treats specially; returns whether it did. */
const editKey = (input: HTMLTextAreaElement, event: KeyboardEvent, onRun: () => void): boolean => {
  const command = event.metaKey || event.ctrlKey
  if (event.key === "Escape" && !event.isComposing) {
    // Tab indents here, so Escape leaves the editor for its own toolbar's Run button: the keyboard stays in the
    // editor's controls, and the next Tab moves on from there.
    const run = input.ownerDocument.querySelector<HTMLButtonElement>("#code-run")
    if (run === null) input.blur()
    else run.focus()
    return true
  }
  if (command && event.key === "Enter") {
    onRun()
    return true
  }
  if (event.key === "Tab" && !command && !event.altKey) {
    const { end, lines, start } = lineRange(input)
    const selection = input.value.slice(input.selectionStart, input.selectionEnd)
    const multi = selection.includes("\n")
    const trailing = input.selectionEnd > input.selectionStart && input.value[input.selectionEnd - 1] === "\n" ? 1 : 0
    if (event.shiftKey) {
      const next = lines.map((line) => line.replace(/^ {1,2}|^\t/, "")).join("\n")
      if (multi || input.selectionEnd > input.selectionStart) {
        replaceRange(input, start, end, next, start, start + next.length + trailing)
      } else {
        const delta = lines.join("\n").length - next.length
        replaceRange(input, start, end, next, Math.max(start, input.selectionStart - delta))
      }
    } else if (multi) {
      const next = lines.map((line) => (line === "" ? line : INDENT + line)).join("\n")
      replaceRange(input, start, end, next, start, start + next.length + trailing)
    } else {
      replaceRange(input, input.selectionStart, input.selectionEnd, INDENT)
    }
    return true
  }
  if (event.key === "Enter" && !command && !event.shiftKey && !event.altKey && !event.isComposing) {
    const value = input.value
    const at = input.selectionStart
    const lineStart = at === 0 ? 0 : value.lastIndexOf("\n", at - 1) + 1
    const line = value.slice(lineStart, at)
    const indent = /^[ \t]*/.exec(line)?.[0] ?? ""
    const opens = /[{[(]\s*$/.test(line)
    const text = `\n${indent}${opens ? INDENT : ""}`
    replaceRange(input, at, input.selectionEnd, text, at + text.length)
    return true
  }
  return false
}

/** What the editor mount reports: the caret, or the run shortcut. */
export type EditorSignal =
  | { readonly _tag: "MovedCaret"; readonly line: number; readonly column: number }
  | { readonly _tag: "PressedRunShortcut" }

/**
 * Adds editing keys and caret tracking to the editor's scroll area, restores the server-rendered source as the
 * textarea's default value, and keeps the textarea's insertion point aligned with the toolbar caret on mount.
 */
export const AttachEditor = Mount.makeStream(
  "AttachEditor",
  { args: { source: Schema.String } },
  (node: HTMLElement, { source }) =>
    Stream.callback<EditorSignal>(
      Effect.fnUntraced(function* (queue) {
        const input = node.querySelector("textarea")
        if (input === null) return
        if (input.value === "" && source !== "") {
          input.defaultValue = source
          input.value = source
        }
        if (input.ownerDocument.activeElement !== input) {
          input.setSelectionRange(0, 0)
        }
        let last = ""
        const caret = () => {
          const at = input.selectionStart
          const line = input.value.slice(0, at).split("\n").length
          const prevNl = at === 0 ? -1 : input.value.lastIndexOf("\n", at - 1)
          const column = at - prevNl
          const signature = `${line}:${column}`
          if (signature === last) return
          last = signature
          Queue.offerUnsafe(queue, { _tag: "MovedCaret", line, column })
        }
        caret()
        const onKeyDown = (event: KeyboardEvent) => {
          if (editKey(input, event, () => Queue.offerUnsafe(queue, { _tag: "PressedRunShortcut" })))
            event.preventDefault()
        }
        const caretEvents = ["keyup", "click", "focus", "select", "input"] as const
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            input.addEventListener("keydown", onKeyDown)
            for (const type of caretEvents) input.addEventListener(type, caret)
          }),
          () =>
            Effect.sync(() => {
              input.removeEventListener("keydown", onKeyDown)
              for (const type of caretEvents) input.removeEventListener(type, caret)
            })
        )
      })
    )
)

/** Real clipboard write outcome for the Copy button: never reports Copied when a write is denied or unavailable. */
export type CopySignal = { readonly _tag: "Copied" } | { readonly _tag: "Failed" }

export const AttachCopy = Mount.makeStream("AttachCopy", { args: {} }, (node: HTMLButtonElement) =>
  Stream.callback<CopySignal>(
    Effect.fnUntraced(function* (queue) {
      const onClick = () => {
        const win = node.ownerDocument.defaultView
        const clip = win?.navigator?.clipboard
        if (clip !== undefined && typeof clip.writeText === "function") {
          void clip.writeText(solverCode).then(
            () => Queue.offerUnsafe(queue, { _tag: "Copied" }),
            () => Queue.offerUnsafe(queue, { _tag: "Failed" })
          )
          return
        }
        Queue.offerUnsafe(queue, { _tag: "Failed" })
      }
      yield* Effect.acquireRelease(
        Effect.sync(() => node.addEventListener("click", onClick)),
        () => Effect.sync(() => node.removeEventListener("click", onClick))
      )
    })
  )
)

/** A failed run, as the diagnostic bar shows it. */
export const CodeFailure = Schema.Struct({
  kind: SolveErrorKind,
  message: Schema.String,
  line: Schema.NullOr(Schema.Int),
})
export type CodeFailure = typeof CodeFailure.Type

export const CodeFile = Schema.Literals(["generator", "solver"])
export type CodeFile = typeof CodeFile.Type

export const CopyState = Schema.Literals(["idle", "copied", "failed"])
export type CopyState = typeof CopyState.Type

export const CodeEditorProps = Schema.Struct({
  sheet: Schema.String,
  source: Schema.String,
  /** The source differs from the sheet's own generator. */
  edited: Schema.Boolean,
  /** The source differs from what the sheet solves with: the edit last run, or the sheet's own generator. */
  unsaved: Schema.Boolean,
  /** The plate on screen came from this tab's code. */
  custom: Schema.Boolean,
  failure: Schema.NullOr(CodeFailure),
  running: Schema.Boolean,
})
export type CodeEditorProps = typeof CodeEditorProps.Type

export const CodeEditorModel = Schema.Struct({
  line: Schema.Int,
  column: Schema.Int,
  file: CodeFile,
  copyState: CopyState,
  explainOpen: Schema.Boolean,
})
export type CodeEditorModel = typeof CodeEditorModel.Type

export const CodeEditorMessage = UiSchema.TaggedEnum({
  MovedCaret: { line: Schema.Int, column: Schema.Int },
  UpdatedSource: { source: Schema.String },
  SelectedFile: { file: CodeFile },
  PressedRunShortcut: {},
  ClickedRun: {},
  ClickedReset: {},
  SettledCopy: { status: Schema.Literals(["copied", "failed"]) },
  ClearedCopy: {},
  OpenedExplain: {},
  ClosedExplain: {},
})
export type CodeEditorMessage = typeof CodeEditorMessage.Type

/** What the editor asks of the App, which owns each sheet's source. */
export const CodeEditorEvents = UiSchema.TaggedEnum({
  Edited: { source: Schema.String },
  RequestedRun: {},
  RequestedReset: {},
})
export type CodeEditorEvents = typeof CodeEditorEvents.Type

const CodeEditorDef = Html.component({
  name: "CodeEditor",
  props: CodeEditorProps,
  model: CodeEditorModel,
  message: CodeEditorMessage,
  events: CodeEditorEvents,
  // The caret is where the DOM's selection was: after Back the editor starts from `init`.
  restore: false,
})

const TokenSpan = <M>(h: Html.H<M>, token: Token) =>
  token.kind === "" ? token.text : h.span.class(`t-${token.kind}`).children(token.text)

const solverRawLines = solverCode.split("\n")
const solverHighlightedLines = highlightLines(solverCode)
const solverIndents = solverRawLines.map((line) => /^[ ]*/.exec(line)?.[0].length ?? 0)

const Diagnostic = CodeEditorDef.fragment((h) => {
  const { custom, failure, running, unsaved } = h.props
  // An edit since the last run outranks that run's failure: the error described code the buffer no longer holds.
  if (failure !== null && !unsaved) {
    return h.div
      .class("diagnostic", "is-error")
      .attrs({ role: "alert", id: "code-diagnostic" })
      .children(
        h.b(
          failure.line === null ? failure.kind.toUpperCase() : `${failure.kind.toUpperCase()} · LINE ${failure.line}`
        ),
        h.span(failure.message)
      )
  }
  // An edit made while an earlier run is in flight outranks RUNNING too: that run solves the older buffer, so the
  // footer asks for another run (the Run button still says Running…).
  return h.div
    .class("diagnostic")
    .attrs({ role: "status", id: "code-diagnostic" })
    .children(
      h.b(unsaved ? "UNSAVED EDIT" : running ? "RUNNING" : custom ? "EDITED CODE ON PLATE" : "LIVE GENERATOR"),
      h.span(
        unsaved
          ? "Click Run Code (⌘/Ctrl+Enter) to run your latest edit."
          : running
            ? "Searching branches…"
            : custom
              ? "The plate shows your edit. Rewinds stay automatic."
              : "Edit freely; gen.fail() rewinds changes automatically."
      )
    )
})

const SolverDiagnostic = <M>(h: Html.H<M>) =>
  h.div
    .class("diagnostic")
    .attrs({ role: "status", id: "code-diagnostic" })
    .children(
      h.b("FORKSCRIPT HANDLER"),
      h.span("Fx.use(search) runs generate(); failed branches rewind automatically.")
    )

const CodeLines = <M>(
  h: Html.H<M>,
  lines: ReadonlyArray<ReadonlyArray<Token>>,
  activeLine: number | null,
  errorLine: number | null,
  indents: ReadonlyArray<number> | null
) =>
  lines.map((tokens, index) => {
    const num = index + 1
    const isError = errorLine === num
    const isActive = !isError && activeLine === num
    const indent = indents?.[index] ?? 0
    const row = h.div.key(String(index)).class("code-line", isError && "is-error", isActive && "is-active")
    const styled = indents !== null && indent > 0 ? row.style({ "--indent": String(indent) }) : row
    return styled.children(
      h.span
        .class("code-num", isError && "is-error", isActive && "is-active")
        .attr("aria-hidden", "true")
        .children(String(num)),
      tokens.length === 0 ? h.br : tokens.map((token) => TokenSpan(h, token))
    )
  })

const isSheetId = Schema.is(SheetId)

export const CodeEditor = CodeEditorDef.make({
  init: () => ({ line: 1, column: 1, file: "generator" as const, copyState: "idle" as const, explainOpen: false }),
  update: {
    MovedCaret: ($, { column, line }) => $.evolve({ line, column }),
    UpdatedSource: ($, { source }) => $.emit(CodeEditorEvents.Edited({ source })),
    SelectedFile: ($, { file }) =>
      file === $.model.file
        ? $.model
        : $.evolve({ file, line: 1, column: 1, copyState: "idle" as const, explainOpen: false }),
    PressedRunShortcut: ($) => $.emit(CodeEditorEvents.RequestedRun()),
    ClickedRun: ($) => $.emit(CodeEditorEvents.RequestedRun()),
    ClickedReset: ($) => $.emit(CodeEditorEvents.RequestedReset()),
    SettledCopy: ($, { status }) => $.evolve({ copyState: status }),
    ClearedCopy: ($) => $.evolve({ copyState: "idle" as const }),
    OpenedExplain: ($) => $.evolve({ explainOpen: true }),
    ClosedExplain: ($) => $.evolve({ explainOpen: false }),
  },
  subscriptions: ({ model }) => [
    model.copyState !== "idle" &&
      Subscription.make("copy-reset", 1800, (ms) =>
        Stream.tick(`${ms} millis`).pipe(
          Stream.drop(1),
          Stream.take(1),
          Stream.map(() => CodeEditorMessage.ClearedCopy())
        )
      ),
  ],
  view: (h, model) => {
    const props = h.props
    const viewingSolver = model.file === "solver"
    const lines = viewingSolver ? solverHighlightedLines : highlightLines(props.source)
    // An edited buffer never marks a line from an earlier run's error.
    const errorLine = !viewingSolver && !props.unsaved ? (props.failure?.line ?? null) : null
    const generatorLabel = filenameFor(props.sheet)
    const copyLabel = model.copyState === "copied" ? "Copied" : model.copyState === "failed" ? "Copy failed" : "Copy"

    return h.section
      .class("code-editor")
      .attrs({
        "aria-label": viewingSolver ? "ForkScript solver handler code" : "Imperative generator code",
        "data-sheet": props.sheet,
        "data-file": model.file,
      })
      .children(
        h.div.class("code-bar").children(
          h.div
            .class("code-files")
            .attrs({ role: "group", "aria-label": "Source files" })
            .children(
              h.button
                .class("code-file-tab", "mono", !viewingSolver && "is-active")
                .attrs({
                  type: "button",
                  id: "code-tab-generator",
                  "aria-pressed": !viewingSolver ? "true" : "false",
                  title: `${generatorLabel} · ${props.edited ? "Edited generator" : "Editable imperative generator"}`,
                })
                .on("click", CodeEditorMessage.SelectedFile({ file: "generator" }))
                .children(generatorLabel, props.edited && h.span.class("code-dirty").attr("aria-label", "edited")),
              h.button
                .class("code-file-tab", "mono", viewingSolver && "is-active")
                .attrs({
                  type: "button",
                  id: "code-tab-solver",
                  "aria-pressed": viewingSolver ? "true" : "false",
                  title: "solver.handler.js · ForkScript effect handler powering every solve",
                })
                .on("click", CodeEditorMessage.SelectedFile({ file: "solver" }))
                .children("solver.handler.js")
            ),
          ExplainPopover(h, {
            key: "explain-code",
            id: "explain-code",
            open: model.explainOpen,
            ariaLabel: viewingSolver
              ? "Explain the ForkScript solver handler"
              : `Explain the ${generatorLabel} generator code`,
            content: explainTopicContent("code", isSheetId(props.sheet) ? props.sheet : "dungeon", model.file),
            side: "bottom",
            align: "end",
            compact: true,
            onOpen: CodeEditorMessage.OpenedExplain(),
            onClose: CodeEditorMessage.ClosedExplain(),
          }),
          h.span.class("grow"),
          viewingSolver
            ? h.div.class("code-actions").children(
                h.span.class("code-caret", "mono").children(`Read-only · ${lines.length} lines`),
                h.button
                  .class("btn", "ghost", model.copyState === "failed" && "is-error")
                  .attrs({
                    type: "button",
                    id: "code-copy",
                    title: "Copy ForkScript solver handler",
                  })
                  .onMount(
                    AttachCopy({}).pipe(
                      Mount.map((signal) =>
                        CodeEditorMessage.SettledCopy({ status: signal._tag === "Copied" ? "copied" : "failed" })
                      )
                    )
                  )
                  .children(copyLabel)
              )
            : h.div.class("code-actions").children(
                h.span.class("code-caret", "mono").children(`Ln ${model.line}/${lines.length}, Col ${model.column}`),
                h.button
                  .class("btn", "ghost")
                  .attrs({
                    type: "button",
                    id: "code-reset",
                    title: "Restore the sheet's own generator",
                  })
                  .disabled(!props.edited && !props.custom && props.failure === null)
                  .on("click", CodeEditorMessage.ClickedReset())
                  .children("Reset"),
                h.button
                  .class("btn", "primary")
                  .attrs({
                    type: "button",
                    id: "code-run",
                    title: "Run this generator (⌘/Ctrl ↵)",
                  })
                  .on("click", CodeEditorMessage.ClickedRun())
                  .children(props.running ? "Running…" : "Run Code")
              )
        ),
        viewingSolver
          ? h.div.class("code-scroll", "is-readonly").children(
              h.div.class("code-body").children(
                h.div.class("code-gutter-bg").attr("aria-hidden", "true"),
                h.pre
                  .class("code-hl", "is-readonly")
                  .attrs({
                    id: "code-solver-view",
                    tabindex: "0",
                    "aria-label": "ForkScript solver handler source",
                  })
                  .children(CodeLines(h, lines, null, null, solverIndents))
              )
            )
          : h.div
              .class("code-scroll")
              .onMount(
                AttachEditor({ source: props.source }).pipe(
                  Mount.map((signal) =>
                    signal._tag === "PressedRunShortcut"
                      ? CodeEditorMessage.PressedRunShortcut()
                      : CodeEditorMessage.MovedCaret({ line: signal.line, column: signal.column })
                  )
                )
              )
              .children(
                h.div.class("code-body").children(
                  h.div.class("code-gutter-bg").attr("aria-hidden", "true"),
                  h.pre
                    .class("code-hl")
                    .attr("aria-hidden", "true")
                    .children(CodeLines(h, lines, model.line, errorLine, null)),
                  h.textarea
                    .class("code-input")
                    .attrs({
                      id: "code-input",
                      spellcheck: "false",
                      autocapitalize: "off",
                      autocomplete: "off",
                      wrap: "soft",
                      "aria-label": "Generator source",
                      "aria-describedby": "code-hint code-keys",
                    })
                    .value(props.source)
                    .on("input", ({ value }) => CodeEditorMessage.UpdatedSource({ source: value }))
                )
              ),
        // The footer: what the editor and the plate say, and, right-aligned, the run key.
        h.div.class("code-foot").children(
          viewingSolver ? SolverDiagnostic(h) : Diagnostic(h),
          h.span
            .class("code-hint", "mono")
            .attr("id", "code-hint")
            .children(viewingSolver ? "Read-only" : "⌘/Ctrl+Enter to run"),
          h.span.class("sr-only").attr("id", "code-keys").children("Tab indents. Escape leaves the editor.")
        )
      )
  },
})
