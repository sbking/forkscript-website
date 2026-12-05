import { Component, Mount } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema, Stream } from "effect"

/**
 * The PR under review, as the desk shows it: line numbers, syntax colour, the fix's added lines marked `+` on a green
 * wash and the submitted lines it removed marked `−` on a crimson wash where they were, and the line the selected
 * order is on at the current step, lit in phosphor amber with the lane that ran it. A removed line has no number and
 * no `data-line`: the numbers, and the lit line, are the fixed file's own.
 *
 * Its own component so the line it follows has a home: `FollowLine` scrolls the lit line into the reel's view as a
 * replay steps through it, and nothing else on the page reads the DOM.
 */
import { pad2 } from "#domain/Playback"

export const CodeLine = Schema.Struct({
  text: Schema.String,
  mark: Schema.Literals(["same", "added", "removed"]),
})
export type CodeLine = typeof CodeLine.Type

export const CodeReelProps = Schema.Struct({
  file: Schema.String,
  lines: Schema.Array(CodeLine),
  /** The line the current step ran on, the lane that ran it, and the step. */
  active: Schema.NullOr(Schema.Struct({ line: Schema.Int, lane: Schema.Int, tick: Schema.Int, fault: Schema.Boolean })),
  /** Optional fault-origin line pinned in crimson while the playhead sits on a later step (e.g. Checkout t09 vs t13). */
  fault: Schema.optional(Schema.NullOr(Schema.Struct({ line: Schema.Int, lane: Schema.Int, tick: Schema.Int }))),
  /** Lines the fix removed, for the diff summary. */
  removed: Schema.Int,
  /**
   * Whether the reel follows the lit line. A fix just applied, at rest, opens at its first changed code line with a
   * hunk bar above; a replay or a picked step follows the lit line.
   */
  follow: Schema.Boolean,
})
export type CodeReelProps = typeof CodeReelProps.Type

export const CodeReelModel = Schema.Struct({})
export type CodeReelModel = typeof CodeReelModel.Type

/**
 * Scrolls the reel so the lit line shows whole, with a line of context on either side: when the reel mounts, when
 * the lit line moves, and when the PR's lines change under it (the fix applied, an edit explored). The scroll lands on
 * a whole line, so the line at the edge is never cut in half.
 *
 * When it isn't following (`follow` false), the reel rests at its first line.
 *
 * The reel's args change in the commit that patches its lines, before the new lines are in place, so the scroll
 * waits for the next frame, when they are.
 */
