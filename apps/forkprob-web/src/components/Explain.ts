import { Mount } from "@effect/ui"
import { Effect, Queue, Stream } from "effect"

/**
 * Contextual "Explain This" guidance for forkprob: inline `?` explain buttons with viewport-clamped anchored
 * popovers, a global `? Explain` X-ray guide overlay, and clear per-preset probabilistic scenario descriptions.
 *
 * Every explanation speaks in plain, human prose (no internal engine jargon), connecting the visual encodings on
 * screen directly to ForkScript's `Fx.define`, `p.*` choices/observations, and multi-shot `k.resume` vs sampling.
 */
import type { BayesKind, DemoId } from "#domain/Demos"
import type { EngineMode } from "#domain/Engine"

import { AppMessage, ExplainTopic } from "../AppMessage.ts"
import type { H } from "./Plate.ts"

export { ExplainTopic }

export interface ExplainEntry {
  readonly eyebrow: string
  readonly title: string
  readonly lookingAt: string
  readonly forkscript: string
  readonly tryThis: string
}

export interface ExplainContext {
  readonly demo: DemoId
  readonly engine: EngineMode
  readonly bayesKind: BayesKind
}

/**
 * Plain-English scenario question shown beneath each preset's figure caption so a newcomer immediately knows the real
 * probabilistic question being solved. Never clipped or truncated.
 */
export const scenarioQuestion = (demo: DemoId, bayesKind: BayesKind): string => {
  switch (demo) {
    case "wordle":
      return "Given the clue colors on the board, what is the probability of each remaining five-letter word — and which next guess narrows them fastest?"
    case "sonar":
      return "A hidden submarine moves across an 8×8 grid between noisy distance pings — where is it most likely hiding right now?"
    case "bayes":
      return bayesKind === "medical"
        ? "When a rare condition is tested, how much do positive test results shift the real probability that a patient is sick?"
        : "After you pick a door and the host reveals a goat behind another, how do the odds shift between staying and switching?"
    case "trueskill":
      return "From a short list of match results and win margins, what is the likely skill tier (1–7) of each player?"
  }
}

/** Concise one-sentence X-ray callouts shown when global `? Explain` guide mode is active. */
export interface XrayCopy {
  readonly num: string
  readonly title: string
  readonly body: string
  readonly topic: ExplainTopic
}

export const xrayCopyFor = (
  ctx: ExplainContext
): Record<"solver" | "telemetry" | "primary" | "trace" | "model", XrayCopy> => ({
  solver: {
    num: "1",
    title: "Solver Switch",
    body: "Swap between Exact branching, Importance sampling, and a Particle filter without changing a single line of model code.",
    topic: "solver",
  },
  telemetry: {
    num: "2",
    title: "Live Run Readouts",
    body: "Tracks surviving prior probability, pruned paths, remaining uncertainty in bits, and solver work on every update.",
    topic: "telemetry",
  },
  primary: {
    num: "3",
    title:
      ctx.demo === "wordle"
        ? "Clue Board & Posterior"
        : ctx.demo === "sonar"
          ? "Bathymetric Heatmap & Controls"
          : ctx.demo === "bayes"
            ? ctx.bayesKind === "medical"
              ? "Prior vs. Posterior Test"
              : "Monty Hall Doors & Odds"
            : "Match Ledger & Skill Curves",
    body:
      ctx.demo === "wordle"
        ? "Set a secret word to auto-score guesses as the solver zeros in, or use Manual colors to cycle tiles for an external Wordle."
        : ctx.demo === "sonar"
          ? "Click any cell to drop a noisy distance ping; deeper blue marks where the submarine is most likely hiding."
          : ctx.demo === "bayes"
            ? "Compare dashed starting priors against solid blue posteriors as you tune the evidence controls."
            : "Flip winners or toggle win margins in the ledger to watch all four players' skill curves re-rank live.",
    topic: "primary",
  },
  trace: {
    num: "4",
    title:
      ctx.engine === "exact"
        ? "Decision & Pruning Tree"
        : ctx.engine === "importance"
          ? "Sampling Convergence"
          : "Particle Filter Ancestry",
    body:
      ctx.engine === "exact"
        ? "Every blue branch survives the evidence (thicker = higher probability); red stumps stop the instant an observation fails."
        : ctx.engine === "importance"
          ? "Tracks how weighted random sample estimates stabilize over 600 draws alongside effective sample size."
          : "Shows live particle copies splitting and dropping at each observation checkpoint, with ESS bars underneath.",
    topic: "trace",
  },
  model: {
    num: "5",
    title: "Unchanged Model Code",
    body: "Ordinary TypeScript with highlighted p.* calls — the exact same lines execute under all three solvers, and you can edit them live.",
    topic: "model",
  },
})

