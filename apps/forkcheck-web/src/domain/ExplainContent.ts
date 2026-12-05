/**
 * Plain-English contextual guidance for forkcheck: per-scenario 4-step walkthroughs,
 * pane-level "?" popover guides, and the 4-region X-ray screen guide.
 */

export interface ScenarioWalkthrough {
  readonly id: string
  readonly name: string
  readonly setup: string
  readonly bug: string
  readonly whyMissed: string
  readonly fix: string
}

export interface ExplainRow {
  readonly badge: string
  readonly tone?: "blue" | "amber" | "purple" | "green" | "red" | "mono" | "accent"
  readonly glyph?: string
  readonly label?: string
  readonly text: string
}

export interface ExplainTopicContent {
  readonly title: string
  readonly lead: string
  readonly rows: ReadonlyArray<ExplainRow>
  readonly note?: string
}

export interface XrayRegion {
  readonly number: string
  readonly area: "editor" | "verdict" | "tree" | "inspector"
  readonly title: string
  readonly summary: string
  readonly tip: string
}

export const SCENARIO_WALKTHROUGHS: Readonly<Record<string, ScenarioWalkthrough>> = {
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
}

const FALLBACK_WALKTHROUGH = SCENARIO_WALKTHROUGHS["fencing-lock"]!

export const walkthroughOf = (scenarioId: string): ScenarioWalkthrough =>
  SCENARIO_WALKTHROUGHS[scenarioId] ?? FALLBACK_WALKTHROUGH

export const EXPLAIN_EDITOR: ExplainTopicContent = {
  title: "Model Code & ForkScript API",
  lead: "You are looking at real mutable TypeScript. ForkScript runs it inside an algebraic-effect VM that forks copy-on-write heap snapshots at every concurrency point — no thread mocks needed.",
  rows: [
    {
      badge: "check.spawn",
      tone: "mono",
      text: "Starts a concurrent actor (like a worker or request) that the scheduler can interleave with other actors.",
    },
    {
      badge: "check.watch",
      tone: "mono",
      text: "Records shared variables at every step so you can inspect heap state and diffs in the inspector.",
    },
    {
      badge: "check.step",
      tone: "mono",
      text: "Logs a human-readable event into the timeline and swimlane trace.",
    },
    {
      badge: "check.yield / check.waitUntil",
      tone: "mono",
      text: "Pauses the current actor so the VM can explore letting another actor run before this one resumes.",
    },
    {
      badge: "check.maybe / check.choose",
      tone: "mono",
      text: "Branches the search into every outcome (for example, GC pause happens vs. does not happen).",
    },
    {
      badge: "check.assert",
      tone: "mono",
      text: "Checks the safety invariant. If any reachable schedule fails it, forkcheck stops and hands you the exact trace.",
    },
  ],
  note: "Edit any line and press Run Check (or let Live check run) — colored actor pins on the right edge show where each actor is paused on the selected step.",
}

export const EXPLAIN_VERDICT: ExplainTopicContent = {
  title: "Verdict, Find All & Compare Fix",
  lead: "By default, forkcheck runs a breadth-first search and stops on the shortest failing schedule it finds so feedback stays instant.",
  rows: [
    {
      badge: "First bug (default)",
      tone: "red",
      text: "Stops as soon as one assertion fails (for example after 13 branches), giving you the minimal counterexample right away.",
    },
    {
      badge: "Find All Bugs",
      tone: "amber",
      text: "Keeps exploring past the first failure (up to the search budget), tallies every failing vs. passing path, and lights up a failure heatmap on the tree.",
    },
    {
      badge: "Compare Fix →",
      tone: "green",
      text: "Switches to the fixed variant of this scenario and highlights the changed lines in the editor gutter so you can verify 0 bugs across every explored path.",
    },
    {
      badge: "Copy replay",
      tone: "mono",
      text: "Copies the exact branch decisions (like 0,1,0,0) so you can replay this counterexample deterministically.",
    },
  ],
}