export const FollowLine = Mount.make(
  "FollowLine",
  { args: { line: Schema.NullOr(Schema.Int), lines: Schema.Int, follow: Schema.Boolean } },
  (node: HTMLElement, args, changes) => {
    const afterCommit = (run: () => void) => {
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(run)
      else queueMicrotask(run)
    }
    const syncHunk = () => {
      const hunk = node.parentElement?.querySelector<HTMLButtonElement>("#diff-hunk") ?? null
      if (hunk === null) return
      const isDiff = node.parentElement?.classList.contains("is-diff") ?? false
      if (!isDiff || node.scrollTop <= 2) {
        hunk.hidden = true
        return
      }
      const rows = [...node.querySelectorAll<HTMLElement>(".code-line")]
      let hiddenAdd = 0
      let hiddenDel = 0
      let hiddenCodeChanges = 0
      let firstVisibleLine: number | null = null
      for (const row of rows) {
        if (row.offsetTop + row.offsetHeight <= node.scrollTop + 4) {
          const added = row.classList.contains("is-added")
          const removed = row.classList.contains("is-removed")
          if (added) hiddenAdd += 1
          if (removed) hiddenDel += 1
          if (added || removed) {
            const text = row.querySelector(".code-text")?.textContent?.trim() ?? ""
            if (text !== "" && !text.startsWith("//")) hiddenCodeChanges += 1
          }
        } else if (firstVisibleLine === null) {
          const n = row.getAttribute("data-line")
          if (n !== null) firstVisibleLine = Number(n)
        }
      }
      const range =
        firstVisibleLine !== null && firstVisibleLine > 1
          ? `lines 1–${firstVisibleLine - 1} above`
          : "earlier lines above"
      const detail =
        hiddenAdd === 0 && hiddenDel === 0
          ? ""
          : hiddenCodeChanges === 0
            ? " (comments edited)"
            : ` (+${hiddenAdd} −${hiddenDel})`
      hunk.textContent = `@@ ↑ ${range}${detail} · click to view @@`
      hunk.hidden = false
    }
    const follow = ({ follow, line }: { readonly line: number | null; readonly follow: boolean }) =>
      Effect.sync(() =>
        afterCommit(() => {
          const view = node.clientHeight
          const max = Math.max(0, node.scrollHeight - view)
          if (max <= 1) {
            node.scrollTop = 0
            syncHunk()
            return
          }
          if (!follow) {
            // On a fix diff at rest, scroll straight to the first changed code line (e.g., `let inFlight = false`),
            // so the declaration, signature, removed buggy lines, guard, active step, and `finally` fit together.
            const changed = [...node.querySelectorAll<HTMLElement>(".code-line.is-added, .code-line.is-removed")]
            const codeChange =
              changed.find((row) => {
                const text = row.querySelector(".code-text")?.textContent?.trim() ?? ""
                return text !== "" && !text.startsWith("//")
              }) ??
              changed[0] ??
              null
            if (codeChange === null) {
              node.scrollTop = 0
              syncHunk()
              return
            }
            node.scrollTop = Math.min(max, Math.max(0, codeChange.offsetTop))
            syncHunk()
            return
          }
          if (line === null) {
            syncHunk()
            return
          }
          const target = node.querySelector<HTMLElement>(`[data-line="${line}"]`)
          if (target === null) {
            syncHunk()
            return
          }
          const step = Math.max(1, target.offsetHeight)
          const top = target.offsetTop
          const bottom = top + step
          let next = node.scrollTop
          if (top - step < next) next = top - step
          else if (bottom + step > next + view) next = bottom + step - view
          // Snap cleanly to a real code row's offsetTop so no line is ever sliced horizontally in half at the top edge.
          const rows = [...node.querySelectorAll<HTMLElement>(".code-line")]
          const firstTop = rows[0]?.offsetTop ?? 0
          if (next <= firstTop) {
            node.scrollTop = 0
            syncHunk()
            return
          }
          const snapped =
            next > node.scrollTop
              ? (rows.find((row) => row.offsetTop >= next)?.offsetTop ?? max)
              : ([...rows].reverse().find((row) => row.offsetTop <= next)?.offsetTop ?? 0)
          node.scrollTop = snapped <= firstTop ? 0 : Math.min(max, Math.max(0, snapped))
          syncHunk()
        })
      )
    const bindScroll = Effect.acquireRelease(
      Effect.sync(() => {
        const onScroll = () => syncHunk()
        const parent = node.parentElement
        // Delegate on `.reel` so `#diff-hunk` works even when mounted later (e.g., clicking Apply Fix).
        const onParentClick = (event: Event) => {
          const target = event.target as HTMLElement | null
          if (target?.closest?.("#diff-hunk") !== null && target?.closest?.("#diff-hunk") !== undefined) {
            node.scrollTop = 0
            syncHunk()
          }
        }
        node.addEventListener("scroll", onScroll, { passive: true })
        parent?.addEventListener("click", onParentClick)
        return () => {
          node.removeEventListener("scroll", onScroll)
          parent?.removeEventListener("click", onParentClick)
        }
      }),
      (unbind) => Effect.sync(unbind)
    )
    return bindScroll.pipe(
      Effect.andThen(follow(args)),
      Effect.andThen(Stream.runForEach(changes, follow)),
      Effect.as(Component.noop)
    )
  }
)

// ---------------------------------------------------------------------------------------------------------------
// Syntax colour: a small TypeScript tokenizer, enough for the PR files.
// ---------------------------------------------------------------------------------------------------------------

export type TokenKind = "kw" | "str" | "com" | "num" | "ctx" | "call" | "fn" | "type" | "plain"

export interface Token {
  readonly kind: TokenKind
  readonly text: string
}

const keywords = new Set([
  "import",
  "type",
  "from",
  "export",
  "default",
  "async",
  "function",
  "await",
  "const",
  "let",
  "var",
  "if",
  "else",
  "return",
  "try",
  "catch",
  "finally",
  "null",
  "true",
  "false",
  "new",
  "throw",
  "for",
  "of",
  "while",
  "void",
])

const tokenPattern =
  /(\/\/.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_$][\w$]*)|(\s+)|(.)/g

