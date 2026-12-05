/**
 * The miniature apps inside the monitors: each scenario's page drawn from one snapshot, daylight-white inside the
 * dark bezel, so what the customer would have seen at that step reads at a glance. Each screen pairs the page the
 * user sees with the record that proves what happened behind it: the card statement, the suggestion list's owner,
 * the server's quantity, the token rotation log. Every element is a `span`, since a monitor is a button and a button
 * holds phrasing content only.
 */
import type { AuthSnapshot, CartSnapshot, CheckoutSnapshot, SearchSnapshot, Snapshot, Widget } from "#domain/Race"

import type { H } from "./View.ts"

const money = (dollars: number): string =>
  `$${dollars.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const AppBar = (h: H, host: string, title: string) =>
  h.span
    .class("mini-bar")
    .children(
      h.span.class("mini-dots").attr("aria-hidden", "true").children(h.span, h.span, h.span),
      h.span.class("mini-host").children(host),
      h.span.class("mini-title").children(title)
    )

const Alert = (h: H, text: string) => h.span.class("mini-alert").attr("data-alert", "true").children("⚠ ", text)

/** The checkout's two line items: they add up to the $98.00 the cart service validates. */
const lineItems = [
  { name: "Pro Studio Plan", note: "Annual · 1 seat", price: 84 },
  { name: "Priority support", note: "Add-on", price: 14 },
] as const

const orderTotal = lineItems.reduce((sum, item) => sum + item.price, 0)

const Checkout = (h: H, s: CheckoutSnapshot) => {
  const button = s.orderConfirmed ? "✓ Order confirmed" : s.busy > 0 ? "Processing…" : "Place order"
  const count = s.charges.length
  const wrong = count === 1 && s.charged !== orderTotal
  return h.span.class("mini-app", "mini-checkout").children(
    AppBar(h, "shop.example/checkout", "Checkout"),
    h.span.class("mini-body").children(
      h.span
        .class("mini-row", "mini-order")
        .children(
          h.span
            .class("mini-order-id")
            .children(
              h.span.class("mini-strong").children("Order #1042"),
              h.span.class("mini-order-total").children(`· ${money(orderTotal)}`)
            ),
          h.span
            .class("mini-pill", s.orderConfirmed ? "is-ok" : s.busy > 0 ? "is-busy" : "is-idle")
            .children(s.orderConfirmed ? "Confirmed" : s.busy > 0 ? "Paying" : "Awaiting payment")
        ),
      h.span.class("mini-lines").children(
        lineItems.map((item, idx) =>
          h.span
            .class("mini-line")
            .key(item.name)
            .children(
              h.span
                .class("mini-thumb")
                .attr("aria-hidden", "true")
                .children(idx === 0 ? "◆" : "★"),
              h.span
                .class("mini-item-name")
                .children(
                  h.span.class("mini-strong").children(item.name),
                  h.span.class("mini-muted").children(item.note)
                ),
              h.span.class("mini-price").children(money(item.price))
            )
        ),
        h.span
          .class("mini-row", "mini-subtotal")
          .children(h.span.children("Total · 2 items"), h.span.class("mini-strong").children(money(orderTotal)))
      ),
      h.span
        .class("mini-button", s.orderConfirmed && "is-done", !s.orderConfirmed && s.busy > 0 && "is-busy")
        .attr("data-button", button)
        .children(button),
      h.span.class("mini-ledger", count > 1 && "is-bad").children(
        h.span
          .class("mini-ledger-head")
          .children(
            h.span.class("mini-label").children("Card statement"),
            h.span.class("mini-label").children("VISA •••• 4242")
          ),
        count === 0
          ? h.span.class("mini-muted", "mini-ledger-empty").children("No charges posted")
          : s.charges.slice(0, 4).map((amount, i) =>
              h.span
                .class("mini-charge", i > 0 && "is-dup", amount !== orderTotal && "is-off")
                .key(`c${i}`)
                .children(
                  h.span.class("mini-charge-id").children(`#${i + 1}`),
                  h.span.class("mini-charge-desc").children(i > 0 ? "SHOP*STUDIO · DUPLICATE" : "SHOP*STUDIO #1042"),
                  h.span.class("mini-charge-amt").children(money(amount))
                )
            ),
        h.span.class("mini-row", "mini-total").children(
          h.span.children("Posted"),
          h.span
            .class("mini-strong", (count > 1 || wrong) && "is-bad")
            .attr("data-charged", String(s.charged))
            .children(`${count}× · ${money(s.charged)}`)
        )
      ),
      s.invalid > 0
        ? Alert(h, "Payment provider refused a charge")
        : count > 1
          ? Alert(h, count === 2 ? `DOUBLE CHARGE · ${money(s.charged)}` : `${count} CHARGES · ${money(s.charged)}`)
          : wrong
            ? Alert(h, `Charged ${money(s.charged)} for a ${money(orderTotal)} order`)
            : count === 1 &&
              s.orderConfirmed &&
              h.span.class("mini-ok").children(`✓ Single charge · ${money(s.charged)}`)
    )
  )
}

