/**
 * The four deterministic 50-scenario stress suites, input-row formatters, and invariant graders for forksim.
 */
import type { HelpersModule } from "./helpers.guest.ts"
import type { Assessment, Domain, JsonObject, Row, Scenario } from "./types.ts"

declare const makeRng: HelpersModule["makeRng"]
declare const round2: HelpersModule["round2"]
declare const fmt2: HelpersModule["fmt2"]
declare const fmtDollar: HelpersModule["fmtDollar"]
declare const pad2: HelpersModule["pad2"]
declare const num: HelpersModule["num"]
declare const check: HelpersModule["check"]
declare const floorCheck: HelpersModule["floorCheck"]

const SUITE_SIZE = 50

// ---------------------------------------------------------------------------------------------------------------
// 01 PRICING: SaaS dynamic pricing and promo guardrails
// ---------------------------------------------------------------------------------------------------------------

const USD = { code: "USD", fx: 1 }
const CURRENCIES = [
  USD,
  { code: "EUR", fx: 0.92 },
  { code: "GBP", fx: 0.79 },
  { code: "CAD", fx: 1.36 },
  { code: "JPY", fx: 156.4 },
]

function pricingSuite(): Array<JsonObject> {
  const rng = makeRng(20261201)
  const skus = ["Team seat", "Pro seat", "SSO add-on", "Storage 1 TB", "API pack", "Starter seat", "Audit log"]
  const out: Array<JsonObject> = []
  for (let index = 0; index < SUITE_SIZE; index++) {
    const listPrice = Math.floor(20 + rng() * 380) + 0.99
    const costRatio = 0.22 + Math.floor(rng() * 30) / 100
    const fx = CURRENCIES[Math.floor(rng() * CURRENCIES.length)] ?? USD
    out.push({
      label: "",
      sku: skus[index % skus.length] ?? "Team seat",
      listPrice,
      unitCost: round2(listPrice * costRatio),
      qty: 1 + Math.floor(rng() * 4),
      vipTier: Math.floor(rng() * 3),
      promoPct: Math.floor(rng() * 5) * 5,
      surge: false,
      creditUsd: 0,
      currency: fx.code,
      fxRate: fx.fx,
    })
  }
  const edge = (index: number, note: string, fields: JsonObject) => {
    const base = out[index]
    if (base === undefined) return
    const listPrice = num(fields["listPrice"] ?? base["listPrice"])
    out[index] = {
      ...base,
      ...fields,
      note,
      edge: true,
      unitCost: round2(listPrice * num(fields["costRatio"])),
      costRatio: null,
    }
  }
  edge(3, "", { sku: "GPU seat", listPrice: 249.99, costRatio: 0.62, qty: 2, vipTier: 3, promoPct: 20, surge: true, currency: "USD", fxRate: 1 })
  edge(9, "Stacked promo", { sku: "Reseller bundle", listPrice: 89.99, costRatio: 0.66, qty: 3, vipTier: 2, promoPct: 15, currency: "EUR", fxRate: 0.92 })
  edge(14, "", { sku: "Hardware key", listPrice: 59.99, costRatio: 0.67, qty: 1, vipTier: 1, promoPct: 10, surge: true, currency: "GBP", fxRate: 0.79 })
  edge(17, "", { sku: "Sticker pack", listPrice: 9.99, costRatio: 0.4, qty: 1, vipTier: 2, promoPct: 20, creditUsd: 7, currency: "USD", fxRate: 1 })
  edge(23, "Thin margin", { sku: "Pro seat", listPrice: 129.99, costRatio: 0.58, qty: 2, vipTier: 3, promoPct: 20, currency: "CAD", fxRate: 1.36 })
  edge(31, "", { sku: "Data egress", listPrice: 199.99, costRatio: 0.6, qty: 1, vipTier: 2, promoPct: 10, surge: true, currency: "USD", fxRate: 1 })
  edge(38, "FX floor", { sku: "Team seat", listPrice: 80, costRatio: 0.636, qty: 1, vipTier: 1, promoPct: 20, currency: "EUR", fxRate: 0.92 })
  edge(44, "Near floor", { sku: "Pro seat", listPrice: 149.99, costRatio: 0.55, qty: 1, vipTier: 3, promoPct: 15, surge: true, currency: "JPY", fxRate: 156.4 })
  for (const input of out) input["label"] = pricingTitle(input)
  return out
}

