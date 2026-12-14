import { Mount, Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Queue, Schema, Stream } from "effect"

import { ExplainPopover } from "#components/explain-overlay"
import { generatorEntryLine, ReplayPointer } from "#domain/code-line-map"
import { explainTopicContent } from "#domain/explain-content"
import { highlightLines } from "#domain/highlight"
import type { Token } from "#domain/highlight"
import { SheetIdSchema } from "#domain/sheet"
import { SolveErrorKindSchema } from "#domain/solve"
import { solverCode } from "#domain/solver-source"

const INDENT = "  "

const sheetFilenames = {
  dungeon: "dungeon.js",
  wfc: "pipes.js",
  pcb: "circuit.js",
  roster: "roster.js",
}

const filenameFor = (sheet: typeof SheetIdSchema.Type) => sheetFilenames[sheet]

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

  input.setRangeText(text, start, end, "end")
  input.dispatchEvent(new Event("input", { bubbles: true }))

  if (selStart !== undefined) {
    input.setSelectionRange(selStart, selEnd ?? selStart)
  }
}

const lineRange = (input: HTMLTextAreaElement) => {
  const { value } = input
  const start = input.selectionStart === 0 ? 0 : value.lastIndexOf("\n", input.selectionStart - 1) + 1

  const endOffset =
    input.selectionEnd > input.selectionStart && value[input.selectionEnd - 1] === "\n"
      ? input.selectionEnd - 1
      : input.selectionEnd

  const found = value.indexOf("\n", endOffset)
  const end = found === -1 ? value.length : found

  return { start, end, lines: value.slice(start, end).split("\n") }
}

