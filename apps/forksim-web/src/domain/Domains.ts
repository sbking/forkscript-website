/**
 * The four policy domains: what each simulates, its tunable parameter and the 7 values the auto-tune sweep forks
 * into, its invariants, and its two policy templates as the guest bundle ships them.
 */
import {
  cloudSlaBuggyPolicySource,
  cloudSlaFixedPolicySource,
  orderRiskBuggyPolicySource,
  orderRiskFixedPolicySource,
  pricingBuggyPolicySource,
  pricingFixedPolicySource,
  rateLimiterBuggyPolicySource,
  rateLimiterFixedPolicySource,
} from "../guest/sim.guest.bundle.ts"
import type { DomainId, RuleVariant } from "./Sim.ts"

export interface DomainMeta {
  readonly code: string
  readonly tab: string
  readonly title: string
  readonly summary: string
  /** What the 50 cases are, as Step 1 of How it works says it: `50 checkout carts`. */
  readonly caseNoun: string
  readonly file: string
  /** The parameter's name in the policy's `params`. */
  readonly paramName: string
  /** The parameter as a person says it: `Discount cap`. */
  readonly paramLabel: string
  readonly paramUnit: string
  readonly candidates: ReadonlyArray<number>
  readonly defaultParam: number
  readonly invariants: ReadonlyArray<string>
  /** What the sweep maximizes among candidates that pass all 50 scenarios. */
  readonly objective: string
  /** What a passing matrix cell reads out, its domain's first check: `margin`. A failing cell shows the broken rule. */
  readonly cellNoun: string
  /** The objective's name on the legend: `Customer savings`. */
  readonly metricLabel: string
  /** The summed objective as the legend shows it: `$3,622.79`. */
  readonly formatMetric: (value: number) => string
  /** One candidate's objective on its sweep row: `$2,118 savings`. */
  readonly formatCandidate: (value: number) => string
  /**
   * What switching to the Fixed rule gains, once the Buggy one passes only on a tuned-down parameter. It follows the
   * note's "Switch to Fixed" key: `to allow higher discounts safely.`
   */
  readonly fixedGain: string
}

/** The minus sign every readout uses (U+2212). */
const MINUS = "−"

const grouped = (value: number, digits: number): string =>
  Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })

const signed = (value: number): string => (value < 0 ? MINUS : "+")

const dollars = (value: number, digits: number): string => `${value < 0 ? MINUS : ""}$${grouped(value, digits)}`