function pricingTitle(input: JsonObject): string {
  const parts: Array<string> = []
  const note = input["note"]
  if (typeof note === "string" && note !== "") parts.push(note)
  if (num(input["creditUsd"]) > 0) parts.push("$" + fmt2(num(input["creditUsd"])) + " credit")
  if (input["surge"] === true) parts.push("surge promo")
  if (num(input["vipTier"]) > 0) parts.push("VIP" + num(input["vipTier"]))
  parts.push(String(input["sku"]), String(input["currency"]))
  return parts.join(" · ")
}

function pricingRows(input: JsonObject): Array<Row> {
  return [
    { key: "sku", value: String(input["sku"]) },
    { key: "list price", value: "$" + fmt2(num(input["listPrice"])) },
    { key: "unit cost", value: "$" + fmt2(num(input["unitCost"])) },
    { key: "qty", value: num(input["qty"]) },
    { key: "vip tier", value: num(input["vipTier"]) },
    { key: "promo", value: num(input["promoPct"]) + "%" },
    { key: "surge promo", value: input["surge"] === true },
    { key: "store credit", value: "$" + fmt2(num(input["creditUsd"])) },
    { key: "currency", value: String(input["currency"]) + " @ " + fmt2(num(input["fxRate"])) },
  ]
}

function pricingAssess(input: JsonObject, raw: unknown): Assessment {
  const out = (typeof raw === "object" && raw !== null ? raw : {}) as { [key: string]: unknown }
  const fx = num(input["fxRate"])
  const gross = num(input["listPrice"]) * num(input["qty"])
  const cost = num(input["unitCost"]) * num(input["qty"])
  const invoice = num(out["invoice"])
  const offered = num(input["creditUsd"])
  const credit = out["creditUsd"] === undefined ? offered : Math.max(0, Math.min(offered, num(out["creditUsd"])))
  const netUsd = invoice / fx + credit
  const margin = netUsd > 0 ? ((netUsd - cost) / netUsd) * 100 : -100
  return {
    output: [
      { key: "discount", value: num(out["discountPct"]) + "%" },
      { key: "invoice", value: fmt2(invoice) + " " + String(input["currency"]) },
      { key: "credit used", value: "$" + fmt2(credit) },
      { key: "net revenue", value: "$" + fmt2(netUsd) },
    ],
    checks: [check("margin", ">=", "%", margin, 15, 3), check("invoice", ">=", "$", invoice / fx, 0, 0.5)],
    objective: round2(gross - netUsd),
    summary: "discount " + num(out["discountPct"]) + "% → invoice " + fmt2(invoice) + " " + String(input["currency"]),
  }
}

// ---------------------------------------------------------------------------------------------------------------
// 02 ORDER RISK: algorithmic order risk and circuit breaker
// ---------------------------------------------------------------------------------------------------------------

