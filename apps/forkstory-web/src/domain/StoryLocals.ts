/**
 * Automatic local-variable capture and executed return-line tracking for `glassLedger(story)`.
 *
 * The showcased story writes plain TypeScript and calls `story.ask(passage, choices)` with no inspector boilerplate.
 * Before the VM runs a story, `instrumentStoryLocals`:
 * 1. Rewrites 2-argument `story.ask(passage, choices)` calls inside `glassLedger` to pass a snapshot of the local
 *    variables currently initialized and in scope (respecting inner block `let`/`const` TDZ shadowing and destructuring
 *    defaults), on the exact same line so VM line numbers stay identical to the editor. Calls with an explicit third
 *    argument (`story.ask(passage, choices, locals)`) are left untouched.
 * 2. Records the exact 1-based source line of each `return <expr>` inside `glassLedger` via `story.__at(line)` so the
 *    source margin highlights the exact return statement that executed when multiple branches return the same ending.
 */

interface Token {
  readonly kind: "ident" | "punct" | "string" | "other"
  readonly text: string
  readonly start: number
  readonly end: number
}

const RegexFollows = new Set([
  "(",
  "[",
  "{",
  ",",
  ";",
  ":",
  "?",
  "=",
  "!",
  "&",
  "|",
  "^",
  "~",
  "+",
  "-",
  "*",
  "%",
  "<",
  ">",
  "=>",
  "return",
  "case",
  "throw",
  "typeof",
  "void",
  "delete",
  "in",
  "of",
  "new",
  "else",
])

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

const isIdentStart = (ch: string): boolean => /[A-Za-z_$]/.test(ch)
const isIdentPart = (ch: string): boolean => /[A-Za-z0-9_$]/.test(ch)
const isBindingIdent = (tok: Token | undefined): boolean =>
  tok !== undefined && tok.kind === "ident" && !ReservedWords.has(tok.text)

const lineNumberAt = (source: string, offset: number): number => {
  let line = 1
  for (let i = 0; i < offset && i < source.length; i++) {
    if (source[i] === "\n") line += 1
  }
  return line
}

