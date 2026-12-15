import { Match } from "effect"

import type { SearchSnapshot, Snapshot } from "./race.ts"

export const money = (dollars: number): string =>
  `$${dollars.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const suggestions = new Map<string, readonly string[]>([
  ["co", ["cocoa", "coconut", "cold brew"]],
  ["coffee", ["coffee", "coffee-roast", "coffee/espresso"]],
])

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((item, i) => item === b[i])

const ownerOf = (items: readonly string[]): string | null =>
  [...suggestions].find(([, values]) => sameList(items, values))?.[0] ?? null

const expectedFor = (query: string): readonly string[] => suggestions.get(query) ?? [query]

export const searchStaleness = (s: SearchSnapshot) => {
  if (s.resultsFor === null) {
    return { stale: false, listOwner: null }
  }

  const mislisted = !sameList(s.items, expectedFor(s.input))

  const owner =
    s.items.length === 0
      ? null
      : (ownerOf(s.items) ?? (sameList(s.items, expectedFor(s.resultsFor)) ? s.resultsFor : null))

  return { stale: s.resultsFor !== s.input || mislisted, listOwner: owner }
}

export const searchAlert = (s: SearchSnapshot, listOwner: string | null): string => {
  const box = `Box says “${s.input}”`

  if (s.items.length === 0) {
    return `${box} · list is empty`
  }

  if (listOwner !== null && listOwner !== s.input) {
    return `${box} · list is for “${listOwner}”`
  }

  if (s.resultsFor !== null && s.resultsFor !== s.input) {
    return `${box} · list is labelled “${s.resultsFor}”`
  }

  return `${box} · items don't match query`
}

export const shortOutcome = (snapshot: Snapshot) =>
  Match.value(snapshot).pipe(
    Match.tagsExhaustive({
      checkout: (state) => money(state.charged),
      search: (state) => (state.resultsFor === null ? "No results" : `“${state.resultsFor}”`),
      cart: (state) => `Qty ${state.qty} · ${money(state.price * state.qty)}`,
      auth: (state) =>
        state.session === "revoked" ? "Revoked" : `${state.refreshes} rotation${state.refreshes === 1 ? "" : "s"}`,
    })
  )
