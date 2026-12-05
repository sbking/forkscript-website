/**
 * The words around the VM's numbers: each workflow's name and figures, each `wf.ask(...)`'s question and options,
 * and each policy invariant. The guest decides what happens; this module only says it.
 */
import type { AskFrame, AuditPath, AuditReport, Metrics, WorkflowId } from "./Flow.ts"

export type FigureFormat = "money" | "percent" | "count"

export interface WorkflowInfo {
  readonly id: WorkflowId
  readonly numeral: string
  readonly title: string
  /** The nested guest function the page shows as source. */
  readonly functionName: string
  readonly lede: string
  /** The lede, short enough for a phone's one-line uppercase kicker. */
  readonly ledeShort: string
  /** The primary figure's name while the workflow is paused. */
  readonly primaryLabel: string
  /**
   * The primary figure's name once a path has returned: a disbursed or released request has committed its spend, so
   * nothing about it is still pending.
   */
  readonly settledPrimaryLabel: string
  readonly primaryFormat: FigureFormat
  readonly secondaryLabel: string
  readonly secondaryFormat: FigureFormat
  /** Which way the primary figure improves. */
  readonly better: "lower" | "higher"
  /** Which way the secondary figure improves: a lower rate, fewer escalations, fewer declines. */
  readonly secondaryBetter: "lower" | "higher"
  readonly boundsLabel: string
}

export const Workflows: { readonly [K in WorkflowId]: WorkflowInfo } = {
  "tax-return": {
    id: "tax-return",
    numeral: "01",
    title: "Tax Return",
    functionName: "taxReturn",
    lede: "Household federal return · $218,000 W-2 and 1099 income",
    ledeShort: "Household federal return · $218,000 W-2 & 1099",
    primaryLabel: "Est. Total Tax",
    settledPrimaryLabel: "Est. Total Tax",
    primaryFormat: "money",
    secondaryLabel: "Effective Rate",
    secondaryFormat: "percent",
    better: "lower",
    secondaryBetter: "lower",
    boundsLabel: "Total tax",
  },
  "spend-approval": {
    id: "spend-approval",
    numeral: "02",
    title: "Spend Approval",
    functionName: "spendApproval",
    lede: "Q4 Infrastructure & Security vendor · $42,000 budget hold",
    ledeShort: "Q4 infra & security vendor · $42,000 hold",
    primaryLabel: "Pending Disbursement",
    settledPrimaryLabel: "Committed Spend",
    primaryFormat: "money",
    secondaryLabel: "Escalations",
    secondaryFormat: "count",
    better: "lower",
    secondaryBetter: "lower",
    boundsLabel: "Committed spend",
  },
  "dunning-recovery": {
    id: "dunning-recovery",
    numeral: "03",
    title: "Dunning Recovery",
    functionName: "dunningRecovery",
    lede: "Annual enterprise plan · $24,000 ARR after a declined card",
    ledeShort: "Enterprise plan · $24,000 ARR · card declined",
    primaryLabel: "Projected ARR",
    settledPrimaryLabel: "Retained ARR",
    primaryFormat: "money",
    secondaryLabel: "Retry Declines",
    secondaryFormat: "count",
    better: "higher",
    secondaryBetter: "lower",
    boundsLabel: "Retained ARR",
  },
}

export type ChoiceTone = "good" | "neutral" | "warn" | "risk"

export interface ChoiceInfo {
  readonly label: string
  /** A word or two for the decision trail's pill on a narrow screen. */
  readonly short: string
  /** The verb on the card's action pill (`Choose` when omitted): what picking it does, in the workflow's own words. */
  readonly action?: string
  readonly rationale: string
  readonly impact: string
  readonly tone: ChoiceTone
}

export interface AskInfo {
  readonly question: string
  readonly context: string
  readonly crumb: string
  readonly choices: Readonly<Record<string, ChoiceInfo>>
}

