import { field, makeContext, money, num, quote } from "../helpers.ts"
import { observed, settling } from "../hooks.ts"
import type { CheckoutSnapshot, LaneSpec, Recorder, Verdict, World } from "../types.ts"

const ORDER_TOTAL_DOLLARS = 98
const CART_ITEM_COUNT = 2
const CENTS_PER_DOLLAR = 100
const MAX_CHARGE_CENTS = 1e14
const MAX_CHARGE_DOLLARS = 1e12
const MAX_FORMATTED_DOLLARS = 1e15

export function checkoutWorld(): World {
  const state: {
    charges: Array<number>
    charged: number
    chargedCents: number
    confirmations: number
    orderConfirmed: boolean
    busy: number
    ignored: number
    invalid: number
    refused: Array<string>
    refusedLanes: Array<number>
    refusedLimit: number
  } = {
    charges: [],
    charged: 0,
    chargedCents: 0,
    confirmations: 0,
    orderConfirmed: false,
    busy: 0,
    ignored: 0,
    invalid: 0,
    refused: [],
    refusedLanes: [],
    refusedLimit: 0,
  }
  const lanes: ReadonlyArray<LaneSpec> = [
    { label: "Click #1", arg: 1 },
    { label: "Click #2", arg: 2 },
  ]
  const snapshot = (): CheckoutSnapshot => ({
    _tag: "checkout",
    charges: state.charges.slice(),
    charged: state.charged,
    confirmations: state.confirmations,
    orderConfirmed: state.orderConfirmed,
    busy: state.busy,
    ignored: state.ignored,
    invalid: state.invalid,
  })
  const verdict = (): Verdict => {
    const count = state.charges.length
    if (state.invalid > 0) {
      const actor = state.refusedLanes.length > 1 ? "Both clicks" : "A click"
      const onlyLimit = state.refusedLimit === state.invalid
      return {
        verdict: "incident",
        verdictLabel: onlyLimit ? "LIMIT EXCEEDED" : "INVALID AMOUNT",
        summary: onlyLimit
          ? actor +
            " asked the payment provider to charge " +
            state.refused.join(" and ") +
            ": the provider refused it for exceeding the $1,000,000,000,000.00 limit" +
            (state.orderConfirmed ? ", yet the page confirmed the order." : ".")
          : actor +
            " asked the payment provider to charge " +
            state.refused.join(" and ") +
            ": the provider refused it" +
            (state.orderConfirmed ? ", yet the page confirmed the order." : "."),
      }
    }
    if (count > 1) {
      return {
        verdict: "incident",
        verdictLabel: count + " CHARGES · " + money(state.charged),
        summary: state.orderConfirmed
          ? "The page shows one confirmed order, but the card was charged " +
            count +
            " times (" +
            money(state.charged) +
            ")."
          : "The card was charged " + count + " times (" + money(state.charged) + "), and the order was never confirmed.",
      }
    }
    if (count === 0) {
      return state.orderConfirmed
        ? {
            verdict: "incident",
            verdictLabel: "CONFIRMED · UNPAID",
            summary: "The page shows a confirmed order, but neither click charged the card ($0.00).",
          }
        : {
            verdict: "incident",
            verdictLabel: "NO ORDER PLACED",
            summary: "Neither click charged the card: the order is lost.",
          }
    }
    if (state.charged !== ORDER_TOTAL_DOLLARS) {
      return {
        verdict: "incident",
        verdictLabel: "WRONG AMOUNT · " + money(state.charged),
        summary:
          "The order costs " + money(ORDER_TOTAL_DOLLARS) + ", but the card was charged " + money(state.charged) + ".",
      }
    }
    if (!state.orderConfirmed) {
      return {
        verdict: "incident",
        verdictLabel: "CHARGED, NOT CONFIRMED",
        summary: "The card was charged, but the page never confirmed the order.",
      }
    }
    return {
      verdict: "clean",
      verdictLabel: money(state.charged) + " CHARGED",
      summary:
        state.confirmations > 1
          ? "The card was charged once (" +
            money(ORDER_TOTAL_DOLLARS) +
            "), with " +
            state.confirmations +
            " confirmation writes."
          : "The card was charged once (" + money(ORDER_TOTAL_DOLLARS) + ") and the order confirmed once.",
    }
  }
  const contexts = (rec: Recorder) =>
    lanes.map((spec, lane) => {
      const name = "Click #" + String(spec.arg)
      const ui = makeContext(
        {
          orderConfirmed: () => {
            rec.read(
              lane,
              "ui.orderConfirmed → " + String(state.orderConfirmed),
              name +
                " checks the page: orderConfirmed is " +
                String(state.orderConfirmed) +
                (!state.orderConfirmed && state.charges.length > 0 ? ", though the card is already charged." : "."),
            )
            return state.orderConfirmed
          },
        },
        {},
      )
      return makeContext(
        { ui: () => ui },
        {
          validateCart: (line, args) => {
            rec.flush(lane)
            const id = num(args[0], lane + 1)
            state.busy += 1
            const call = rec.request(
              lane,
              line,
              "validateCart(#" + id + ")",
              name + " asks the cart service to validate the cart.",
              {
                label: "validateCart ✓ " + money(ORDER_TOTAL_DOLLARS),
                detail: name + "'s cart is valid: " + CART_ITEM_COUNT + " items, " + money(ORDER_TOTAL_DOLLARS) + ".",
              },
            )
            return settling(
              rec,
              lane,
              call,
              observed(rec, lane, call, { items: CART_ITEM_COUNT, total: ORDER_TOTAL_DOLLARS }),
            )
          },
          chargeCard: (line, args) => {
            rec.flush(lane)
            const id = num(args[0], lane + 1)
            const raw = args[1]
            state.busy += 1
            const isPositiveFinite = typeof raw === "number" && Number.isFinite(raw) && raw > 0
            const singleOverLimit =
              isPositiveFinite && (raw > MAX_CHARGE_DOLLARS || Math.round(raw * CENTS_PER_DOLLAR) > MAX_CHARGE_CENTS)
            const cents = isPositiveFinite && !singleOverLimit ? Math.round(raw * CENTS_PER_DOLLAR) : 0
            const badAmount = !isPositiveFinite || (!singleOverLimit && (!Number.isSafeInteger(cents) || cents <= 0))
            const nextCents = state.chargedCents + cents
            const exceedsTotal =
              !badAmount && !singleOverLimit && (!Number.isSafeInteger(nextCents) || nextCents > MAX_CHARGE_CENTS)
            const overLimit = singleOverLimit || exceedsTotal
            if (badAmount || overLimit) {
              const shown =
                typeof raw === "number"
                  ? Number.isFinite(raw) && Math.abs(raw) < MAX_FORMATTED_DOLLARS
                    ? money(raw)
                    : String(raw)
                  : typeof raw
              state.invalid += 1
              if (overLimit) state.refusedLimit += 1
              state.refused.push(shown)
              if (state.refusedLanes.indexOf(lane) < 0) state.refusedLanes.push(lane)
              const call = rec.request(
                lane,
                line,
                "chargeCard(#" + id + ", " + shown + ")",
                name + " asks the payment provider to charge " + shown + ".",
                {
                  label: overLimit ? "chargeCard ✗ limit exceeded" : "chargeCard ✗ invalid amount",
                  detail: singleOverLimit
                    ? "The payment provider refuses " +
                      name +
                      "'s charge: " +
                      shown +
                      " exceeds the $1,000,000,000,000.00 limit."
                    : exceedsTotal
                      ? "The payment provider refuses " +
                        name +
                        "'s charge: adding " +
                        shown +
                        " exceeds the $1,000,000,000,000.00 limit."
                      : "The payment provider refuses " + name + "'s charge: " + shown + " isn't an amount.",
                },
              )
              rec.fault(
                lane,
                overLimit ? "LIMIT EXCEEDED" : "INVALID AMOUNT",
                singleOverLimit
                  ? shown + " exceeds the $1,000,000,000,000.00 card limit."
                  : exceedsTotal
                    ? "Adding " + shown + " would push the card total past the $1,000,000,000,000.00 limit."
                    : "The order costs " + money(ORDER_TOTAL_DOLLARS) + ", but the PR asked for " + shown + ".",
                line,
              )
              return settling(rec, lane, call, observed(rec, lane, call, { receiptId: "", amount: 0 }))
            }
            const amount = cents / CENTS_PER_DOLLAR
            state.charges.push(amount)
            state.chargedCents = nextCents
            state.charged = nextCents / CENTS_PER_DOLLAR
            const count = state.charges.length
            const call = rec.request(
              lane,
              line,
              "chargeCard(#" + id + ", " + money(amount) + ")",
              name + " charges the card " + money(amount) + " (charge " + count + ").",
              {
                label: "chargeCard ✓ rcpt_" + id,
                detail: "The payment provider answers " + name + " with receipt rcpt_" + id + ".",
              },
            )
            if (count > 1) {
              rec.fault(
                lane,
                "DOUBLE CHARGE",
                "The card has now been charged " + count + " times: " + money(state.charged) + ".",
                line,
              )
            } else if (amount !== ORDER_TOTAL_DOLLARS) {
              rec.fault(
                lane,
                "WRONG AMOUNT",
                "The order costs " + money(ORDER_TOTAL_DOLLARS) + ", but the card is charged " + money(amount) + ".",
                line,
              )
            }
            return settling(rec, lane, call, observed(rec, lane, call, { receiptId: "rcpt_" + id, amount }))
          },
          confirmOrder: (line, args) => {
            rec.flush(lane)
            const id = num(args[0], lane + 1)
            field(args[1], "receiptId")
            state.orderConfirmed = true
            state.confirmations += 1
            rec.emit(
              lane,
              "state",
              "confirmOrder(#" + id + ")",
              state.confirmations > 1
                ? name + " confirms again: the page still shows a single confirmed order."
                : name + " shows " + quote("Order confirmed") + ".",
              line,
            )
            return undefined
          },
          ignoreClick: (line, args) => {
            rec.flush(lane)
            const id = num(args[0], lane + 1)
            state.ignored += 1
            const detail =
              state.busy > 0
                ? name + " records an ignored click while an order is in flight."
                : state.orderConfirmed
                  ? name + " records an ignored click after the order is already confirmed."
                  : state.charges.length > 0
                    ? name + " records an ignored click after the card is already charged."
                    : name + " records an ignored click."
            rec.emit(lane, "guard", "ignoreClick(#" + id + ")", detail, line)
            return undefined
          },
        },
      )
    })
  return {
    lanes,
    settled: () => {
      state.busy = Math.max(0, state.busy - 1)
    },
    snapshot,
    verdict,
    contexts,
  }
}
