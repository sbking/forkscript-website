/**
 * Contextual explainer copy for Forkgen: every inline `?` popover and the four-region `? Explain` blueprint guide.
 *
 * All prose is sheet-aware so a first-time visitor looking at Dungeon, Pipes, Circuit, or Shift Roster gets direct
 * guidance on the exact symbols, controls, and ForkScript primitives (`Fx.define`, `Fx.use`, `k.resume`,
 * `k.abort`, `Fx.shared`) driving what is on screen.
 */
import type { SheetId } from "./Sheet.ts"

export type ExplainTopic = "overview" | "seed" | "plate" | "replay" | "constraints" | "summary" | "code"

export type SymbolTone = "cyan" | "vermilion" | "chalk" | "dim"

export interface ExplainSymbol {
  readonly badge: string
  readonly text: string
  readonly tone: SymbolTone
}

export interface ExplainTopicContent {
  readonly title: string
  readonly lookingAt: string
  readonly symbols?: ReadonlyArray<ExplainSymbol>
  readonly forkscript: string
  readonly tryThis: string
}

export interface XrayRegion {
  readonly area: "plate" | "replay" | "controls" | "summary"
  readonly number: string
  readonly title: string
  readonly summary: string
  readonly tip: string
}

const sheetOverview: Readonly<Record<SheetId, ExplainTopicContent>> = {
  dungeon: {
    title: "01 · Lock-and-Key Dungeon",
    lookingAt:
      "An 11 × 8 dungeon blueprint solved from top to bottom as plain JavaScript. The generator places a locked gate, key alcove, optional vault detour, and carved corridors so a player can reach the key before the gate and walk at least 14 moves from ENTRY to EXIT.",
    forkscript:
      "Inside generate(gen, config), the code mutates one ordinary cells array and route list. Every gen.choose() or gen.sample() performs a Search.choose effect, where solver.handler.js calls k.resume(value) to fork into a copy-on-write world. When a rule fails, gen.fail() rewinds every carved corridor automatically.",
    tryThis:
      "Click Watch Replay below the plate to watch branches carve corridors, hit dead ends, and rewind — or flip Seal All Corridors to see an impossibility proof.",
  },
  wfc: {
    title: "02 · Pipe Network Blueprint",
    lookingAt:
      "A 9 × 7 Wave Function Collapse pipe layout connecting the left INLET valve to the right OUTLET port. Each tile collapses from a set of compatible pipe shapes until every joint seals cleanly with continuous pressurized flow and no open dead-end caps.",
    forkscript:
      "Constraint propagation mutates the domains and cells arrays in place inside a normal while loop. Whenever a collapsed tile cuts off flow or creates an unpressurized loop, gen.fail() rewinds the branch and restores the entire superposition grid without a single line of cloning or undo code.",
    tryThis:
      "Turn Ghosts on in the replay bar and step across an orange conflict tick to watch collapsed pipe sections revert back to candidate counts.",
  },
  pcb: {
    title: "03 · Circuit Trace Router",
    lookingAt:
      "A 10 × 8 copper circuit board routing five nets (A through E) between their color-coded pads without crossing on the same layer, respecting a central 2 × 2 keep-out zone and a strict per-net via budget.",
    forkscript:
      "Each net picks a routing style (direct, north, south, or via) with gen.sample() and lays copper straight into cells and traces. If a later net gets boxed in, gen.fail() rewinds earlier nets' copper and vias automatically so an earlier net can try a different detour.",
    tryThis:
      "Toggle Zero-Via Crossover (Prove Impossible) on the right to force net A across the board with zero vias and watch ForkScript prove net E cannot cross.",
  },
  roster: {
    title: "04 · Hospital Shift Roster",
    lookingAt:
      "A 7-day, 14-shift schedule (Day and Night) assigning two of six clinicians to every shift while honoring seeded leave blocks, LEAD day coverage, ICU night coverage, no back-to-back shifts, and a two-shift rest buffer after any night shift.",
    forkscript:
      "The generator loops shift by shift, mutating both the schedule cells array and each clinician's shiftsWorked counter. Every gen.choose('crew', ...) forks a copy-on-write world via k.resume(); lookahead dead ends call gen.fail(), rewinding both schedule cells and shift counts together.",
    tryThis:
      "Switch to the Generator Code tab to see how short the imperative scheduling loop is, then toggle Cap 1 Shift / Person to prove 6 single-shift staff cannot fill 28 seats.",
  },
}