export const Asks: Readonly<Record<string, AskInfo>> = {
  "filing-status": {
    question: "How will the household file?",
    context: "Pick a filing status to resume line 37 and update brackets and credits.",
    crumb: "Filing status",
    choices: {
      joint: {
        label: "Married Filing Jointly",
        short: "Joint",
        action: "File Joint",
        rationale: "Combined return with wider brackets and the care credit.",
        impact: "Wide brackets · +$1,200 credit",
        tone: "good",
      },
      separate: {
        label: "Married Filing Separately",
        short: "Separate",
        action: "File Separate",
        rationale: "Individual returns with split liability and half brackets.",
        impact: "Half brackets · no care credit",
        tone: "warn",
      },
    },
  },
  deduction: {
    question: "Which deduction strategy?",
    context: "Itemizing combines mortgage interest, SALT capped at $10,000, and charity; standard needs no receipts.",
    crumb: "Deduction",
    choices: {
      standard: {
        label: "Standard Deduction",
        short: "Standard",
        action: "Take Standard",
        rationale: "$29,200 for the household with nothing to substantiate.",
        impact: "−$29,200 taxable",
        tone: "neutral",
      },
      itemized: {
        label: "Itemized Deductions",
        short: "Itemized",
        action: "Itemize",
        rationale: "$14,200 mortgage interest, $10,000 capped SALT, and $6,400 charity.",
        impact: "−$30,600 · SALT cap binds",
        tone: "good",
      },
    },
  },
  shelter: {
    question: "How much income goes into pre-tax shelter?",
    context: "Deferrals come off Spouse A's W-2 wages before any bracket applies.",
    crumb: "Shelter",
    choices: {
      max: {
        label: "Max 401(k) + HSA",
        short: "Max 401(k)",
        action: "Max Shelter",
        rationale: "$23,000 elective deferral plus the $8,300 family HSA limit.",
        impact: "−$31,300 taxable",
        tone: "good",
      },
      match: {
        label: "401(k) Match Only",
        short: "Match only",
        action: "Match Only",
        rationale: "Defer 6% of W-2 wages to capture the full employer match.",
        impact: "−$10,320 taxable",
        tone: "neutral",
      },
      none: {
        label: "No Additional Deferral",
        short: "No deferral",
        action: "No Deferral",
        rationale: "Keep the cash; every wage dollar stays taxable this year.",
        impact: "$0 · most taxable",
        tone: "risk",
      },
    },
  },
  "estimated-offset": {
    question: "A balance is due. How do you offset it?",
    context: "Withholding falls short of the projected liability; pick how to handle the remaining balance.",
    crumb: "Offset",
    choices: {
      "harvest-loss": {
        label: "Harvest Capital Loss + Q4 Estimate",
        short: "Harvest loss",
        rationale: "Realize a capital loss against ordinary income, then pay the remaining balance in Q4.",
        impact: "Cuts taxable income · pays Q4",
        tone: "good",
      },
      "pay-estimate": {
        label: "Pay Q4 Estimated Tax",
        short: "Pay Q4",
        rationale: "Pay the remaining projected balance with the January Q4 estimate.",
        impact: "$0 due at filing",
        tone: "neutral",
      },
      defer: {
        label: "Defer to Filing",
        short: "Defer",
        rationale: "Hold the cash until April; adds an 8% annualized model charge when withholding is under 90%.",
        impact: "+8% annualized model charge",
        tone: "risk",
      },
    },
  },
  "gain-harvest": {
    question: "A refund is ahead. Harvest gains at 15%?",
    context: "Realizing long-term gains now resets basis at today's 15% rate.",
    crumb: "Gains",
    choices: {
      hold: {
        label: "Hold Positions",
        short: "Hold",
        rationale: "Leave unrealized gains alone; the refund stays intact.",
        impact: "$0 change",
        tone: "good",
      },
      "harvest-gain": {
        label: "Realize $12,000 Long-Term Gain",
        short: "Realize gain",
        rationale: "Step up basis on appreciated shares while the 15% rate applies.",
        impact: "+$1,800 tax now",
        tone: "warn",
      },
    },
  },
  scope: {
    question: "What scope goes to review?",
    context: "The full $42,000 hold is reserved; trimming releases the difference back to the Q4 budget.",
    crumb: "Scope",
    choices: {
      full: {
        label: "Full $42,000 Enterprise Suite",
        short: "Full suite",
        action: "Full Suite",
        rationale: "Infrastructure and security tooling for all fourteen teams.",
        impact: "Hold $42,000 · VP gate",
        tone: "warn",
      },
      pilot: {
        label: "Trim to $8,500 Pilot",
        short: "Pilot",
        action: "Trim to Pilot",
        rationale: "Two teams for one quarter; shrinks any larger hold down to $8,500.",
        impact: "Sets hold to $8,500",
        tone: "good",
      },
      cancel: {
        label: "Cancel Request",
        short: "Cancel",
        action: "Withdraw",
        rationale: "Withdraw before review and let finally release the budget hold.",
        impact: "Releases full hold",
        tone: "neutral",
      },
    },
  },
  "manager-review": {
    question: "Manager review",
    context: "A revision sends the request back to scope once.",
    crumb: "Manager",
    choices: {
      approve: {
        label: "Approve",
        short: "Approve",
        rationale: "Scope and vendor match the quarter's plan.",
        impact: "Advances to policy gates",
        tone: "good",
      },
      revise: {
        label: "Request Scope Revision",
        short: "Revise",
        rationale: "Send the request back to re-scope before any gate runs.",
        impact: "Loops to scope · once",
        tone: "warn",
      },
      reject: {
        label: "Reject",
        short: "Reject",
        rationale: "Decline the spend; nothing is disbursed.",
        impact: "Hold released in finally",
        tone: "risk",
      },
    },
  },
  "security-review": {
    question: "Security architecture review",
    context: "Required for vendor software above $5,000 before any money moves.",
    crumb: "Security",
    choices: {
      pass: {
        label: "Pass Security",
        short: "Pass",
        rationale: "Vendor SOC 2 Type II, SSO and audit-log export verified.",
        impact: "Security gate cleared",
        tone: "good",
      },
      remediate: {
        label: "Require Remediations",
        short: "Remediate",
        rationale: "Add SSO hardening and log retention before go-live.",
        impact: "+$2,400 · may cross $10,000",
        tone: "warn",
      },
    },
  },
  "vp-signoff": {
    question: "VP Finance sign-off",
    context: "Any final amount at or above $10,000 needs a VP signature before disbursement.",
    crumb: "VP Finance",
    choices: {
      sign: {
        label: "VP Sign-Off",
        short: "Sign-off",
        rationale: "Within the quarter's infrastructure envelope.",
        impact: "Disbursement authorized",
        tone: "good",
      },
      reject: {
        label: "VP Reject",
        short: "VP reject",
        rationale: "Defer the spend to next quarter's plan.",
        impact: "Hold released in finally",
        tone: "risk",
      },
    },
  },
  strategy: {
    question: "First charge declined. Which recovery strategy?",
    context: "The $2,000 monthly invoice bounced; pick a recovery path to resume while the account stays open.",
    crumb: "Strategy",
    choices: {
      grace: {
        label: "14-Day Grace + Smart Retry",
        short: "Grace",
        action: "Use Grace",
        rationale: "Adds a 14-day grace window and smart retry on a first soft decline before outreach.",
        impact: "14-day grace · smart retry",
        tone: "good",
      },
      "downgrade-offer": {
        label: "25% Downgrade Retention Plan",
        short: "Downgrade",
        action: "Offer 25% Off",
        rationale: "Offer the $18,000 annual plan before the next charge.",
        impact: "−$6,000 ARR · $18,000 plan",
        tone: "warn",
      },
      "retry-only": {
        label: "Immediate Retry Only",
        short: "Retry only",
        action: "Retry Only",
        rationale: "Two automatic retries with no customer outreach.",
        impact: "No human touch · churn risk",
        tone: "risk",
      },
    },
  },
  gateway: {
    question: "Payment gateway outcome",
    context: "The processor answers each retry, up to two attempts.",
    crumb: "Gateway",
    choices: {
      succeeds: {
        label: "Card Succeeds",
        short: "Succeeds",
        rationale: "The retry clears and the invoice is paid.",
        impact: "Charge captured",
        tone: "good",
      },
      "soft-decline": {
        label: "Soft Decline — Insufficient Funds",
        short: "Soft decline",
        rationale: "A temporary decline; a later retry may clear.",
        impact: "Retry eligible",
        tone: "warn",
      },
      "hard-decline": {
        label: "Hard Decline — Expired Card",
        short: "Hard decline",
        rationale:
          "Card reported expired or blocked; grace and downgrade plans start outreach, while retry-only tries the gateway once more.",
        impact: "Outreach, or retry 2",
        tone: "risk",
      },
    },
  },
  outreach: {
    question: "Customer outreach",
    context: "Account management contacts the billing owner after the decline.",
    crumb: "Outreach",
    choices: {
      "updates-card": {
        label: "Customer Updates Card",
        short: "Card updated",
        rationale: "A new card is on file and charged at once.",
        impact: "Charge captured",
        tone: "good",
      },
      "accepts-downgrade": {
        label: "Accepts Annual Downgrade ($18,000 ARR)",
        short: "Downgraded",
        rationale: "The customer stays on the smaller annual plan.",
        impact: "Retains 75% of ARR",
        tone: "warn",
      },
      "no-response": {
        label: "No Response",
        short: "No response",
        rationale: "Nobody answers; the loop retries once more or ends in churn.",
        impact: "Retry or churn",
        tone: "risk",
      },
    },
  },
}

