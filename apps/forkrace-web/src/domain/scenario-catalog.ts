import { Schema } from "effect"

export const scenarioIds = ["checkout", "search", "cart", "auth"] as const

export const ScenarioIdSchema = Schema.Literals(scenarioIds)

export type ScenarioId = typeof ScenarioIdSchema.Type

export const VariantSchema = Schema.Literals(["buggy", "fixed"])

export type Variant = typeof VariantSchema.Type

export interface ScenarioMeta {
  readonly number: string
  readonly name: string
  readonly pr: number
  readonly file: string
  readonly title: string
  readonly premise: string
  readonly fixedPremise: string
  readonly editedPremise: string
  readonly fix: string
  readonly invariant: string
  readonly prevents: string
  readonly lanes: readonly [string, string]
}

export const scenarioMeta: Readonly<Record<ScenarioId, ScenarioMeta>> = {
  checkout: {
    number: "01",
    name: "Checkout",
    pr: 418,
    file: "submitOrder.ts",
    title: "Checkout Double-Charge",
    premise:
      "Two rapid clicks on Place order both await validateCart before orderConfirmed turns true, charging the card $196.00 instead of $98.00.",
    fixedPremise: "An in-flight lock blocks the second click before the first await and clears in finally.",
    editedPremise: "Exploring your edited submitOrder.ts under two concurrent Place order clicks.",
    fix: "Set an in-flight guard before the first await, and clear it in finally.",
    invariant: "One $98.00 charge and a single confirmed order.",
    prevents: "Click #2 is blocked synchronously before the first await, so the card can never be charged twice.",
    lanes: ["Click #1", "Click #2"],
  },
  search: {
    number: "02",
    name: "Search",
    pr: 502,
    file: "onQueryChange.ts",
    title: "Stale Autocomplete",
    premise:
      'Typing "co" then "coffee" launches two searches; when the slower "co" reply arrives last, it overwrites the dropdown with stale results.',
    fixedPremise:
      "Each keystroke increments a sequence counter so late responses are discarded before writing to the dropdown.",
    editedPremise: "Exploring your edited onQueryChange.ts under two overlapping keystrokes.",
    fix: "Assign each request an incrementing ID and discard replies from older IDs.",
    invariant: 'The input box and dropdown both match "coffee".',
    prevents: 'A late "co" response can no longer overwrite suggestions for "coffee".',
    lanes: ["Type “co”", "Type “coffee”"],
  },
  cart: {
    number: "03",
    name: "Cart",
    pr: 619,
    file: "updateQuantity.ts",
    title: "Optimistic Cart Desync",
    premise:
      "Two fast +1 taps send qty=2 then qty=3; when the older qty=2 reply returns last, it rolls the stepper back while the server stays at 3.",
    fixedPremise: "Each quantity edit bumps a version counter and drops server replies superseded by a newer edit.",
    editedPremise: "Exploring your edited updateQuantity.ts under two rapid +1 taps.",
    fix: "Version each edit before awaiting the PATCH and ignore replies from older versions.",
    invariant: "Stepper and server agree on qty 3 ($147.00).",
    prevents: "An older server reply can no longer roll back a newer quantity update.",
    lanes: ["+1 click #1", "+1 click #2"],
  },
  auth: {
    number: "04",
    name: "Auth",
    pr: 731,
    file: "fetchWithAuth.ts",
    title: "Token Refresh Stampede",
    premise:
      "Billing and Profile both receive 401 on an expired token and each calls refreshToken independently, reusing rt_v1 and revoking the session.",
    fixedPremise:
      "Concurrent 401 responses share a single in-flight refresh promise and skip rotating once the token has updated.",
    editedPremise: "Exploring your edited fetchWithAuth.ts across Billing and Profile starting with an expired token.",
    fix: "Share one in-flight refresh promise and check whether the access token already rotated.",
    invariant: "One token refresh, both widgets load, and the session stays active.",
    prevents: "Both 401 calls share a single rotation, so rt_v1 is never spent twice.",
    lanes: ["Billing API", "Profile API"],
  },
}

export const variantLabel: Readonly<Record<Variant, string>> = { buggy: "Broken", fixed: "Fixed" }