const sheetPlate: Readonly<Record<SheetId, ExplainTopicContent>> = {
  dungeon: {
    title: "Reading the Dungeon Plate",
    lookingAt:
      "Each cell on the A–K × 1–8 grid is drawn straight from the generator's snapshot at the active replay step. The cyan trace is the solved route; vermilion washes show cells where failed worlds collided with a rule.",
    symbols: [
      { badge: "E / X", text: "ENTRY and EXIT portals on opposite walls.", tone: "chalk" },
      { badge: "K / G / V", text: "Key Alcove, Locked Gate on column H, and optional Vault detour.", tone: "chalk" },
      {
        badge: "CYAN LINE",
        text: "Verified walkable path (or candidate path while scrubbing mid-search).",
        tone: "cyan",
      },
      {
        badge: "HATCH / ×N",
        text: "Diagonal hatch is masonry; dense cross-hatch is bedrock; orange ×N counts conflicts at that cell.",
        tone: "vermilion",
      },
    ],
    forkscript:
      "gen.track(cells, [route]) registers the mutable arrays so the solver captures a snapshot at each Search.choose and Search.fail. Because k.resume() isolates every branch, the plate can replay both winning routes and abandoned dead ends faithfully.",
    tryThis:
      "Toggle Ghosts on and click any bar in Dead-End Conflicts to freeze right before a rewind and inspect the exact cells ForkScript is about to erase.",
  },
  wfc: {
    title: "Reading the Pipe Blueprint",
    lookingAt:
      "Each cell on the A–I × 1–7 grid shows either a collapsed double-walled pipe tile or (mid-replay) its remaining candidate count before collapse. Pressurized pipes connected to the INLET glow cyan.",
    symbols: [
      {
        badge: "INLET / OUT",
        text: "Left supply valve and right discharge port that flow must connect.",
        tone: "chalk",
      },
      { badge: "CYAN PIPE", text: "Pressurized conduit carrying continuous flow from INLET to OUTLET.", tone: "cyan" },
      {
        badge: "NUMBERS",
        text: "Uncollapsed tile entropy (how many legal pipe shapes still fit) shown mid-replay.",
        tone: "dim",
      },
      {
        badge: "ORANGE ×N",
        text: "Cells where collapsing a tile cut off pressure or created an isolated loop.",
        tone: "vermilion",
      },
    ],
    forkscript:
      "The generator runs plain imperative constraint propagation over domains. When pressure fails to reach the outlet, gen.fail() rolls back both the collapsed tile and every neighbor domain narrowed by propagation.",
    tryThis:
      "Scrub backward with the slider to see the numbers (superposition counts) shrink cell by cell as Wave Function Collapse narrows the board.",
  },
  pcb: {
    title: "Reading the Circuit Plate",
    lookingAt:
      "A 10 × 8 copper routing plate with five nets (A–E). Each net connects its two matching pads with an orthogonal trace; drilled vias let a trace hop layers to cross another net safely.",
    symbols: [
      {
        badge: "A–E PADS",
        text: "Color-coded terminal pairs; each pair must be connected by one trace.",
        tone: "chalk",
      },
      {
        badge: "VIA RING",
        text: "Concentric circle (*) where a trace switches layers to avoid a short.",
        tone: "cyan",
      },
      { badge: "KEEP-OUT", text: "Cross-hatched 2 × 2 central exclusion zone forbidden to copper.", tone: "dim" },
      {
        badge: "ORANGE ×N",
        text: "Target pads where a net ran out of clearance and forced a rewind.",
        tone: "vermilion",
      },
    ],
    forkscript:
      "Routing mutates cells and traces in place as each net lays copper. When a later net hits a blockage, gen.fail() clears that branch's traces cleanly so an earlier net can reroute.",
    tryThis:
      "Turn off Max 1 Via Per Net or Protect Central Keep-Out and watch how the conflict heatmap and rewind count drop immediately.",
  },
  roster: {
    title: "Reading the Shift Roster",
    lookingAt:
      "Six clinicians on the rows across 14 shifts (Monday Day through Sunday Night). Each column must seat a two-person crew that satisfies qualification coverage and fatigue recovery rules.",
    symbols: [
      {
        badge: "D / N",
        text: "Day and Night columns for Mon–Sun; bottom ticks verify LEAD/ICU coverage.",
        tone: "cyan",
      },
      { badge: "LEAVE", text: "Hatched blocks are seeded time-off requests that cannot be scheduled.", tone: "dim" },
      {
        badge: "LEAD / ICU",
        text: "Row credentials: Day shifts need a LEAD; Night shifts need ICU staff.",
        tone: "chalk",
      },
      {
        badge: "ORANGE ×N",
        text: "Shifts where lookahead spotted zero legal crews and triggered a rewind.",
        tone: "vermilion",
      },
    ],
    forkscript:
      "assignCrew() mutates both the 6 × 14 cells grid and the shiftsWorked[] count array directly. When lookahead detects an impossible next shift, gen.fail() rewinds both arrays in lockstep with zero manual bookkeeping.",
    tryThis:
      "Click a Dead-End Conflicts row on the right to see the exact shift and clinician constraint that forced the scheduler to backtrack.",
  },
}