/** Minimal JS lexer preserving character offsets; skips comments and whitespace. */
const tokenizeJs = (source: string): ReadonlyArray<Token> => {
  const tokens: Array<Token> = []
  const n = source.length
  let i = 0

  const skipQuoted = (quote: string): void => {
    i += 1
    while (i < n) {
      const ch = source[i]!
      if (ch === "\\") {
        i += 2
        continue
      }
      if (ch === quote) {
        i += 1
        return
      }
      i += 1
    }
  }

  const skipTemplate = (): void => {
    i += 1
    while (i < n) {
      const ch = source[i]!
      if (ch === "\\") {
        i += 2
        continue
      }
      if (ch === "`") {
        i += 1
        return
      }
      if (ch === "$" && source[i + 1] === "{") {
        i += 2
        let depth = 1
        while (i < n && depth > 0) {
          const c = source[i]!
          if (c === "'" || c === '"') {
            skipQuoted(c)
          } else if (c === "`") {
            skipTemplate()
          } else if (c === "/" && source[i + 1] === "/") {
            i += 2
            while (i < n && source[i] !== "\n") i += 1
          } else if (c === "/" && source[i + 1] === "*") {
            i += 2
            while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i += 1
            i += 2
          } else {
            if (c === "{") depth += 1
            else if (c === "}") depth -= 1
            i += 1
          }
        }
        continue
      }
      i += 1
    }
  }

  const skipRegex = (): void => {
    i += 1
    let inClass = false
    while (i < n) {
      const ch = source[i]!
      if (ch === "\\") {
        i += 2
        continue
      }
      if (ch === "[") inClass = true
      else if (ch === "]") inClass = false
      else if (ch === "/" && !inClass) {
        i += 1
        while (i < n && /[a-z]/i.test(source[i]!)) i += 1
        return
      } else if (ch === "\n") {
        return
      }
      i += 1
    }
  }

  while (i < n) {
    const ch = source[i]!
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    if (ch === "/" && source[i + 1] === "/") {
      i += 2
      while (i < n && source[i] !== "\n") i += 1
      continue
    }
    if (ch === "/" && source[i + 1] === "*") {
      i += 2
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i += 1
      i += 2
      continue
    }
    if (ch === "'" || ch === '"') {
      const start = i
      skipQuoted(ch)
      tokens.push({ kind: "string", text: source.slice(start, i), start, end: i })
      continue
    }
    if (ch === "`") {
      const start = i
      skipTemplate()
      tokens.push({ kind: "string", text: source.slice(start, i), start, end: i })
      continue
    }
    if (ch === "/") {
      const prev = tokens[tokens.length - 1]
      const canBeRegex =
        prev === undefined ||
        (prev.kind === "punct" && RegexFollows.has(prev.text)) ||
        (prev.kind === "ident" && RegexFollows.has(prev.text))
      if (canBeRegex) {
        const start = i
        skipRegex()
        tokens.push({ kind: "other", text: source.slice(start, i), start, end: i })
        continue
      }
    }
    if (isIdentStart(ch)) {
      const start = i
      i += 1
      while (i < n && isIdentPart(source[i]!)) i += 1
      tokens.push({ kind: "ident", text: source.slice(start, i), start, end: i })
      continue
    }
    if (ch === "." && source[i + 1] === "." && source[i + 2] === ".") {
      tokens.push({ kind: "punct", text: "...", start: i, end: i + 3 })
      i += 3
      continue
    }
    if (ch === "=" && source[i + 1] === ">") {
      tokens.push({ kind: "punct", text: "=>", start: i, end: i + 2 })
      i += 2
      continue
    }
    if ("{}()[],;.:=?".includes(ch)) {
      tokens.push({ kind: "punct", text: ch, start: i, end: i + 1 })
      i += 1
      continue
    }
    if (/[0-9]/.test(ch)) {
      const start = i
      while (i < n && /[0-9a-zA-Z_.]/.test(source[i]!)) i += 1
      tokens.push({ kind: "other", text: source.slice(start, i), start, end: i })
      continue
    }
    const start = i
    i += 1
    tokens.push({ kind: "punct", text: ch, start, end: i })
  }

  return tokens
}

/** Finds the matching closing bracket/paren/brace index for `tokens[open]`, or `-1`. */
const matchClose = (tokens: ReadonlyArray<Token>, open: number, openCh: string, closeCh: string): number => {
  let depth = 0
  for (let i = open; i < tokens.length; i++) {
    const t = tokens[i]!
    if (t.kind === "punct") {
      if (t.text === openCh) depth += 1
      else if (t.text === closeCh) {
        depth -= 1
        if (depth === 0) return i
      }
    }
  }
  return -1
}

/** Advances past a default-value expression (`= expr`) inside a destructuring pattern up to top-level `,` or `stop`. */
const skipDefaultExpr = (tokens: ReadonlyArray<Token>, start: number, limit: number): number => {
  let i = start
  let depth = 0
  while (i < limit) {
    const t = tokens[i]!
    if (t.kind === "punct") {
      if (t.text === "(" || t.text === "[" || t.text === "{") depth += 1
      else if (t.text === ")" || t.text === "]" || t.text === "}") {
        if (depth === 0) return i
        depth -= 1
      } else if (t.text === "," && depth === 0) {
        return i
      }
    }
    i += 1
  }
  return i
}

/**
 * Recursively collects bound variable names from any JS binding pattern (`a`, `[a = 1, ...b]`, `{ x, y: z = true, [k]: v }`),
 * skipping default-value expressions and computed keys so literals/keywords like `true` are never treated as bindings.
 */
