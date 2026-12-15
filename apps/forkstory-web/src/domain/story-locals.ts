import { atIndex } from "#domain/at-index"

import {
  entryFunction,
  functionAt,
  isOpening,
  isClosing,
  lineNumberAt,
  matchClose,
  tokenizeJs,
} from "./story-tokens.ts"
import type { Token } from "./story-tokens.ts"

const ReservedWords = new Set([
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "import",
  "in",
  "instanceof",
  "let",
  "new",
  "null",
  "return",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "undefined",
  "var",
  "void",
  "while",
  "with",
  "yield",
])

const isBindingIdent = (tok: Token | undefined): boolean =>
  tok !== undefined && tok.kind === "ident" && !ReservedWords.has(tok.text)

interface Binding {
  readonly names: readonly string[]
  readonly next: number
}

const separatedItems = (tokens: readonly Token[], start: number, end: number) => {
  const items: { readonly start: number; readonly end: number }[] = []
  let item = start
  let depth = 0

  for (let index = start; index < end; index += 1) {
    const { text } = atIndex(tokens, index)

    if (text === "," && depth === 0) {
      if (item < index) {
        items.push({ start: item, end: index })
      }

      item = index + 1
    } else if (isOpening(text)) {
      depth += 1
    } else if (isClosing(text)) {
      depth -= 1
    }
  }

  if (item < end) {
    items.push({ start: item, end })
  }

  return items
}

const bindingStart = (tokens: readonly Token[], index: number, object: boolean) => {
  const key = tokens[index]?.text

  if (key === "...") {
    return index + 1
  }

  if (!object) {
    return index
  }

  const keyEnd = key === "[" ? matchClose(tokens, index, "[", "]") : index

  return tokens[keyEnd + 1]?.text === ":" ? keyEnd + 2 : index
}

const extractBindingNames = (tokens: readonly Token[], start: number, limit: number): Binding => {
  const first = tokens[start]

  if (first === undefined || start >= limit) {
    return { names: [], next: start }
  }

  if (isBindingIdent(first)) {
    return { names: [first.text], next: start + 1 }
  }

  if (first.text !== "[" && first.text !== "{") {
    return { names: [], next: start }
  }

  const object = first.text === "{"
  const close = matchClose(tokens, start, first.text, object ? "}" : "]")

  if (close < 0 || close >= limit) {
    return { names: [], next: start + 1 }
  }

  const names: string[] = []

  for (const item of separatedItems(tokens, start + 1, close)) {
    const from = bindingStart(tokens, item.start, object)

    if (from >= item.start) {
      names.push(...extractBindingNames(tokens, from, item.end).names)
    }
  }

  return { names, next: close + 1 }
}

export const parameterNames = (tokens: readonly Token[], open: number, close: number) => {
  const names: string[] = []

  for (const item of separatedItems(tokens, open + 1, close)) {
    const start = bindingStart(tokens, item.start, false)
    names.push(...extractBindingNames(tokens, start, item.end).names)
  }

  return names
}

const declarationStarts = new Set(["let", "const", "var", "if", "while", "for", "return", "class", "function"])

const declarationEnd = (tokens: readonly Token[], start: number, limit: number): number => {
  let depth = 0

  for (let index = start; index < limit; index += 1) {
    const { text } = atIndex(tokens, index)

    if (depth === 0) {
      if (text === ";" || text === "," || isClosing(text)) {
        return index
      }

      const previous = atIndex(tokens, index - 1)

      if (declarationStarts.has(text) && (previous.kind !== "punct" || isClosing(previous.text))) {
        return index
      }
    }

    if (isOpening(text)) {
      depth += 1
    } else if (isClosing(text)) {
      depth -= 1
    }
  }

  return limit
}

const collectDeclaration = (names: Set<string>, tokens: readonly Token[], index: number, limit: number) => {
  let next = index

  do {
    const binding = extractBindingNames(tokens, next + 1, limit)

    for (const name of binding.names) {
      names.add(name)
    }

    next = declarationEnd(tokens, binding.next, limit)
  } while (next < limit && tokens[next]?.text === ",")

  return next
}

