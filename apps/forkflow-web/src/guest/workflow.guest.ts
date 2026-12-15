/**
 * @effect-diagnostics asyncFunction:off
 * The portable guest runs in the ForkScript VM and waits for the host exchange without loading a host runtime.
 * ForkFlow's guest programs: the code that runs inside the ForkScript VM.
 *
 * The host never imports these functions. `scripts/build-guest.ts` strips this file's types (keeping every line where
 * it is) and checks in each entry function's JavaScript as a string literal in `workflow.guest.bundle.ts`, which is
 * what the VMs run. That puts three rules on this file:
 *
 * - Each entry function (`workflowUnit`, `driveSession`) is self-contained: helpers are declared inside it, and it
 *   references only its own parameters and the VM's globals (`Fx`, `Continuation`, `JSON`, `Math`, and the host
 *   functions `exchange` and `cancelled`).
 * - Only types are imported or exported: none exist inside the VM.
 * - Cross-branch state lives in `Fx.shared` cells. Everything else is allocated inside `Fx.use(...)`, where
 *   ForkScript's copy-on-write worlds isolate it per branch.
 *
 * The workflows are two compilation units. `workflowUnit` holds only the three straight-line workflows and the tiny
 * `flow` runtime they call; it runs the chosen workflow's intake, pauses at its first `flow.ask(...)`, and seals that root
 * continuation into a portable snapshot. `driveSession` wakes the snapshot in the interactive run and serves the host's
 * commands, so its search and protocol code never ends up inside a portable seal.
 */
import type { Continuation, ContinuationGlobal, FxGlobal, SharedCell } from "@forkscript-website/forkscript-runtime"
import type {
  AskFrame,
  AuditPath,
  FlowSummary,
  GuestAudit,
  InvariantResult,
  LedgerRow,
  PathStep,
  RowKind,
  Scalar,
  WorkflowId
} from "../domain/flow.ts"

declare const Fx: FxGlobal
declare const Continuation: ContinuationGlobal
/** Host function: hands the host a reply and waits for its next command. */
declare const exchange: (reply: unknown) => Promise<GuestCommand>
/** Host function: whether the host gave up on the command in progress. */
declare const cancelled: () => boolean

/** The bytes methods ForkScript's `Uint8Array` has (ES2026), which the host's TypeScript lib may not declare. */
interface GuestBytes {
  toBase64(options: { readonly alphabet: "base64url"; readonly omitPadding: boolean }): string
}
interface GuestBytesConstructor {
  fromBase64(text: string, options: { readonly alphabet: "base64url" }): Uint8Array
}
declare const Uint8Array: GuestBytesConstructor

/** A no-decision request that proves a woken continuation belongs to the workflow the host named. */
interface Inspect {
  readonly inspect: string
}
/** A workflow paused at `flow.ask(...)`: its frame and the continuation that takes the answer. */
interface Paused {
  readonly frame: AskFrame
  readonly k: Continuation<string, Node>
  readonly summary?: undefined
}
/** A finished workflow. */
interface Finished {
  readonly summary: FlowSummary
  readonly k?: undefined
  readonly frame?: undefined
}
type Node = Paused | Finished

/** What a straight-line workflow can do: run its intake once, keep a ledger, and ask a human. */
interface Workflow {
  /** The pre-fork setup. It runs once per sealed workflow; every branch forked after it shares the result. */
  intake<T>(compute: () => T): T
  /** Appends a line to the audit ledger. */
  post(entry: string, amount: number, kind: RowKind): void
  /** Sets the running figures the page shows beside the ledger. */
  track(primary: number, secondary: number, status: string): void
  /** Pauses for a human decision among `options`, reporting the live locals of the frame. */
  ask<C extends string>(askId: string, options: ReadonlyArray<C>, locals: Record<string, Scalar>): C
  /** Records how the workflow ended. */
  settle(outcome: string, headline: string): void
  /** Records the facts the policy invariants check, after every `finally` has run. */
  close(facts: Record<string, Scalar>): void
}