export const EXPLAIN_TREE: ExplainTopicContent = {
  title: "Reading the Decision Tree",
  lead: "Each root-to-leaf path is one concrete schedule the ForkScript VM explored. Click any node to inspect its state, or click a + badge to expand a collapsed subtree.",
  rows: [
    {
      badge: "sched",
      glyph: "S",
      tone: "blue",
      text: "Scheduler fork — the VM branches on which runnable actor gets the next turn.",
    },
    {
      badge: "choice",
      glyph: "?",
      tone: "amber",
      text: "Nondeterministic choice (check.maybe / check.choose) — explores both fault and normal outcomes.",
    },
    {
      badge: "async",
      glyph: "A",
      tone: "purple",
      text: "Async await fork — explores alternate Promise microtask resumption orders.",
    },
    {
      badge: "pass",
      glyph: "✓",
      tone: "green",
      text: "Passing leaf — this schedule finished with every assertion holding.",
    },
    {
      badge: "fail",
      glyph: "✗",
      tone: "red",
      text: "Failing leaf — this schedule broke an assertion or deadlocked.",
    },
    {
      badge: "Glowing path",
      tone: "accent",
      text: "Highlights the active counterexample and playhead step synced with the code editor and inspector.",
    },
    {
      badge: "Tree | Timeline",
      tone: "mono",
      text: "Tree shows the branching graph; Timeline flattens the active path into a vertical list of forks with clickable sibling branches.",
    },
  ],
}

export const EXPLAIN_SWIMLANE: ExplainTopicContent = {
  title: "Reading the Swimlane",
  lead: "The swimlane unrolls one selected path from top to bottom so you can read the exact race step by step.",
  rows: [
    {
      badge: "Columns",
      tone: "blue",
      text: "Each column is one concurrent actor. Cards inside a column show what that actor did at each check.step.",
    },
    {
      badge: "SCHEDULER / CHOICE",
      tone: "amber",
      text: "Full-width banners mark where the VM forked — choosing which actor ran next or injecting a fault.",
    },
    {
      badge: "Lockstep ← →",
      tone: "accent",
      text: "Click any row or press Left/Right arrow keys to move the code highlight, actor stack pins, and inspector together.",
    },
  ],
}

export const EXPLAIN_INSPECTOR: ExplainTopicContent = {
  title: "Reading the Inspector",
  lead: "Freezes the ForkScript VM right at the selected node or trace step so you can see both shared memory and every paused actor.",
  rows: [
    {
      badge: "LEAF / FORK INSPECTOR",
      tone: "mono",
      text: "Shows why this branch ended (or forked), its depth, a Ln jump straight to the code, and Open in Swimlane → to step through the full race.",
    },
    {
      badge: "WATCHED STATE",
      tone: "blue",
      text: "Live heap snapshot from check.watch(...). Fields that changed on this step show before → after diffs.",
    },
    {
      badge: "ACTOR STACKS",
      tone: "amber",
      text: "Every concurrent actor's frozen call stack (running, yielded, waiting, or done), its paused line number, and the local variables it is holding right at the failure.",
    },
  ],
}

export const XRAY_REGIONS: ReadonlyArray<XrayRegion> = [
  {
    number: "1",
    area: "editor",
    title: "Scenario & Model Code",
    summary:
      "Real mutable TypeScript actors using check.spawn, check.yield, check.maybe, and check.assert. ForkScript snapshots the VM heap at every fork instead of mocking threads.",
    tip: "Click Walkthrough above the code for The Setup → The Bug → The Fix.",
  },
  {
    number: "2",
    area: "verdict",
    title: "Verdict & Search Controls",
    summary:
      "Initial search stops at the shortest counterexample for speed. Toggle Find All Bugs to map every failure, or click Compare Fix → to verify the fix passes.",
    tip: "Switch between Decision Tree (all branches) and Swimlane (one trace).",
  },
  {
    number: "3",
    area: "tree",
    title: "Decision Tree & Swimlane",
    summary:
      "Blue S = scheduler fork, yellow ? = fault/choice, green ✓ = pass, red ✗ = failure. The glowing path traces the active counterexample in lockstep with Play.",
    tip: "Click any node to inspect it, or switch Tree | Timeline in the bar.",
  },
  {
    number: "4",
    area: "inspector",
    title: "Frozen Heap & Actor Stacks",
    summary:
      "WATCHED STATE shows live heap variables and diffs; ACTOR STACKS freezes each actor's paused call stack, line number, and local variables right at the failure.",
    tip: "Click any Ln badge or Open in Swimlane → to trace how the race unfolded.",
  },
]
