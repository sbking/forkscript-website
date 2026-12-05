/**
 * The app API each pull request is written against, as the PR files (`scenarios/*.ts`) import it: `import type {
 * CheckoutCtx } from "#forkrace"`. Type-only, so the files stay plain `async`/`await` code a reviewer would recognise.
 *
 * Inside the ForkScript VM the race engine (`race.guest.ts`) hands every concurrent call its own `ctx` over one
 * shared world: the page's UI state and the servers behind it. Each `ctx.method(...)` the PR makes is recorded with
 * the line it was made on, and every `Promise` it awaits resolves on the VM's delimited scheduler, which forks the
 * run at every point where two continuations are ready.
 */

// ---------------------------------------------------------------------------------------------------------------
// 01 Checkout: PR #418 · submitOrder.ts
// ---------------------------------------------------------------------------------------------------------------

export interface Cart {
  readonly items: number
  /** The order total in dollars. */
  readonly total: number
}

export interface Receipt {
  readonly receiptId: string
  readonly amount: number
}

export interface CheckoutUi {
  /** Whether the page already shows "Order confirmed". */
  readonly orderConfirmed: boolean
}

export interface CheckoutCtx {
  readonly ui: CheckoutUi
  /** Asks the cart service to validate the cart before payment. */
  validateCart(clickId: number): Promise<Cart>
  /** Charges the customer's card through the payment provider. */
  chargeCard(clickId: number, amount: number): Promise<Receipt>
  /** Shows the confirmation screen. */
  confirmOrder(clickId: number, receipt: Receipt): void
  /** Leaves a click without effect, for the trace. */
  ignoreClick(clickId: number): void
}

// ---------------------------------------------------------------------------------------------------------------
// 02 Search: PR #502 · onQueryChange.ts
// ---------------------------------------------------------------------------------------------------------------

export interface SearchResponse {
  readonly query: string
  readonly status: number
}

export interface SearchCtx {
  /** Writes the text box. */
  setInput(query: string): void
  /** `GET /search?q=query`. */
  fetchSearch(query: string): Promise<SearchResponse>
  /** Reads the response body as the suggestion list. */
  readJson(res: SearchResponse): Promise<ReadonlyArray<string>>
  /** Writes the dropdown under the text box. */
  setResults(query: string, items: ReadonlyArray<string>): void
  /** Drops a response a newer keystroke superseded, for the trace. */
  dropStale(query: string): void
}

// ---------------------------------------------------------------------------------------------------------------
// 03 Cart: PR #619 · updateQuantity.ts
// ---------------------------------------------------------------------------------------------------------------

export interface CartUi {
  /** The quantity the stepper shows. */
  readonly qty: number
}

export interface PatchResponse {
  readonly status: number
  readonly body: string
}

export interface CartReply {
  readonly qty: number
}

export interface CartCtx {
  readonly ui: CartUi
  /** Shows a quantity at once, before the server has it. */
  setOptimisticQty(qty: number): void
  /** `PATCH /cart/items/keycaps { qty }`. */
  patchCart(qty: number): Promise<PatchResponse>
  /** Parses the server's reply. */
  decodeReply(res: PatchResponse): Promise<CartReply>
  /** Writes the quantity the server confirmed. */
  setSyncedQty(qty: number): void
  /** Drops a reply a newer edit superseded, for the trace. */
  dropStale(qty: number): void
}

// ---------------------------------------------------------------------------------------------------------------
// 04 Auth: PR #731 · fetchWithAuth.ts
// ---------------------------------------------------------------------------------------------------------------

export interface Session {
  readonly accessToken: string
  readonly refreshToken: string
}

export interface ApiResponse {
  readonly status: number
  readonly path: string
}

export interface Tokens {
  readonly ok: boolean
  readonly accessToken: string
  readonly refreshToken: string
}

export interface AuthCtx {
  /** The tokens the page holds now. */
  readonly session: Session
  /** `GET path` with `Authorization: Bearer token`. */
  request(path: string, token: string): Promise<ApiResponse>
  /** `POST /oauth/token` with a single-use, rotating refresh token. */
  refreshToken(refreshToken: string): Promise<Tokens>
  /** Keeps new tokens in the session. */
  storeTokens(tokens: Tokens): void
  /** Draws a widget from its response. */
  render(path: string, res: ApiResponse): void
}