const fallbackAsk = (askId: string): AskInfo => ({ question: askId, context: "", crumb: askId, choices: {} })

export const askInfo = (askId: string): AskInfo => Asks[askId] ?? fallbackAsk(askId)

export const choiceInfo = (askId: string, choice: string): ChoiceInfo =>
  askInfo(askId).choices[choice] ?? { label: choice, short: choice, rationale: "", impact: "", tone: "neutral" }

/**
 * The words for one live pause, sharpened by its frame's locals where the static copy would say something untrue: the
 * scope question names the hold actually reserved (an $8,500 pilot after a revision, not the original $42,000), and the
 * gateway's final retry promises no third attempt.
 */
export const askAt = (frame: Pick<AskFrame, "askId" | "locals">): AskInfo => {
  const info = askInfo(frame.askId)
  const { locals } = frame
  if (frame.askId === "estimated-offset") {
    const lossCap = typeof locals["lossCap"] === "number" ? locals["lossCap"] : 3000
    const underpaid = locals["underpaid"] !== false
    const isMfs = lossCap === 1500
    const harvest = info.choices["harvest-loss"]
    const pay = info.choices["pay-estimate"]
    const defer = info.choices["defer"]
    return {
      ...info,
      context: underpaid
        ? "Withholding is below 90% of projected tax; deferring adds an 8% annualized half-year model charge."
        : "Withholding already covers at least 90% of projected tax; choose whether to harvest a loss, pay in Q4, or wait until April.",
      choices: {
        ...info.choices,
        ...(harvest === undefined
          ? {}
          : {
              "harvest-loss": {
                ...harvest,
                label: isMfs ? "Harvest $1,500 Loss + Q4 Estimate" : "Harvest $3,000 Loss + Q4 Estimate",
                rationale: isMfs
                  ? "Realize the $1,500 separate-filing capital loss limit, then pay the remaining balance in Q4."
                  : "Realize a $3,000 capital loss against ordinary income, then pay the remaining balance in Q4.",
                impact: isMfs ? "−$1,500 MFS cap · pays Q4" : "−$3,000 income · pays Q4",
              },
            }),
        ...(pay === undefined
          ? {}
          : {
              "pay-estimate": {
                ...pay,
                rationale: underpaid
                  ? "Pay the remaining projected balance with the January Q4 estimate to skip the modeled deferral charge."
                  : "Pay the remaining projected balance with the January Q4 estimate.",
                impact: "$0 due at filing",
              },
            }),
        ...(defer === undefined
          ? {}
          : {
              defer: {
                ...defer,
                rationale: underpaid
                  ? "Hold the cash until April and accept the modeled 8% annualized half-year charge."
                  : "Hold the cash until April; 90% current-year withholding satisfies the underpayment test.",
                impact: underpaid ? "+8% annualized model charge" : "90% withheld · $0 charge",
                tone: underpaid ? "risk" : "neutral",
              },
            }),
      },
    }
  }
  if (frame.askId === "scope" && typeof locals["hold"] === "number") {
    return {
      ...info,
      context: `Current budget hold is ${formatFigure("money", locals["hold"])}; pick a scope to resume and update the hold.`,
    }
  }
  if (frame.askId === "gateway" && locals["attempt"] === 2) {
    const soft = info.choices["soft-decline"]
    const hard = info.choices["hard-decline"]
    return {
      ...info,
      context: "The processor answers the final retry (2 of 2); no third attempt follows.",
      choices: {
        ...info.choices,
        ...(soft === undefined
          ? {}
          : {
              "soft-decline": {
                ...soft,
                rationale:
                  "A temporary decline on the final retry; grace and downgrade plans start outreach, while retry-only ends in churn.",
                impact: "Outreach, or churns",
              },
            }),
        ...(hard === undefined
          ? {}
          : {
              "hard-decline": {
                ...hard,
                rationale:
                  "Final retry failed as expired or blocked; grace and downgrade plans start outreach, while retry-only ends in churn.",
                impact: "Outreach, or churns",
              },
            }),
      },
    }
  }
  return info
}

