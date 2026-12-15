import type { Html } from "@effect/ui/html"

import { highlightLines } from "#domain/highlight"
import type { Token } from "#domain/highlight"

export const TokenSpan = <M>(h: Html.H<M>, token: Token) =>
  token.kind === "plain" ? token.text : h.span.class(`tk-${token.kind}`).children(token.text)

export const TokenLine = <M>(h: Html.H<M>, tokens: readonly Token[]) =>
  tokens.length === 0 ? " " : tokens.map((token) => TokenSpan(h, token))

export const CodeListing = <M>(
  h: Html.H<M>,
  options: {
    readonly start: number
    readonly lines: readonly string[]
    readonly id?: string
    readonly label: string
    readonly className?: string
  }
) => {
  const pre = h.pre.class("code-pre", options.className ?? false).attrs({ "aria-label": options.label, tabindex: "0" })

  return (options.id === undefined ? pre : pre.id(options.id)).children(
    highlightLines(options.lines.join("\n")).map((tokens, index) =>
      h.span
        .class("code-line")
        .attr("data-line", String(options.start + index))
        .children(
          h.span
            .class("code-num")
            .attr("aria-hidden", "true")
            .children(String(options.start + index)),
          h.span.class("code-text").children(TokenLine(h, tokens))
        )
    )
  )
}