export const domainMeta: Record<DomainId, DomainMeta> = {
  pricing: {
    code: "01",
    tab: "PRICING",
    title: "Checkout pricing & promo guardrails",
    summary:
      "Tests checkout discounting across 50 carts. Setup runs once, then ForkScript forks mid-run so each cart mutates its own isolated copy.",
    caseNoun: "50 checkout carts",
    file: "pricing.policy.ts",
    paramName: "maxDiscountPct",
    paramLabel: "Discount cap",
    paramUnit: "%",
    candidates: [10, 15, 20, 25, 30, 35, 40],
    defaultParam: 35,
    invariants: ["margin ≥ 15%", "invoice ≥ $0"],
    objective: "customer savings $",
    cellNoun: "margin",
    metricLabel: "Customer savings",
    formatMetric: (value) => dollars(value, 2),
    formatCandidate: (value) => `${dollars(value, 0)} savings`,
    fixedGain: "to allow higher discounts safely.",
  },
  "order-risk": {
    code: "02",
    tab: "ORDER RISK",
    title: "Algorithmic order risk & circuit breaker",
    summary:
      "Stress-tests position sizing and stop-losses across 50 market shocks. One setup builds the bars, then ForkScript branches 50 isolated worlds.",
    caseNoun: "50 market regimes",
    file: "order-risk.policy.ts",
    paramName: "stopLossPct",
    paramLabel: "Stop loss",
    paramUnit: "%",
    candidates: [0.5, 0.75, 1, 1.5, 2, 3, 4],
    defaultParam: 1,
    invariants: ["drawdown ≤ 8%", "leverage ≤ 3.0x"],
    objective: "total P&L %",
    cellNoun: "drawdown",
    metricLabel: "Total P&L",
    formatMetric: (value) => `${signed(value)}${grouped(value, 1)}%`,
    formatCandidate: (value) => `${signed(value)}${grouped(value, 1)}% P&L`,
    fixedGain: "to size for gap risk at any stop.",
  },
  "rate-limiter": {
    code: "03",
    tab: "RATE LIMITER",
    title: "API rate-limiter & bot-defense policy",
    summary:
      "Grades a bot-defense rule across 50 traffic spikes mixing humans and bots. Forking after setup tests every threshold on identical snapshots.",
    caseNoun: "50 traffic spikes",
    file: "rate-limiter.policy.ts",
    paramName: "burstThreshold",
    paramLabel: "Burst threshold",
    paramUnit: " rps",
    candidates: [2, 3, 4, 5, 6, 8, 12],
    defaultParam: 5,
    invariants: ["false positives ≤ 1%", "bots blocked ≥ 98%"],
    objective: "humans served − 10 × bots leaked",
    cellNoun: "false positives",
    metricLabel: "Traffic score",
    formatMetric: (value) => `${value < 0 ? MINUS : ""}${grouped(value, 0)} pts`,
    formatCandidate: (value) => `${value < 0 ? MINUS : ""}${grouped(value, 0)} pts`,
    fixedGain: "to tell people from bots at any threshold.",
  },
  "cloud-sla": {
    code: "04",
    tab: "CLOUD SLA",
    title: "Cloud SLA auto-refund & credit policy",
    summary:
      "Audits an outage-credit formula across 50 regional incidents. Setup builds the cohorts once, then forks keep budget and fairness checks isolated.",
    caseNoun: "50 outage incidents",
    file: "cloud-sla.policy.ts",
    paramName: "creditMultiplier",
    paramLabel: "Credit rate",
    paramUnit: "%/h",
    candidates: [5, 10, 15, 20, 30, 40, 60],
    defaultParam: 30,
    invariants: ["payout ≤ budget cap", "fairness ≥ 95%", "credit ≥ $0"],
    objective: "credits paid $",
    cellNoun: "payout",
    metricLabel: "Credits paid",
    formatMetric: (value) => dollars(value, 2),
    formatCandidate: (value) => `${dollars(value, 0)} credits`,
    fixedGain: "to pay fair credits at any rate.",
  },
}

/** Each domain's two templates, as the editor opens them. */
export const policyTemplates: Record<DomainId, Record<RuleVariant, string>> = {
  pricing: { buggy: pricingBuggyPolicySource, fixed: pricingFixedPolicySource },
  "order-risk": { buggy: orderRiskBuggyPolicySource, fixed: orderRiskFixedPolicySource },
  "rate-limiter": { buggy: rateLimiterBuggyPolicySource, fixed: rateLimiterFixedPolicySource },
  "cloud-sla": { buggy: cloudSlaBuggyPolicySource, fixed: cloudSlaFixedPolicySource },
}

/** The source a request runs: its edit, or its variant's template. */
export const sourceOf = (domain: DomainId, variant: RuleVariant, source: string | null): string =>
  source ?? policyTemplates[domain][variant]

/** Run budgets. Interactive stress passes get a tight time budget, so an injected `while (true)` is confined fast. */
export const RunBudget = {
  stressTimeoutMs: 450,
  autotuneTimeoutMs: 2500,
  maxOutputBytes: 2 * 1024 * 1024,
  maxHeapBytes: 16 * 1024 * 1024,
} as const

/** The line the Test infinite loop button puts at the top of the policy's body. */
export const INJECTED_LOOP = "  while (true) {} // injected: never returns"

// ---------------------------------------------------------------------------------------------------------------
// Test infinite loop: where the policy's body opens
// ---------------------------------------------------------------------------------------------------------------

interface Token {
  /** An identifier or keyword, a punctuator (`=>` is one token), or `"lit"` for a string or number literal. */
  readonly text: string
  readonly start: number
  readonly end: number
}

/** The end of the string or template literal opening at `at` (just past its closing quote), or -1 if it never closes. */
const literalEnd = (source: string, at: number): number => {
  const quote = source[at]!
  let i = at + 1
  while (i < source.length) {
    const c = source[i]!
    if (c === "\\") {
      i += 2
      continue
    }
    if (c === quote) return i + 1
    if (quote !== "`" && c === "\n") return -1
    if (quote === "`" && c === "$" && source[i + 1] === "{") {
      // A substitution is code: scan it, with its own strings, comments and braces, up to its closing brace.
      const close = codeEnd(source, i + 2, "}")
      if (close < 0) return -1
      i = close + 1
      continue
    }
    i++
  }
  return -1
}