/** The commands the host sends the driver. */
export type GuestCommand =
  | { readonly op: "step"; readonly id: number; readonly child: number; readonly choice: string }
  | { readonly op: "seal"; readonly id: number }
  | { readonly op: "audit"; readonly id: number }
  | { readonly op: "close" }

/**
 * The workflow unit. Runs `workflowId`'s intake, pauses at its first `flow.ask(...)`, and returns that root
 * continuation as a portable base64url snapshot.
 */
function workflowUnit(workflowId: WorkflowId): string {
  const Flow = Fx.define<{ ask(frame: AskFrame): string }>("Flow")

  // Shared across every branch of every fork: if any resume replayed the intake, this count would climb past 1.
  const intakeCell: SharedCell<{ runs: number }> = Fx.shared({ runs: 0 })

  function makeWorkflow(): Workflow & { finish(): FlowSummary } {
    const ledger: Array<LedgerRow> = []
    const metrics: { primary: number; secondary: number; status: string } = { primary: 0, secondary: 0, status: "" }
    const noFacts: Record<string, Scalar> = {}
    const ending = { outcome: "open", headline: "", facts: noFacts }
    let step = 0
    return {
      intake(compute) {
        intakeCell.value.runs++
        return compute()
      },
      post(entry, amount, kind) {
        ledger.push({ entry, amount: Math.round(amount), kind })
      },
      track(primary, secondary, status) {
        metrics.primary = primary
        metrics.secondary = secondary
        metrics.status = status
      },
      ask(askId, options, locals) {
        step++
        while (true) {
          const answer: unknown = Flow.ask({
            askId,
            step,
            options: options.slice(),
            locals,
            ledger: ledger.slice(),
            metrics: { primary: metrics.primary, secondary: metrics.secondary, status: metrics.status },
            intakeRuns: intakeCell.value.runs
          })
          if (typeof answer === "object" && answer !== null && "inspect" in answer) {
            if (answer.inspect !== workflowId) throw Error("Sealed for a different workflow")
            continue
          }
          const picked = options.find((option) => option === answer)
          if (picked === undefined) throw Error(`"${answer}" isn't an option of ${askId}`)
          return picked
        }
      },
      settle(outcome, headline) {
        ending.outcome = outcome
        ending.headline = headline
      },
      close(facts) {
        ending.facts = facts
      },
      finish() {
        return {
          outcome: ending.outcome,
          headline: ending.headline,
          steps: step,
          ledger: ledger.slice(),
          metrics: { primary: metrics.primary, secondary: metrics.secondary, status: metrics.status },
          facts: ending.facts,
          intakeRuns: intakeCell.value.runs
        }
      }
    }
  }

  /** Whole dollars with thousands separators, sign dropped: the ledger's amounts carry the sign. */
  function money(value: number): string {
    const digits = String(Math.round(Math.abs(value)))
    let grouped = ""
    for (let index = 0; index < digits.length; index++) {
      if (index > 0 && (digits.length - index) % 3 === 0) grouped += ","
      grouped += digits[index]
    }
    return `$${grouped}`
  }

  /** Illustrative 2024 federal tax schedule and sample household parameters shared by `householdTax` and `taxReturn`. */
  const Tax2024 = {
    rates: [0.1, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37],
    topRate: 0.37,
    jointThresholds: [23200, 94300, 201050, 383900, 487450, 731200],
    separateThresholds: [11600, 47150, 100525, 191950, 243725, 365600],
    standardDeduction: { joint: 29200, separate: 14600 },
    saltCap: { joint: 10000, separate: 5000 },
    separateSaltShare: { spouseA: 0.6, spouseB: 0.4 },
    seTaxableFraction: 0.9235,
    seTaxRate: 0.153,
    childTaxCreditPerChild: 2000,
    dependentCareCreditJoint: 1200,
    max401kDeferral: 23000,
    maxFamilyHsaDeferral: 8300,
    employerMatchRate: 0.06,
    capitalLossCap: { joint: 3000, separate: 1500 },
    longTermGainRate: 0.15,
    harvestedLongTermGain: 12000,
    safeHarborWithholdingRate: 0.9,
    safeHarborBalanceFloor: 1000,
    underpaymentAnnualRate: 0.08,
    underpaymentHalfYearFactor: 0.5,
    sampleHousehold: {
      w2: 172000,
      contract: 46000,
      kids: 2,
      withheld: 27400,
      mortgage: 14200,
      salt: 19800,
      charity: 6400,
    },
  } as const

  /** Federal tax on ordinary income over 2024 brackets: `thresholds[i]` is where rate `i + 1` starts. */
  function bracketTax(taxable: number, thresholds: ReadonlyArray<number>): { tax: number; marginal: number } {
    let tax = 0
    let marginal: number = Tax2024.rates[0]
    for (let index = 0; index < Tax2024.rates.length; index++) {
      const rate = Tax2024.rates[index] ?? Tax2024.topRate
      const floor = index === 0 ? 0 : (thresholds[index - 1] ?? 0)
      const ceiling = index < thresholds.length ? (thresholds[index] ?? taxable) : taxable
      if (taxable > floor) {
        tax += (Math.min(taxable, ceiling) - floor) * rate
        marginal = rate
      }
    }
    return { tax, marginal }
  }

  interface TaxInput {
    readonly status: "joint" | "separate"
    readonly strategy: "standard" | "itemized"
    readonly deferral: number
    readonly capitalLoss: number
    readonly gain: number
    readonly penalty: number
    readonly books: {
      readonly w2: number
      readonly contract: number
      readonly mortgage: number
      readonly salt: number
      readonly charity: number
      readonly kids: number
      readonly seTax: number
    }
  }

  /** The household's whole federal liability for one set of choices: income tax, SE tax, credits and penalty. */
  function householdTax(input: TaxInput): { total: number; marginal: number; agi: number } {
    const { books } = input
    const halfSe = Math.round(books.seTax / 2)
    const credits =
      Tax2024.childTaxCreditPerChild * books.kids + (input.status === "joint" ? Tax2024.dependentCareCreditJoint : 0)

    if (input.status === "joint") {
      const agi = books.w2 + books.contract - halfSe - input.deferral - input.capitalLoss + input.gain
      const deduction =
        input.strategy === "standard"
          ? Tax2024.standardDeduction.joint
          : books.mortgage + Math.min(books.salt, Tax2024.saltCap.joint) + books.charity
      const taxable = Math.max(0, agi - deduction)
      const ordinary = bracketTax(Math.max(0, taxable - input.gain), Tax2024.jointThresholds)
      const income = ordinary.tax + Math.min(input.gain, taxable) * Tax2024.longTermGainRate
      return {
        total: Math.round(Math.max(0, income - credits) + books.seTax + input.penalty),
        marginal: ordinary.marginal,
        agi,
      }
    }

    // Separately: Spouse A files the W-2, the brokerage and the children; Spouse B files the 1099. If one itemizes,
    // both must, and each return's SALT cap is $5,000.
    const agiA = books.w2 - input.deferral - input.capitalLoss + input.gain
    const agiB = books.contract - halfSe
    const deductionA =
      input.strategy === "standard"
        ? Tax2024.standardDeduction.separate
        : books.mortgage + Math.min(books.salt * Tax2024.separateSaltShare.spouseA, Tax2024.saltCap.separate) + books.charity
    const deductionB =
      input.strategy === "standard"
        ? Tax2024.standardDeduction.separate
        : Math.min(books.salt * Tax2024.separateSaltShare.spouseB, Tax2024.saltCap.separate)
    const taxableA = Math.max(0, agiA - deductionA)
    const spouseA = bracketTax(Math.max(0, taxableA - input.gain), Tax2024.separateThresholds)
    const spouseB = bracketTax(Math.max(0, agiB - deductionB), Tax2024.separateThresholds)
    const income = spouseA.tax + Math.min(input.gain, taxableA) * Tax2024.longTermGainRate + spouseB.tax
    return {
      total: Math.round(Math.max(0, income - credits) + books.seTax + input.penalty),
      marginal: Math.max(spouseA.marginal, spouseB.marginal),
      agi: agiA + agiB,
    }
  }

  function taxReturn(flow: Workflow): void {
    const books = flow.intake(() => {
      const home = Tax2024.sampleHousehold
      const base = home.contract *
        Tax2024.seTaxableFraction
      const seTax = Math.round(base * Tax2024.seTaxRate)
      return { ...home, seTax }
    })
    const { w2, contract, seTax, withheld } = books
    const gross = w2 + contract

    flow.post("Intake · W-2 wages, Spouse A",
      w2, "income")
    flow.post("Intake · 1099 income, Spouse B",
      contract, "income")
    flow.post("Self-employment tax · 15.3% × 92.35%",
      -seTax, "tax")
    flow.post("Federal withholding on file",
      withheld, "payment")
    flow.post("Child tax credit · 2 children",
      Tax2024.childTaxCreditPerChild * books.kids,
      "credit")

    let status: "joint" | "separate" = "joint"
    let strategy: "standard" | "itemized" = "standard"
    let deferral = 0
    let capitalLoss = 0
    let gain = 0
    let penalty = 0
    let estimatePaid = 0
    const recompute = () => householdTax({
      status, strategy, deferral, capitalLoss,
      gain, penalty, books,
    })
    let owed = recompute()
    const track = (label: string) =>
      flow.track(owed.total, owed.total / gross, label)
    track("Intake posted")

    try {
      status = flow.ask("filing-status",
        ["joint", "separate"],
        { gross, seTax, withheld },
      )
      if (status === "joint") {
        flow.post("Dependent care credit · joint only",
          Tax2024.dependentCareCreditJoint, "credit")
      }

      // Apply brackets before choosing a deduction.
      owed = recompute()
      track("Filing status set")

      strategy = flow.ask("deduction",
        ["standard", "itemized"],
        { status, gross, agi: owed.agi },
      )
      const salt = Math.min(
        books.salt, Tax2024.saltCap.joint,
      )
      const deduction = strategy === "standard"
        ? Tax2024.standardDeduction.joint
        : books.mortgage + salt + books.charity
      flow.post(`Deduction · ${strategy}`,
        -deduction, "deduction")
      owed = recompute()
      track("Deduction chosen")

      const shelter = flow.ask("shelter",
        ["max", "match", "none"],
        { status, strategy,
          agi: owed.agi, tax: owed.total },
      )
      if (shelter === "max") {
        deferral = Tax2024.max401kDeferral +
          Tax2024.maxFamilyHsaDeferral
      }
      if (shelter === "match") {
        deferral = Math.round(
          w2 * Tax2024.employerMatchRate,
        )
      }
      if (deferral > 0) {
        flow.post(`Pre-tax deferral · ${shelter}`,
          -deferral, "deduction")
      }

      owed = recompute()
      const balance = owed.total - withheld
      if (balance > 0) {
        track(`Balance due ${money(balance)}`)
        const lossCap = Tax2024.capitalLossCap[status]
        const threshold =
          owed.total * Tax2024.safeHarborWithholdingRate
        const underpaid = withheld < threshold &&
          balance >= Tax2024.safeHarborBalanceFloor
        const offset = flow.ask("estimated-offset",
          ["harvest-loss", "pay-estimate", "defer"],
          { balance, marginal: owed.marginal,
            deferral, lossCap, underpaid },
        )
        if (offset === "harvest-loss") {
          capitalLoss = lossCap
          flow.post("Harvested capital loss",
            -capitalLoss, "deduction")
        }
        if (offset === "defer" && underpaid) {
          penalty = Math.round(
            balance * Tax2024.underpaymentAnnualRate *
              Tax2024.underpaymentHalfYearFactor,
          )
        }
        if (penalty > 0) {
          flow.post(
            "Underpayment charge · 8% for half a year",
            -penalty, "tax",
          )
        }
        owed = recompute()
        if (offset !== "defer") {
          const shortfall = owed.total - withheld
          estimatePaid = Math.max(0, shortfall)
        }
        if (estimatePaid > 0) {
          flow.post("Q4 estimated payment",
            estimatePaid, "payment")
        }
      } else {
        track(balance < 0
          ? `Refund ${money(balance)}`
          : "Settled")
        const harvest = flow.ask("gain-harvest",
          ["hold", "harvest-gain"],
          { refund: -balance,
            marginal: owed.marginal, deferral },
        )
        if (harvest === "harvest-gain") {
          gain = Tax2024.harvestedLongTermGain
          flow.post("Long-term gain realized at 15%",
            gain, "income")
        }
        owed = recompute()
      }

      const due = owed.total - withheld - estimatePaid
      if (due > 0) {
        flow.settle("balance-due",
          `Balance due ${money(due)} at filing`)
      } else if (due < 0) {
        flow.settle("refund", `Refund of ${money(due)}`)
      } else {
        flow.settle("settled",
          "Paid in full by the Q4 estimate")
      }
    } finally {
      const due = owed.total - withheld - estimatePaid
      flow.post("Filing summary · net at filing",
        -due, "memo")
      const rate = Math.round(owed.marginal * 100)
      track(`Marginal ${rate}%`)
      flow.close({
        taxOwed: owed.total,
        effectiveRate: owed.total / gross,
        due, penalty,
      })
    }
  }

  function spendApproval(flow: Workflow): void {
    const request = flow.intake(() => ({
      budgetHold: 42000,
      pilotAmount: 8500,
      vpThreshold: 10000,
      securityFloor: 5000,
      remediation: 2400,
    }))
    let hold = request.budgetHold
    flow.post(
      "Budget hold · Q4 Infrastructure & Security",
      -hold, "hold",
    )
    flow.track(hold, 0, "Hold placed")

    let amount = 0
    let revisions = 0
    let escalations = 0
    let securityCleared = false
    let vpSignedOff = false
    let disbursed = false
    let holdReleased = false

    try {
      while (true) {
        const scope = flow.ask("scope",
          ["full", "pilot", "cancel"],
          { hold, revisions },
        )
        if (scope === "cancel") {
          return flow.settle("cancelled",
            "Request withdrawn")
        }

        amount = scope === "full"
          ? request.budgetHold
          : request.pilotAmount
        if (amount !== hold) {
          const kind =
            amount < hold ? "release" : "hold"
          flow.post(`Hold resized to ${scope}`,
            hold - amount, kind)
        }
        hold = amount
        flow.track(hold, escalations,
          `Manager review · ${money(amount)}`)

        // Only the first review permits a revision.
        const options = revisions === 0
          ? ["approve", "revise", "reject"]
          : ["approve", "reject"]
        const review = flow.ask("manager-review",
          options, { amount, hold, revisions },
        )
        if (review === "reject") {
          return flow.settle("rejected",
            "Manager rejected the request")
        }
        if (review === "approve") break
        revisions++
      }

      if (amount > request.securityFloor) {
        escalations++
        flow.track(hold, escalations,
          "Security architecture review")
        const security = flow.ask("security-review",
          ["pass", "remediate"],
          { amount, escalations, vendorSoftware: true },
        )
        if (security === "remediate") {
          amount += request.remediation
          hold += request.remediation
          flow.post("Remediation scope added to hold",
            -request.remediation, "hold")
        }
        securityCleared = true
      }

      if (amount >= request.vpThreshold) {
        escalations++
        flow.track(hold, escalations,
          "VP Finance sign-off")
        const signOff = flow.ask("vp-signoff",
          ["sign", "reject"],
          { amount, escalations, securityCleared },
        )
        if (signOff === "reject") {
          return flow.settle("rejected",
            "VP Finance declined")
        }
        vpSignedOff = true
      }

      disbursed = true
      flow.post("Disbursed to vendor",
        -amount, "disbursement")
      flow.post("Hold consumed by disbursement",
        hold, "release")
      hold = 0
      flow.settle("disbursed",
        `Disbursed ${money(amount)}`)
    } finally {
      if (!disbursed) {
        flow.post("Budget hold released in finally",
          hold, "release")
        hold = 0
        holdReleased = true
      }
      flow.track(
        disbursed ? amount : 0,
        escalations,
        disbursed ? "Disbursed" : "Hold released",
      )
      flow.close({
        disbursed, amount, vpSignedOff,
        securityCleared, holdReleased, hold,
        escalations,
      })
    }
  }

  function dunningRecovery(flow: Workflow): void {
    const account = flow.intake(() => ({
      arr: 24000,
      invoice: 2000,
      downgradeArr: 18000,
      monthsPerYear: 12,
    }))
    const { arr, invoice, monthsPerYear } = account
    flow.post("Annual enterprise plan · ARR on books",
      arr, "income")
    flow.post("Invoice declined · card on file",
      -invoice, "receivable")
    flow.track(arr, 0, "First charge declined")

    let planArr = arr
    let attempt = 1
    let declines = 0
    let firstDecline = "none"
    let disposition = "open"
    let strategy = "none"
    const captured = () =>
      planArr === arr ? "recovered" : "downgraded"

    try {
      strategy = flow.ask("strategy",
        ["grace", "downgrade-offer", "retry-only"],
        { arr: planArr, invoice },
      )
      const graceActive = strategy === "grace"
      if (strategy === "downgrade-offer") {
        planArr = account.downgradeArr
        flow.post("Retention plan · 25% off",
          planArr - arr, "contraction")
      }

      while (attempt <= 2) {
        flow.track(planArr, declines,
          `Retry ${attempt} of 2`)
        const gateway = flow.ask("gateway",
          ["succeeds", "soft-decline", "hard-decline"],
          { attempt, planArr, graceActive, declines },
        )
        if (gateway === "succeeds") {
          flow.post("Payment captured",
            planArr / monthsPerYear, "payment")
          disposition = captured()
          break
        }
        declines++
        const soft = gateway === "soft-decline"
        if (firstDecline === "none") {
          firstDecline = soft ? "soft" : "hard"
        }
        if (soft && graceActive && attempt === 1) {
          flow.post(
            "14-day grace · smart retry scheduled",
            0, "memo",
          )
          attempt++
          continue
        }
        if (strategy === "retry-only") {
          attempt++
          continue
        }

        const replies = strategy === "downgrade-offer"
          ? ["updates-card", "no-response"]
          : ["updates-card", "accepts-downgrade",
              "no-response"]
        flow.track(planArr, declines,
          "Customer outreach")
        const outreach = flow.ask("outreach",
          replies, { attempt, declines, planArr },
        )
        if (outreach === "updates-card") {
          flow.post("Card updated · charge captured",
            planArr / monthsPerYear, "payment")
          disposition = captured()
          break
        }
        if (outreach === "accepts-downgrade") {
          planArr = account.downgradeArr
          flow.post("Annual downgrade accepted",
            planArr - arr, "contraction")
          disposition = "downgraded"
          break
        }
        attempt++
      }

      if (disposition === "open") {
        disposition = "churned"
      }
      const title = disposition.charAt(0).toUpperCase()
        + disposition.slice(1)
      flow.settle(disposition,
        `${title} · ${money(planArr)} plan`)
    } finally {
      const kept = disposition === "downgraded"
      const recovered =
        disposition === "recovered" ? arr : 0
      const retained = kept ? planArr : 0
      const contracted = kept ? arr - planArr : 0
      const churned =
        disposition === "churned" ? arr : 0
      if (churned > 0) {
        flow.post("Revenue recognition · churned ARR",
          -planArr, "churn")
      }
      flow.track(recovered + retained, declines,
        `Disposition · ${disposition}`)
      flow.close({
        strategy, disposition, recovered, retained,
        contracted, churned, arr,
        declines, firstDecline,
      })
    }
  }

  function run(): Finished {
    const flow = makeWorkflow()
    if (workflowId === "tax-return") taxReturn(flow)
    else if (workflowId === "spend-approval") spendApproval(flow)
    else dunningRecovery(flow)
    return { summary: flow.finish() }
  }

  const suspend = Fx.handler(Flow, {
    return: (finished: Finished): Node => finished,
    ask: (frame: AskFrame, k: Continuation<string, Node>): Node => ({ frame, k })
  })
  const root: Node = Fx.use(suspend).run(() => run())
  if (root.k === undefined) throw Error(`${workflowId} finished without asking anything`)
  const bytes: unknown = root.k.toBytes()
  return (bytes as GuestBytes).toBase64({ alphabet: "base64url", omitPadding: true })
}