/** Accessible label for each inline `?` button so screen readers and tests identify every trigger clearly. */
export const explainTriggerLabel = (topic: ExplainTopic, ctx: ExplainContext): string => {
  switch (topic) {
    case "solver":
      return "Explain the solver switch"
    case "telemetry":
      return "Explain live run readouts"
    case "primary":
      return ctx.demo === "wordle"
        ? "Explain the Wordle board and surviving answers"
        : ctx.demo === "sonar"
          ? "Explain the sonar heatmap"
          : ctx.demo === "bayes"
            ? "Explain prior vs. posterior bars"
            : "Explain player skill curves"
    case "evidence":
      return ctx.demo === "wordle"
        ? "Explain probability bars and info gain"
        : ctx.demo === "sonar"
          ? "Explain sonar steps and sensor noise"
          : ctx.demo === "bayes"
            ? "Explain the Bayes and Monty Hall controls"
            : "Explain the match ledger controls"
    case "trace":
      return ctx.engine === "exact"
        ? "Explain the decision tree"
        : ctx.engine === "importance"
          ? "Explain the convergence trace"
          : "Explain the particle filter chart"
    case "model":
      return "Explain the probabilistic model code"
  }
}

/** Rich three-part explainer card for every pane and concept, adapted to the active demo and solver. */
export const explainEntryFor = (topic: ExplainTopic, ctx: ExplainContext): ExplainEntry => {
  switch (topic) {
    case "solver":
      return {
        eyebrow: "SOLVER SWITCH",
        title: "Exact vs. Importance vs. Particles",
        lookingAt:
          "Three ways to compute the same posterior distribution from one model. Exact explores every possible choice for true mathematical odds. Importance draws 600 weighted random runs. Particles advances many copies in parallel, cloning strong paths and dropping weak ones at each observation.",
        forkscript:
          "ForkScript registers Prob using Fx.define, so every uncertain choice (p.categorical, p.flip, p.uniformInt) and observation (p.observe, p.factor) pauses the model and hands control to the active solver. Exact calls multi-shot k.resume once per branch; Importance resumes once with a random sample; Particles pauses every copy mid-loop so likely hypotheses can multiply.",
        tryThis:
          "Switch from Exact to Importance or Particles now and watch the right-hand trace transform while the model code underneath stays byte-for-byte identical.",
      }
    case "telemetry":
      return {
        eyebrow: "TELEMETRY BAR",
        title: "Reading the Live Run Numbers",
        lookingAt:
          "Surviving Probability (blue) is how much of the starting prior fit every observation — smaller means more surprising evidence. Pruned Paths (red) counts branches ruled out by a failed p.observe check. Uncertainty is remaining entropy in bits (0.00 bits = one answer left; 1.00 bit = a fair coin flip). The last figure shows Run Time, Samples, or Particles.",
        forkscript:
          "As ForkScript explores branches via k.resume and halts impossible ones at p.observe, the solver totals surviving weight, pruned branches, and final entropy directly. Under Exact, “0 · exact proof” proves no path fits the evidence; under samplers, zero survivors signals that the random draws missed.",
        tryThis:
          "Add a clue, ping, or match and watch Uncertainty (bits) fall as the new evidence rules out competing hypotheses.",
      }
    case "primary":
      return primaryEntry(ctx)
    case "evidence":
      return evidenceEntry(ctx)
    case "trace":
      return traceEntry(ctx.engine, ctx.demo)
    case "model":
      return {
        eyebrow: "PROBABILISTIC MODEL",
        title: "Ordinary Code, Swappable Inference",
        lookingAt:
          "This listing shows the exact TypeScript function producing every chart on screen. Vermilion-highlighted calls (p.categorical, p.flip, p.uniformInt, p.observe, p.factor) mark uncertain choices and evidence; everything else is standard loops, variables, and arithmetic.",
        forkscript:
          "Because Prob is defined through Fx.define, those p.* calls act as pause points whose meaning depends solely on the solver wrapping the run. Multi-shot k.resume turns the same function into an exact enumerator, while one-shot sampling turns it into Monte Carlo inference with zero code changes.",
        tryThis:
          "Click “Edit Model →”, tweak a weight or add a p.observe check, and press Run Model (⌘/Ctrl+Enter) to watch your edit execute live under all three solvers.",
      }
  }
}