/** The end of a comment opening at `at` (just past it), or -1 if a block comment never closes. */
const commentEnd = (source: string, at: number): number => {
  if (source[at + 1] === "/") {
    const newline = source.indexOf("\n", at)
    return newline < 0 ? source.length : newline
  }
  const close = source.indexOf("*/", at + 2)
  return close < 0 ? -1 : close + 2
}

/** The index of the `closing` brace that ends a code run starting at `at`, skipping strings, comments and nested braces. */
const codeEnd = (source: string, at: number, closing: "}"): number => {
  let depth = 0
  let i = at
  while (i < source.length) {
    const c = source[i]!
    if (c === "/" && (source[i + 1] === "/" || source[i + 1] === "*")) {
      i = commentEnd(source, i)
      if (i < 0) return -1
      continue
    }
    if (c === '"' || c === "'" || c === "`") {
      i = literalEnd(source, i)
      if (i < 0) return -1
      continue
    }
    if (c === "{") depth++
    else if (c === closing) {
      if (depth === 0) return i
      depth--
    }
    i++
  }
  return -1
}

const identifierStart = /^[A-Za-z_$]/
const identifierPart = /[\w$]/

/**
 * The source's tokens, in order, up to the first one that can't be read (an unclosed string or comment): comments
 * and whitespace dropped, strings and numbers as one `"lit"` token each. Regular expression literals aren't told
 * apart from division; a policy's signature never holds one.
 */
const tokenize = (source: string): ReadonlyArray<Token> => {
  const tokens: Array<Token> = []
  let i = 0
  while (i < source.length) {
    const c = source[i]!
    if (/\s/.test(c)) {
      i++
      continue
    }
    if (c === "/" && (source[i + 1] === "/" || source[i + 1] === "*")) {
      const end = commentEnd(source, i)
      if (end < 0) break
      i = end
      continue
    }
    if (c === '"' || c === "'" || c === "`") {
      const end = literalEnd(source, i)
      if (end < 0) break
      tokens.push({ text: "lit", start: i, end })
      i = end
      continue
    }
    if (identifierStart.test(c)) {
      let end = i + 1
      while (end < source.length && identifierPart.test(source[end]!)) end++
      tokens.push({ text: source.slice(i, end), start: i, end })
      i = end
      continue
    }
    if (/\d/.test(c)) {
      let end = i + 1
      while (end < source.length && /[\w.]/.test(source[end]!)) end++
      tokens.push({ text: "lit", start: i, end })
      i = end
      continue
    }
    const pair = source.slice(i, i + 2)
    const text = pair === "=>" ? pair : c
    tokens.push({ text, start: i, end: i + text.length })
    i += text.length
  }
  return tokens
}

/** A `Map`, not an object: a token such as `toString` or `constructor` must never find `Object.prototype`'s members. */
const opening: ReadonlyMap<string, string> = new Map([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
  ["<", ">"],
])

/**
 * The index just past the bracket group that opens at `tokens[at]`, balancing `()`, `[]` and `{}` (and `<>` when the
 * group itself is a `<...>` type parameter list), or -1 if it never closes.
 */
const skipGroup = (tokens: ReadonlyArray<Token>, at: number): number => {
  const angle = tokens[at]?.text === "<"
  const stack: Array<string> = []
  for (let i = at; i < tokens.length; i++) {
    const text = tokens[i]!.text
    const close = opening.get(text)
    if (close !== undefined && (text !== "<" || angle)) {
      stack.push(close)
      continue
    }
    if (text === ")" || text === "]" || text === "}" || (angle && text === ">")) {
      if (stack.pop() !== text) return -1
      if (stack.length === 0) return i + 1
    }
  }
  return -1
}

const typePrefixes = new Set(["|", "&", "keyof", "typeof", "readonly", "unique", "infer", "asserts", "new"])

/**
 * The index just past a type annotation starting at `tokens[at]`: unions and intersections of object types `{...}`,
 * tuples, parenthesized and function types, and named types with their type arguments, member access, array
 * suffixes and `x is T` predicates. -1 if no type starts there.
 */