/** One option of a live pause, in the words `askAt` gives it. */
export const choiceAt = (frame: Pick<AskFrame, "askId" | "locals">, choice: string): ChoiceInfo =>
  askAt(frame).choices[choice] ?? choiceInfo(frame.askId, choice)

export interface InvariantInfo {
  readonly label: string
  readonly statement: string
}

export const Invariants: Readonly<Record<string, InvariantInfo>> = {
  "non-negative-tax": { label: "Tax owed is never negative", statement: "taxOwed ≥ 0" },
  "rate-ceiling": { label: "Effective rate stays under the top bracket", statement: "effectiveRate ≤ 37%" },
  "intake-once": { label: "Intake ran once on every path", statement: "intakeRuns === 1" },
  "vp-signoff": {
    label: "Zero unauthorized large disbursements",
    statement: "disbursed ∧ amount ≥ $10,000 ⇒ vpSignedOff",
  },
  "security-gate": { label: "Security gate integrity", statement: "disbursed ∧ amount > $5,000 ⇒ securityCleared" },
  "no-leaked-holds": { label: "Zero leaked budget holds", statement: "¬disbursed ⇒ holdReleased in finally" },
  "no-premature-churn": {
    label: "Zero premature churn",
    statement: "After a first soft decline under grace, churn requires a second failed attempt",
  },
  "closed-disposition": {
    label: "Closed revenue disposition",
    statement: "recovered + retained + contracted + churned = ARR",
  },
}