/** A line's tokens, in order: their texts joined are the line. */
export const tokenize = (line: string): ReadonlyArray<Token> => {
  const tokens: Array<Token> = []
  let previous = ""
  for (const match of line.matchAll(tokenPattern)) {
    const [text, comment, string, number, word] = match
    let kind: TokenKind = "plain"
    if (comment !== undefined) kind = "com"
    else if (string !== undefined) kind = "str"
    else if (number !== undefined) kind = "num"
    else if (word !== undefined) {
      const rest = line.slice((match.index ?? 0) + text.length)
      if (keywords.has(word)) kind = "kw"
      else if (word === "ctx") kind = "ctx"
      else if (previous === "." && /^\s*\(/.test(rest)) kind = "call"
      else if (/^\s*\(/.test(rest)) kind = "fn"
      else if (/^[A-Z]/.test(word)) kind = "type"
    }
    const last = tokens[tokens.length - 1]
    if (last !== undefined && last.kind === kind && kind === "plain")
      tokens[tokens.length - 1] = { kind, text: last.text + text }
    else tokens.push({ kind, text })
    if (text.trim() !== "") previous = text
  }
  return tokens
}

const CodeReelDef = Html.component({
  name: "CodeReel",
  props: CodeReelProps,
  model: CodeReelModel,
  message: Schema.Never,
})

export const CodeReel = CodeReelDef.make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const props = h.props
    const active = props.active
    const fault = props.fault ?? null
    const added = props.lines.filter((line) => line.mark === "added").length
    // The fixed file's 1-based line numbers: a removed line takes none.
    let number = 0
    const numbered = props.lines.map((line) => (line.mark === "removed" ? null : ++number))
    const isDiff = added > 0 || props.removed > 0
    return h.div.class("reel", isDiff && "is-diff").children(
      h.div.class("reel-head").children(
        h.span.class("reel-file").children(props.file),
        isDiff &&
          h.span
            .class("reel-diff")
            .attr("id", "diff-stat")
            .children(
              h.span.class("diff-add").children(`+${added}`),
              " ",
              h.span.class("diff-del").children(`−${props.removed}`)
            )
      ),
      isDiff &&
        h.button
          .class("reel-hunk")
          .attrs({ id: "diff-hunk", type: "button", hidden: "true", "aria-label": "Scroll to top of diff" }),
      fault !== null &&
        (active === null || active.line !== fault.line) &&
        h.p
          .class("reel-fault-banner")
          .children(
            h.span.class("reel-fault-badge").children(`✕ t${pad2(fault.tick)}`),
            ` Fault on line ${fault.line}`
          ),
      h.div
        .class("reel-scroll")
        .attrs({ id: "pr-code", tabindex: "0", "aria-label": `${props.file} source` })
        .onMount(FollowLine({ line: active?.line ?? null, lines: props.lines.length, follow: props.follow }))
        .children(
          h.pre.class("reel-pre", props.lines.length > 14 && "is-long").children(
            props.lines.map((line, index) => {
              const at = numbered[index] ?? null
              const lit = active !== null && at !== null && active.line === at
              const pinnedFault = !lit && fault !== null && at !== null && fault.line === at
              const text = h.span
                .class("code-text")
                .children(
                  line.text === ""
                    ? " "
                    : tokenize(line.text).map((token) =>
                        token.kind === "plain" ? token.text : h.span.class(`t-${token.kind}`).children(token.text)
                      )
                )
              if (at === null) {
                return h.span
                  .class("code-line", "is-removed")
                  .key(`r${index}`)
                  .children(
                    h.span.class("code-mark").attr("aria-hidden", "true").children("−"),
                    h.span.class("code-num").attr("aria-hidden", "true").children(""),
                    h.span.class("sr-only").children("Removed: "),
                    text
                  )
              }
              return h.span
                .class(
                  "code-line",
                  line.mark === "added" && "is-added",
                  lit && "is-active",
                  lit && (active.lane === 0 ? "lane-a" : "lane-b"),
                  lit && active.fault && "is-fault",
                  pinnedFault && "is-fault-pin"
                )
                .key(`l${at}`)
                .attrs({ "data-line": String(at), ...(lit ? { "aria-current": "step" } : {}) })
                .children(
                  h.span
                    .class("code-mark")
                    .attr("aria-hidden", "true")
                    .children(line.mark === "added" ? "+" : " "),
                  h.span.class("code-num").attr("aria-hidden", "true").children(String(at)),
                  line.mark === "added" && h.span.class("sr-only").children("Added: "),
                  text,
                  lit &&
                    h.span
                      .class("code-tag")
                      .children(
                        active.lane === 0 ? "A" : "B",
                        h.span.class("code-tag-tick").children(` · t${pad2(active.tick)}`)
                      ),
                  pinnedFault &&
                    h.span
                      .class("code-tag", "is-fault-tag")
                      .attrs({ title: `Fault at step t${pad2(fault.tick)}` })
                      .children("✕", h.span.class("code-tag-tick").children(` t${pad2(fault.tick)}`))
                )
            })
          )
        ),
      h.p.class("reel-scroll-hint").attr("aria-hidden", "true").children("← Swipe code to read full lines →")
    )
  },
})