export const explainTopicContent = (
  topic: ExplainTopic,
  sheet: SheetId,
  codeFile: "generator" | "solver" = "generator"
): ExplainTopicContent => {
  switch (topic) {
    case "overview":
      return sheetOverview[sheet]
    case "plate":
      return sheetPlate[sheet]
    case "seed":
      return {
        title: "Seed Dial & Verification Status",
        lookingAt:
          "The seed (1–9999) fixes every random shuffle in the generator so layouts are 100% reproducible. The status readout beside it reports what the host verifier concluded: VERIFIED (all rules checked), PROVED IMPOSSIBLE (complete search exhausted every world), SAMPLE EXHAUSTED (sampled options failed without proving impossibility), or CODE ERROR.",
        symbols: [
          { badge: "VERIFIED", text: "Host independently checked every rule on the solved plate.", tone: "cyan" },
          {
            badge: "PROVED IMPOSSIBLE",
            text: "Every legal branch was exhausted — no solution exists for these rules.",
            tone: "vermilion",
          },
          {
            badge: "SAMPLE EXHAUSTED",
            text: "Only sampled candidates (gen.sample) ran out; not a full proof.",
            tone: "vermilion",
          },
        ],
        forkscript:
          "Even the generator's deterministic PRNG state lives inside Fx.use(search), so aborting a branch rewinds the random stream alongside the board. Complete choices use gen.choose(), while bounded heuristics use gen.sample() so the handler knows whether exhaustion is a mathematical proof.",
        tryThis:
          "Click New Seed to explore another layout, then press your browser Back button — the previous seed's switches, plate, and replay position restore with zero re-solving.",
      }
    case "replay":
      return {
        title: "Search Replay, Ticks & Overlays",
        lookingAt:
          "Every step the solver took is plotted along the scrubber. Tall vermilion ticks mark conflicts (gen.fail), shorter orange ticks mark rewinds unwinding a branch, and faint ticks mark choice forks. Heatmap sums conflicts per cell up to the current step; Ghosts highlights the exact cells a rewind is erasing.",
        symbols: [
          { badge: "TALL TICK", text: "Conflict — a rule failed (gen.fail) at this step.", tone: "vermilion" },
          {
            badge: "SHORT TICK",
            text: "Rewind — ForkScript aborted the branch and restored prior state.",
            tone: "vermilion",
          },
          {
            badge: "GHOSTS",
            text: "Highlights temporary writes from the failed world that vanish on rewind.",
            tone: "cyan",
          },
        ],
        forkscript:
          "In solver.handler.js, the trace log and conflict heatmap live inside Fx.shared(telemetry). Everything else rewinds automatically, so the shared cell records the entire history of failed worlds without leaking state back into the generator.",
        tryThis:
          "Turn Ghosts on, press Watch Replay (or tap Space and ← / → arrow keys), and watch dead-end writes flash and vanish across orange ticks.",
      }
    case "constraints":
      return {
        title: "Hard Constraints & Impossibility Proofs",
        lookingAt:
          "Each switch toggles a boolean flag in config.constraints passed into generate(gen, config). The top three are real domain rules for this sheet; the bottom vermilion switch injects an intentional contradiction labeled Prove Impossible.",
        forkscript:
          "Flipping a switch re-runs the exact same imperative generator inside a Web Worker under Fx.use(search). With the impossible switch enabled, every k.resume() branch hits gen.fail() or gen.unsat(), proving no layout can satisfy the rules instead of guessing or looping forever.",
        tryThis:
          "Turn on the bottom vermilion switch to trigger a PROVED IMPOSSIBLE stamp across the blueprint, then turn it back off to solve a verified plate again.",
      }
    case "summary":
      return {
        title: "Search Summary & Dead-End Conflicts",
        lookingAt:
          "Four live figures summarize the search: Branches (forks tried via k.resume), Rewinds (failed worlds aborted), Undo needed (always 0 lines in user code), and Solve time. Below them, Dead-End Conflicts groups every gen.fail() by reason, and Inspect all rewind steps lists every unwind in order.",
        forkscript:
          "Undo needed stays at 0 lines even when hundreds of grid and path mutations are rolled back (see How ForkScript works below). Because ForkScript's handler snapshots execution continuations and copy-on-write heap state at Search.choose, generators never manage undo stacks.",
        tryThis:
          "Click any bar in Dead-End Conflicts to jump the replay scrubber straight to that failure's first occurrence on the plate.",
      }
    case "code":
      return codeFile === "solver"
        ? {
            title: "ForkScript Solver Handler (solver.handler.js)",
            lookingAt:
              "This read-only file is the exact ForkScript effect handler powering all four sheets inside the VM. It defines the lexical Search effect and translates gen.choose / gen.fail calls into backtracking search.",
            symbols: [
              {
                badge: "Fx.define",
                text: "Declares lexical Search.choose and Search.fail operations.",
                tone: "cyan",
              },
              {
                badge: "k.resume(v)",
                text: "Forks mid-stack into a fresh copy-on-write world for option v.",
                tone: "cyan",
              },
              {
                badge: "k.abort()",
                text: "Discards a failed world and reverts all of its heap mutations.",
                tone: "vermilion",
              },
              {
                badge: "Fx.shared",
                text: "Keeps replay telemetry and heatmaps alive across rewinds.",
                tone: "chalk",
              },
            ],
            forkscript:
              "Fx.use(search).run(...) runs generate(world.gen, config) unmodified. When the generator returns normally, the return clause captures the winning board; when it fails, the choose loop simply tries the next option in a clean world.",
            tryThis:
              "Switch back to the sheet's .js file tab, tweak a number or add a gen.fail() check, and press ⌘/Ctrl+Enter to see this same handler solve your edit.",
          }
        : {
            title: `Live Imperative Generator (${sheet === "wfc" ? "pipes" : sheet === "pcb" ? "circuit" : sheet}.js)`,
            lookingAt:
              "Editable JavaScript running directly in the ForkScript VM. Notice it uses plain loops, local variables, and in-place array mutations — with zero backtracking boilerplate or state-cloning helpers.",
            symbols: [
              {
                badge: "gen.choose()",
                text: "Exhaustive branch point — forks every option in order via k.resume().",
                tone: "cyan",
              },
              {
                badge: "gen.sample()",
                text: "Sampled branch point — explores a subset without claiming a proof.",
                tone: "cyan",
              },
              {
                badge: "gen.fail()",
                text: "Aborts the current world and rewinds every write since the fork.",
                tone: "vermilion",
              },
              {
                badge: "gen.track()",
                text: "Registers board arrays for replay snapshots and host verification.",
                tone: "chalk",
              },
            ],
            forkscript:
              "Your edits run inside the same Fx.use(search) block shown in solver.handler.js. Any syntax or runtime error highlights the exact failing line while preserving the previous plate until you fix and re-run or click Reset.",
            tryThis:
              "Click solver.handler.js next to this tab to inspect the ~35-line ForkScript handler that gives this generator automatic backtracking.",
          }
  }
}