const primaryEntry = (ctx: ExplainContext): ExplainEntry => {
  switch (ctx.demo) {
    case "wordle":
      return {
        eyebrow: "FIG. 01 · WORDLE",
        title: "Clue Tiles & Surviving Candidates",
        lookingAt:
          "Each colored tile is a hard clue: gray means absent, ochre means present in another slot, and green means an exact match. Set a Secret word (or click Random and Hide to play blind) to auto-score every guess and watch the solver zero in on it — or leave it on Manual colors to enter tile colors from a real external Wordle. Below the board, each blue bar shows a dictionary word that still satisfies every clue, weighted by how common the word is in English.",
        forkscript:
          "The model draws one hidden word with p.categorical(weights, words) and loops over your clue rows calling p.observe(ok). Under Exact, ForkScript uses multi-shot k.resume to test every candidate word, drops mismatched branches immediately, and normalizes surviving weights to 100%.",
        tryThis:
          "Pick a Secret word (or click Random) and click a suggested next guess to watch auto-scored clues zero in to 100% — or click any tile on the board to switch straight into Manual colors.",
      }
    case "sonar":
      return {
        eyebrow: "FIG. 02 · SONAR",
        title: "Bathymetric Posterior Heatmap",
        lookingAt:
          "Deeper ultramarine cells mark higher posterior probability that the submarine is there right now. Each red dot is a ping and its concentric rings show the noisy range reading (d ± σ), with dashed rings from earlier steps. Under Particles, small ringed dots mark individual live particles.",
        forkscript:
          "The model samples a starting cell with p.uniformInt, loops over time steps drifting via p.categorical, and scores every ping with soft evidence p.factor(fit). Rather than pruning paths outright, ForkScript multiplies each branch's weight by how well its true distance matches the noisy reading.",
        tryThis:
          "Click any cell on the 8×8 grid to drop a new sonar ping and watch the probability cloud tighten where the rings intersect.",
      }
    case "bayes":
      return ctx.bayesKind === "medical"
        ? {
            eyebrow: "FIG. 03 · BASE-RATE TEST",
            title: "Dashed Prior vs. Solid Posterior",
            lookingAt:
              "Each row sets the starting prior (dashed outline bar) directly behind the updated posterior (solid blue bar) after observing positive tests. Because the condition starts rare (1% prevalence), false positives from the healthy majority outnumber true positives — leaving Sick at 15.4% after one positive test.",
            forkscript:
              "The model chooses health status with p.flip(prevalence), simulates each test with p.flip(rate), and enforces positive outcomes via p.observe(positive). Under Exact, multi-shot k.resume enumerates every path and matches the closed-form Bayes' theorem check printed underneath.",
            tryThis:
              "Switch from “1 positive test” to “2 positive tests” and watch the solid blue Sick bar jump from 15.4% to over 76%.",
          }
        : {
            eyebrow: "FIG. 03 · MONTY HALL",
            title: "Prior vs. Conditional Door Odds",
            lookingAt:
              "Every door begins equally likely (the dashed prior: 33.3% for 3 doors, 25% for 4). The solid blue posterior shows where the car is after the host reveals a goat behind another door: your original pick keeps its prior while the remaining closed door absorbs the eliminated door's probability.",
            forkscript:
              "The model hides the car with p.uniformInt, lets the host pick among available goat doors with p.categorical(weights, goats), and conditions on the revealed door using p.observe. Exact enumeration via multi-shot k.resume derives the conditional odds automatically, even with a biased host.",
            tryThis:
              "Slide “Host prefers lowest goat door” to 100% or 0% and watch how host bias shifts the value of switching doors.",
          }
    case "trueskill":
      return {
        eyebrow: "FIG. 04 · TRUESKILL",
        title: "Ranked Skill Posterior Curves",
        lookingAt:
          "Each card plots a player's probability distribution across skill tiers 1–7, ordered from highest to lowest mean (μ ± σ). The dashed curve is the shared starting prior; the solid blue curve and vertical line show the updated posterior after weighing every match in the ledger. Narrower curves (smaller σ) mean greater certainty.",
        forkscript:
          "The model draws each player's tier with p.categorical(prior, tiers) and scores each match result with soft evidence p.factor(Math.log(win * margin)). Under Exact, multi-shot k.resume evaluates all 7⁴ = 2,401 skill pairings and summarizes each player's individual curve.",
        tryThis:
          "Click “⇄ flip winner” on Match 01 and watch Ada and Bayes immediately swap positions in the live ranking.",
      }
  }
}

