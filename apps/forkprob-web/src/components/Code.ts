import type { Html } from "@effect/ui/html"

/**
 * Syntax-highlighted code, as every code surface on the page draws it: one token span per highlighted word, a line
 * number per line that selection and copying skip, and the source's own line numbers.
 */
import { highlightLines, type Token } from "#domain/Highlight"

/** One token: plain text as it is, every other kind in its own span (`tk-keyword`, `tk-prob`, ...). */
export const TokenSpan = <M>(h: Html.H<M>, token: Token) =>
  token.kind === "plain" ? token.text : h.span.class(`tk-${token.kind}`).children(token.text)

/** A line's tokens, or a space for an empty line, so it keeps its height. */
export const TokenLine = <M>(h: Html.H<M>, tokens: ReadonlyArray<Token>) =>
  tokens.length === 0 ? " " : tokens.map((token) => TokenSpan(h, token))

/** A numbered, highlighted listing of `lines`, the first numbered `start`. */
export const CodeListing = <M>(
  h: Html.H<M>,
  options: {
    readonly start: number
    readonly lines: ReadonlyArray<string>
    readonly id?: string
    readonly label: string
    readonly className?: string
  }
) =>
  h.pre
    .class("code-pre", options.className ?? false)
    .attrs({ ...(options.id === undefined ? {} : { id: options.id }), "aria-label": options.label, tabindex: "0" })
    .children(
      highlightLines(options.lines.join("\n")).map((tokens, index) => {
        const raw = options.lines[index] ?? ""
        const indent = /^ */.exec(raw)?.[0].length ?? 0
        return h.span
          .class("code-line")
          .key(`l${index}`)
          .attr("data-line", String(options.start + index))
          .children(
            h.span
              .class("code-num")
              .attr("aria-hidden", "true")
              .children(String(options.start + index)),
            h.span
              .class("code-text")
              .style({ "--indent": String(indent) })
              .children(TokenLine(h, tokens))
          )
      })
    )
