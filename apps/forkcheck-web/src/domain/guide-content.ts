import type { Strategy, TraceEvent } from "@forkscript-website/forkcheck-core"
import { Schema } from "effect"

export const GuideSection = Schema.Literals(["schedule", "quickstart"])

export const CopyTarget = Schema.Literals(["replay", "commands", "prompt"])

export const quickstart = {
  commands: [
    "npx forkcheck scenario fencing-lock",
    "npx forkcheck init --skill",
    "npx forkcheck model.ts --strategy hybrid",
  ].join("\n"),
  prompt:
    "Read https://forkscript.com/forkcheck/llms.txt and use the ForkCheck v0.2 CLI to check this repo’s concurrent TypeScript flows. Model I/O arrivals with check.io inside exploreAsync and keep FIFO microtasks. Show each failure with its replay command. Flag TRUNCATED or VACUOUS results and ask before changing code.",
}

export interface ScenarioWalkthrough {
  readonly id: string
  readonly name: string
  readonly setup: string
  readonly bug: string
  readonly whyMissed: string
  readonly fix: string
}

const walkthroughs = {
  "fencing-lock": {
    id: "fencing-lock",
    name: "Fencing Lock",
    setup:
      "Two writers (writerA and writerB) acquire a distributed lease that hands out increasing fencing tokens (1, then 2) before writing to shared storage.",
    bug: "writerA gets token 1 and pauses for GC before writing. The lease expires, writerB gets token 2 and writes, then writerA wakes up and storage blindly accepts its stale token 1 after 2.",
    whyMissed:
      "Normal unit tests run writerA to completion before expiring the lease, or mock one fixed timer order, so writerA never resumes right after writerB's write.",
    fix: "Storage records the highest accepted token (storageFence) and rejects any write with token < storageFence, making late writes from paused lease holders harmless.",
  },
  "token-refresh": {
    id: "token-refresh",
    name: "Token Refresh Stampede",
    setup:
      "Two concurrent API calls (reqA and reqB) both hit 401 Unauthorized against an OAuth server whose refresh tokens are single-use (rt-1 rotates to rt-2).",
    bug: "Both callers read clientToken = 'rt-1' before either refresh finishes. The first rotates rt-1 to rt-2; the second sends the already-spent rt-1, triggering reuse detection and revoking the session.",
    whyMissed:
      "Single-request tests only simulate one 401 at a time, and naive async tests resolve the first mock refresh before starting the second call.",
    fix: "A refreshInFlight flag makes concurrent callers wait on the one active refresh (check.waitUntil) and adopt the newly rotated token instead of re-sending rt-1.",
  },
  "optimistic-ui": {
    id: "optimistic-ui",
    name: "Optimistic UI Race",
    setup:
      'A user types "fork" (req1) and keeps typing "forkscript" (req2), starting two concurrent search requests that both update displayedFor.',
    bug: 'Network jitter delays req1. req2 finishes first and renders "forkscript", then the slower req1 arrives and overwrites the screen with stale "fork" results.',
    whyMissed:
      "Local dev servers and mocked fetches almost always resolve in the exact order they were sent (req1 before req2), hiding out-of-order responses.",
    fix: "Each request captures its requestId and ignores its response whenever requestId !== latestRequestId, so older responses can never clobber newer input.",
  },
  "cache-stampede": {
    id: "cache-stampede",
    name: "Cache Invalidation Race",
    setup:
      "A reader misses the cache and loads v1 from the database while a writer updates the database to v2 and invalidates the cache.",
    bug: "reader loads v1 and yields before writing the cache. writer updates the DB to v2 and clears the cache, then reader resumes and writes stale v1 back into the cache.",
    whyMissed:
      "The gap between a DB read and cache write is tiny under light load, and sequential tests finish reading and populating before running the update.",
    fix: "Invalidation raises a minCacheVersion watermark (v2). When reader resumes, the cache rejects v1 because loaded.version < minCacheVersion.",
  },
  "webhook-saga": {
    id: "webhook-saga",
    name: "Webhook Saga",
    setup:
      "At-least-once payment and refund webhooks can arrive duplicated or out of order alongside a fulfillment worker that retries if it crashes before acknowledging.",
    bug: "A duplicate refund webhook refunds twice, a crash before ack ships twice, or fulfillment still ships after a refund already cancelled the order.",
    whyMissed:
      "Happy-path integration tests deliver each webhook once in order (payment then ship) and rarely inject a crash right between shipping and acknowledging.",
    fix: "Handlers check order.cancelled before shipping and track 'ship' and 'refund' in seenKeys so retries and duplicate deliveries become safe no-ops.",
  },
  "outbox-relay": {
    id: "outbox-relay",
    name: "Transactional Outbox",
    setup:
      "An outbox relay publishes order-17 to a broker queue, and two consumer workers (worker1 and worker2) claim messages and charge the payment sink.",
    bug: "Either the relay restarts before marking the row sent (publishing twice) or a worker hits a visibility timeout so the broker redelivers order-17, charging twice.",
    whyMissed:
      "Standard queue tests deliver each message once and never split a relay crash or lease expiry across two concurrent consumer workers.",
    fix: "The payment sink checks and inserts eventId into chargedEvents atomically before charging, deduplicating every redelivery across both workers.",
  },
  "child-cancel": {
    id: "child-cancel",
    name: "Child Task Cancellation",
    setup:
      "A parent starts workerA in generation 1, then may cancel the scope (generation 2) and optionally spawn a replacement scope with workerB (generation 3).",
    bug: "workerA's in-flight work finishes after cancellation or replacement, blindly flipping scopeState back to 'active' and overwriting committedGeneration with gen 1.",
    whyMissed:
      "Fast mocks complete child tasks before the parent cancels, or test cancellation without letting the old child's callback still arrive afterward.",
    fix: "Every completion checks both scopeState === 'active' and childGeneration === generation before committing, dropping stale work from cancelled or older scopes.",
  },
  "bank-transfer": {
    id: "bank-transfer",
    name: "Async Bank Transfer",
    setup:
      "Plain async/await code runs transfer() (-30 checking, +30 savings) and deposit() (+20 checking) together with Promise.all, starting from 100 (must total 120).",
    bug: "transfer() reads before = 100 and pauses at await. deposit() adds +20 (checking = 120), then transfer() resumes and writes before - 30 = 70, wiping out the deposit.",
    whyMissed:
      "Node and browsers drain microtasks in one fixed FIFO order, so a single test run often misses the losing interleaving across await points.",
    fix: "Both operations chain onto one lock promise (lock = lock.then(work)), serializing the read-modify-write so deposit() cannot slip between transfer()'s read and write.",
  },
} satisfies Record<string, ScenarioWalkthrough>

