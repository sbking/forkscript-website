import { Match } from "effect"

import { money, searchAlert, searchStaleness } from "#domain/outcomes"
import type { AuthSnapshot, CartSnapshot, CheckoutSnapshot, SearchSnapshot, Snapshot, Widget } from "#domain/race"

import { Icon } from "./icons.ts"
import type { H } from "./view.ts"

const checkoutStatus = (state: CheckoutSnapshot) => {
  if (state.invalid > 0) {
    return "Payment refused"
  }

  if (state.orderConfirmed) {
    return "Order confirmed"
  }

  return state.busy > 0 ? "Processing…" : "Place order"
}

const Checkout = (h: H, state: CheckoutSnapshot) => {
  const charges = state.charges.slice(0, 4).map((amount, index) => ({ amount, number: index + 1 }))
  const count = state.charges.length
  const wrong = count === 1 && state.charged !== 98

  return h.span.class("mini-app", "mini-checkout").children(
    h.span.class("statement").children(
      h.span.class("statement-head").children(Icon(h, "card"), "Card statement"),
      h.span.class("charges").children(
        count === 0 && h.span.class("mini-muted").children("No charges"),
        charges.map((charge) =>
          h.span
            .class("charge", charge.number > 1 && "duplicate")
            .key(`posted-${charge.number}`)
            .children(
              h.span.class("charge-no").children(`#${charge.number}`),
              charge.number > 1 && h.span.class("duplicate-flag").children("DUPLICATE"),
              h.span.class("amount").children(money(charge.amount))
            )
        ),
        count > 4 && h.span.class("mini-muted").children(`+${count - 4} more`)
      ),
      h.span
        .class("balance", (count > 1 || wrong) && "is-bad")
        .children(
          h.span.children("Total"),
          h.strong.attr("data-charged", String(state.charged)).children(money(state.charged))
        )
    ),
    h.span
      .class("order-state")
      .children(
        h.span.children("Order #1042"),
        h.span.class("mini-button", !state.orderConfirmed && "pending").children(checkoutStatus(state))
      )
  )
}

const Search = (h: H, state: SearchSnapshot) => {
  const { listOwner, stale } = searchStaleness(state)

  return h.span.class("mini-app", "mini-search").children(
    h.span
      .class("search-box")
      .children(
        Icon(h, "search"),
        h.span.attr("data-input", state.input).children(state.input || "Search"),
        h.span.class("caret")
      ),
    h.span.class("suggestions").children(
      h.span
        .class("mini-label")
        .children(state.resultsFor === null ? "Suggestions" : `Results for “${state.resultsFor}”`),
      state.items.slice(0, 4).map((item) => h.span.key(item).class("mini-item").children(Icon(h, "arrow"), item)),
      state.loading > 0 && state.items.length === 0 && h.span.class("mini-muted").children("Searching…")
    ),
    stale && h.span.class("mini-alert").children(searchAlert(state, listOwner)),
    !stale && state.resultsFor !== null && h.span.class("mini-good").children("Dropdown matches input")
  )
}

const Cart = (h: H, state: CartSnapshot) => {
  const mismatch = state.qty !== state.serverQty

  return h.span
    .class("mini-app", "mini-cart")
    .children(
      h.span
        .class("cart-product")
        .children(
          h.span.class("mini-keycap").children("K"),
          h.span.children(
            h.strong.children("Keycaps"),
            h.span.class("mini-muted").children(`${money(state.price)} each`)
          )
        ),
      h.span
        .class("cart-line")
        .children(
          h.span
            .class("mini-stepper")
            .children(
              h.span.children("−"),
              h.strong.attr("data-qty", String(state.qty)).children(String(state.qty)),
              h.span.children("+")
            ),
          h.strong.children(money(state.qty * state.price))
        ),
      h.span
        .class("server-row")
        .children("Server", h.strong.children(state.patched ? `qty ${state.serverQty}` : "Not synced")),
      state.syncing > 0 && h.span.class("mini-muted").children("Syncing…"),
      mismatch && h.span.class("mini-alert").children(`Stepper shows ${state.qty}, server holds ${state.serverQty}`),
      !mismatch &&
        state.patched &&
        state.syncing === 0 &&
        h.span.class("mini-good").children(`Synced · qty ${state.qty}`)
    )
}

const widgetText: Record<Widget, string> = { loading: "Loading…", ok: "Loaded", unauthorized: "401", error: "Error" }

const Auth = (h: H, state: AuthSnapshot) => {
  const revoked = state.session === "revoked"
  const status = state.accessValid ? "Active" : "Expired"

  return h.span.class("mini-app", "mini-auth").children(
    h.span.class("mini-label").children("Token rotation log"),
    h.span.class("token-row").children("Access", h.strong.children(state.accessToken)),
    h.span.class("token-row").children("Refresh", h.strong.children(state.refreshToken)),
    h.span.class("token-row").children("Rotations", h.strong.children(String(state.refreshes))),
    h.span
      .class("token-widgets")
      .children(
        h.span.children(`Billing · ${widgetText[state.billing]}`),
        h.span.children(`Profile · ${widgetText[state.profile]}`)
      ),
    h.span
      .class(revoked || state.refreshes > 1 ? "mini-alert" : "session-state")
      .attr("data-session", state.session)
      .children(revoked ? `Refresh token reused · ${state.reusedToken ?? ""} revoked` : `Session · ${status}`)
  )
}

export const MiniScreen = (h: H, snapshot: Snapshot) =>
  Match.value(snapshot).pipe(
    Match.tagsExhaustive({
      checkout: (state) => Checkout(h, state),
      search: (state) => Search(h, state),
      cart: (state) => Cart(h, state),
      auth: (state) => Auth(h, state),
    })
  )
