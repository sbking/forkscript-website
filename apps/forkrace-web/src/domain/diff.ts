export type LineMark = "same" | "added" | "removed"

export interface DiffLine {
  readonly text: string
  readonly mark: LineMark
}

export interface LineDiff {
  readonly lines: readonly DiffLine[]
  readonly added: number
  readonly removed: number
}

const commonLengths = (before: readonly string[], after: readonly string[]) => {
  const width = after.length + 1
  const cells = new Uint32Array((before.length + 1) * width)
  const length = (row: number, column: number) => cells[row * width + column] ?? 0

  for (let row = before.length - 1; row >= 0; row -= 1) {
    for (let column = after.length - 1; column >= 0; column -= 1) {
      cells[row * width + column] =
        before[row] === after[column]
          ? length(row + 1, column + 1) + 1
          : Math.max(length(row + 1, column), length(row, column + 1))
    }
  }

  return length
}

export const lineDiff = (base: string, next: string): LineDiff => {
  const before = base.split("\n")
  const after = next.split("\n")
  const length = commonLengths(before, after)
  const lines: DiffLine[] = []
  let row = 0
  let column = 0
  let removed = 0
  let added = 0

  while (row < before.length || column < after.length) {
    const oldLine = before[row]
    const newLine = after[column]

    if (oldLine !== undefined && oldLine === newLine) {
      lines.push({ text: oldLine, mark: "same" })
      row += 1
      column += 1
    } else if (oldLine !== undefined && (newLine === undefined || length(row + 1, column) >= length(row, column + 1))) {
      lines.push({ text: oldLine, mark: "removed" })
      row += 1
      removed += 1
    } else if (newLine !== undefined) {
      lines.push({ text: newLine, mark: "added" })
      column += 1
      added += 1
    }
  }

  return { lines, added, removed }
}

export const plainLines = (source: string): LineDiff => ({
  lines: source.split("\n").map((text) => ({ text, mark: "same" })),
  added: 0,
  removed: 0,
})