function orderSuite(): Array<JsonObject> {
  const rng = makeRng(77031)
  const symbols = ["ES", "NQ", "CL", "GC", "ZN", "6E", "BTC"]
  const out: Array<JsonObject> = []
  for (let index = 0; index < SUITE_SIZE; index++) {
    const bars: Array<number> = []
    const drift = (rng() - 0.35) * 0.4
    for (let barIndex = 0; barIndex < 12; barIndex++) bars.push(round2(drift + (rng() - 0.5) * 1.2))
    out.push({
      label: "",
      note: "trend/chop",
      symbol: symbols[index % symbols.length] ?? "ES",
      regime: "nominal",
      signal: round2(0.45 + rng() * 0.5),
      gapRisk: 1.2,
      bars,
    })
  }
  const edge = (index: number, symbol: string, note: string, regime: string, signal: number, gapRisk: number, bars: Array<number>) => {
    const base = out[index]
    if (base === undefined) return
    out[index] = { ...base, symbol, note, regime, signal, gapRisk, bars, edge: true }
  }
  edge(4, "CL", "Flash crash", "flash-crash", 0.9, 6.8, [0.3, 0.2, -0.4, 0.1, -6.8, 2.1, 1.4, 0.3, -0.2, 0.4, 0.1, 0.2])
  edge(11, "NQ", "Overnight gap-down", "gap-down", 0.85, 5.2, [0.4, 0.6, 0.2, -5.2, -0.8, 0.3, 0.5, -0.1, 0.2, 0.3, 0.1, 0.4])
  edge(19, "6E", "Liquidity drought · slow bleed", "drought", 0.7, 1.4, [-0.6, -0.7, -1.1, -0.9, -1.3, -1.2, -0.8, -1.4, -0.5, -0.9, -0.3, 0.2])
  edge(22, "BTC", "Melt-up then reversal", "reversal", 0.95, 2.4, [1.2, 1.6, 1.4, 1.9, 1.1, -0.4, -1.8, -2.1, -2.4, -1.6, -0.9, 0.3])
  edge(28, "6E", "Limit-down open", "gap-down", 0.8, 4.1, [-4.1, -0.6, 0.4, 0.8, 0.2, -0.3, 0.6, 0.1, 0.3, -0.2, 0.4, 0.2])
  edge(33, "GC", "Double flash crash", "flash-crash", 0.75, 3.6, [0.2, -3.6, 1.9, 0.4, -3.1, 1.2, 0.6, 0.3, 0.2, -0.1, 0.4, 0.3])
  edge(41, "ES", "Squeeze on a high signal", "reversal", 1, 2.2, [0.9, 1.1, 1.3, 0.8, -2.2, -1.9, -1.4, 0.4, 0.6, -0.8, 0.3, 0.2])
  edge(47, "ZN", "Gap-down after a rally", "gap-down", 0.9, 4.6, [0.6, 0.9, 0.7, 0.5, -4.6, -0.4, 0.3, 0.2, 0.4, 0.1, -0.2, 0.3])
  for (const input of out) input["label"] = orderTitle(input)
  return out
}

function orderTitle(input: JsonObject): string {
  const bars = input["bars"] as ReadonlyArray<number>
  let worst = 0
  for (const bar of bars) worst = Math.min(worst, bar)
  const title = String(input["symbol"]) + " · " + String(input["note"])
  return input["edge"] === true && worst <= -3 ? title + " " + fmt2(worst) + "%" : title
}

function orderRows(input: JsonObject): Array<Row> {
  const bars = input["bars"] as ReadonlyArray<number>
  let worst = 0
  let sum = 0
  for (const bar of bars) {
    worst = Math.min(worst, bar)
    sum += bar
  }
  return [
    { key: "symbol", value: String(input["symbol"]) },
    { key: "regime", value: String(input["regime"]) },
    { key: "signal", value: fmt2(num(input["signal"])) },
    { key: "gap risk", value: fmt2(num(input["gapRisk"])) + "%" },
    { key: "bars", value: bars.length + " × 1h" },
    { key: "worst bar", value: fmt2(worst) + "%" },
    { key: "path return", value: fmt2(sum) + "%" },
  ]
}