export const walkthroughOf = (id: string) =>
  Object.values(walkthroughs).find((walkthrough) => walkthrough.id === id) ?? walkthroughs["fencing-lock"]

export const handlerLines = (strategy: Strategy, event: TraceEvent | undefined) => {
  const fork = event?.kind === "schedule" || event?.kind === "async" || event?.kind === "choice"
  const branching = strategy === "bfs" ? "    queue.value.push(item)" : "    expand(item)"

  return [
    { text: "const Search = Fx.define<{", active: false },
    { text: "  branch(request: BranchRequest): number", active: false },
    { text: "  prune(): never", active: false },
    { text: '}>("Search", { lexical: true })', active: false },
    { text: "Fx.use(Fx.handler(Search, {", active: false },
    { text: "  branch({ optionCount }, continuation) {", active: fork },
    { text: "    const item = { optionCount, continuation }", active: fork },
    { text: branching, active: fork },
    { text: "  },", active: false },
    { text: "  prune(k) { k.abort() }", active: event?.kind === "assert" },
    { text: "})).run(() => runModel(Search, loadModel, hooks))", active: event?.kind === "step" },
    { text: "function expand({ optionCount, continuation }) {", active: false },
    { text: "  for (let i = 0; i < optionCount; i++) {", active: false },
    { text: "    if (stopped.value) break", active: false },
    { text: "    continuation.resume(i)", active: fork },
    { text: "  }", active: false },
    { text: "}", active: false },
    ...(strategy === "bfs"
      ? [
          { text: "while (queue.value.length && !stopped.value) {", active: false },
          { text: "  expand(queue.value.shift())", active: false },
          { text: "}", active: false },
        ]
      : []),
  ]
}