const indentSelection = (input: HTMLTextAreaElement, outdent: boolean) => {
  const { end, lines, start } = lineRange(input)
  const selection = input.value.slice(input.selectionStart, input.selectionEnd)
  const multi = selection.includes("\n")
  const trailing = input.selectionEnd > input.selectionStart && input.value[input.selectionEnd - 1] === "\n" ? 1 : 0

  if (outdent) {
    const next = lines.map((line) => line.replace(/^ {1,2}|^\t/u, "")).join("\n")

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
}

const editKey = (input: HTMLTextAreaElement, event: KeyboardEvent, onRun: () => void): boolean => {
  const command = event.metaKey || event.ctrlKey

  if (event.key === "Escape" && !event.isComposing) {
    const run = input.ownerDocument.querySelector<HTMLButtonElement>("#code-run")

    if (run === null) {
      input.blur()
    } else {
      run.focus()
    }

    return true
  }

  if (command && event.key === "Enter") {
    onRun()

    return true
  }

  if (event.key === "Tab" && !command && !event.altKey) {
    indentSelection(input, event.shiftKey)

    return true
  }

  if (event.key === "Enter" && !command && !event.shiftKey && !event.altKey && !event.isComposing) {
    const { value } = input
    const at = input.selectionStart
    const lineStart = at === 0 ? 0 : value.lastIndexOf("\n", at - 1) + 1
    const line = value.slice(lineStart, at)
    const indent = /^[ \t]*/u.exec(line)?.[0] ?? ""
    const opens = /[{[(]\s*$/u.test(line)
    const text = `\n${indent}${opens ? INDENT : ""}`
    replaceRange(input, at, input.selectionEnd, text, at + text.length)

    return true
  }

  return false
}

export const CodeFileSchema = Schema.Literals(["generator", "solver"])

export const CodeEditorMessage = UiSchema.TaggedEnum({
  MovedCaret: { line: Schema.Int, column: Schema.Int },
  UpdatedSource: { source: Schema.String },
  SelectedFile: { file: CodeFileSchema },
  PressedRunShortcut: {},
  ClickedRun: {},
  ClickedReset: {},
  SettledCopy: { status: Schema.Literals(["copied", "failed"]) },
  ClearedCopy: {},
  OpenedExplain: {},
  ClosedExplain: {},
})

type EditorSignal =
  | ReturnType<typeof CodeEditorMessage.MovedCaret>
  | ReturnType<typeof CodeEditorMessage.PressedRunShortcut>

const revealLine = (scroller: Element, row: HTMLElement) => {
  const { height, top } = row.getBoundingClientRect()
  const context = height > 0 ? Math.round(scroller.clientHeight / (3 * height)) : 0
  scroller.scrollTop += top - scroller.getBoundingClientRect().top - context * height
  scroller.scrollLeft = 0
}

export const AttachEditor = Mount.makeStream(
  "AttachEditor",
  { args: { source: Schema.String } },
  (node: HTMLElement, { source }) =>
    Stream.callback<EditorSignal>(
      Effect.fnUntraced(function* runAttachEditor(queue) {
        const input = node.querySelector("textarea")

        if (input === null) {
          return
        }

        if (input.value === "" && source !== "") {
          input.defaultValue = source
          input.value = source
        }

        if (input.ownerDocument.activeElement !== input) {
          const entry =
            node.querySelector<HTMLElement>(".code-line.is-error, .code-line.is-paused") ??
            node.querySelector<HTMLElement>(`[data-line="${generatorEntryLine(source)}"]`)

          const line = Number(entry?.dataset.line ?? 1)
          const offset = source.split("\n", line - 1).reduce((total, row) => total + row.length + 1, 0)
          input.setSelectionRange(offset, offset)

          if (entry !== null) {
            revealLine(node, entry)
          }
        }

        let last = ""

        const caret = () => {
          const at = input.selectionStart
          const line = input.value.slice(0, at).split("\n").length
          const prevNl = at === 0 ? -1 : input.value.lastIndexOf("\n", at - 1)
          const column = at - prevNl
          const signature = `${line}:${column}`

          if (signature === last) {
            return
          }

          last = signature
          Queue.offerUnsafe(queue, CodeEditorMessage.MovedCaret({ line, column }))
        }

        caret()

        const onKeyDown = (event: KeyboardEvent) => {
          if (
            editKey(input, event, () => {
              Queue.offerUnsafe(queue, CodeEditorMessage.PressedRunShortcut())
            })
          ) {
            event.preventDefault()
          }
        }

        const caretEvents = ["keyup", "click", "focus", "select", "input"] as const
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            input.addEventListener("keydown", onKeyDown)

            for (const type of caretEvents) {
              input.addEventListener(type, caret)
            }
          }),
          () =>
            Effect.sync(() => {
              input.removeEventListener("keydown", onKeyDown)

              for (const type of caretEvents) {
                input.removeEventListener(type, caret)
              }
            })
        )
      })
    )
)

export const AttachCopy = Mount.makeStream("AttachCopy", { args: {} }, (node: HTMLButtonElement) =>
  Stream.callback<string>(
    Effect.fnUntraced(function* listenForCopy(queue) {
      const onClick = () => {
        const text = node.closest(".code-editor")?.querySelector("textarea")?.value ?? solverCode
        Queue.offerUnsafe(queue, text)
      }

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          node.addEventListener("click", onClick)
        }),
        () =>
          Effect.sync(() => {
            node.removeEventListener("click", onClick)
          })
      )
    })
  ).pipe(
    Stream.mapEffect((text) =>
      Effect.tryPromise({
        try: () =>
          node.ownerDocument.defaultView?.navigator.clipboard.writeText(text) ??
          Promise.reject(new Error("No clipboard")),
        catch: String,
      }).pipe(
        Effect.match({
          onFailure: () => CodeEditorMessage.SettledCopy({ status: "failed" }),
          onSuccess: () => CodeEditorMessage.SettledCopy({ status: "copied" }),
        })
      )
    )
  )
)

