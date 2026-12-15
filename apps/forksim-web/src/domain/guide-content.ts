import { absurd } from "effect/Function"

import type { ExplainTopic } from "../app-message.ts"
import { domainMeta } from "./domains.ts"
import type { DomainId } from "./sim.ts"

export interface ExplainContext {
  readonly domain: DomainId
  readonly panel: "scenarios" | "autotune"
  readonly paramValue: number
}

interface Lesson {
  readonly title: string
  readonly label: string
  readonly summary: string
  readonly whatYouSee: string
  readonly forkScriptRole: string
  readonly tryThis: string
}

const experiments: Record<DomainId, string> = {
  pricing: "Select S18, then change the discount cap to 15%. Compare the invoice and the margin before and after.",
  "order-risk": "Select a failed order and try a wider stop. Compare the drawdown against the 8% limit.",
  "rate-limiter":
    "Find a spike where real users were blocked. Try Fixed to see how the challenge result changes that decision.",
  "cloud-sla":
    "Select a failed outage. Compare the payout and fairness checks after switching to proportional credits with Fixed.",
}

export const explainCopyFor = (topic: ExplainTopic, context: ExplainContext): Lesson => {
  const meta = domainMeta[context.domain]
  const value = `${context.paramValue}${meta.paramUnit}`
  const rules = meta.invariants.join(" and ")
  const tryThis = experiments[context.domain]

  switch (topic) {
    case "gate": {
      return {
        label: "Gate & parity",
        title: "Merge Gate & Parity",
        summary: "The gate opens when every case passes its checks.",
        whatYouSee: `For ${meta.caseNoun}, the policy must satisfy ${rules}. A blocked gate counts the cases that missed at least one check. A sandbox stop means the run ended without a verdict.`,
        forkScriptRole:
          "Rust VM runs in its own server process. TS VM can run in an isolated browser worker. Parity compares the same policy and inputs on both engines, including each case’s numbers and trace.",
        tryThis:
          "Choose Verify Parity when both engines are available. A match means they agree, even when both flag the same violations.",
      }
    }

    case "policy": {
      return {
        label: "Policy",
        title: "Policy Isolation",
        summary: `Edit ${meta.file} and run the draft across the same inputs.`,
        whatYouSee: `The editor shows the TypeScript behind ${meta.title.toLowerCase()}. Buggy and Fixed load complete examples. Run 50 Cases evaluates your current draft.`,
        forkScriptRole:
          "Setup prepares the cases and policy before branching. Each fork has a private copy of the policy state. Changing an input in one case cannot change another case’s grade.",
        tryThis:
          "Choose Test Infinite Loop. The sandbox stops the run at 450 ms. Restore the template to run the original cases again.",
      }
    }

    case "matrix": {
      return {
        label: "50 forks",
        title: "50-Fork Fanout",
        summary: "Follow each branch from setup to its individual result.",
        whatYouSee: `Each cell represents a case from ${meta.caseNoun}. Green passes, amber passes near a limit, and red breaks a rule. The value shows ${meta.cellNoun} or the first failed check.`,
        forkScriptRole:
          "At Sim.choose the handler resumes the prepared simulation for each case. All 50 branches start from the same setup. Shared counters record the work across branches.",
        tryThis,
      }
    }

    case "params": {
      return {
        label: "Auto-Tune",
        title: `Auto-Tune · ${meta.paramLabel}`,
        summary: `Sweep seven settings and maximize ${meta.metricLabel.toLowerCase()} while keeping every case safe.`,
        whatYouSee: `The active ${meta.paramLabel.toLowerCase()} is ${value}. Auto-Tune compares all seven settings. Optimal marks the best score among settings that pass every case. Sometimes the rule itself needs a change.`,
        forkScriptRole:
          "The sweep branches into seven settings. Each setting forks into 50 cases. The handler stops a branch when a check fails and keeps the other branches running.",
        tryThis:
          context.panel === "autotune"
            ? "Select any row to test that value. The tradeoff compares the best safe value with your selection or the default."
            : "Run Auto-Tune, then select a candidate. Return to 50 Forks to see the results beside each setting.",
      }
    }

    case "probe": {
      return {
        label: "Inspector",
        title: "Case Inspector",
        summary: "Trace a verdict from the case inputs through the rule checks.",
        whatYouSee: `The selected cell opens its inputs, outputs and rule checks. The bars show how far the result falls on either side of a limit. The trace records the policy call with ${meta.paramLabel.toLowerCase()} set to ${value}.`,
        forkScriptRole:
          "The trace starts at the shared setup. Each step that follows belongs to the selected branch, including any thrown error. Changing the parameter keeps this case in view.",
        tryThis,
      }
    }

    default: {
      return absurd(topic)
    }
  }
}