/** What the search API suggests for each query the tape types: whose list a dropdown is showing. */
const suggestions: Readonly<Record<string, ReadonlyArray<string>>> = {
  ef: ["ef", "effort", "efficient"],
  effect: ["effect", "effect-ts", "effect/Schema"],
}

const sameList = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) =>
  a.length === b.length && a.every((item, i) => item === b[i])

/** The query whose suggestions `items` are, if they are a known query's. */
const ownerOf = (items: ReadonlyArray<string>): string | null =>
  Object.keys(suggestions).find((query) => sameList(items, suggestions[query]!)) ?? null

/** What the search API answers for a query: its suggestions, or the query itself when it has none, as the engine's does. */
const expectedFor = (query: string): ReadonlyArray<string> =>
  Object.prototype.hasOwnProperty.call(suggestions, query) ? suggestions[query]! : [query]

/**
 * Whether the dropdown is stale, as the engine judges it: its label isn't the box's query, or its items aren't
 * exactly the box's query's own suggestions (a dropdown labelled “effect” that lists “ef”'s, lists nothing, or lists
 * items no query has). `listOwner` is whose suggestions it shows, or `null` when they are no query's (or none).
 */
export const searchStaleness = (s: SearchSnapshot): { readonly stale: boolean; readonly listOwner: string | null } => {
  if (s.resultsFor === null) return { stale: false, listOwner: null }
  const mislisted = !sameList(s.items, expectedFor(s.input))
  const owner =
    s.items.length === 0
      ? null
      : (ownerOf(s.items) ?? (sameList(s.items, expectedFor(s.resultsFor)) ? s.resultsFor : null))
  return { stale: s.resultsFor !== s.input || mislisted, listOwner: owner }
}

/** The stale dropdown's alert: whose list it shows, that it is empty, or that its items match no query. */
export const searchAlert = (s: SearchSnapshot, listOwner: string | null): string => {
  const box = `Box says “${s.input}”`
  if (s.items.length === 0) return `${box} · list is empty`
  if (listOwner !== null && listOwner !== s.input) return `${box} · list is for “${listOwner}”`
  if (s.resultsFor !== null && s.resultsFor !== s.input) return `${box} · list is labelled “${s.resultsFor}”`
  return `${box} · items don't match query`
}