const evidenceEntry = (ctx: ExplainContext): ExplainEntry => {
  switch (ctx.demo) {
    case "wordle":
      return {
        eyebrow: "POSTERIOR & INFO GAIN",
        title: "Probability Bars & Next-Guess Chips",
        lookingAt:
          "Each row pairs a surviving word's posterior probability with its expected info gain in bits — how much uncertainty guessing that word should eliminate on average. The chips below suggest the strongest next guesses; words in blue are also possible answers themselves.",
        forkscript:
          "Every clue row adds another p.observe(ok) check inside the model's loop. Fewer surviving branches lower the remaining entropy, while the info-gain scorer simulates every possible feedback pattern across the exact or sampled posterior.",
        tryThis:
          "Click any blue candidate chip (or click a word row directly) to append it as your next guess — with a Secret word set, its gray/ochre/green tiles fill in automatically so you can watch the candidate list zero in.",
      }
    case "sonar":
      return {
        eyebrow: "CONDITIONING CONTROLS",
        title: "Movement Steps, Noise σ & Reveal",
        lookingAt:
          "Step Submarine advances time by one step (the sub may hold or move one cell) and drops a fresh ping. Noise σ sets how blurry each distance measurement is: small σ tightens the likelihood rings, while large σ spreads belief gently across cells. Reveal Sub marks the true position in ochre.",
        forkscript:
          "Each step adds another p.categorical drift choice inside the model's loop, growing the branching tree, while Noise σ feeds directly into the Gaussian log-likelihood passed to p.factor(fit). Under Particles, resampling focuses a fixed budget of copies on high-weight trajectories.",
        tryThis:
          "Toggle “Reveal Sub” on, then drag Noise σ down to 0.30 and up to 1.60 to see how sensor precision sharpens or widens the heatmap.",
      }
    case "bayes":
      return {
        eyebrow: "CONDITIONING PARAMETERS",
        title: "Tuning Priors & Observed Evidence",
        lookingAt:
          "Toggle between the Medical Base-Rate Test and Monty Hall, then adjust base rates, test accuracy, door count, or host preference. Every change feeds fresh inputs to the model and immediately recomputes the posterior bars below.",
        forkscript:
          "Slider values set the probabilities passed to p.flip and p.categorical, while p.observe filters out every branch that disagrees with the observed positive tests or opened door — turning forward simulation into backward Bayesian inference.",
        tryThis:
          ctx.bayesKind === "medical"
            ? "Drag Prevalence up from 1.0% to 10.0% to see why base rates dominate screening tests — or switch to Monty Hall and try 4 doors."
            : "Switch between 3 doors and 4 doors, then move “Your pick” to see how the probability mass concentrates on the unopened doors.",
      }
    case "trueskill":
      return {
        eyebrow: "MATCH LEDGER",
        title: "Soft Evidence from Outcomes & Margins",
        lookingAt:
          "Each row is one observed match. Margin toggles between a decisive win (stronger evidence of a wide skill gap) and a close win (consistent with nearly equal players). Flip winner reverses who won that match.",
        forkscript:
          "Rather than hard-eliminating upsets with p.observe, the model calls p.factor(Math.log(win * margin)) to weight every skill pairing softly. Upsets remain possible with lower probability, while decisive victories separate players' curves much more sharply.",
        tryThis:
          "Toggle “margin decisive / close” on Match 01 and click “Add Match” to watch each player's ± σ uncertainty narrow.",
      }
  }
}