export const FollowLine = Mount.makeStream(
  "FollowLine",
  { args: { line: Schema.NullOr(Schema.Int), file: Schema.String } },
  (node: HTMLElement, initial, changes) =>
    Stream.concat(Stream.succeed(initial), changes).pipe(
      Stream.tap(({ file, line }) =>
        Effect.sync(() => {
          const scroller = node.querySelector(".code-scroll")

          if (scroller === null) {
            return
          }

          if (file === "solver" && line === null) {
            scroller.scrollTop = 0
            scroller.scrollLeft = 0

            return
          }

          const row = node.querySelector<HTMLElement>(`[data-line="${line}"]`)

          if (row !== null) {
            revealLine(scroller, row)
          }
        })
      ),
      Stream.drain
    )
)

export const CodeFailureSchema = Schema.Struct({
  kind: SolveErrorKindSchema,
  message: Schema.String,
  line: Schema.NullOr(Schema.Int),
})

export type CodeFailure = typeof CodeFailureSchema.Type

export type CodeFile = typeof CodeFileSchema.Type

export const CopyStateSchema = Schema.Literals(["idle", "copied", "failed"])

export type CopyState = typeof CopyStateSchema.Type

export const CodeEditorPropsSchema = Schema.Struct({
  sheet: SheetIdSchema,
  pointer: Schema.optionalKey(Schema.NullOr(ReplayPointer)),
  source: Schema.String,

  edited: Schema.Boolean,

  unsaved: Schema.Boolean,

  custom: Schema.Boolean,
  failure: Schema.NullOr(CodeFailureSchema),
  running: Schema.Boolean,
})

export type CodeEditorProps = typeof CodeEditorPropsSchema.Type

export const CodeEditorModelSchema = Schema.Struct({
  line: Schema.Int,
  column: Schema.Int,
  file: CodeFileSchema,
  copyState: CopyStateSchema,
  explainOpen: Schema.Boolean,
})

export type CodeEditorModel = typeof CodeEditorModelSchema.Type

export const CodeEditorEvents = UiSchema.TaggedEnum({
  Edited: { source: Schema.String },
  RequestedRun: {},
  RequestedReset: {},
})

const CodeEditorDef = Html.component({
  name: "CodeEditor",
  props: CodeEditorPropsSchema,
  model: CodeEditorModelSchema,
  message: CodeEditorMessage,
  events: CodeEditorEvents,

  restore: false,
})

const TokenSpan = <M>(h: Html.H<M>, token: Token) =>
  token.kind === "" ? token.text : h.span.class(`t-${token.kind}`).children(token.text)

const solverHighlightedLines = highlightLines(solverCode)

const guidance = (props: CodeEditorProps) => {
  if (props.unsaved) {
    return ["UNSAVED EDIT", "Press Run Code (⌘/Ctrl+Enter) to solve with your latest edit."] as const
  }

  if (props.running) {
    return ["RUNNING", "Exploring branches in the ForkScript VM…"] as const
  }

  if (props.custom) {
    return ["CUSTOM GENERATOR", "Solving with your edited loop. Automatic rewinding remains active."] as const
  }

  return [
    "LIVE GENERATOR",
    "Edit the loop directly. Any gen.fail() call rewinds your array mutations automatically.",
  ] as const
}

const Diagnostic = CodeEditorDef.fragment((h) => {
  const { failure, unsaved } = h.props
  const [label, note] = guidance(h.props)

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

  return h.div.class("diagnostic").attrs({ role: "status", id: "code-diagnostic" }).children(h.b(label), h.span(note))
})

const SolverDiagnostic = <M>(h: Html.H<M>) =>
  h.div
    .class("diagnostic")
    .attrs({ role: "status", id: "code-diagnostic" })
    .children(
      h.b("FORKSCRIPT HANDLER"),
      h.span("The solver resumes each choice and restores the board after a failed branch.")
    )

const CodeLines = <M>(
  h: Html.H<M>,
  lines: readonly (readonly Token[])[],
  activeLine: number | null,
  errorLine: number | null,
  pausedLine: number | null
) =>
  lines.map((tokens, index) => {
    const num = index + 1
    const isError = errorLine === num
    const isActive = !isError && activeLine === num
    const paused = pausedLine === num

    const row = h.div
      .attr("data-line", String(num))
      .class("code-line", paused && "is-paused", isError && "is-error", isActive && "is-active")

    return row.children(
      h.span
        .class("code-num", isError && "is-error", isActive && "is-active")
        .attr("aria-hidden", "true")
        .children(paused && h.span.class("pointer").children("▸"), String(num)),
      tokens.length === 0 ? h.br : tokens.map((token) => TokenSpan(h, token))
    )
  })