const collectBlockLexicals = (tokens: readonly Token[], open: number, close: number) => {
  const names = new Set<string>()
  let depth = 0

  for (let index = open + 1; index < close; index += 1) {
    const { text } = atIndex(tokens, index)

    if (isOpening(text)) {
      depth += 1
    } else if (isClosing(text)) {
      depth -= 1
    } else if (depth === 0 && text === "class" && isBindingIdent(tokens[index + 1])) {
      names.add(atIndex(tokens, index + 1).text)
    } else if (depth === 0 && (text === "let" || text === "const")) {
      index = collectDeclaration(names, tokens, index, close) - 1
    }
  }

  return names
}

const startsNewStatement = (source: string, previous: Token, current: Token) =>
  source.slice(previous.end, current.start).includes("\n") &&
  !["=", "=>", ",", "(", "[", "{", "+", "-", "*", "/", "&", "|", "?", ":"].includes(previous.text) &&
  ![".", "?", ":", "+", "-", "*", "/", "&", "|"].includes(current.text)

const findReturnExprEnd = (source: string, tokens: readonly Token[], start: number, close: number) => {
  let depth = 0

  for (let index = start; index < close; index += 1) {
    const token = atIndex(tokens, index)

    if (
      depth === 0 &&
      (token.text === ";" || isClosing(token.text) || startsNewStatement(source, atIndex(tokens, index - 1), token))
    ) {
      return index - 1
    }

    if (isOpening(token.text)) {
      depth += 1
    } else if (isClosing(token.text)) {
      depth -= 1
    }
  }

  return close - 1
}

const snapshotExpression = (names: readonly string[]): string =>
  `Object.fromEntries(Object.entries({${names.join(",")}}).flatMap(([__k,__v])=>` +
  `__v===null||typeof __v==="number"||typeof __v==="string"||typeof __v==="boolean"?[[__k,__v]]:` +
  `Array.isArray(__v)&&__v.every(__x=>__x===null||typeof __x==="number"||typeof __x==="string"||typeof __x==="boolean")?[[__k,__v.slice()]]:[]))`

interface Insertion {
  readonly offset: number
  readonly text: string
}

const localsForCatch = (tokens: readonly Token[], block: number, names: readonly string[]) => {
  if (tokens[block - 1]?.text !== ")") {
    return names
  }

  let depth = 0

  for (let index = block - 1; index > 0; index -= 1) {
    const { text } = atIndex(tokens, index)

    if (text === ")") {
      depth += 1
    } else if (text === "(") {
      depth -= 1

      if (depth === 0) {
        if (tokens[index - 1]?.text !== "catch") {
          return names
        }

        const caught = extractBindingNames(tokens, index + 1, block - 1).names

        return names.filter((name) => !caught.includes(name))
      }
    }
  }

  return names
}

const isAsk = (tokens: readonly Token[], index: number, receiver: string) =>
  tokens[index]?.text === receiver &&
  tokens[index - 1]?.text !== "." &&
  tokens[index + 1]?.text === "." &&
  tokens[index + 2]?.text === "ask" &&
  tokens[index + 3]?.text === "("

const blockScope = (
  tokens: readonly Token[],
  open: number,
  close: number,
  outer: readonly string[],
  receiver: string
) => {
  const shadowed = collectBlockLexicals(tokens, open, close)
  const names = outer.filter((name) => !shadowed.has(name))
  let pending: readonly string[] = []
  let declaring = false
  let initializing = false

  const flush = () => {
    for (const name of pending) {
      if (name !== receiver && !names.includes(name)) {
        names.push(name)
      }
    }

    pending = []
    declaring = false
    initializing = false
  }

  const declare = (index: number) => {
    flush()
    const binding = extractBindingNames(tokens, index + 1, close)
    declaring = true
    pending = binding.names

    return binding.next
  }

  const handle = (index: number) => {
    const { text } = atIndex(tokens, index)

    if (["let", "const", "var"].includes(text) || (declaring && text === ",")) {
      return declare(index)
    }

    if (text === "=" && declaring) {
      initializing = true
    } else if (text === ";") {
      flush()
    }

    return index + 1
  }

  return {
    names,
    flush,
    handle,
    get declaring() {
      return declaring
    },
    get initializing() {
      return initializing
    },
  }
}