const traceEntry = (engine: EngineMode, demo: DemoId): ExplainEntry => {
  switch (engine) {
    case "exact":
      return {
        eyebrow: "EXACT SOLVER TRACE",
        title: "Decision & Pruning Tree",
        lookingAt:
          "Each horizontal row is one probabilistic call listed in the left margin. Blue edges survive every clue — thicker lines carry more posterior probability. Red “× eliminated” stumps show paths cut off immediately by a failed observation. Click any node to read its prior and posterior shares underneath.",
        forkscript:
          "Under Exact, ForkScript handles every p.* choice with multi-shot k.resume, exploring each outcome in its own isolated branch. The instant p.observe(false) triggers, that branch stops cleanly without running the rest of the loop.",
        tryThis:
          "Click any blue or red node in the tree to inspect its exact prior-to-posterior shift in the note directly below.",
      }
    case "importance":
      return {
        eyebrow: "IMPORTANCE SAMPLER TRACE",
        title: "Convergence Over Weighted Samples",
        lookingAt:
          "Each colored line plots an outcome's running probability estimate as random samples accumulate on a log scale (n=1 to n=600). Early wobbles calm down as more samples arrive. Effective Samples shows how many evenly weighted draws this sample set is worth.",
        forkscript:
          "The Importance solver runs the exact same model 600 times, answering each p.* choice with one random draw via k.resume. Runs that fail p.observe are discarded; surviving runs are weighted by their total p.factor score.",
        tryThis:
          "Compare the final percentages on the right edge against Exact in the top solver switch to see how closely 600 samples track exact odds.",
      }
    case "smc":
      return {
        eyebrow: "PARTICLE FILTER TRACE",
        title: "Resampling Ancestry & ESS",
        lookingAt:
          "Checkpoints run left to right (t1, t2, …) across observations. Each thread tracks one live particle copy. Red × marks show low-weight particles being dropped while blue fans show strong particles being cloned. The ESS strip underneath shows Effective Sample Size at each checkpoint.",
        forkscript:
          "At every p.observe or p.factor, ForkScript pauses all running copies mid-loop so the solver can compare weights together. Weak particles stop and strong ones are duplicated at that exact line before every survivor resumes to the next step.",
        tryThis:
          demo === "sonar"
            ? "Click “Step Submarine” or drop a new ping on the grid to watch new checkpoints appear and particles cluster around the moving sub."
            : "Switch to 02 Sonar under Particles and click “Step Submarine” to watch new checkpoints appear as particles track the moving sub.",
      }
  }
}

/**
 * Positions the fixed explain popover beside its `[data-explain-trigger="<topic>"]` button, clamped strictly inside
 * the viewport on both desktop and mobile (zero clipping), and listens for `Escape` to dismiss.
 */
