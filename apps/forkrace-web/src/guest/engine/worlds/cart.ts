import { field, HTTP_OK, makeContext, money, num } from "../helpers.ts"
import { attachAwaitHook, observed, settling } from "../hooks.ts"
import type { CartSnapshot, LaneSpec, Recorder, Verdict, World } from "../types.ts"

const KEYCAP_PRICE_DOLLARS = 49
const INITIAL_QTY = 1
const MAX_ABS_QTY = 1e9

export function cartWorld(): World {
  const lanes: ReadonlyArray<LaneSpec> = [
    { label: "+1 click #1", arg: 1 },
    { label: "+1 click #2", arg: 1 },
  ]
  let expected = INITIAL_QTY
  for (const spec of lanes) expected += Number(spec.arg)
  const state = { qty: INITIAL_QTY, serverQty: INITIAL_QTY, patched: false, syncing: 0, dropped: 0 }
  const sent: Array<number> = []
  const lastReadReply: Array<{ readonly qty: number; readonly seq: number } | null> = lanes.map(() => null)
  let staleReplyOverwrote = false
  const snapshot = (): CartSnapshot => ({
    _tag: "cart",
    qty: state.qty,
    serverQty: state.serverQty,
    patched: state.patched,
    expected,
    price: KEYCAP_PRICE_DOLLARS,
    syncing: state.syncing,
    dropped: state.dropped,
  })
  const verdict = (): Verdict => {
    if (state.qty === state.serverQty && state.qty === expected) {
      return {
        verdict: "clean",
        verdictLabel: "QTY " + state.qty + " · " + money(state.qty * KEYCAP_PRICE_DOLLARS),
        summary: "Two +1 clicks: the stepper and the server both hold " + expected + " sets of keycaps.",
      }
    }
    if (state.qty !== state.serverQty) {
      return {
        verdict: "incident",
        verdictLabel: "UI " + state.qty + " ≠ SERVER " + state.serverQty,
        summary: staleReplyOverwrote
          ? "The stepper fell back to " +
            state.qty +
            " (" +
            money(state.qty * KEYCAP_PRICE_DOLLARS) +
            ") while the server holds " +
            state.serverQty +
            ": an older reply overwrote a newer edit."
          : "The stepper shows " +
            state.qty +
            " (" +
            money(state.qty * KEYCAP_PRICE_DOLLARS) +
            ") while the server holds " +
            state.serverQty +
            ".",
      }
    }
    return {
      verdict: "incident",
      verdictLabel: "QTY " + state.qty + " ≠ " + expected,
      summary: "Two +1 clicks from " + INITIAL_QTY + " should make " + expected + ", but the cart holds " + state.qty + ".",
    }
  }
  const contexts = (rec: Recorder) =>
    lanes.map((_spec, lane) => {
      const name = "+1 click #" + (lane + 1)
      const ui = makeContext(
        {
          qty: () => {
            rec.read(lane, "ui.qty → " + state.qty, name + " reads the stepper: qty is " + state.qty + ".")
            return state.qty
          },
        },
        {},
      )
      const checkedQty = (raw: unknown, method: string): number => {
        if (typeof raw !== "number") {
          throw new TypeError(method + " expected a numeric quantity.")
        }
        if (!Number.isFinite(raw) || Math.abs(raw) > MAX_ABS_QTY) {
          throw new RangeError("Cart quantity must be a finite number within ±1,000,000,000.")
        }
        return raw
      }
      return makeContext(
        { ui: () => ui },
        {
          setOptimisticQty: (line, args) => {
            rec.flush(lane)
            const qty = checkedQty(args[0], "setOptimisticQty")
            state.qty = qty
            staleReplyOverwrote = false
            rec.emit(
              lane,
              "state",
              "setOptimisticQty(" + qty + ")",
              state.serverQty === qty
                ? "The stepper shows " + qty + " (the server already holds " + qty + ")."
                : "The stepper shows " + qty + " at once, before the server has it.",
              line,
            )
            return undefined
          },
          patchCart: (line, args) => {
            rec.flush(lane)
            let qty: number
            try {
              qty = checkedQty(args[0], "patchCart")
            } catch (error) {
              return Promise.reject(error)
            }
            state.serverQty = qty
            state.patched = true
            state.syncing += 1
            const seq = sent.length
            sent.push(qty)
            const call = rec.request(
              lane,
              line,
              "PATCH /cart qty=" + qty,
              name + " sends qty " + qty + "; the server now holds " + qty + ".",
              {
                label: HTTP_OK + " PATCH qty=" + qty,
                detail: "The server's reply to " + name + " arrives: qty " + qty + ".",
              },
              () => {
                state.syncing = Math.max(0, state.syncing - 1)
              },
            )
            return settling(
              rec,
              lane,
              call,
              observed(rec, lane, call, { status: HTTP_OK, body: JSON.stringify({ qty, _seq: seq }) }),
            )
          },
          decodeReply: (line, args) => {
            if (typeof field(args[0], "then") === "function") {
              return Promise.reject(new TypeError("decodeReply received a Promise; await ctx.patchCart(...) first."))
            }
            const body = field(args[0], "body")
            if (typeof body !== "string") {
              return Promise.reject(new TypeError("decodeReply expected a response with a JSON body."))
            }
            let qty = 0
            let seq: number | null = null
            try {
              const parsed = JSON.parse(body)
              const rawQty = field(parsed, "qty")
              if (typeof rawQty !== "number") {
                return Promise.reject(new TypeError("decodeReply expected a JSON body with a numeric qty."))
              }
              qty = checkedQty(rawQty, "decodeReply")
              const rawSeq = field(parsed, "_seq")
              if (typeof rawSeq === "number" && Number.isFinite(rawSeq)) seq = rawSeq
            } catch (error) {
              if (error instanceof RangeError || error instanceof TypeError) return Promise.reject(error)
              return Promise.reject(new TypeError("decodeReply received invalid JSON."))
            }
            rec.flush(lane)
            state.syncing += 1
            const call = rec.request(
              lane,
              line,
              "decodeReply()",
              name + " parses the server's reply.",
              {
                label: "reply ✓ qty " + qty,
                detail: name + "'s reply says qty " + qty + ".",
              },
              () => {
                state.syncing = Math.max(0, state.syncing - 1)
              },
            )
            const result: Record<string, unknown> = {}
            Object.defineProperty(result, "qty", {
              enumerable: true,
              configurable: true,
              get: () => {
                rec.consume(lane, call)
                if (seq !== null) lastReadReply[lane] = { qty, seq }
                return qty
              },
              set: (next: unknown) => {
                Object.defineProperty(result, "qty", { value: next, writable: true, enumerable: true, configurable: true })
              },
            })
            attachAwaitHook(result, () => rec.consume(lane, call))
            return settling(rec, lane, call, result)
          },
          setSyncedQty: (line, args) => {
            rec.flush(lane)
            const qty = checkedQty(args[0], "setSyncedQty")
            const before = state.qty
            const read = lastReadReply[lane] ?? null
            const isStaleReply = qty < before && read !== null && read.qty === qty && read.seq < sent.length - 1
            staleReplyOverwrote = isStaleReply
            state.qty = qty
            const matchedReply = read !== null && read.qty === qty
            rec.emit(
              lane,
              "state",
              "setSyncedQty(" + qty + ")",
              matchedReply
                ? "The stepper syncs to the server's reply: " + qty + "."
                : "The stepper is set to " + qty + ".",
              line,
            )
            if (qty < before) {
              rec.fault(
                lane,
                "UI ROLLED BACK",
                isStaleReply
                  ? "The stepper fell from " + before + " to " + qty + ": a stale reply overwrote a newer edit."
                  : "The stepper fell from " + before + " to " + qty + ".",
                line,
              )
            }
            return undefined
          },
          dropStale: (line, args) => {
            rec.flush(lane)
            const qty = num(args[0], state.qty)
            state.dropped += 1
            const read = lastReadReply[lane] ?? null
            const matchedReply = read !== null && read.qty === qty
            const hasNewer = matchedReply && read.seq < sent.length - 1
            rec.emit(
              lane,
              "guard",
              "dropStale(" + qty + ")",
              hasNewer
                ? "A newer edit owns the stepper: the reply for qty " + qty + " is dropped."
                : matchedReply
                  ? "The reply for qty " + qty + " is dropped."
                  : "Drop called for qty " + qty + ".",
              line,
            )
            return undefined
          },
        },
      )
    })
  return { lanes, settled: () => undefined, snapshot, verdict, contexts }
}
