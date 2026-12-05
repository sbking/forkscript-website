/**
 * The review diff between the PR as submitted and the fixed PR, line by line, as the PR desk marks it: the fixed
 * file's lines, each either kept from the submitted one or added by the fix, with the submitted lines the fix removed
 * shown inline where they were. A removed line is not one of the fixed file's lines: it takes no line number.
 */

export type LineMark = "same" | "added" | "removed"

export interface DiffLine {
  readonly text: string
  readonly mark: LineMark
}

export interface LineDiff {
  readonly lines: ReadonlyArray<DiffLine>
  readonly added: number
  readonly removed: number
}

/** A longest-common-subsequence diff of `next` against `base`, by whole lines. */
export const lineDiff = (base: string, next: string): LineDiff => {
  const a = base.split("\n")
  const b = next.split("\n")
  // lcs[i][j]: the longest common subsequence of a[i..] and b[j..].
  const lcs: Array<Array<number>> = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!)
    }
  }
  const lines: Array<DiffLine> = []
  let i = 0
  let j = 0
  let removed = 0
  while (j < b.length) {
    if (i < a.length && a[i] === b[j]) {
      lines.push({ text: b[j]!, mark: "same" })
      i++
      j++
    } else if (i < a.length && lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      lines.push({ text: a[i]!, mark: "removed" })
      removed++
      i++
    } else {
      lines.push({ text: b[j]!, mark: "added" })
      j++
    }
  }
  for (; i < a.length; i++) {
    lines.push({ text: a[i]!, mark: "removed" })
    removed++
  }
  return { lines, added: lines.filter((line) => line.mark === "added").length, removed }
}

/** The file as it is, with no line marked: the submitted PR, or an edit. */
export const plainLines = (source: string): LineDiff => ({
  lines: source.split("\n").map((text) => ({ text, mark: "same" })),
  added: 0,
  removed: 0,
})