const extractBindingNames = (
  tokens: ReadonlyArray<Token>,
  start: number,
  limit = tokens.length
): { readonly names: ReadonlyArray<string>; readonly next: number } => {
  const first = tokens[start]
  if (first === undefined || start >= limit) return { names: [], next: start }
  if (isBindingIdent(first)) return { names: [first.text], next: start + 1 }

  if (first.kind === "punct" && first.text === "[") {
    const close = matchClose(tokens, start, "[", "]")
    if (close < 0 || close >= limit) return { names: [], next: start + 1 }
    const names: Array<string> = []
    let i = start + 1
    while (i < close) {
      if (tokens[i]?.kind === "punct" && tokens[i]?.text === ",") {
        i += 1
        continue
      }
      if (tokens[i]?.kind === "punct" && tokens[i]?.text === "...") i += 1
      const inner = extractBindingNames(tokens, i, close)
      names.push(...inner.names)
      i = inner.next > i ? inner.next : i + 1
      if (i < close) {
        const afterInner = tokens[i]
        if (afterInner?.kind === "punct" && afterInner.text === "=") i = skipDefaultExpr(tokens, i + 1, close)
      }
      if (i < close) {
        const sep = tokens[i]
        if (sep?.kind === "punct" && sep.text === ",") i += 1
      }
    }
    return { names, next: close + 1 }
  }

  if (first.kind === "punct" && first.text === "{") {
    const close = matchClose(tokens, start, "{", "}")
    if (close < 0 || close >= limit) return { names: [], next: start + 1 }
    const names: Array<string> = []
    let i = start + 1
    while (i < close) {
      const cur = tokens[i]
      if (cur?.kind === "punct" && cur.text === ",") {
        i += 1
        continue
      }
      if (cur?.kind === "punct" && cur.text === "...") {
        const rest = extractBindingNames(tokens, i + 1, close)
        names.push(...rest.names)
        i = rest.next > i + 1 ? rest.next : i + 2
        if (i < close) {
          const sep = tokens[i]
          if (sep?.kind === "punct" && sep.text === ",") i += 1
        }
        continue
      }
      // Computed key `[expr]: pattern`
      if (cur?.kind === "punct" && cur.text === "[") {
        const keyClose = matchClose(tokens, i, "[", "]")
        if (keyClose < 0 || keyClose >= close) break
        i = keyClose + 1
        const colon = tokens[i]
        if (colon?.kind === "punct" && colon.text === ":") {
          const val = extractBindingNames(tokens, i + 1, close)
          names.push(...val.names)
          i = val.next > i + 1 ? val.next : i + 2
        }
      } else if (tokens[i + 1]?.kind === "punct" && tokens[i + 1]?.text === ":") {
        // Renamed property `key: pattern`
        const val = extractBindingNames(tokens, i + 2, close)
        names.push(...val.names)
        i = val.next > i + 2 ? val.next : i + 3
      } else {
        // Shorthand property `ident` or `ident = defaultExpr`
        if (isBindingIdent(cur) && cur !== undefined) names.push(cur.text)
        i += 1
      }
      if (i < close) {
        const eq = tokens[i]
        if (eq?.kind === "punct" && eq.text === "=") i = skipDefaultExpr(tokens, i + 1, close)
      }
      if (i < close) {
        const sep = tokens[i]
        if (sep?.kind === "punct" && sep.text === ",") i += 1
      }
    }
    return { names, next: close + 1 }
  }

  return { names: [], next: start }
}

/**
 * Pre-scans a block's own top-level statements for lexical declarations (`let`, `const`, `class`) so outer bindings
 * shadowed by a later declaration in the same block are excluded before that declaration runs (preventing TDZ errors).
 */
