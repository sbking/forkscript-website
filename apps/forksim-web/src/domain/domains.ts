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
import type { DomainId, RuleVariant, SimRequest } from "./sim.ts"

export interface DomainMeta {
  readonly code: string
  readonly tab: string
  readonly title: string
  readonly summary: string
  readonly caseNoun: string
  readonly file: string
  readonly paramName: string
  readonly paramLabel: string
  readonly paramUnit: string
  readonly candidates: readonly number[]
  readonly defaultParam: number
  readonly invariants: readonly string[]
  readonly objective: string
  readonly cellNoun: string
  readonly metricLabel: string
  readonly formatMetric: (value: number) => string
  readonly formatCandidate: (value: number) => string
  readonly fixedGain: string
}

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
      "Evaluates checkout discounts across 50 carts. Setup builds the carts once, then ForkScript branches 50 isolated copies.",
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
      "Stress-tests position sizing and stop-losses across 50 market shocks. Setup builds the price bars once, then ForkScript branches 50 isolated worlds.",
    caseNoun: "50 market shocks",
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
    caseNoun: "50 regional incidents",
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

export const policyTemplates: Record<DomainId, Record<RuleVariant, string>> = {
  pricing: { buggy: pricingBuggyPolicySource, fixed: pricingFixedPolicySource },
  "order-risk": { buggy: orderRiskBuggyPolicySource, fixed: orderRiskFixedPolicySource },
  "rate-limiter": { buggy: rateLimiterBuggyPolicySource, fixed: rateLimiterFixedPolicySource },
  "cloud-sla": { buggy: cloudSlaBuggyPolicySource, fixed: cloudSlaFixedPolicySource },
}

export const sourceOf = (domain: DomainId, variant: RuleVariant, source: string | null): string =>
  source ?? policyTemplates[domain][variant]

export const RunBudget = {
  stressTimeoutMs: 450,
  autotuneTimeoutMs: 2500,
  maxOutputBytes: 2 * 1024 * 1024,
  maxHeapBytes: 16 * 1024 * 1024,
} as const

export const timeoutOf = (request: SimRequest): number =>
  request.mode === "stress" ? RunBudget.stressTimeoutMs : RunBudget.autotuneTimeoutMs
