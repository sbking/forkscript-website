export type TokenKind = "plain" | "keyword" | "effect" | "method" | "string" | "number" | "operator" | "punct"

export type SignalTapKind = "primary" | "middleware"

export interface CodeToken {
  readonly id: string
  readonly kind: TokenKind
  readonly text: string
  readonly tap?: SignalTapKind
}

export interface HighlightedLine {
  readonly lineNo: number
  readonly tokens: readonly CodeToken[]
  readonly role: "normal" | "load" | "pick" | "post"
}

const keywords = new Set([
  "interface",
  "import",
  "from",
  "declare",
  "export",
  "as",
  "class",
  "extends",
  "async",
  "await",
  "const",
  "let",
  "type",
  "function",
  "for",
  "while",
  "break",
  "continue",
  "of",
  "return",
  "if",
  "else",
  "undefined",
  "true",
  "false",
])

const effectNames = new Set([
  "Effect",
  "Context",
  "ForkScript",
  "Host",
  "MazeMap",
  "TaskQueue",
  "RegisterFile",
  "CombatLog",
  "Promise",
  "Nav",
  "Sched",
  "Dice",
  "Color",
  "Exit",
  "TxId",
  "PaintEvent",
  "Reg",
  "RegMap",
  "Array",
  "Math",
  "Fx",
  "Continuation",
])

const effectMethods = new Set([
  "branchAll",
  "aStar",
  "monteCarlo",
  "singleRun",
  "fn",
  "make",
  "Service",
  "flatMap",
  "runFork",
  "provideService",
  "pick",
  "step",
  "next",
  "trace",
  "d20",
  "d6",
  "log",
  "paint",
  "some",
  "max",
  "push",
  "shift",
  "filter",
  "includes",
  "define",
  "shared",
  "handler",
  "collector",
  "intercept",
  "resume",
  "abort",
  "use",
  "provide",
  "stack",
  "run",
  "runWith",
])

const punctChars = new Set([".", ",", "(", ")", "{", "}", "[", "]"])

const operatorChars = new Set(["=", "?", ":", "*", "-", "+", "<", ">", "|", "&", "!"])

const isWordStart = (ch: string): boolean => (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_"

const isWordPart = (ch: string): boolean => isWordStart(ch) || (ch >= "0" && ch <= "9")

const isDigit = (ch: string): boolean => ch >= "0" && ch <= "9"

const classifyWord = (word: string, prevText: string | undefined): TokenKind => {
  if (keywords.has(word)) {
    return "keyword"
  }

  if (effectNames.has(word)) {
    return "effect"
  }

  if (prevText === "." && effectMethods.has(word)) {
    return "method"
  }

  return "plain"
}

const scanString = (line: string, start: number): number => {
  let end = start + 1

  while (end < line.length && line[end] !== '"') {
    end += 1
  }

  return end < line.length ? end + 1 : end
}

const scanWhile = (line: string, start: number, test: (ch: string) => boolean): number => {
  let end = start + 1

  while (end < line.length) {
    const ch = line[end]

    if (ch === undefined || !test(ch)) {
      break
    }

    end += 1
  }

  return end
}

const primaryTapCalls = new Set(["Nav.pick", "Sched.next", "Dice.d20", "Dice.d6", "Color.pick", "k.resume"])

const middlewareTapCalls = new Set(["Nav.step", "Sched.trace", "Dice.log", "Color.paint", "k.abort"])

const tapKindForCall = (target: string, method: string): SignalTapKind | undefined => {
  const key = `${target}.${method}`

  if (primaryTapCalls.has(key)) {
    return "primary"
  }

  if (middlewareTapCalls.has(key)) {
    return "middleware"
  }

  return undefined
}

const tagSignalTaps = (tokens: readonly CodeToken[]): readonly CodeToken[] => {
  const tagged = [...tokens]

  for (let i = 0; i + 3 < tagged.length; i += 1) {
    const lhs = tagged[i]
    const dot = tagged[i + 1]
    const rhs = tagged[i + 2]
    const open = tagged[i + 3]

    if (lhs === undefined || dot === undefined || rhs === undefined || open === undefined) {
      continue
    }

    if (dot.text !== "." || open.text !== "(") {
      continue
    }

    const tap = tapKindForCall(lhs.text, rhs.text)

    if (tap !== undefined) {
      tagged[i] = { ...lhs, tap }
      tagged[i + 1] = { ...dot, tap }
      tagged[i + 2] = { ...rhs, tap }
      i += 2
    }
  }

  return tagged
}

const isPlainChar = (ch: string): boolean =>
  ch !== '"' && !isDigit(ch) && !isWordStart(ch) && !operatorChars.has(ch) && !punctChars.has(ch)

const tokenizeLine = (line: string, lineNo: number): readonly CodeToken[] => {
  const tokens: CodeToken[] = []
  let index = 0

  while (index < line.length) {
    const ch = line[index]

    if (ch === undefined) {
      break
    }

    if (ch === '"') {
      const end = scanString(line, index)
      tokens.push({ id: `${lineNo}-${index}`, kind: "string", text: line.slice(index, end) })
      index = end
      continue
    }

    if (isDigit(ch)) {
      const end = scanWhile(line, index, (next) => isDigit(next) || next === ".")
      tokens.push({ id: `${lineNo}-${index}`, kind: "number", text: line.slice(index, end) })
      index = end
      continue
    }

    if (isWordStart(ch)) {
      const end = scanWhile(line, index, isWordPart)
      const word = line.slice(index, end)
      const prev = tokens.at(-1)
      tokens.push({ id: `${lineNo}-${index}`, kind: classifyWord(word, prev?.text), text: word })
      index = end
      continue
    }

    if (operatorChars.has(ch)) {
      const end = scanWhile(line, index, (next) => operatorChars.has(next))
      tokens.push({ id: `${lineNo}-${index}`, kind: "operator", text: line.slice(index, end) })
      index = end
      continue
    }

    if (punctChars.has(ch)) {
      tokens.push({ id: `${lineNo}-${index}`, kind: "punct", text: ch })
      index += 1
      continue
    }

    const end = scanWhile(line, index, isPlainChar)
    tokens.push({ id: `${lineNo}-${index}`, kind: "plain", text: line.slice(index, end) })
    index = end
  }

  return tagSignalTaps(tokens)
}

const lineRole = (line: string): HighlightedLine["role"] => {
  if (line.includes("Fx.define")) {
    return "load"
  }

  if (
    line.includes(".pick(") ||
    line.includes(".next(") ||
    line.includes(".d20(") ||
    line.includes(".d6(") ||
    line.includes("k.resume(")
  ) {
    return "pick"
  }

  if (
    line.includes(".step(") ||
    line.includes(".trace(") ||
    line.includes(".log(") ||
    line.includes(".paint(") ||
    line.includes("k.abort(")
  ) {
    return "post"
  }

  return "normal"
}

export const highlightTypeScript = (source: string): readonly HighlightedLine[] =>
  source.split("\n").map((line, index) => ({
    lineNo: index + 1,
    tokens: tokenizeLine(line, index + 1),
    role: lineRole(line),
  }))