/**
 * The interactive driver: wakes the sealed continuation `token`, checks that it belongs to `workflowId`, then serves
 * the host's commands until it sends `close`. Every node keeps its own paused continuation, so a jump back is a
 * lookup, never a replay, and every fork is a resume of a continuation that is still there.
 */
async function driveSession(workflowId: string, token: string): Promise<null> {
  function describe(node: Node) {
    return node.k === undefined ? { _tag: "Finished", summary: node.summary } : { _tag: "Paused", frame: node.frame }
  }

  /** The policy invariants, checked against one finished path's facts. A violation names the invariant. */
  function violationsOf(summary: FlowSummary): Array<string> {
    const facts = summary.facts
    const broken: Array<string> = []
    if (summary.intakeRuns !== 1) broken.push("intake-once")
    if (workflowId === "tax-return") {
      if (Number(facts["taxOwed"]) < 0) broken.push("non-negative-tax")
      if (Number(facts["effectiveRate"]) > 0.37) broken.push("rate-ceiling")
    } else if (workflowId === "spend-approval") {
      const disbursed = facts["disbursed"] === true
      const amount = Number(facts["amount"])
      if (disbursed && amount >= 10000 && facts["vpSignedOff"] !== true) broken.push("vp-signoff")
      if (disbursed && amount > 5000 && facts["securityCleared"] !== true) broken.push("security-gate")
      if (!disbursed && (facts["holdReleased"] !== true || Number(facts["hold"]) !== 0)) broken.push("no-leaked-holds")
    } else {
      const churned = facts["disposition"] === "churned"
      if (churned && facts["strategy"] === "grace" && facts["firstDecline"] === "soft" && Number(facts["declines"]) < 2) {
        broken.push("no-premature-churn")
      }
      const accounted = Number(facts["recovered"]) + Number(facts["retained"]) + Number(facts["contracted"]) +
        Number(facts["churned"])
      if (accounted !== Number(facts["arr"]) || facts["disposition"] === "open") broken.push("closed-disposition")
    }
    return broken
  }

  const invariantIds: Record<string, Array<string>> = {
    "tax-return": ["non-negative-tax", "rate-ceiling", "intake-once"],
    "spend-approval": ["vp-signoff", "security-gate", "no-leaked-holds", "intake-once"],
    "dunning-recovery": ["no-premature-churn", "closed-disposition", "intake-once"]
  }

  /**
   * Every reachable decision path from `root`, by resuming copies of each paused continuation with every option it
   * offers, depth first. Each explored branch is aborted once its subtree is done (or a throw or the host's
   * cancellation cut it short), which runs its `finally` in its own copy-on-write world and frees it. Once the host
   * cancels, no further sibling is resumed.
   */
  function audit(root: Node): GuestAudit {
    const paths: Array<AuditPath> = []
    const stats = { reachablePaths: 0, decisionsExplored: 0, resumes: 0, aborted: 0, interrupted: false }
    function walk(node: Node, trail: Array<PathStep>) {
      if (stats.interrupted) return
      if (node.k === undefined) {
        paths.push({
          index: paths.length,
          choices: trail,
          outcome: node.summary.outcome,
          headline: node.summary.headline,
          metrics: node.summary.metrics,
          violations: violationsOf(node.summary)
        })
        return
      }
      stats.decisionsExplored++
      if (stats.decisionsExplored % 8 === 0 && cancelled()) {
        stats.interrupted = true
        return
      }
      for (const option of node.frame.options) {
        if (stats.interrupted) break
        const child = node.k.resume(option)
        stats.resumes++
        try {
          walk(child, trail.concat([{ askId: node.frame.askId, choice: option }]))
        } finally {
          if (child.k !== undefined) {
            child.k.abort("audited")
            stats.aborted++
          }
        }
      }
    }
    walk(root, [])
    stats.reachablePaths = paths.length
    const invariants: Array<InvariantResult> = (invariantIds[workflowId] ?? []).map((id) => ({
      id,
      checked: paths.length,
      violations: paths.filter((path) => path.violations.includes(id)).length
    }))
    let minIndex = 0
    let maxIndex = 0
    for (const path of paths) {
      const minPath = paths[minIndex]
      const maxPath = paths[maxIndex]
      if (minPath !== undefined && path.metrics.primary < minPath.metrics.primary) minIndex = path.index
      if (maxPath !== undefined && path.metrics.primary > maxPath.metrics.primary) maxIndex = path.index
    }
    const intakeRuns = root.k === undefined ? root.summary.intakeRuns : root.frame.intakeRuns
    return { paths, invariants, minIndex, maxIndex, intakeRuns, stats }
  }

  // The deserialized handle only proves the workflow: `root` is a resumed copy of it, so the handle itself is aborted
  // at once, whether the identity check passed or threw.
  const woken = Continuation.fromBytes<string | Inspect, Node>(Uint8Array.fromBase64(token, { alphabet: "base64url" }))
  let root: Node
  try {
    root = woken.resume({ inspect: workflowId })
  } finally {
    woken.abort("inspected")
  }
  const nodes = new Map<number, Node>([[0, root]])
  let reply: unknown = describe(root)
  while (true) {
    const command = await exchange(reply)
    if (command.op === "close") {
      for (const node of nodes.values()) if (node.k !== undefined) node.k.abort("closed")
      return null
    }
    const node = nodes.get(command.id)
    try {
      if (node === undefined) reply = { error: "Unknown timeline node" }
      else if (command.op === "audit") reply = audit(node)
      else if (node.k === undefined) reply = { error: "That workflow has finished" }
      else if (command.op === "step") {
        if (!node.frame.options.includes(command.choice)) reply = { error: `"${command.choice}" isn't an option here` }
        else {
          const child = node.k.resume(command.choice)
          nodes.set(command.child, child)
          reply = describe(child)
        }
      } else {
        const sealed: unknown = node.k.toBytes()
        reply = { token: (sealed as GuestBytes).toBase64({ alphabet: "base64url", omitPadding: true }) }
      }
    } catch (error) {
      reply = { error: String(error) }
    }
  }
}

/** The entry functions, by the names the programs in `workflow.guest.bundle.ts` call them. */
export interface GuestEntries {
  readonly workflowUnit: typeof workflowUnit
  readonly driveSession: typeof driveSession
}
