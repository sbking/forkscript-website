import { field, HTTP_OK, makeContext, quote, sameList, str } from "../helpers.ts"
import { attachAwaitHook, observed, settling, trackedPromise } from "../hooks.ts"
import type { LaneSpec, Recorder, SearchSnapshot, Verdict, World } from "../types.ts"

export function searchWorld(): World {
  const suggestions: Readonly<Record<string, ReadonlyArray<string>>> = {
    co: ["cocoa", "coconut", "cold brew"],
    coffee: ["coffee", "coffee-roast", "coffee/espresso"],
  }
  const lanes: ReadonlyArray<LaneSpec> = [
    { label: "Type “co”", arg: "co" },
    { label: "Type “coffee”", arg: "coffee" },
  ]
  const latest = String(lanes[lanes.length - 1]!.arg)
  const state: { input: string; resultsFor: string | null; items: Array<string>; loading: number; dropped: number } = {
    input: "",
    resultsFor: null,
    items: [],
    loading: 0,
    dropped: 0,
  }
  const fetched: Array<string> = []
  const lastReadItems: Array<{
    readonly query: string
    readonly items: ReadonlyArray<string>
    readonly seq: number
  } | null> = lanes.map(() => null)
  let lastWrittenSeq: number | null = null
  let lastInputByLane: number | null = null
  let staleResponseOverwrote = false
  const ownerOf = (items: ReadonlyArray<string>): string | null => {
    for (const query of Object.keys(suggestions)) if (sameList(items, suggestions[query]!)) return query
    return null
  }
  const expectedFor = (query: string): ReadonlyArray<string> =>
    Object.prototype.hasOwnProperty.call(suggestions, query) ? suggestions[query]! : [query]
  const snapshot = (): SearchSnapshot => ({
    _tag: "search",
    input: state.input,
    resultsFor: state.resultsFor,
    items: state.items.slice(),
    loading: state.loading,
    dropped: state.dropped,
  })
  const verdict = (): Verdict => {
    if (state.resultsFor === null) {
      return {
        verdict: "incident",
        verdictLabel: "NO RESULTS",
        summary: "The dropdown under " + quote(state.input) + " stays empty.",
      }
    }
    const owner = ownerOf(state.items)
    const listsOwn = (query: string) => sameList(state.items, expectedFor(query))
    if (state.input === latest && state.resultsFor === latest && listsOwn(latest)) {
      return {
        verdict: "clean",
        verdictLabel: "FRESH · " + quote(latest),
        summary: "The dropdown under " + quote(latest) + " lists suggestions for " + quote(latest) + ".",
      }
    }
    if (owner !== null && owner !== state.resultsFor) {
      return {
        verdict: "incident",
        verdictLabel: "STALE · " + quote(owner),
        summary:
          "The dropdown says it lists " +
          quote(state.resultsFor) +
          ", but its items are suggestions for " +
          quote(owner) +
          (staleResponseOverwrote ? ": an older response overwrote it." : "."),
      }
    }
    if (state.resultsFor !== state.input) {
      return {
        verdict: "incident",
        verdictLabel: "STALE · " + quote(state.resultsFor),
        summary: !staleResponseOverwrote
          ? listsOwn(state.resultsFor)
            ? "The box reads " +
              quote(state.input) +
              " while the dropdown lists suggestions for " +
              quote(state.resultsFor) +
              "."
            : "The box reads " +
              quote(state.input) +
              " while the dropdown is labelled for " +
              quote(state.resultsFor) +
              "."
          : listsOwn(state.resultsFor)
            ? "The box reads " +
              quote(state.input) +
              " but the dropdown lists suggestions for " +
              quote(state.resultsFor) +
              ": an older response overwrote it."
            : "The box reads " +
              quote(state.input) +
              " but the dropdown is labelled for " +
              quote(state.resultsFor) +
              ": an older response overwrote it.",
      }
    }
    if (!listsOwn(state.input)) {
      return {
        verdict: "incident",
        verdictLabel: "WRONG ITEMS · " + quote(state.input),
        summary:
          state.items.length === 0
            ? "The dropdown under " + quote(state.input) + " is empty: the dropdown items do not match the current query."
            : "The dropdown under " +
              quote(state.input) +
              " lists " +
              state.items.map(quote).join(", ") +
              ": the dropdown items do not match the current query.",
      }
    }
    return {
      verdict: "incident",
      verdictLabel: "STALE · " + quote(state.input),
      summary:
        "The box and the dropdown both show " +
        quote(state.input) +
        ", but the latest keystroke was " +
        quote(latest) +
        ".",
    }
  }
  const contexts = (rec: Recorder) =>
    lanes.map((spec, lane) => {
      const name = "Keystroke " + quote(String(spec.arg))
      return makeContext(
        {},
        {
          setInput: (line, args) => {
            rec.flush(lane)
            const query = str(args[0], String(spec.arg))
            state.input = query
            lastInputByLane = lane
            rec.emit(
              lane,
              "state",
              "setInput(" + quote(query) + ")",
              "The search box now reads " + quote(query) + ".",
              line,
            )
            return undefined
          },
          fetchSearch: (line, args) => {
            rec.flush(lane)
            const query = str(args[0], String(spec.arg))
            state.loading += 1
            const seq = fetched.length
            fetched.push(query)
            const call = rec.request(
              lane,
              line,
              "GET /search?q=" + query,
              name + " asks the search API for suggestions.",
              {
                label: HTTP_OK + " /search?q=" + query,
                detail: "The search API answers " + name + ".",
              },
              () => {
                state.loading = Math.max(0, state.loading - 1)
              },
            )
            return settling(rec, lane, call, observed(rec, lane, call, { query, status: HTTP_OK, _seq: seq }))
          },
          readJson: (line, args) => {
            if (typeof field(args[0], "then") === "function") {
              return Promise.reject(new TypeError("readJson received a Promise; await ctx.fetchSearch(...) first."))
            }
            const rawQuery = field(args[0], "query")
            if (typeof rawQuery !== "string") {
              return Promise.reject(new TypeError("readJson expected a response object from await ctx.fetchSearch(...)."))
            }
            const query = rawQuery
            const rawSeq = field(args[0], "_seq")
            const seq = typeof rawSeq === "number" && Number.isFinite(rawSeq) ? rawSeq : null
            const items = expectedFor(query)
            rec.flush(lane)
            state.loading += 1
            const call = rec.request(
              lane,
              line,
              "res.json() · " + quote(query),
              name + " reads the response body.",
              {
                label: "json ✓ " + items.length + " items",
                detail: name + "'s body is parsed: " + items.join(", ") + ".",
              },
              () => {
                state.loading = Math.max(0, state.loading - 1)
              },
            )
            return trackedPromise(
              rec,
              lane,
              call,
              Promise.resolve().then(() => {
                rec.settle(call)
                const out = items.slice()
                attachAwaitHook(out, () => rec.consume(lane, call))
                if (seq !== null) lastReadItems[lane] = { query, items: items.slice(), seq }
                return out
              }),
            )
          },
          setResults: (line, args) => {
            rec.flush(lane)
            const query = str(args[0], String(spec.arg))
            const list = args[1]
            const items = Array.isArray(list) ? list.map((item: unknown) => String(item)) : []
            const read = lastReadItems[lane] ?? null
            const fromRead = read !== null && sameList(items, read.items)
            staleResponseOverwrote = fromRead && lastWrittenSeq !== null && read.seq < lastWrittenSeq
            if (fromRead) lastWrittenSeq = read.seq
            else lastWrittenSeq = null
            state.resultsFor = query
            state.items = items
            rec.emit(
              lane,
              "state",
              "setResults(" + quote(query) + ")",
              sameList(items, expectedFor(query))
                ? "The dropdown now lists suggestions for " + quote(query) + "."
                : "The dropdown now shows " +
                  items.length +
                  " item" +
                  (items.length === 1 ? "" : "s") +
                  " under " +
                  quote(query) +
                  ".",
              line,
            )
            const owner = ownerOf(items)
            if (query === state.input && owner === null && !sameList(items, expectedFor(state.input))) {
              rec.fault(
                lane,
                "WRONG ITEMS",
                items.length === 0
                  ? "The dropdown under " + quote(state.input) + " is empty."
                  : "The dropdown under " + quote(state.input) + " lists items that do not match the current query.",
                line,
              )
            } else if (query !== state.input || !sameList(items, expectedFor(state.input))) {
              const matchLabel = owner ?? (sameList(items, expectedFor(query)) ? query : null)
              const detail =
                query !== state.input && matchLabel === state.input
                  ? "The box reads " + quote(state.input) + " but the dropdown is labelled for " + quote(query) + "."
                  : matchLabel !== null
                    ? "The box reads " +
                      quote(state.input) +
                      " but the dropdown shows suggestions for " +
                      quote(matchLabel) +
                      "."
                    : items.length === 0
                      ? "The box reads " + quote(state.input) + " and the dropdown under " + quote(query) + " is empty."
                      : "The box reads " +
                        quote(state.input) +
                        " and the dropdown under " +
                        quote(query) +
                        " lists " +
                        items.map(quote).join(", ") +
                        "."
              rec.fault(lane, "STALE RESULTS", detail, line)
            }
            return undefined
          },
          dropStale: (line, args) => {
            rec.flush(lane)
            const query = str(args[0], String(spec.arg))
            state.dropped += 1
            const hadRead = lastReadItems[lane] !== null
            const newerInput =
              state.input !== "" && state.input !== query && lastInputByLane !== null && lastInputByLane > lane
            rec.emit(
              lane,
              "guard",
              "dropStale(" + quote(query) + ")",
              newerInput && hadRead
                ? "A newer keystroke owns the dropdown: " + name + "'s response is dropped."
                : hadRead
                  ? name + "'s response is dropped."
                  : name + " drops " + quote(query) + ".",
              line,
            )
            return undefined
          },
        },
      )
    })
  return { lanes, settled: () => undefined, snapshot, verdict, contexts }
}