const copyLabels = { idle: "Copy", copied: "Copied", failed: "Copy failed" }

const FileBar = CodeEditorDef.fragment((h, model: CodeEditorModel, lineCount: number) => {
  const { props } = h
  const viewingSolver = model.file === "solver"
  const generatorLabel = filenameFor(props.sheet)
  const copyLabel = copyLabels[model.copyState]

  const copy = h.button
    .class("btn", "ghost", model.copyState === "failed" && "is-error")
    .attrs({
      type: "button",
      id: "code-copy",
      title: viewingSolver ? "Copy ForkScript solver handler" : "Copy generator source",
    })
    .onMount(AttachCopy({}))
    .children(copyLabel)

  return h.div.class("code-bar").children(
    h.div
      .class("code-files")
      .attrs({ role: "group", "aria-label": "Source files" })
      .children(
        h.button
          .class("code-file-tab", "mono", !viewingSolver && "is-active")
          .attrs({
            type: "button",
            id: "code-tab-generator",
            "aria-pressed": viewingSolver ? "false" : "true",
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
            title: "solver.handler.js · ForkScript handler powering every solve",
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
      content: explainTopicContent("code", props.sheet, model.file),
      side: "bottom",
      align: "end",
      label: "Explain",
      onOpen: CodeEditorMessage.OpenedExplain(),
      onClose: CodeEditorMessage.ClosedExplain(),
    }),
    h.span.class("grow"),
    viewingSolver
      ? h.div
          .class("code-actions")
          .children(h.span.class("code-caret", "mono").children(`Read-only · ${lineCount} lines`), copy)
      : h.div.class("code-actions").children(
          h.span.class("code-caret", "mono").children(`Ln ${model.line}/${lineCount}, Col ${model.column}`),
          copy,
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
  )
})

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
    const { props } = h
    const viewingSolver = model.file === "solver"
    const lines = viewingSolver ? solverHighlightedLines : highlightLines(props.source)

    const errorLine = !viewingSolver && !props.unsaved ? (props.failure?.line ?? null) : null
    const pointer = props.pointer?.[model.file]
    const pausedLine = pointer?.line ?? null

    return h.section
      .class("code-editor")
      .onMount(FollowLine({ line: errorLine ?? pausedLine, file: model.file }))
      .attrs({
        "aria-label": viewingSolver ? "ForkScript solver handler code" : "Imperative generator code",
        "data-sheet": props.sheet,
        "data-file": model.file,
      })
      .children(
        FileBar(h, model, lines.length),
        pointer !== null &&
          pointer !== undefined &&
          h.div
            .class("paused-line")
            .attrs({ role: "status", id: "paused-line" })
            .children(`Paused at step ${props.pointer?.step} · line ${pointer.line} (${pointer.op})`),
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
                  .children(CodeLines(h, lines, null, null, pausedLine))
              )
            )
          : h.div
              .class("code-scroll")
              .onMount(AttachEditor({ source: props.source }))
              .children(
                h.div.class("code-body").children(
                  h.div.class("code-gutter-bg").attr("aria-hidden", "true"),
                  h.pre
                    .class("code-hl")
                    .attr("aria-hidden", "true")
                    .children(CodeLines(h, lines, model.line, errorLine, pausedLine)),
                  h.textarea
                    .class("code-input")
                    .attrs({
                      id: "code-input",
                      spellcheck: "false",
                      autocapitalize: "off",
                      autocomplete: "off",
                      wrap: "off",
                      "aria-label": "Generator source",
                      "aria-describedby": "code-hint code-keys",
                    })
                    .value(props.source)
                    .on("input", ({ value }) => CodeEditorMessage.UpdatedSource({ source: value }))
                )
              ),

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
