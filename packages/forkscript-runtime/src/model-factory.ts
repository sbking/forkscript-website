import { Schema } from "effect"

import { CallSiteInsertion } from "./call-site-insertion.ts"
import { StrippedColumn, strippedToOriginal } from "./stripped-column.ts"

export class ModelFactory extends Schema.Class<ModelFactory, { readonly brand: unique symbol }>(
  "@forkscript-website/forkscript-runtime/ModelFactory"
)({
  source: Schema.String,
  entryName: Schema.String,
  lineOffset: Schema.Int,
  insertions: Schema.optionalKey(Schema.Array(CallSiteInsertion)),
  strippedColumns: Schema.optionalKey(Schema.Array(StrippedColumn)),
}) {
  originalColumn(line: number, column: number): number {
    let shift = 0
    let insertedAt: number | undefined

    for (const insertion of this.insertions ?? []) {
      if (insertion.line !== line) {
        continue
      }

      const at = insertion.column + shift

      if (column < at) {
        break
      }

      if (column < at + insertion.length) {
        insertedAt = insertion.column
        break
      }

      shift += insertion.length
    }

    return strippedToOriginal(this.strippedColumns ?? [], line, insertedAt ?? column - shift)
  }
}
