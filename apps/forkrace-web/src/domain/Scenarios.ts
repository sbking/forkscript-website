/**
 * The four incident tapes: which pull request each one reviews, what the reviewer was told, and the two concurrent
 * calls the race engine makes. The PR files themselves live in `src/guest/scenarios/`.
 */
import { Schema } from "effect"

export const ScenarioId = Schema.Literals(["checkout", "search", "cart", "auth"])
export type ScenarioId = typeof ScenarioId.Type

export const scenarioIds: ReadonlyArray<ScenarioId> = ["checkout", "search", "cart", "auth"]

/** The PR as submitted, or with its fix applied. */
export const Variant = Schema.Literals(["buggy", "fixed"])
export type Variant = typeof Variant.Type

export interface ScenarioMeta {
  /** The tab label: `01 Checkout`. */
  readonly tab: string
  readonly number: string
  readonly name: string
  readonly pr: number
  readonly file: string
  /** The incident in a line. */
  readonly title: string
  /** What happens, in one sentence a reviewer would have needed. */
  readonly premise: string
  /** What the fixed PR does, for the desk while it shows the bundled fix. */
  readonly fixedPremise: string
  /** What the race tests, for the desk while it shows the user's edit. */
  readonly editedPremise: string
  /** What the fixed PR changes, in a few words. */
  readonly fix: string
  /** What every clean schedule's final page satisfies: what the engine checks. */
  readonly invariant: string
  /** The incident the fix rules out, for the verification slate. */
  readonly prevents: string
  /** The two concurrent calls, for the packet bus's lane labels. */
  readonly lanes: readonly [string, string]
}

export const scenarioMeta: Readonly<Record<ScenarioId, ScenarioMeta>> = {
  checkout: {
    tab: "01 Checkout",
    number: "01",
    name: "Checkout",
    pr: 418,
    file: "submitOrder.ts",
    title: "Double-click checkout",
    premise:
      "Two quick clicks on “Place order” run submitOrder twice before orderConfirmed is set, charging $196 instead of " +
      "$98 — normal single-run tests finish click #1 first and never see the double charge.",
    fixedPremise: "Fixed PR: an in-flight guard blocks the second click before the first await and clears in finally.",
    editedPremise: "Edited checkout handler: testing your version of submitOrder.ts under two concurrent clicks.",
    fix: "Lock before the first await, release in finally.",
    invariant: "One $98.00 charge, and the page confirms the order.",
    prevents: "The second click can't pass the check while the first validates: no double charge.",
    lanes: ["Click #1", "Click #2"],
  },
  search: {
    tab: "02 Search",
    number: "02",
    name: "Search",
    pr: 502,
    file: "onQueryChange.ts",
    title: "Stale autocomplete",
    premise:
      "The user types “ef”, then “effect”: both requests race, and if the slower “ef” reply lands last it overwrites " +
      "the dropdown with stale results — single-run tests where replies arrive in order miss it.",
    fixedPremise:
      "Fixed PR: each keystroke gets a sequence number, so stale responses are ignored when they land late.",
    editedPremise:
      "Edited autocomplete handler: testing your version of onQueryChange.ts under two overlapping keystrokes.",
    fix: "Number every request; only the latest may write.",
    invariant: "The box and the dropdown both match “effect” and its suggestions.",
    prevents: "The “ef” response can no longer land last and overwrite the dropdown.",
    lanes: ["Type “ef”", "Type “effect”"],
  },
  cart: {
    tab: "03 Cart",
    number: "03",
    name: "Cart",
    pr: 619,
    file: "updateQuantity.ts",
    title: "Optimistic cart desync",
    premise:
      "Two quick +1 clicks on a $49 item send qty=2, then qty=3: if the older qty=2 reply returns last it rolls the " +
      "UI back while the server stays at 3 — in-order tests never trigger that flip.",
    fixedPremise: "Fixed PR: each quantity edit bumps a version counter, dropping server replies from older clicks.",
    editedPremise: "Edited cart handler: testing your version of updateQuantity.ts under two quick +1 clicks.",
    fix: "Version every edit; drop replies a newer edit superseded.",
    invariant: "Stepper and server agree on qty 3 ($147.00).",
    prevents: "An older reply can't roll the stepper back over a newer edit.",
    lanes: ["+1 click #1", "+1 click #2"],
  },
  auth: {
    tab: "04 Auth",
    number: "04",
    name: "Auth",
    pr: 731,
    file: "fetchWithAuth.ts",
    title: "Token refresh stampede",
    premise:
      "Billing and Profile both hit a 401 on an expired token and each starts its own refresh instead of sharing one, " +
      "revoking the session when the token is spent twice — sequential tests only refresh once and pass.",
    fixedPremise:
      "Fixed PR: concurrent 401s share one in-flight refresh promise instead of spending the refresh token twice.",
    editedPremise:
      "Edited auth handler: testing your version of fetchWithAuth.ts across two widgets starting with an expired token.",
    fix: "Share one in-flight refresh; skip refreshing if the token already rotated.",
    invariant: "One refresh, both widgets load, and the session stays active.",
    prevents:
      "Only one refresh runs: concurrent 401s share it, late 401s reuse the new token, and rt_v1 is never spent twice.",
    lanes: ["Billing API", "Profile API"],
  },
}

export const variantLabel: Readonly<Record<Variant, string>> = { buggy: "Buggy PR", fixed: "Fixed PR" }