/**
 * The four non-overlapping regions illuminated by the top-bar `? Explain` overlay.
 * Mirrors the two-column drafting table layout on desktop and stacks cleanly on mobile.
 */
export const XRAY_REGIONS: ReadonlyArray<XrayRegion> = [
  {
    area: "plate",
    number: "01",
    title: "Blueprint Plate",
    summary:
      "Draws the generator's live grid snapshot. Cyan shows the verified path, flow, copper, or schedule; vermilion heat cells (×N) mark where branches hit dead ends and rewound.",
    tip: "Click the ? icon next to the legend for a symbol-by-symbol key for the active sheet.",
  },
  {
    area: "replay",
    number: "02",
    title: "Search Replay & Overlays",
    summary:
      "Scrub or animate every fork, conflict, and rewind captured via Fx.shared telemetry. Toggle Ghosts to see the temporary writes ForkScript erases on each abort.",
    tip: "Try Watch Replay, or press Space and ← / → keys while focus is on the desk.",
  },
  {
    area: "controls",
    number: "03",
    title: "Constraints & Live Code",
    summary:
      "Toggle hard constraints fed into generate(gen, config) or switch to Generator Code to edit the imperative JS and inspect solver.handler.js underneath.",
    tip: "Flip the bottom vermilion switch to watch ForkScript exhaust every branch and prove the sheet impossible.",
  },
  {
    area: "summary",
    number: "04",
    title: "Search Summary & Conflicts",
    summary:
      "Tracks Branches (forked worlds), Rewinds (abandoned branches), and 0 lines of manual undo code, plus clickable Dead-End Conflicts bars that jump the scrubber to each failure.",
    tip: "Click any conflict bar or open Inspect all rewind steps to trace exactly where the search fought.",
  },
]