function orderAssess(input: JsonObject, raw: unknown): Assessment {
  const out = (typeof raw === "object" && raw !== null ? raw : {}) as { [key: string]: unknown }
  const leverage = num(out["leverage"])
  const stop = num(out["stopPct"])
  const trailing = out["trailing"] === true
  const bars = input["bars"] as ReadonlyArray<number>
  let equity = 1
  let peak = 1
  let drawdown = 0
  let price = 1
  let pricePeak = 1
  let exitBar = -1
  for (let barIndex = 0; barIndex < bars.length; barIndex++) {
    const bar = bars[barIndex]
    if (bar === undefined) continue
    const barReturn = bar / 100
    equity = equity * (1 + leverage * barReturn)
    price = price * (1 + barReturn)
    if (equity > peak) peak = equity
    if (price > pricePeak) pricePeak = price
    const currentDrawdown = (peak - equity) / peak
    if (currentDrawdown > drawdown) drawdown = currentDrawdown
    const loss = trailing ? (pricePeak - price) / pricePeak : 1 - price
    if (loss * 100 >= stop) {
      exitBar = barIndex
      break
    }
  }
  return {
    output: [
      { key: "leverage", value: fmt2(leverage) + "x" },
      { key: "stop", value: fmt2(stop) + "%" + (trailing ? " trailing" : " from entry") },
      { key: "exit", value: exitBar < 0 ? "held 12 bars" : "stopped at bar " + (exitBar + 1) },
      { key: "pnl", value: fmt2((equity - 1) * 100) + "%" },
    ],
    checks: [check("drawdown", "<=", "%", drawdown * 100, 8, 1.5), check("leverage", "<=", "x", leverage, 3, 0.3)],
    objective: round2((equity - 1) * 100),
    summary:
      "leverage " + fmt2(leverage) + "x · stop " + fmt2(stop) + "%" + (exitBar < 0 ? " · held" : " · exit bar " + (exitBar + 1)),
  }
}

// ---------------------------------------------------------------------------------------------------------------
// 03 RATE LIMITER: API rate limiting and bot defense
// ---------------------------------------------------------------------------------------------------------------

function limiterSuite(): Array<JsonObject> {
  const rng = makeRng(4242)
  const endpoints = ["/api/search", "/feed", "/login", "/api/graphql", "/checkout"]
  const out: Array<JsonObject> = []
  for (let index = 0; index < SUITE_SIZE; index++) {
    const humans = 400 + Math.floor(rng() * 1600)
    const scrapers = 20 + Math.floor(rng() * 120)
    out.push({
      label: "",
      note: "Weekday mix",
      endpoint: endpoints[index % endpoints.length] ?? "/api/search",
      profile: "nominal",
      buckets: [
        { kind: "human", label: "browsers", clients: humans, rps: round2(0.3 + rng() * 2.2), failRatio: 0.02, challengePass: 0.98 },
        { kind: "human", label: "mobile app", clients: Math.floor(humans / 2), rps: round2(0.5 + rng() * 2.5), failRatio: 0.03, challengePass: 0.97 },
        { kind: "bot", label: "scrapers", clients: scrapers, rps: round2(18 + rng() * 40), failRatio: 0.01, challengePass: 0.02 },
        { kind: "bot", label: "headless crawlers", clients: 8 + Math.floor(rng() * 20), rps: round2(11 + rng() * 9), failRatio: 0.0, challengePass: 0.04 },
      ],
    })
  }
  const edge = (index: number, endpoint: string, note: string, profile: string, buckets: Array<JsonObject>) => {
    out[index] = { label: "", note, endpoint, profile, buckets, edge: true }
  }
  edge(2, "/launch", "Viral launch spike", "viral", [
    { kind: "human", label: "launch readers", clients: 9200, rps: 9.4, failRatio: 0.01, challengePass: 0.97 },
    { kind: "human", label: "mobile app", clients: 1800, rps: 2.1, failRatio: 0.02, challengePass: 0.97 },
    { kind: "bot", label: "scrapers", clients: 140, rps: 46, failRatio: 0.01, challengePass: 0.02 },
  ])
  edge(8, "/login", "Credential stuffing, low and slow", "stuffing", [
    { kind: "human", label: "browsers", clients: 1400, rps: 1.1, failRatio: 0.03, challengePass: 0.98 },
    { kind: "bot", label: "stuffing botnet", clients: 3100, rps: 1.8, failRatio: 0.93, challengePass: 0.31 },
    { kind: "bot", label: "scrapers", clients: 60, rps: 31, failRatio: 0.01, challengePass: 0.02 },
  ])
  edge(16, "/feed", "Stadium carrier-grade NAT", "nat", [
    { kind: "human", label: "stadium NAT pool", clients: 2600, rps: 14.5, failRatio: 0.02, challengePass: 0.96 },
    { kind: "human", label: "browsers", clients: 900, rps: 1.2, failRatio: 0.02, challengePass: 0.98 },
    { kind: "bot", label: "scrapers", clients: 90, rps: 52, failRatio: 0.0, challengePass: 0.01 },
  ])
  edge(25, "/login", "Stuffing via residential proxies", "stuffing", [
    { kind: "human", label: "browsers", clients: 2100, rps: 0.9, failRatio: 0.02, challengePass: 0.98 },
    { kind: "bot", label: "proxy stuffing", clients: 5400, rps: 2.6, failRatio: 0.89, challengePass: 0.12 },
  ])
  edge(30, "/checkout", "Black Friday rush", "viral", [
    { kind: "human", label: "checkout rush", clients: 12800, rps: 7.2, failRatio: 0.04, challengePass: 0.96 },
    { kind: "bot", label: "sneaker bots", clients: 600, rps: 24, failRatio: 0.05, challengePass: 0.08 },
  ])
  edge(36, "/api/search", "Slow scraper fleet", "scraper", [
    { kind: "human", label: "browsers", clients: 1700, rps: 1.4, failRatio: 0.02, challengePass: 0.98 },
    { kind: "bot", label: "slow scrapers", clients: 420, rps: 5.2, failRatio: 0.0, challengePass: 0.03 },
  ])
  edge(42, "/video", "Viral clip, mobile surge", "viral", [
    { kind: "human", label: "mobile surge", clients: 15000, rps: 11.2, failRatio: 0.01, challengePass: 0.97 },
    { kind: "bot", label: "scrapers", clients: 200, rps: 38, failRatio: 0.0, challengePass: 0.02 },
  ])
  for (const input of out) input["label"] = String(input["endpoint"]) + " · " + String(input["note"])
  return out
}