export const instrumentStoryLocals = (storyJs: string, entryName = "glassLedger"): string => {
  const tokens = tokenizeJs(storyJs)
  const entry = entryFunction(tokens, entryName)

  if (entry === null) {
    return storyJs
  }

  const firstParam = tokens[entry.paramOpen + 1]

  if (firstParam?.kind !== "ident") {
    return storyJs
  }

  const receiver = firstParam.text
  const insertions: Insertion[] = []

  const markReturn = (index: number, close: number) => {
    const keyword = atIndex(tokens, index)
    const next = atIndex(tokens, index + 1)

    if (storyJs.slice(keyword.end, next.start).includes("\n")) {
      return
    }

    const end = findReturnExprEnd(storyJs, tokens, index + 1, close)

    if (end > index) {
      const line = lineNumberAt(storyJs, keyword.start)
      insertions.push(
        { offset: next.start, text: `(${receiver}.__at(${line}), (` },
        { offset: atIndex(tokens, end).end, text: "))" }
      )
    }
  }

  const markAsk = (index: number, close: number, names: readonly string[]) => {
    const open = index + 3
    const end = matchClose(tokens, open, "(", ")")

    if (end <= open || end >= close) {
      return index + 1
    }

    const line = lineNumberAt(storyJs, atIndex(tokens, index + 2).start)
    insertions.push({ offset: atIndex(tokens, index + 1).start, text: `.__at(${line})` })

    if (names.length > 0 && separatedItems(tokens, open + 1, end).length === 2) {
      const prefix = tokens[end - 1]?.text === "," ? " " : ", "
      insertions.push({ offset: atIndex(tokens, end).start, text: `${prefix}${snapshotExpression(names)}` })
    }

    return end + 1
  }

  const scanBlock = (open: number, close: number, outer: readonly string[], trackReturns: boolean): void => {
    const scope = blockScope(tokens, open, close, outer, receiver)
    let depth = 0
    let index = open + 1

    const scanFunction = () => {
      if (depth === 0 && !scope.initializing) {
        scope.flush()
      }

      const fn = functionAt(tokens, index)

      if (fn === null || fn.bodyClose >= close) {
        return index + 1
      }

      const params = parameterNames(tokens, fn.paramOpen, fn.paramClose)
      const inherited = scope.names.filter((name) => !params.includes(name))
      const locals = params.filter((name) => name !== receiver)

      scanBlock(fn.bodyOpen, fn.bodyClose, [...inherited, ...locals], false)

      return fn.bodyClose + 1
    }

    const scanBraces = () => {
      const end = matchClose(tokens, index, "{", "}")

      if (end <= index || end >= close) {
        return index + 1
      }

      if (depth === 0 && !scope.initializing && tokens[index - 1]?.text !== "=>") {
        scope.flush()
        scanBlock(index, end, localsForCatch(tokens, index, scope.names), trackReturns)
      }

      return end + 1
    }

    const scanToken = (token: Token) => {
      if (token.text === "function") {
        return scanFunction()
      }

      if (token.text === "{") {
        return scanBraces()
      }

      if (isAsk(tokens, index, receiver)) {
        return markAsk(index, close, scope.names)
      }

      if (trackReturns && depth === 0 && token.text === "return" && tokens[index - 1]?.text !== ".") {
        scope.flush()
        markReturn(index, close)
      } else if (token.text === "(" || token.text === "[") {
        depth += 1
      } else if (token.text === ")" || token.text === "]") {
        depth = Math.max(0, depth - 1)
      } else if (depth === 0) {
        return scope.handle(index)
      }

      return index + 1
    }

    while (index < close) {
      const token = atIndex(tokens, index)

      if (scope.declaring && depth === 0 && startsNewStatement(storyJs, atIndex(tokens, index - 1), token)) {
        scope.flush()
      }

      index = scanToken(token)
    }
  }

  scanBlock(entry.bodyOpen, entry.bodyClose, [], true)

  let out = ""
  let cursor = 0

  for (const ins of insertions.toSorted((a, b) => a.offset - b.offset)) {
    out += storyJs.slice(cursor, ins.offset) + ins.text
    cursor = ins.offset
  }

  return out + storyJs.slice(cursor)
}