export const invariantInfo = (id: string): InvariantInfo => Invariants[id] ?? { label: id, statement: id }

// ---------------------------------------------------------------------------------------------------------------
// Figures
// ---------------------------------------------------------------------------------------------------------------

const grouped = (value: number): string => Math.round(Math.abs(value)).toLocaleString("en-US")

/** `$12,345`, or `−$12,345` for a negative amount. */
export const money = (value: number): string => `${Math.round(value) < 0 ? "−" : ""}$${grouped(value)}`

/** A signed amount for a ledger row: `+$1,200` or `−$1,200`. */
export const signedMoney = (value: number): string =>
  Math.round(value) === 0 ? "$0" : `${value > 0 ? "+" : "−"}$${grouped(value)}`

export const percent = (fraction: number): string => `${(fraction * 100).toFixed(1)}%`

export const formatFigure = (format: FigureFormat, value: number): string =>
  format === "money" ? money(value) : format === "percent" ? percent(value) : String(Math.round(value))

export const primaryOf = (workflowId: WorkflowId, metrics: Metrics): string =>
  formatFigure(Workflows[workflowId].primaryFormat, metrics.primary)

export const secondaryOf = (workflowId: WorkflowId, metrics: Metrics): string =>
  formatFigure(Workflows[workflowId].secondaryFormat, metrics.secondary)