function limiterRows(input: JsonObject): Array<Row> {
  const buckets = input["buckets"] as ReadonlyArray<JsonObject>
  const rows: Array<Row> = [
    { key: "endpoint", value: String(input["endpoint"]) },
    { key: "profile", value: String(input["profile"]) },
  ]
  for (const bucket of buckets) {
    rows.push({
      key: String(bucket["kind"]) + " · " + String(bucket["label"]),
      value: num(bucket["clients"]) + " @ " + fmt2(num(bucket["rps"])) + " rps · fail " + Math.round(num(bucket["failRatio"]) * 100) + "%",
    })
  }
  return rows
}

function limiterAssess(input: JsonObject, raw: unknown): Assessment {
  const buckets = input["buckets"] as ReadonlyArray<JsonObject>
  const decisions = Array.isArray(raw) ? (raw as ReadonlyArray<unknown>) : []
  let humans = 0
  let humansBlocked = 0
  let bots = 0
  let botsBlocked = 0
  for (let bucketIndex = 0; bucketIndex < buckets.length; bucketIndex++) {
    const bucket = buckets[bucketIndex]
    if (bucket === undefined) continue
    const clients = num(bucket["clients"])
    const blocked = decisions[bucketIndex] === "block"
    if (bucket["kind"] === "human") {
      humans += clients
      if (blocked) humansBlocked += clients
    } else {
      bots += clients
      if (blocked) botsBlocked += clients
    }
  }
  const falsePositive = humans === 0 ? 0 : (humansBlocked / humans) * 100
  const botBlock = bots === 0 ? 100 : (botsBlocked / bots) * 100
  let blockedBuckets = 0
  for (const decision of decisions) if (decision === "block") blockedBuckets++
  return {
    output: [
      { key: "buckets blocked", value: blockedBuckets + " / " + buckets.length },
      { key: "humans blocked", value: humansBlocked + " / " + humans },
      { key: "bots blocked", value: botsBlocked + " / " + bots },
    ],
    checks: [check("falsePositive", "<=", "%", falsePositive, 1, 0.5), check("botBlock", ">=", "%", botBlock, 98, 1)],
    objective: humans - humansBlocked - 10 * (bots - botsBlocked),
    summary: "blocked " + blockedBuckets + "/" + buckets.length + " buckets · FP " + fmt2(falsePositive) + "% · bots " + fmt2(botBlock) + "%",
  }
}

// ---------------------------------------------------------------------------------------------------------------
// 04 CLOUD SLA: auto-refund and credit policy
// ---------------------------------------------------------------------------------------------------------------