const skipType = (tokens: ReadonlyArray<Token>, at: number): number => {
  let i = at
  for (;;) {
    while (i < tokens.length && typePrefixes.has(tokens[i]!.text)) i++
    const token = tokens[i]
    if (token === undefined) return -1
    if (token.text === "{" || token.text === "[") {
      i = skipGroup(tokens, i)
    } else if (token.text === "(") {
      i = skipGroup(tokens, i)
      if (i >= 0 && tokens[i]?.text === "=>") return skipType(tokens, i + 1)
    } else if (token.text === "lit" || identifierStart.test(token.text)) {
      i++
      while (tokens[i]?.text === "." && tokens[i + 1] !== undefined && identifierStart.test(tokens[i + 1]!.text)) i += 2
      if (tokens[i]?.text === "<") i = skipGroup(tokens, i)
      if (i >= 0 && tokens[i]?.text === "is") {
        i++
        continue
      }
    } else {
      return -1
    }
    if (i < 0) return -1
    while (tokens[i]?.text === "[") {
      i = skipGroup(tokens, i)
      if (i < 0) return -1
    }
    if (tokens[i]?.text === "|" || tokens[i]?.text === "&") {
      i++
      continue
    }
    return i
  }
}

/**
 * Where the body of the policy's `export default function` opens: the offset of its `{`, or -1. The signature may
 * name the function, take type parameters, spread its parameters (with inline object types) over several lines and
 * annotate its return type, inline object types included. Comments and string literals are never read as code.
 */
export const policyBodyOpen = (source: string): number => {
  const tokens = tokenize(source)
  for (let at = 0; at + 2 < tokens.length; at++) {
    if (tokens[at]!.text !== "export" || tokens[at + 1]!.text !== "default") continue
    let i = at + 2
    if (tokens[i]?.text === "async") i++
    if (tokens[i]?.text !== "function") continue
    i++
    if (tokens[i]?.text === "*") i++
    if (tokens[i] !== undefined && identifierStart.test(tokens[i]!.text)) i++
    if (tokens[i]?.text === "<") i = skipGroup(tokens, i)
    if (i < 0 || tokens[i]?.text !== "(") return -1
    i = skipGroup(tokens, i)
    if (i < 0) return -1
    if (tokens[i]?.text === ":") i = skipType(tokens, i + 1)
    if (i < 0) return -1
    return tokens[i]?.text === "{" ? tokens[i]!.start : -1
  }
  return -1
}

/** The rest of a line that holds no code: blank, or a line comment. */
const onlyComment = /^\s*(\/\/.*)?$/

/**
 * Whether the body opening at `open` already starts with the injected loop: its first non-blank line inside the
 * body. The loop's text anywhere else (in a comment, a string, another function) doesn't count, so pressing the
 * button again is a no-op only when the loop really is the body's first statement.
 */
const startsWithLoop = (source: string, open: number): boolean => {
  const newline = source.indexOf("\n", open)
  if (newline < 0) return false
  // Code after the brace on its own line comes first: the loop can't already be the first statement.
  if (!onlyComment.test(source.slice(open + 1, newline))) return false
  const first = source
    .slice(newline + 1)
    .split("\n")
    .find((line) => line.trim() !== "")
  return first?.trim() === INJECTED_LOOP.trim()
}

/**
 * The policy with an infinite loop as the first statement of its default-exported function's body. When the line
 * that opens the body holds nothing after its `{` but a comment, the loop gets a line of its own right below it;
 * otherwise it goes right after the `{`. A source with no body to find (a broken signature, no default export) is
 * returned as it is, so the button never corrupts the policy's syntax.
 */
export const injectLoop = (source: string): string => {
  const open = policyBodyOpen(source)
  if (open < 0 || startsWithLoop(source, open)) return source
  const newline = source.indexOf("\n", open)
  const lineEnd = newline < 0 ? source.length : newline
  const rest = source.slice(open + 1, lineEnd)
  if (onlyComment.test(rest)) {
    return `${source.slice(0, lineEnd)}\n${INJECTED_LOOP}${source.slice(lineEnd)}`
  }
  return `${source.slice(0, open + 1)}\n${INJECTED_LOOP}\n${source.slice(open + 1)}`
}