const Search = (h: H, s: SearchSnapshot) => {
  const { listOwner, stale } = searchStaleness(s)
  const open = s.resultsFor !== null || s.loading > 0
  return h.span.class("mini-app", "mini-search").children(
    AppBar(h, "docs.example", "Docs"),
    h.span.class("mini-body").children(
      h.span
        .class("mini-docs-head")
        .children(
          h.span.class("mini-logo").children("◆ Effect Docs"),
          h.span
            .class("mini-nav")
            .attr("aria-hidden", "true")
            .children(h.span.children("Guides"), h.span.children("API"), h.span.children("Blog"))
        ),
      h.span.class("mini-search-stack").children(
        h.span.class("mini-searchbox").children(
          h.span.class("mini-glass").attr("aria-hidden", "true").children("⌕"),
          h.span
            .class("mini-input")
            .attr("data-input", s.input)
            .children(s.input === "" ? " " : s.input),
          h.span.class("mini-caret").attr("aria-hidden", "true"),
          s.loading > 0 && h.span.class("mini-spinner").attr("aria-label", "Loading").children("◌")
        ),
        h.span
          .class("mini-article")
          .attr("aria-hidden", "true")
          .children(
            h.span.class("mini-skel", "is-title"),
            h.span.class("mini-skel"),
            h.span.class("mini-skel", "is-short"),
            h.span.class("mini-skel"),
            h.span.class("mini-skel", "is-mid"),
            h.span.class("mini-skel"),
            h.span.class("mini-skel", "is-short"),
            h.span.class("mini-skel", "is-gap"),
            h.span.class("mini-skel", "is-heading"),
            h.span.class("mini-skel"),
            h.span.class("mini-skel", "is-mid"),
            h.span.class("mini-skel"),
            h.span.class("mini-skel", "is-short"),
            h.span.class("mini-skel", "is-code"),
            h.span.class("mini-skel", "is-mid"),
            h.span.class("mini-skel"),
            h.span.class("mini-skel", "is-short")
          ),
        open &&
          h.span.class("mini-dropdown", stale && "is-stale").children(
            h.span
              .class("mini-label")
              .children(s.resultsFor === null ? "Searching…" : `Suggestions for “${s.resultsFor}”`),
            s.items.map((item) =>
              h.span
                .class("mini-item")
                .key(item)
                .children(h.span.class("mini-item-glyph").attr("aria-hidden", "true").children("↳"), item)
            )
          )
      ),
      stale
        ? Alert(h, searchAlert(s, listOwner))
        : s.resultsFor !== null &&
            s.resultsFor === s.input &&
            s.loading === 0 &&
            h.span.class("mini-ok").children(`✓ Dropdown matches “${s.input}”`)
    )
  )
}

const Cart = (h: H, s: CartSnapshot) => {
  const desync = s.qty !== s.serverQty
  const short = s.qty !== s.expected
  return h.span.class("mini-app", "mini-cart").children(
    AppBar(h, "shop.example/cart", "Cart"),
    h.span.class("mini-body").children(
      h.span.class("mini-line", "mini-product").children(
        h.span.class("mini-thumb", "is-keys").attr("aria-hidden", "true").children("⌘"),
        h.span
          .class("mini-item-name")
          .children(
            h.span.class("mini-strong").children("Mechanical Keycaps"),
            h.span.class("mini-muted").children(`${money(s.price)} each · PBT`)
          ),
        h.span.class("mini-stepper").children(
          h.span.class("mini-step").children("−"),
          h.span
            .class("mini-qty", desync && "is-bad")
            .attr("data-qty", String(s.qty))
            .children(String(s.qty)),
          h.span.class("mini-step").children("+")
        )
      ),
      h.span
        .class("mini-recon", (desync || short) && "is-bad")
        .children(
          h.span.class("mini-label").children("Cart sync status"),
          h.span
            .class("mini-recon-row", (desync || short) && "is-bad")
            .children(h.span.children("Stepper shows"), h.span.class("mini-recon-val").children(String(s.qty))),
          h.span
            .class("mini-recon-row", "is-neutral")
            .children(
              h.span.children("Expected (1 + 2 taps)"),
              h.span.class("mini-recon-val").children(String(s.expected))
            ),
          h.span
            .class("mini-recon-row", !s.patched ? "is-bad" : "is-neutral")
            .children(
              h.span.children("Server saved"),
              h.span.class("mini-recon-val").children(s.patched ? `qty=${s.serverQty}` : "Not synced")
            )
        ),
      h.span
        .class("mini-cart-foot")
        .children(
          h.span
            .class("mini-row", "mini-ship")
            .children(
              h.span.class("mini-ship-badge").children("Free shipping"),
              h.span.class("mini-muted").children("Arrives Thu · 2–3 days")
            ),
          h.span
            .class("mini-row", "mini-subtotal")
            .children(
              h.span.children(
                s.syncing > 0
                  ? `Subtotal · ${s.qty} item${s.qty === 1 ? "" : "s"} · syncing…`
                  : `Subtotal · ${s.qty} item${s.qty === 1 ? "" : "s"}`
              ),
              h.span.class("mini-strong").children(money(s.qty * s.price))
            )
        ),
      desync
        ? Alert(h, `Stepper shows ${s.qty}, server holds ${s.serverQty}`)
        : !short &&
            s.patched &&
            s.syncing === 0 &&
            h.span.class("mini-ok").children(`✓ UI and server in sync · qty ${s.qty}`)
    )
  )
}

const widgetText: Readonly<Record<Widget, string>> = {
  loading: "Loading…",
  ok: "",
  unauthorized: "401 · Sign in again",
  error: "Error · bad response",
}