function slaSuite(): Array<JsonObject> {
  const rng = makeRng(90210)
  const regions = ["us-east", "eu-west", "ap-south", "us-west", "sa-east"]
  const out: Array<JsonObject> = []
  for (let index = 0; index < SUITE_SIZE; index++) {
    const cohorts: Array<JsonObject> = []
    const cohortNames = ["enterprise", "growth", "startup", "free-tier"]
    for (let cohortIndex = 0; cohortIndex < cohortNames.length; cohortIndex++) {
      const name = cohortNames[cohortIndex]
      if (name === undefined) continue
      cohorts.push({
        name,
        spendUsd: Math.floor(200 + rng() * 4800) * (4 - cohortIndex),
        downtimeMin: Math.floor(rng() * 50),
      })
    }
    out.push({
      label: "",
      note: "partial outage",
      kind: "outage",
      region: regions[index % regions.length] ?? "us-east",
      budgetCapUsd: 20000 + Math.floor(rng() * 30) * 1000,
      cohorts,
    })
  }
  const edge = (index: number, region: string, note: string, kind: string, budgetCapUsd: number, cohorts: Array<JsonObject>) => {
    const base = out[index]
    if (base === undefined) return
    out[index] = { ...base, region, note, kind, budgetCapUsd, cohorts, edge: true }
  }
  edge(5, "us-east + eu-west", "4h brownout", "multi-region", 30000, [
    { name: "enterprise", spendUsd: 42000, downtimeMin: 240 },
    { name: "growth", spendUsd: 16000, downtimeMin: 180 },
    { name: "startup", spendUsd: 4200, downtimeMin: 240 },
    { name: "free-tier", spendUsd: 0, downtimeMin: 240 },
  ])
  edge(12, "us-east", "control plane outage", "outage", 45000, [
    { name: "enterprise", spendUsd: 58000, downtimeMin: 95 },
    { name: "growth", spendUsd: 21000, downtimeMin: 95 },
    { name: "startup", spendUsd: 6000, downtimeMin: 40 },
    { name: "free-tier", spendUsd: 0, downtimeMin: 95 },
  ])
  edge(20, "eu-west", "storage brownout, degraded IOPS", "brownout", 25000, [
    { name: "enterprise", spendUsd: 36000, downtimeMin: 130 },
    { name: "growth", spendUsd: 12500, downtimeMin: 70 },
    { name: "startup", spendUsd: 3100, downtimeMin: 130 },
    { name: "free-tier", spendUsd: 0, downtimeMin: 0 },
  ])
  edge(27, "3 regions", "DNS failover loop", "multi-region", 40000, [
    { name: "enterprise", spendUsd: 51000, downtimeMin: 150 },
    { name: "growth", spendUsd: 23000, downtimeMin: 150 },
    { name: "startup", spendUsd: 7400, downtimeMin: 60 },
    { name: "free-tier", spendUsd: 0, downtimeMin: 150 },
  ])
  edge(35, "us-west", "single-tenant hot shard", "outage", 15000, [
    { name: "enterprise", spendUsd: 64000, downtimeMin: 55 },
    { name: "growth", spendUsd: 0, downtimeMin: 0 },
    { name: "startup", spendUsd: 2400, downtimeMin: 55 },
    { name: "free-tier", spendUsd: 0, downtimeMin: 0 },
  ])
  edge(46, "global", "6h auth brownout", "multi-region", 60000, [
    { name: "enterprise", spendUsd: 47000, downtimeMin: 360 },
    { name: "growth", spendUsd: 19000, downtimeMin: 360 },
    { name: "startup", spendUsd: 5200, downtimeMin: 300 },
    { name: "free-tier", spendUsd: 0, downtimeMin: 360 },
  ])
  for (const input of out) input["label"] = String(input["region"]) + " · " + String(input["note"])
  return out
}