export const PositionExplainPopover = Mount.makeStream(
  "PositionExplainPopover",
  { args: { topic: ExplainTopic } },
  (popover: HTMLElement, { topic }) =>
    Stream.callback<"escape">(
      Effect.fnUntraced(function* (queue) {
        const win = popover.ownerDocument.defaultView
        const place = () => {
          if (win === null) return
          const trigger = popover.ownerDocument.querySelector(`[data-explain-trigger="${topic}"]`)
          const vw = win.innerWidth
          const vh = win.innerHeight
          const margin = 12
          const gap = 10
          const rect = popover.getBoundingClientRect()
          const width = Math.min(rect.width || 360, vw - margin * 2)
          const height = Math.min(rect.height || 260, vh - margin * 2)

          if (trigger === null) {
            const left = Math.max(margin, (vw - width) / 2)
            const top = Math.max(margin, Math.min(vh - margin - height, 84))
            popover.style.left = `${Math.round(left)}px`
            popover.style.top = `${Math.round(top)}px`
            popover.setAttribute("data-placement", "center")
            return
          }

          const t = trigger.getBoundingClientRect()
          const spaceBelow = vh - t.bottom - margin
          const spaceAbove = t.top - margin
          let placement: "bottom" | "top" | "center" = "bottom"
          let top: number
          if (spaceBelow >= height + gap || spaceBelow >= spaceAbove) {
            placement = "bottom"
            top = Math.min(vh - margin - height, t.bottom + gap)
          } else {
            placement = "top"
            top = Math.max(margin, t.top - gap - height)
          }
          top = Math.max(margin, Math.min(vh - margin - height, top))

          const preferRight = t.left + t.width / 2 > vw * 0.55
          const rawLeft = preferRight ? t.right - width + 10 : t.left - 10
          const left = Math.max(margin, Math.min(vw - margin - width, rawLeft))
          const arrowX = Math.max(18, Math.min(width - 18, t.left + t.width / 2 - left))

          popover.style.left = `${Math.round(left)}px`
          popover.style.top = `${Math.round(top)}px`
          popover.style.setProperty("--arrow-x", `${Math.round(arrowX)}px`)
          popover.setAttribute("data-placement", placement)
        }

        const onKeyDown = (event: KeyboardEvent) => {
          if (event.key === "Escape") {
            event.preventDefault()
            Queue.offerUnsafe(queue, "escape")
          }
        }

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            place()
            if (win !== null) {
              win.requestAnimationFrame(place)
              win.addEventListener("resize", place, { passive: true })
              win.addEventListener("scroll", place, { passive: true, capture: true })
              win.addEventListener("keydown", onKeyDown)
            }
          }),
          () =>
            Effect.sync(() => {
              if (win !== null) {
                win.removeEventListener("resize", place)
                win.removeEventListener("scroll", place, true)
                win.removeEventListener("keydown", onKeyDown)
              }
            })
        )
      })
    )
)

/** Listens for `Escape` while global `? Explain` guide mode is active (when no popover is open on top of it). */
export const ExplainEscape = Mount.makeStream("ExplainEscape", {}, (node: HTMLElement) =>
  Stream.callback<"escape">(
    Effect.fnUntraced(function* (queue) {
      const win = node.ownerDocument.defaultView
      if (win === null) return
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          event.preventDefault()
          Queue.offerUnsafe(queue, "escape")
        }
      }
      yield* Effect.acquireRelease(
        Effect.sync(() => win.addEventListener("keydown", onKeyDown)),
        () => Effect.sync(() => win.removeEventListener("keydown", onKeyDown))
      )
    })
  )
)

/** Subtle, high-contrast circular `?` icon button placed on every major pane and concept. */
export const ExplainButton = (
  h: H,
  options: {
    readonly topic: ExplainTopic
    readonly label: string
    readonly active: boolean
    readonly compact?: boolean
  }
) =>
  h.button
    .class("explain-btn", options.active && "is-open", options.compact && "is-compact")
    .attrs({
      type: "button",
      "data-explain-trigger": options.topic,
      "aria-label": options.label,
      "aria-expanded": options.active ? "true" : "false",
      "aria-haspopup": "dialog",
      title: options.label,
    })
    .on("click", AppMessage.ToggledExplainTopic({ topic: options.topic }))
    .children("?")

/** Compact X-ray callout card docked cleanly to a major region when global `? Explain` is ON. */
export const XrayCallout = (
  h: H,
  options: {
    readonly copy: XrayCopy
    readonly pointer?: "up" | "down"
  }
) =>
  h.div
    .class("xray-card", options.pointer === "up" && "xray-point-up", options.pointer === "down" && "xray-point-down")
    .attrs({
      "data-xray": options.copy.topic,
      role: "note",
    })
    .children(
      h.div.class("xray-card-head").children(
        h.span.class("xray-num").attr("aria-hidden", "true").children(options.copy.num),
        h.strong.class("xray-title").children(options.copy.title),
        h.button
          .class("xray-more")
          .attrs({
            type: "button",
            "data-xray-detail": options.copy.topic,
            "aria-label": `Deep dive: ${options.copy.title}`,
          })
          .on("click", AppMessage.ToggledExplainTopic({ topic: options.copy.topic }))
          .children("Details →")
      ),
      h.p.class("xray-body").children(options.copy.body)
    )