export type DeltaTone = "better" | "worse" | "even"

export interface Delta {
  readonly text: string
  readonly tone: DeltaTone
}

/** How much `b` differs from `a`, signed and toned by which way the figure improves. */
export const deltaOf = (format: FigureFormat, better: "lower" | "higher", a: number, b: number): Delta => {
  const rounded = format === "percent" ? (Math.round(b * 1000) - Math.round(a * 1000)) / 1000 : Math.round(b - a)
  if (rounded === 0) return { text: format === "percent" ? "±0.0 pts" : "±0", tone: "even" }
  const sign = rounded > 0 ? "+" : "−"
  const size =
    format === "money"
      ? `$${grouped(rounded)}`
      : format === "percent"
        ? `${Math.abs(rounded * 100).toFixed(1)} pts`
        : String(Math.abs(rounded))
  const improves = better === "lower" ? rounded < 0 : rounded > 0
  return { text: `${sign}${size}`, tone: improves ? "better" : "worse" }
}

export const plural = (count: number, noun: string): string => `${count} ${noun}${count === 1 ? "" : "s"}`

/** A byte count as the seal badge shows it: `44.6 KB`. */
export const kilobytes = (bytes: number): string => `${(bytes / 1000).toFixed(1)} KB`

// ---------------------------------------------------------------------------------------------------------------
// Audit paths
// ---------------------------------------------------------------------------------------------------------------

export type PathCategory = "optimal" | "risk" | "neutral"

/** Where a reachable path sits for the paths ledger's filter: the favourable ends, the risky ends, or between. */
export const categoryOf = (workflowId: WorkflowId, path: AuditPath, report: AuditReport): PathCategory => {
  if (path.violations.length > 0) return "risk"
  if (workflowId === "tax-return") {
    const best = report.paths[report.minIndex]?.metrics.primary ?? 0
    if (path.metrics.primary === best) return "optimal"
    return path.outcome === "balance-due" ? "risk" : "neutral"
  }
  if (workflowId === "spend-approval") return path.outcome === "disbursed" ? "optimal" : "risk"
  return path.outcome === "recovered" ? "optimal" : path.outcome === "churned" ? "risk" : "neutral"
}

/** The workflow's best and worst reachable paths, for the split-folio comparison. */
export const extremesOf = (
  workflowId: WorkflowId,
  report: AuditReport
): { readonly best: AuditPath; readonly worst: AuditPath } | undefined => {
  const first = report.paths[0]
  if (first === undefined) return undefined
  const score = (path: AuditPath): number => {
    if (workflowId === "spend-approval") {
      // Approved at the least cost and fewest escalations beats everything; a late rejection is the worst.
      return path.outcome === "disbursed"
        ? 1_000_000 - path.metrics.primary - 1000 * path.metrics.secondary
        : -1000 * path.metrics.secondary - path.choices.length
    }
    return Workflows[workflowId].better === "lower" ? -path.metrics.primary : path.metrics.primary
  }
  let best = first
  let worst = first
  for (const path of report.paths) {
    if (score(path) > score(best)) best = path
    if (score(path) < score(worst)) worst = path
  }
  return { best, worst }
}