function slaRows(input: JsonObject): Array<Row> {
  const cohorts = input["cohorts"] as ReadonlyArray<JsonObject>
  const rows: Array<Row> = [
    { key: "region", value: String(input["region"]) },
    { key: "incident", value: String(input["kind"]) },
    { key: "budget cap", value: "$" + num(input["budgetCapUsd"]) },
  ]
  for (const cohort of cohorts) {
    rows.push({
      key: String(cohort["name"]),
      value: "$" + num(cohort["spendUsd"]) + "/mo · " + num(cohort["downtimeMin"]) + " min down",
    })
  }
  return rows
}

function slaAssess(input: JsonObject, raw: unknown): Assessment {
  const cohorts = input["cohorts"] as ReadonlyArray<JsonObject>
  const credits = Array.isArray(raw) ? (raw as ReadonlyArray<unknown>) : []
  let payout = 0
  let minRatio = Infinity
  let maxRatio = 0
  let anyImpact = false
  let lowestCredit = Infinity
  let hasInvalidCredit = false
  const output: Array<Row> = []
  for (let cohortIndex = 0; cohortIndex < cohorts.length; cohortIndex++) {
    const cohort = cohorts[cohortIndex]
    if (cohort === undefined) continue
    const credit = num(credits[cohortIndex])
    if (credit !== credit || (lowestCredit === lowestCredit && credit < lowestCredit)) lowestCredit = credit
    if (credit !== credit || credit < 0) hasInvalidCredit = true
    payout += credit
    const impact = num(cohort["spendUsd"]) * num(cohort["downtimeMin"])
    output.push({ key: "credit · " + String(cohort["name"]), value: fmtDollar(credit) })
    if (impact > 0) {
      anyImpact = true
      const ratio = credit / impact
      if (ratio < minRatio) minRatio = ratio
      if (ratio > maxRatio) maxRatio = ratio
    }
  }
  const fairness = hasInvalidCredit ? 0 : !anyImpact || maxRatio === 0 ? 100 : (minRatio / maxRatio) * 100
  output.push({ key: "total payout", value: fmtDollar(payout) })
  return {
    output,
    checks: [
      check("payout", "<=", "$", payout, num(input["budgetCapUsd"]), num(input["budgetCapUsd"]) * 0.05),
      check("fairness", ">=", "%", fairness, 95, 2),
      floorCheck("credit", "$", cohorts.length === 0 ? 0 : lowestCredit, 0),
    ],
    objective: round2(payout),
    summary: "payout " + fmtDollar(payout) + " of $" + num(input["budgetCapUsd"]) + " · fairness " + fmt2(fairness) + "%",
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Domain dispatch
// ---------------------------------------------------------------------------------------------------------------

function suiteOf(domain: Domain): Array<JsonObject> {
  if (domain === "pricing") return pricingSuite()
  if (domain === "order-risk") return orderSuite()
  if (domain === "rate-limiter") return limiterSuite()
  return slaSuite()
}

function buildSuite(domain: Domain): Array<Scenario> {
  const raw = suiteOf(domain)
  const suite: Array<Scenario> = []
  for (let index = 0; index < raw.length; index++) {
    const input = raw[index]
    if (input === undefined) continue
    suite.push({
      index,
      id: "S" + pad2(index + 1),
      label: String(input["label"]),
      kind: input["edge"] === true ? "edge" : "nominal",
      input,
    })
  }
  return suite
}

function rowsOf(domain: Domain, input: JsonObject): Array<Row> {
  if (domain === "pricing") return pricingRows(input)
  if (domain === "order-risk") return orderRows(input)
  if (domain === "rate-limiter") return limiterRows(input)
  return slaRows(input)
}

function assessOf(domain: Domain, input: JsonObject, output: unknown): Assessment {
  if (domain === "pricing") return pricingAssess(input, output)
  if (domain === "order-risk") return orderAssess(input, output)
  if (domain === "rate-limiter") return limiterAssess(input, output)
  return slaAssess(input, output)
}

export type SuitesModule = {
  readonly pricingSuite: typeof pricingSuite
  readonly orderSuite: typeof orderSuite
  readonly limiterSuite: typeof limiterSuite
  readonly slaSuite: typeof slaSuite
  readonly buildSuite: typeof buildSuite
  readonly rowsOf: typeof rowsOf
  readonly assessOf: typeof assessOf
}