/** Top banner shown when global `? Explain` X-ray guide mode is active. */
export const ExplainGuideBar = (h: H, ctx: ExplainContext, hasPopover: boolean) => {
  const xray = xrayCopyFor(ctx)
  const bar = h.section
    .class("explain-guide")
    .attrs({ id: "explain-guide", "aria-label": "Screen guide overlay" })
    .children(
      h.div
        .class("explain-guide-bar")
        .children(
          h.div
            .class("explain-guide-lead")
            .children(
              h.span.class("explain-guide-badge").children("GUIDE"),
              h.span
                .class("explain-guide-text")
                .children(
                  "Five key regions are highlighted below. Click any Details link or ? icon for a full breakdown, or press Esc to close."
                )
            ),
          h.button
            .class("btn", "btn-small", "explain-guide-close")
            .attrs({ id: "close-explain-guide", type: "button" })
            .on("click", AppMessage.ToggledExplainGuide())
            .children("Done (Esc)")
        ),
      h.div
        .class("xray-strip")
        .children(
          XrayCallout(h, { copy: xray.solver, pointer: "up" }),
          XrayCallout(h, { copy: xray.telemetry, pointer: "down" })
        )
    )
  // When a popover is open on top of the guide, the popover handles Escape first; otherwise the guide bar does.
  return hasPopover ? bar : bar.onMount(ExplainEscape().pipe(Mount.map(() => AppMessage.ClosedExplain())))
}

/** Crisp, anchored popover card opened by any inline `?` button or X-ray "Details →" link. */
export const ExplainPopover = (h: H, topic: ExplainTopic, ctx: ExplainContext) => {
  const entry = explainEntryFor(topic, ctx)
  return h.div.class("explain-layer").children(
    h.div
      .class("explain-backdrop")
      .attrs({ id: "explain-backdrop", "aria-hidden": "true" })
      .on("click", AppMessage.ClosedExplain()),
    h.div
      .class("explain-popover")
      .key(topic)
      .attrs({
        id: "explain-popover",
        role: "dialog",
        "aria-modal": "false",
        "aria-labelledby": "explain-popover-title",
        "data-explain-topic": topic,
      })
      .onMount(PositionExplainPopover({ topic }).pipe(Mount.map(() => AppMessage.ClosedExplain())))
      .children(
        h.div
          .class("explain-pop-head")
          .children(
            h.div
              .class("explain-pop-titles")
              .children(
                h.p.class("explain-pop-eyebrow").children(entry.eyebrow),
                h.h3.class("explain-pop-title").attr("id", "explain-popover-title").children(entry.title)
              ),
            h.button
              .class("explain-pop-close")
              .attrs({ id: "close-explain-popover", type: "button", "aria-label": "Close explanation" })
              .on("click", AppMessage.ClosedExplain())
              .children("×")
          ),
        h.div
          .class("explain-pop-body")
          .children(
            h.div
              .class("explain-pop-section")
              .children(
                h.h4.class("explain-pop-label").children("WHAT YOU'RE LOOKING AT"),
                h.p.class("explain-pop-text").children(entry.lookingAt)
              ),
            h.div
              .class("explain-pop-section")
              .children(
                h.h4.class("explain-pop-label").children("WHAT FORKSCRIPT IS DOING HERE"),
                h.p.class("explain-pop-text").children(entry.forkscript)
              ),
            h.div
              .class("explain-pop-section", "is-try")
              .children(
                h.h4.class("explain-pop-label").children("TRY THIS"),
                h.p.class("explain-pop-text").children(entry.tryThis)
              )
          )
      )
  )
}