const collectBlockLexicals = (tokens: ReadonlyArray<Token>, openIdx: number, closeIdx: number): Set<string> => {
  const names = new Set<string>()
  let i = openIdx + 1
  let parenDepth = 0
  let bracketDepth = 0
  let braceDepth = 0
  while (i < closeIdx) {
    const t = tokens[i]!
    if (t.kind === "punct") {
      if (t.text === "(") parenDepth += 1
      else if (t.text === ")") parenDepth = Math.max(0, parenDepth - 1)
      else if (t.text === "[") bracketDepth += 1
      else if (t.text === "]") bracketDepth = Math.max(0, bracketDepth - 1)
      else if (t.text === "{") braceDepth += 1
      else if (t.text === "}") braceDepth = Math.max(0, braceDepth - 1)
      i += 1
      continue
    }
    if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0 && t.kind === "ident") {
      if (t.text === "class" && isBindingIdent(tokens[i + 1])) {
        names.add(tokens[i + 1]!.text)
        i += 2
        continue
      }
      if (t.text === "let" || t.text === "const") {
        let j = i + 1
        while (j < closeIdx) {
          const parsed = extractBindingNames(tokens, j, closeIdx)
          for (const name of parsed.names) names.add(name)
          j = parsed.next > j ? parsed.next : j + 1
          // Skip initializer up to `,` or statement end at depth 0
          let d = 0
          while (j < closeIdx) {
            const cur = tokens[j]!
            if (cur.kind === "punct") {
              if (cur.text === "(" || cur.text === "[" || cur.text === "{") d += 1
              else if (cur.text === ")" || cur.text === "]" || cur.text === "}") {
                if (d === 0) break
                d -= 1
              } else if (d === 0 && (cur.text === ";" || cur.text === ",")) {
                break
              }
            }
            if (d === 0 && j > i + 1) {
              const prev = tokens[j - 1]!
              // Stop at next top-level keyword starting a new statement after a balanced expression
              if (
                cur.kind === "ident" &&
                (cur.text === "let" ||
                  cur.text === "const" ||
                  cur.text === "var" ||
                  cur.text === "if" ||
                  cur.text === "while" ||
                  cur.text === "for" ||
                  cur.text === "return")
              ) {
                if (prev.kind !== "punct" || [")", "]", "}"].includes(prev.text)) break
              }
            }
            j += 1
          }
          if (j < closeIdx && tokens[j]?.kind === "punct" && tokens[j]?.text === ",") {
            j += 1
            continue
          }
          break
        }
        i = j
        continue
      }
    }
    i += 1
  }
  return names
}

/** Finds the end token index (inclusive) of a `return <expr>` statement starting at `exprStart`. */
const findReturnExprEnd = (
  source: string,
  tokens: ReadonlyArray<Token>,
  exprStart: number,
  closeIdx: number
): number => {
  let depth = 0
  let j = exprStart
  while (j < closeIdx) {
    const cur = tokens[j]!
    if (j > exprStart && depth === 0) {
      const prev = tokens[j - 1]!
      if (source.slice(prev.end, cur.start).includes("\n")) {
        const prevContinues =
          prev.kind === "punct" &&
          ["=", "=>", ",", "(", "[", "{", "+", "-", "*", "/", "&", "|", "?", ":"].includes(prev.text)
        const currContinues = cur.kind === "punct" && [".", "?", ":", "+", "-", "*", "/", "&", "|"].includes(cur.text)
        if (!prevContinues && !currContinues) break
      }
    }
    if (cur.kind === "punct") {
      if (cur.text === ";" && depth === 0) break
      if (cur.text === "(" || cur.text === "[" || cur.text === "{") depth += 1
      else if (cur.text === ")" || cur.text === "]" || cur.text === "}") {
        if (depth === 0) break
        depth -= 1
      }
    }
    j += 1
  }
  return j - 1
}

/** Builds a single-line snapshot expression capturing scalars and cloned scalar arrays from `names`. */
const snapshotExpression = (names: ReadonlyArray<string>): string =>
  `Object.fromEntries(Object.entries({${names.join(",")}}).flatMap(([__k,__v])=>` +
  `__v===null||typeof __v==="number"||typeof __v==="string"||typeof __v==="boolean"?[[__k,__v]]:` +
  `Array.isArray(__v)&&__v.every(__x=>__x===null||typeof __x==="number"||typeof __x==="string"||typeof __x==="boolean")?[[__k,__v.slice()]]:[]))`

interface Insertion {
  readonly offset: number
  readonly order: number
  readonly text: string
}