const Card = (h: H, title: string, path: string, widget: Widget, data: string) =>
  h.span
    .class("mini-card", `is-${widget}`)
    .attr("data-widget", path)
    .children(
      h.span
        .class("mini-card-head")
        .children(h.span.class("mini-strong").children(title), h.span.class("mini-label").children(path)),
      h.span.class("mini-card-body").children(widget === "ok" ? data : widgetText[widget])
    )

type TokenStatus = "ACTIVE" | "ROTATED" | "EXPIRED" | "INVALID" | "REUSE REVOKED" | "REVOKED"

const TokenRow = (h: H, kind: string, token: string, status: TokenStatus) =>
  h.span
    .class("mini-token", `is-${status.toLowerCase().replace(/\s+/g, "-")}`)
    .key(`${kind}-${token}`)
    .children(
      h.span.class("mini-token-kind").children(kind),
      h.span.class("mini-token-id").children(token),
      h.span.class("mini-token-status").children(status)
    )

const Auth = (h: H, s: AuthSnapshot) => {
  const revoked = s.session === "revoked"
  const accessStatus: TokenStatus = revoked
    ? "REVOKED"
    : s.accessValid
      ? "ACTIVE"
      : s.accessToken === "at_v1"
        ? "EXPIRED"
        : "INVALID"
  const sessionBad = revoked || (!s.accessValid && s.accessToken !== "at_v1")
  const sessionLabel = revoked
    ? "SESSION REVOKED"
    : s.accessValid
      ? `SESSION ACTIVE · ${s.accessToken}`
      : s.accessToken === "at_v1"
        ? "TOKEN EXPIRED · at_v1"
        : `INVALID TOKEN · ${s.accessToken}`
  return h.span.class("mini-app", "mini-auth").children(
    AppBar(h, "app.example", "Dashboard"),
    h.span.class("mini-body").children(
      h.span.class("mini-row", "mini-account").children(
        h.span
          .class("mini-avatar")
          .children(h.span.class("mini-avatar-dot").attr("aria-hidden", "true").children("A"), "@alex"),
        h.span
          .class("mini-session", sessionBad && "is-bad")
          .attr("data-session", s.session)
          .children(sessionLabel)
      ),
      h.span
        .class("mini-cards")
        .children(
          Card(h, "Billing API", "/billing", s.billing, "$1,240.00 due Dec 15"),
          Card(h, "Profile API", "/profile", s.profile, "Alex Rivera · Admin")
        ),
      h.span.class("mini-tokens").children(
        h.span.class("mini-label").children("Token rotation log"),
        TokenRow(h, "access", s.accessToken === "at_v1" ? "at_v1" : `at_v1 → ${s.accessToken}`, accessStatus),
        ...(() => {
          const versions = new Set<number>([1])
          for (let i = 0; i < Math.max(0, Math.min(2, s.refreshes - 1)); i++) versions.add(i + 2)
          if (s.refreshes > 0) versions.add(1 + s.refreshes)
          const reusedMatch = s.reusedToken !== null ? /^rt_v(\d+)$/.exec(s.reusedToken) : null
          if (reusedMatch !== null) versions.add(Number(reusedMatch[1]))
          const sorted = [...versions].sort((a, b) => a - b)
          const rows = sorted.map((v) => {
            const tok = `rt_v${v}`
            const isLatest = v === 1 + s.refreshes
            const status: TokenStatus =
              s.reusedToken === tok ? "REUSE REVOKED" : revoked ? "REVOKED" : isLatest ? "ACTIVE" : "ROTATED"
            return TokenRow(h, "refresh", tok, status)
          })
          if (s.reusedToken !== null && reusedMatch === null) {
            rows.push(TokenRow(h, "refresh", s.reusedToken, "REUSE REVOKED"))
          }
          return rows
        })()
      ),
      revoked
        ? Alert(h, "Refresh token reused: every token revoked")
        : s.refreshes > 1 && Alert(h, `${s.refreshes} refreshes for one expired token`)
    )
  )
}

/** The page `snapshot` shows. */
export const MiniScreen = (h: H, snapshot: Snapshot) => {
  switch (snapshot._tag) {
    case "checkout":
      return Checkout(h, snapshot)
    case "search":
      return Search(h, snapshot)
    case "cart":
      return Cart(h, snapshot)
    case "auth":
      return Auth(h, snapshot)
  }
}
