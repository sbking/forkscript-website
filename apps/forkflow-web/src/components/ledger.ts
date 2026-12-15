import { money, signedMoney } from "#domain/catalog"
import type { LedgerRow, RowKind } from "#domain/flow"

import type { H } from "./desk-facts.ts"

const kinds: Record<RowKind, string> = {
  income: "Income",
  tax: "Tax",
  payment: "Payment",
  deduction: "Deduction",
  credit: "Credit",
  memo: "Memo",
  hold: "Hold",
  release: "Release",
  disbursement: "Disbursed",
  receivable: "Receivable",
  contraction: "Contraction",
  churn: "Churn",
}

const amountTone = (row: LedgerRow) => {
  if (row.amount === 0 || row.kind === "memo") {
    return "neutral"
  }

  if (row.kind === "income" && row.amount > 0) {
    return "income"
  }

  if (row.kind === "deduction" || row.kind === "hold" || row.kind === "disbursement") {
    return "deduct"
  }

  return row.amount < 0 ? "risk" : "good"
}

export const LedgerTable = (h: H, rows: readonly LedgerRow[]) =>
  h.section.class("ledger").children(
    h.header
      .class("folio-head")
      .children(
        h.h3.children("Clearing Ledger"),
        h.span
          .class("entry-count")
          .children(`${String(rows.length).padStart(2, "0")} ${rows.length === 1 ? "entry" : "entries"}`)
      ),
    h.table
      .class("ledger-table")
      .attr("aria-label", "Clearing Ledger")
      .children(
        h.thead.children(h.tr.children(h.th("#"), h.th("Entry"), h.th("Kind"), h.th("Amount"))),
        h.tbody.children(
          rows.map((row, position) => {
            const tone = amountTone(row)
            const number = String(position + 1).padStart(2, "0")

            return h.tr
              .key(`${number}-${row.entry}`)
              .attr("data-kind", row.kind)
              .children(
                h.td.class("entry-no").children(number),
                h.td.class("entry-name").children(row.entry),
                h.td.class("entry-kind").children(kinds[row.kind]),
                h.td
                  .class("amount", `tone-${tone}`)
                  .children(tone === "income" ? money(row.amount) : signedMoney(row.amount))
              )
          })
        )
      )
  )