const extractParamNames = (tokens: ReadonlyArray<Token>, openIdx: number, closeIdx: number): ReadonlyArray<string> => {
  const names: Array<string> = []
  let i = openIdx + 1
  while (i < closeIdx) {
    if (tokens[i]?.kind === "punct" && tokens[i]?.text === ",") {
      i += 1
      continue
    }
    if (tokens[i]?.kind === "punct" && tokens[i]?.text === "...") i += 1
    const parsed = extractBindingNames(tokens, i, closeIdx)
    names.push(...parsed.names)
    i = parsed.next > i ? parsed.next : i + 1
    if (i < closeIdx && tokens[i]?.kind === "punct" && tokens[i]?.text === "=") {
      i = skipDefaultExpr(tokens, i + 1, closeIdx)
    }
    if (i < closeIdx && tokens[i]?.kind === "punct" && tokens[i]?.text === ",") {
      i += 1
    }
  }
  return names
}

/**
 * Rewrites 2-argument `<story>.ask(passage, choices)` calls and `return <expr>` statements inside
 * `function <entryName>(<story>)` without changing any line numbers. Nested helper functions inside
 * `<entryName>` also get `<story>.ask(...)` instrumented with in-scope locals while leaving helper
 * `return` statements untouched.
 */
export const instrumentStoryLocals = (storyJs: string, entryName = "glassLedger"): string => {
  const tokens = tokenizeJs(storyJs)
  let fnIndex = -1
  for (let i = 0; i + 4 < tokens.length; i++) {
    if (
      tokens[i]!.kind === "ident" &&
      tokens[i]!.text === "function" &&
      tokens[i + 1]!.kind === "ident" &&
      tokens[i + 1]!.text === entryName &&
      tokens[i + 2]!.kind === "punct" &&
      tokens[i + 2]!.text === "("
    ) {
      fnIndex = i
      break
    }
  }
  if (fnIndex < 0) return storyJs

  const paramOpen = fnIndex + 2
  const paramClose = matchClose(tokens, paramOpen, "(", ")")
  if (paramClose < 0) return storyJs
  const paramTok = tokens[paramOpen + 1]
  if (paramTok === undefined || paramTok.kind !== "ident") return storyJs
  const receiver = paramTok.text

  const bodyOpen = paramClose + 1
  if (tokens[bodyOpen]?.kind !== "punct" || tokens[bodyOpen]?.text !== "{") return storyJs
  const bodyClose = matchClose(tokens, bodyOpen, "{", "}")
  if (bodyClose < 0) return storyJs

  const insertions: Array<Insertion> = []
  let seq = 0

  const scanBlock = (
    openIdx: number,
    closeIdx: number,
    outerNames: ReadonlyArray<string>,
    instrumentReturns = true
  ): void => {
    const blockLexicals = collectBlockLexicals(tokens, openIdx, closeIdx)
    // Drop outer names shadowed by a `let`/`const`/`class` declared anywhere in this block (TDZ-safe).
    const scopeNames: Array<string> = outerNames.filter((name) => !blockLexicals.has(name))
    const addLocal = (name: string) => {
      if (name !== receiver && !ReservedWords.has(name) && !scopeNames.includes(name)) scopeNames.push(name)
    }

    const inspectCall = (callStart: number, callEnd: number): void => {
      let depth = 0
      let argCount = 0
      let hasContent = false
      let trailingComma = false
      for (let k = callStart + 1; k < callEnd; k++) {
        const tk = tokens[k]!
        if (tk.kind === "punct") {
          if (tk.text === "(" || tk.text === "[" || tk.text === "{") {
            depth += 1
            hasContent = true
            trailingComma = false
          } else if (tk.text === ")" || tk.text === "]" || tk.text === "}") {
            depth -= 1
          } else if (tk.text === "," && depth === 0) {
            if (hasContent) argCount += 1
            hasContent = false
            trailingComma = true
          } else if (depth === 0) {
            hasContent = true
            trailingComma = false
          }
        } else if (depth === 0) {
          hasContent = true
          trailingComma = false
        }
      }
      if (hasContent) argCount += 1
      if (argCount !== 2 || scopeNames.length === 0) return
      const closeTok = tokens[callEnd]!
      const prefix = trailingComma ? " " : ", "
      insertions.push({ offset: closeTok.start, order: seq++, text: `${prefix}${snapshotExpression(scopeNames)}` })
    }

    let i = openIdx + 1
    let parenDepth = 0
    let bracketDepth = 0
    let pendingNames: Array<string> = []
    let inDecl = false
    let inInit = false

    const flushPending = () => {
      for (const name of pendingNames) addLocal(name)
      pendingNames = []
      inDecl = false
      inInit = false
    }

    while (i < closeIdx) {
      const t = tokens[i]!

      if (inDecl && parenDepth === 0 && bracketDepth === 0) {
        const prev = tokens[i - 1]
        if (prev !== undefined && storyJs.slice(prev.end, t.start).includes("\n")) {
          const prevContinues =
            prev.kind === "punct" &&
            ["=", "=>", ",", "(", "[", "{", "+", "-", "*", "/", "&", "|", "?", ":"].includes(prev.text)
          const currContinues = t.kind === "punct" && [".", "?", ":"].includes(t.text)
          if (!prevContinues && !currContinues) flushPending()
        }
      }

      // Scan nested `function` bodies for `<story>.ask(...)` calls without treating their returns as story endings.
      if (t.kind === "ident" && t.text === "function") {
        if (parenDepth === 0 && bracketDepth === 0 && !inInit) flushPending()
        let pOpen = i + 1
        while (
          pOpen < closeIdx &&
          !(tokens[pOpen]!.kind === "punct" && (tokens[pOpen]!.text === "(" || tokens[pOpen]!.text === "{"))
        ) {
          pOpen += 1
        }
        let paramNames: ReadonlyArray<string> = []
        let j = pOpen
        if (pOpen < closeIdx && tokens[pOpen]!.kind === "punct" && tokens[pOpen]!.text === "(") {
          const pClose = matchClose(tokens, pOpen, "(", ")")
          if (pClose > pOpen && pClose < closeIdx) {
            paramNames = extractParamNames(tokens, pOpen, pClose)
            j = pClose + 1
          }
        }
        while (j < closeIdx && !(tokens[j]!.kind === "punct" && tokens[j]!.text === "{")) j += 1
        if (j < closeIdx) {
          const nestedFnClose = matchClose(tokens, j, "{", "}")
          if (nestedFnClose > j && nestedFnClose < closeIdx) {
            const helperNames = [
              ...scopeNames.filter((name) => !paramNames.includes(name)),
              ...paramNames.filter((name) => name !== receiver && !ReservedWords.has(name)),
            ]
            scanBlock(j, nestedFnClose, helperNames, false)
            i = nestedFnClose + 1
            continue
          }
        }
      }

      // Skip nested arrow-function block bodies (`=> { ... }`).
      if (t.kind === "punct" && t.text === "=>" && tokens[i + 1]?.kind === "punct" && tokens[i + 1]?.text === "{") {
        const nestedClose = matchClose(tokens, i + 1, "{", "}")
        if (nestedClose > i + 1 && nestedClose < closeIdx) {
          i = nestedClose + 1
          continue
        }
      }

      // Instrument `return <expr>` directly inside `glassLedger` to record the exact 1-based line that executed.
      if (
        instrumentReturns &&
        parenDepth === 0 &&
        bracketDepth === 0 &&
        t.kind === "ident" &&
        t.text === "return" &&
        tokens[i - 1]?.text !== "."
      ) {
        flushPending()
        const next = tokens[i + 1]
        const sameLine = next !== undefined && !storyJs.slice(t.end, next.start).includes("\n")
        const hasExpr = sameLine && !(next.kind === "punct" && (next.text === ";" || next.text === "}"))
        if (hasExpr) {
          const exprEnd = findReturnExprEnd(storyJs, tokens, i + 1, closeIdx)
          if (exprEnd >= i + 1) {
            const line = lineNumberAt(storyJs, t.start)
            insertions.push({ offset: next.start, order: seq++, text: `(${receiver}.__at(${line}), (` })
            insertions.push({ offset: tokens[exprEnd]!.end, order: seq++, text: "))" })
          }
        }
        i += 1
        continue
      }

      // Track nested blocks cleanly so block-scoped variables stay in their block.
      if (t.kind === "punct" && t.text === "{" && parenDepth === 0 && bracketDepth === 0 && !inInit) {
        const nestedClose = matchClose(tokens, i, "{", "}")
        if (nestedClose > i && nestedClose < closeIdx) {
          flushPending()
          // If preceded by `catch (err)`, exclude `err` from outer names inside the catch block.
          let passNames: ReadonlyArray<string> = scopeNames
          if (tokens[i - 1]?.kind === "punct" && tokens[i - 1]?.text === ")") {
            let p = i - 1
            let d = 0
            while (p > openIdx) {
              if (tokens[p]!.text === ")") d += 1
              else if (tokens[p]!.text === "(") {
                d -= 1
                if (d === 0) break
              }
              p -= 1
            }
            if (tokens[p - 1]?.kind === "ident" && tokens[p - 1]?.text === "catch") {
              const catchParam = extractBindingNames(tokens, p + 1, i - 1).names
              if (catchParam.length > 0) passNames = scopeNames.filter((name) => !catchParam.includes(name))
            }
          }
          scanBlock(i, nestedClose, passNames, instrumentReturns)
          i = nestedClose + 1
          continue
        }
      }

      // Detect `<receiver>.ask(...)` call: record exact 1-based ask line (`<receiver>.__at(LINE).ask(...)`)
      // for both 2-arg and 3-arg calls, and auto-capture in-scope locals for 2-arg calls.
      if (
        t.kind === "ident" &&
        t.text === receiver &&
        tokens[i - 1]?.text !== "." &&
        tokens[i + 1]?.kind === "punct" &&
        tokens[i + 1]?.text === "." &&
        tokens[i + 2]?.kind === "ident" &&
        tokens[i + 2]?.text === "ask" &&
        tokens[i + 3]?.kind === "punct" &&
        tokens[i + 3]?.text === "("
      ) {
        const callClose = matchClose(tokens, i + 3, "(", ")")
        if (callClose > i + 3 && callClose < closeIdx) {
          const askLine = lineNumberAt(storyJs, tokens[i + 2]!.start)
          insertions.push({ offset: tokens[i + 1]!.start, order: seq++, text: `.__at(${askLine})` })
          inspectCall(i + 3, callClose)
          i = callClose + 1
          continue
        }
      }

      // Track `let` / `const` / `var` declarations at top level of this block.
      if (
        parenDepth === 0 &&
        bracketDepth === 0 &&
        t.kind === "ident" &&
        (t.text === "let" || t.text === "const" || t.text === "var")
      ) {
        flushPending()
        inDecl = true
        const { names, next } = extractBindingNames(tokens, i + 1, closeIdx)
        pendingNames.push(...names)
        i = next
        continue
      }

      if (t.kind === "punct") {
        if (t.text === "(") parenDepth += 1
        else if (t.text === ")") parenDepth = Math.max(0, parenDepth - 1)
        else if (t.text === "[") bracketDepth += 1
        else if (t.text === "]") bracketDepth = Math.max(0, bracketDepth - 1)
        else if (t.text === "=" && inDecl && parenDepth === 0 && bracketDepth === 0) {
          inInit = true
        } else if (t.text === ";" && parenDepth === 0 && bracketDepth === 0) {
          flushPending()
        } else if (t.text === "," && inDecl && parenDepth === 0 && bracketDepth === 0) {
          for (const name of pendingNames) addLocal(name)
          pendingNames = []
          inInit = false
          const { names, next } = extractBindingNames(tokens, i + 1, closeIdx)
          pendingNames.push(...names)
          i = next
          continue
        } else if (t.text === "{" && inInit) {
          const nestedClose = matchClose(tokens, i, "{", "}")
          if (nestedClose > i && nestedClose < closeIdx) {
            i = nestedClose + 1
            continue
          }
        }
      }

      i += 1
    }
    flushPending()
  }

  scanBlock(bodyOpen, bodyClose, [])

  if (insertions.length === 0) return storyJs
  let out = ""
  let cursor = 0
  for (const ins of insertions.sort((a, b) => a.offset - b.offset || a.order - b.order)) {
    out += storyJs.slice(cursor, ins.offset) + ins.text
    cursor = ins.offset
  }
  return out + storyJs.slice(cursor)
}
