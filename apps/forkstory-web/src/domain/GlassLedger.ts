/**
 * Forkstory's dual interactive fiction catalog & verification domain:
 * - Story I: `The Glass Ledger` (`glassLedger(story)`) — a midnight clearinghouse heist driven by a
 *   `while (hoursLeft > 0)` hub loop over four wings plus a nested `crackVaultLatch` subroutine, with 7 endings.
 * - Story II: `Room 4B` (`room4b(story)`) — a 3-act psychological noir interrogation with a divergent Act II
 *   split reconverging into a nested `pressContradiction` subroutine, Act III gambits, and 6 endings.
 *
 * Both stories are ordinary TypeScript functions that pause at each `story.ask(...)`. ForkScript's multi-shot
 * continuations let readers fork any past beat in one click without restarting, bookmark any paused beat into a
 * portable link, and exhaustively verify every reachable path and ending in milliseconds.
 */
import { Option, Schema } from "effect"

import { SealToken, SessionId, type StoryId } from "./SealToken.ts"

/** One of the story's variables at a pause, as it reported them: a scalar, or a list of scalars. */
export const LocalScalar = Schema.Union([Schema.Finite, Schema.String, Schema.Boolean, Schema.Null])
export const LocalValue = Schema.Union([LocalScalar, Schema.Array(LocalScalar)])
export type LocalValue = typeof LocalValue.Type

export const Locals = Schema.Record(Schema.String, LocalValue)
export type Locals = typeof Locals.Type

/** Where a branch stands: paused at a passage with its choices, or finished with an ending. */
export const StoryView = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("passage"),
    passage: Schema.String,
    choices: Schema.Array(Schema.String),
    locals: Locals,
  }),
  Schema.Struct({ kind: Schema.Literal("ending"), ending: Schema.String }),
])
export type StoryView = typeof StoryView.Type

/** A passage's id in a session's branching tree. The opening passage is `0`. */
export const StoryNodeId = Schema.Int.pipe(Schema.brand("StoryNodeId"))
export type StoryNodeId = typeof StoryNodeId.Type

/** One passage the reader reached, and how: from which passage, by which choice. */
export const StoryNode = Schema.Struct({
  id: StoryNodeId,
  parentId: Schema.NullOr(StoryNodeId),
  choice: Schema.NullOr(Schema.Int),
  label: Schema.NullOr(Schema.String),
  view: StoryView,
  askLine: Schema.optionalKey(Schema.Int),
  returnLine: Schema.optionalKey(Schema.Int),
})
export type StoryNode = typeof StoryNode.Type

export const StoryOpened = Schema.Struct({
  sessionId: SessionId,
  root: StoryView,
  rootAskLine: Schema.optionalKey(Schema.Int),
  rootReturnLine: Schema.optionalKey(Schema.Int),
})
export type StoryOpened = typeof StoryOpened.Type

/** A passage sealed into a bookmark. */
export const StorySeal = Schema.Struct({ token: SealToken, bytes: Schema.Int })
export type StorySeal = typeof StorySeal.Type

/** The shortest way the prover found to an ending: its choices by index and by label, and the passages on the way. */
export const EndingPath = Schema.Struct({
  steps: Schema.Int,
  path: Schema.Array(Schema.Int),
  labels: Schema.Array(Schema.String),
  passages: Schema.Array(Schema.String),
})
export type EndingPath = typeof EndingPath.Type

/** One edge the prover took: a choice at a passage, and the passage or ending it led to. */
export const Transition = Schema.Struct({
  from: Schema.String,
  choice: Schema.Int,
  label: Schema.String,
  to: Schema.String,
  ending: Schema.Boolean,
})
export type Transition = typeof Transition.Type

/** What the prover reports from inside the VM. */
export const StoryProofReply = Schema.Struct({
  /** Pauses the walk explored: each resumed once per choice. */
  explored: Schema.Int,
  /** `k.resume(choice)` calls the walk made. */
  resumes: Schema.Int,
  /** Distinct (passage, locals) views among the explored pauses. Counted, never used to skip a branch. */
  uniqueStates: Schema.Int,
  passages: Schema.Array(Schema.String),
  deadEnds: Schema.Int,
  endings: Schema.Record(Schema.String, EndingPath),
  transitions: Schema.Array(Transition),
  cancelled: Schema.Boolean,
  truncated: Schema.Boolean,
  /** Whether the story read `Fx.shared` during the walk: state that crosses branches on purpose. */
  sharedState: Schema.Boolean,
  /** Whether the story read the clock or randomness during the walk. */
  nondeterministic: Schema.Boolean,
  /** First choice whose live sibling resume differed from a fresh copy. */
  crossBranch: Schema.NullOr(Schema.String),
  failures: Schema.Array(Schema.String),
})

/** What the prover found by resuming every choice of every reachable state, and how long that took. */
export const StoryProof = Schema.Struct({
  ...StoryProofReply.fields,
  inconclusive: Schema.NullOr(Schema.String),
  disproved: Schema.Record(Schema.String, Schema.String),
  durationMs: Schema.Finite,
})
export type StoryProof = typeof StoryProof.Type

/** Why a proof of a story that reads `Fx.shared` is never conclusive. */
export const SharedStateReason = "Shared state (Fx.shared) leaks across sibling branches; proof is inconclusive"

/** Why a proof of a story that reads the clock or randomness is never conclusive. */
export const NondeterministicReason =
  "Non-deterministic input (clock or randomness) read during exploration; proof is inconclusive"

/** Why a proof is inconclusive when resuming a passage's siblings in turn changed where a choice led. */
export const crossBranchReason = (at: string): string =>
  `State outside the story's own variables leaks across sibling branches (at ${at}); proof is inconclusive`

/** Why a proof is inconclusive when one of its witnesses, replayed in a fresh VM, ended somewhere else. */
export const witnessMismatchReason = (ending: string, reached: string): string =>
  `The shortest path to ${ending} replayed from a fresh start reached ${reached} instead: state leaks across ` +
  "branches, so the proof is inconclusive"

export type EndingVerdict =
  | { readonly kind: "reached"; readonly path: EndingPath }
  | { readonly kind: "disproved"; readonly path: EndingPath; readonly instead: string }
  | { readonly kind: "unreachable" }
  | { readonly kind: "unverified" }

/** Whether the walk explored everything it could reach, so an ending it never found is truly unreachable. */
export const isConclusive = (proof: StoryProof): boolean =>
  !proof.truncated && !proof.cancelled && proof.inconclusive === null

export type InconclusiveCause =
  | "budget"
  | "cancelled"
  | "shared state"
  | "clock or randomness"
  | "cross-branch state"
  | "witness"

export const inconclusiveCause = (proof: StoryProof): InconclusiveCause | null =>
  proof.truncated
    ? "budget"
    : proof.cancelled
      ? "cancelled"
      : proof.inconclusive === null
        ? null
        : proof.sharedState
          ? "shared state"
          : proof.nondeterministic
            ? "clock or randomness"
            : proof.crossBranch !== null
              ? "cross-branch state"
              : "witness"

export const verdictOf = (proof: StoryProof, ending: string): EndingVerdict => {
  const path = proof.endings[ending]
  if (path !== undefined) {
    const instead = proof.disproved[ending]
    return instead === undefined ? { kind: "reached", path } : { kind: "disproved", path, instead }
  }
  return isConclusive(proof) ? { kind: "unreachable" } : { kind: "unverified" }
}

/** The endings a proof reached with a witness that replays: every ending it found, less the disproved ones. */
export const reachedEndings = (proof: StoryProof): ReadonlyArray<string> =>
  Object.keys(proof.endings).filter((ending) => proof.disproved[ending] === undefined)

/** Whether a proof reached `ending` with a witness that replays, so the reader can be taken along it. */
export const isReached = (proof: StoryProof, ending: string): boolean =>
  proof.endings[ending] !== undefined && proof.disproved[ending] === undefined

/** The proof's budget: more states than either story has by two orders of magnitude. */
export const MaxProofStates = 5000

export const StoryProofOptions = Schema.Struct({ maxStates: Schema.optionalKey(Schema.Int) })
export type StoryProofOptions = typeof StoryProofOptions.Type

export const proofBudget = (options?: StoryProofOptions): number => {
  const requested = options?.maxStates
  const whole = requested === undefined || !Number.isFinite(requested) ? MaxProofStates : Math.floor(requested)
  return Math.max(1, Math.min(whole, MaxProofStates))
}

// ---------------------------------------------------------------------------------------------------------------
// Dual-Story Catalog: I. The Glass Ledger & II. Room 4B
// ---------------------------------------------------------------------------------------------------------------

export interface EndingInfo {
  readonly name: string
  readonly secret: boolean
  readonly prose: string
}

export interface PassageInfo {
  readonly title: string
  readonly shortTitle?: string
  readonly beatLabel: string
  readonly stageTag?: string
  readonly prose: ReadonlyArray<string>
  readonly reactiveBeat?: (locals: Locals) => string | null
}

const localList = (locals: Locals, key: string): ReadonlyArray<string> => {
  const value = locals[key]
  return Array.isArray(value) ? value.map(String) : []
}

const localBool = (locals: Locals, key: string): boolean => locals[key] === true

const localNum = (locals: Locals, key: string, fallback = 0): number => {
  const value = locals[key]
  return typeof value === "number" ? value : fallback
}

const localStr = (locals: Locals, key: string): string => {
  const value = locals[key]
  return typeof value === "string" ? value : ""
}

export interface StateBadge {
  readonly label: string
  readonly value: string
  readonly tone?: "good" | "bad" | "accent"
}

export interface StorySpec {
  readonly id: StoryId
  readonly romanNum: string
  readonly title: string
  readonly shortTitle: string
  readonly fileName: string
  readonly entryName: string
  readonly subtitle: string
  readonly bridgeCopy: string
  readonly secretEnding: string
  readonly cleanCondition: string
  readonly brokenCondition: string
  readonly bugLineMatch: string
  readonly bugExplanation: string
  readonly openingsFallback: string
  readonly passages: Readonly<Record<string, PassageInfo>>
  readonly endings: ReadonlyArray<EndingInfo>
  readonly stripBadges: (locals: Locals) => ReadonlyArray<StateBadge>
}

export const StoryCatalog: Readonly<Record<StoryId, StorySpec>> = {
  "glass-ledger": {
    id: "glass-ledger",
    romanNum: "I.",
    title: "The Glass Ledger",
    shortTitle: "Glass Ledger",
    fileName: "glass-ledger.ts",
    entryName: "glassLedger",
    subtitle: "Midnight clearinghouse heist · 3-hour hub loop · nested helper · 7 endings",
    bridgeCopy:
      "Plain TypeScript with a live while (hoursLeft > 0) loop and a nested crackVaultLatch() helper—hit three of the four wings in any order before 3:00 AM, or click any past beat to fork a parallel heist.",
    secretEnding: "The Ghost Ledger",
    cleanCondition: `if (forged && exit === "bell-gate" && suspicion === 0) {`,
    brokenCondition: `if (forged && exit === "bell-gate" && suspicion === 0 && bellMuted) {`,
    bugLineMatch: `forged && exit === "bell-gate" && suspicion === 0 && bellMuted`,
    bugExplanation:
      "Broken Draft requires bellMuted alongside forged and suspicion === 0—but visiting the Bell Tower, Glass Vault, and Clerk's Study exhausts all 3 hours, skipping the Counting Room's brass key. Without the key, crackVaultLatch() forces picking the pins blind, which raises suspicion to at least 1 and makes The Ghost Ledger provably unreachable.",
    openingsFallback: "clearinghouse",
    passages: {
      clearinghouse: {
        title: "The Clearinghouse Floor",
        shortTitle: "Clearinghouse",
        beatLabel: "Hub · Before the 3:00 AM Bell",
        stageTag: "HUB · LOOP",
        prose: [
          "The clearinghouse keeps one brass chandelier burning past midnight, throwing long amber spokes across the marble arcade. Four wings open off the central floor—the Counting Room, the Glass Vault, the Clerk's Study, and the narrow stone spiral climbing to the Bell Tower.",
        ],
        reactiveBeat: (locals) => {
          const hours = localNum(locals, "hoursLeft", 3)
          const suspicion = localNum(locals, "suspicion", 0)
          const pocket = localList(locals, "pocket")
          const has = (item: string) => pocket.includes(item)
          const bellMuted = localBool(locals, "bellMuted")
          const forged = localBool(locals, "forged")
          const framed = localBool(locals, "framed")

          if (hours >= 3) {
            return "Midnight just struck: you have three hours before the three o'clock bell and enough dark for three wings at most. Only the torn receipt rides in your coat—the order you work the floor decides who trusts you, what lies unlocked, and whether the bell stays silent."
          }

          const clockLead =
            hours === 2
              ? "The arcade clock ticks past 1:00 AM—two hours left before the bell."
              : "2:00 AM chimes faintly down the marble—one final wing before the three o'clock bell seals the floor."

          const notes: Array<string> = []
          if (forged) notes.push("the freshly stamped receipt dries inside your glove")
          else if (framed) notes.push("the clerk's own monogram sits inked on his missing column")
          else if (has("bearer bond")) notes.push("the stolen bearer bond and retired wax seal weigh down your lining")
          else if (has("cipher slip") && has("audit notes"))
            notes.push("the clerk's cipher slip and copied audit totals sit together in your coat")
          else if (has("wax seal")) notes.push("the retired brass wax seal rides heavy in your pocket")
          else if (has("brass key")) notes.push("the clerk's spare brass key waits for the glass vitrine")
          else if (has("audit notes")) notes.push("your copied column totals from the study are folded in your palm")

          if (bellMuted) notes.push("overhead, the felt-packed alarm bell hangs dead in its frame")
          else if (has("patrol sheet")) notes.push("the watchman's 3:00 AM patrol cadence is memorized in your pocket")

          const heatTail =
            suspicion >= 1 && !bellMuted
              ? " Footsteps echo sharper down the arcade—one more slip before three rings the house."
              : ""

          const carryLine =
            notes.length > 0
              ? ` ${notes[0]!.charAt(0).toUpperCase()}${notes[0]!.slice(1)}${notes.length > 1 ? `, and ${notes.slice(1).join(", ")}` : ""}.`
              : " Three wings still wait in the dark."

          return `${clockLead}${carryLine}${heatTail}`
        },
      },
      counting: {
        title: "The Counting Room",
        shortTitle: "Counting Room",
        beatLabel: "Wing · Behind the Brass Grille",
        stageTag: "WING",
        prose: [
          "Behind the tarnished brass grille, the night clerk turns sheets in a ledger bound in glass-green cloth, pausing at every subtotal as if the ink might drift while he blinks. A tarnished brass key rests on a hook just inside his elbow.",
        ],
        reactiveBeat: (locals) => {
          const pocket = localList(locals, "pocket")
          const has = (item: string) => pocket.includes(item)
          const bellMuted = localBool(locals, "bellMuted")
          if (has("wax seal")) {
            return "Inside your coat, the retired brass wax seal weighs like a stone. The clerk has not checked the vault yet—you can slide the crest across the grille to buy him in, or lift his cipher slip while he trims the gas lamp."
          }
          if (has("audit notes")) {
            return "Folded in your palm sit the doctored column totals you copied from his study—enough leverage to freeze his hand over the brass grille and demand both his spare key and cipher slip."
          }
          if (bellMuted) {
            return "With the iron bell packed silent in the tower above, the clerk totals his margin unaware that the brass pull beside his knee rings nothing at all."
          }
          if (has("patrol sheet")) {
            return "The watchman's patrol sheet buys you four quiet minutes in this corridor—enough to show the torn receipt across the grille or lift his spare brass key."
          }
          return "In your coat pocket sits a receipt torn along a perforation the clearinghouse insists never existed—and the brass key glints three inches from his elbow."
        },
      },
      "vault-latch": {
        title: "The Glass Vault",
        shortTitle: "Glass Vault",
        beatLabel: "Wing · crackVaultLatch()",
        stageTag: "NESTED FN",
        prose: [
          "At the end of the quiet arcade stands the glass vitrine, lit from beneath like a specimen tank with nothing alive inside. On velvet faded pale at the corners sits the clearinghouse wax seal: heavy brass cut with the crest the board retired forty years ago, beside an unsigned bearer bond.",
        ],
        reactiveBeat: (locals) => {
          const pocket = localList(locals, "pocket")
          const has = (item: string) => pocket.includes(item)
          const bellMuted = localBool(locals, "bellMuted")
          if (has("brass key") && bellMuted) {
            return "ForkScript pauses inside crackVaultLatch(story, hasKey, quietApproach): the clerk's brass key fits the recessed tumbler cleanly, and the muffled bell overhead guarantees silence whether you leave a wax decoy or pocket the bearer bond beside it."
          }
          if (has("brass key")) {
            return "ForkScript pauses inside crackVaultLatch(story, hasKey, quietApproach): the clerk's brass key slides smoothly into the tumbler. Leave a clean wax decoy and no one will know you stood here; pocket the bearer bond too and the missing paper will draw heat by three."
          }
          if (bellMuted) {
            return "ForkScript pauses inside crackVaultLatch(story, hasKey, quietApproach): without the brass key you must work the pins blind with a pocketknife, though the felt jammed in the belfry keeps the wire from ringing out the arcade."
          }
          if (has("patrol sheet")) {
            return "ForkScript pauses inside crackVaultLatch(story, hasKey, quietApproach): you lack the brass key, but the watchman's patrol sheet gives you a narrow blind window to pick the pins before the next round passes."
          }
          return "ForkScript pauses inside crackVaultLatch(story, hasKey, quietApproach): you carry neither the brass key nor a quiet approach—working the wired pins blind risks ringing the tower, and shattering the vitrine wakes the entire house."
        },
      },
      study: {
        title: "The Clerk's Study",
        shortTitle: "Clerk's Study",
        beatLabel: "Wing · The Lamp-Lit Desk",
        stageTag: "WING",
        prose: [
          "Inside the paneled study, the midnight settlement ledger lies open under a green-shaded lamp. Every column balances to the half-penny—neat, dated, and quietly doctored. Beside the blotter sits the clerk's private monogram stamp.",
        ],
        reactiveBeat: (locals) => {
          const pocket = localList(locals, "pocket")
          const has = (item: string) => pocket.includes(item)
          if (has("wax seal") && has("bearer bond")) {
            return "Both the retired wax seal and the stolen bearer bond ride in your coat as footsteps pause outside. Stamp the midnight ledger to settle your receipt, or stamp the clerk's private margin to pin tonight's shortfall on him."
          }
          if (has("wax seal")) {
            return "The retired brass wax seal sits warm in your palm as footsteps approach the door—press it onto the midnight settlement ledger to close your torn receipt, or ink the clerk's own margin to frame him at sunrise."
          }
          if (has("brass key")) {
            return "You carry the brass key, not the vault seal—so you cannot stamp the settlement page yet, only copy his doctored column totals silently or wait under the green lamp to strike a deal."
          }
          return "Footsteps pause on the marble outside. Without the vault seal you cannot forge the page—only copy the doctored column totals before he returns, or wait under the green lamp to sound him out."
        },
      },
      belfry: {
        title: "The Bell Tower",
        shortTitle: "Bell Tower",
        beatLabel: "Wing · Above the River Fog",
        stageTag: "WING",
        prose: [
          "Cold river wind threads the stone louvers at the top of the spiral stair. Overhead hangs the clearinghouse alarm bell—cast iron, wired by braided brass cable down to the clerk's desk and the glass vault floor.",
        ],
        reactiveBeat: (locals) => {
          const suspicion = localNum(locals, "suspicion", 0)
          const pocket = localList(locals, "pocket")
          const has = (item: string) => pocket.includes(item)
          if (suspicion >= 1) {
            return "Suspicion is already climbing the stair behind you. Pack heavy felt around the iron clapper to kill the alarm completely, or lift the watchman's 3:00 AM patrol sheet to erase your trail and time the exit."
          }
          if (has("brass key") || has("wax seal") || has("audit notes")) {
            return "With clearinghouse hardware already in your coat, the tower offers two kinds of insurance: silence the cast-iron bell for good, or pocket the damp 3:00 AM patrol log pinned below the rope."
          }
          return "Pinned to the timber post below the rope is the night watchman's 3:00 AM patrol log, ink still damp. Rig the bell now before you touch a lock below, or pocket the patrol cadence for the exit."
        },
      },
      gate: {
        title: "The 3:00 AM Exit",
        shortTitle: "3:00 AM Exit",
        beatLabel: "Climax · Three O'Clock on the Arcade Clock",
        stageTag: "CLIMAX",
        prose: [
          "The arcade clock shudders toward three. Two thresholds end the night: the main iron bell gate, where the night clerk waits under a gas lamp with his coat folded over one arm, and the narrow service door opening onto the freezing river fog.",
        ],
        reactiveBeat: (locals) => {
          const suspicion = localNum(locals, "suspicion", 0)
          const trust = localNum(locals, "trust", 0)
          const pocket = localList(locals, "pocket")
          const has = (item: string) => pocket.includes(item)
          const bellMuted = localBool(locals, "bellMuted")
          const forged = localBool(locals, "forged")
          const framed = localBool(locals, "framed")

          if (forged && suspicion === 0) {
            return "The freshly stamped settled receipt lies dry in your glove and not a single watchman looked twice—present it cleanly under the clerk's lamp and the Ghost Ledger closes without a sound."
          }
          if (has("cipher slip") && has("audit notes")) {
            return "Paired in your coat, the stolen cipher slip and copied audit totals expose the board's secret account—enough leverage to force a silent share right under the clerk's lamp, even if you walked in cold."
          }
          if (has("bearer bond") && suspicion >= 1 && !bellMuted && !has("patrol sheet")) {
            return "The stolen bearer bond burns against your ribs while the clerk's hand hovers near the bell pull: walk through empty-handed and the bell tolls, fold the bond into his ledger to buy silence, or slip out the service door with the ransom."
          }
          if (has("bearer bond")) {
            return "The unsigned bearer bond rides folded inside your coat—slip through the service door into the fog with a fortune in paper, or lay it across the clerk's ledger to buy a partner's cut."
          }
          if (framed) {
            return "The clerk's own monogram dries beside the missing column upstairs. Slip into the river fog—or step cleanly past the gate while the watch is blind—and let sunrise finish the double cross."
          }
          if (has("cipher slip")) {
            return "The clerk's missing cipher slip sits tucked in your glove—dangerous cargo if the bell is live, or sharp barter at the gate if you kept the alarm quiet."
          }
          if (suspicion === 1 && !bellMuted && has("patrol sheet")) {
            return "The iron bell still hangs unmuffled and suspicion trails your coat, yet the watchman's patrol sheet marks a ninety-second blind spot at three sharp if you time the iron gate."
          }
          if (suspicion >= 1 && !bellMuted) {
            return "The clerk watches your collar closely with one palm resting by the brass bell cable—step under his lamp now and the iron clapper above rings out at three."
          }
          if (trust >= 2) {
            return "The clerk folds his coat slowly and gives you a single measured nod under the lamp—after tonight's trade, the iron gate opens to a quiet partnership."
          }
          return "Every wing is behind you now: test the clerk under the iron gate lamp, or slip through the narrow service door into the river fog."
        },
      },
    },
    endings: [
      {
        name: "The Shattered Vault",
        secret: false,
        prose:
          "The tempered glass collapses all at once, louder than glass has any right to be. Every lamp down the marble arcade flares together, and the iron bell tolls without a hand touching its rope. You are still clutching the cold brass seal when the grates drop.",
      },
      {
        name: "The Ghost Ledger",
        secret: true,
        prose:
          "You lay the freshly stamped receipt beneath the gate lamp while the night clerk inspects the margin. The wax holds the retired crest cleanly, the decoy sits undisturbed on the vault velvet, and his eyes never lift in doubt. By dawn the torn receipt is a settled account—and the ledger swears it always was.",
      },
      {
        name: "The Bearer's Ransom",
        secret: false,
        prose:
          "You vanish into the river fog with the unsigned bearer bond buttoned dry against your chest. Behind you the clearinghouse clock strikes three over an empty vitrine; by noon a Zurich courier will clear the paper without ever asking whose ink blessed the margin.",
      },
      {
        name: "The Insider's Cut",
        secret: false,
        prose:
          "Under the iron gate lamp the night clerk names a figure barely above a whisper. You name a quieter one. He shuts the glass-green ledger on both numbers and slips a countersigned pass into your glove—you didn't rob the clearinghouse tonight; you became its silent partner.",
      },
      {
        name: "The Double Cross",
        secret: false,
        prose:
          "Before the morning auditors unlock the shutters, the clerk's own monogram sits inked beside the missing column. From the river quay you watch the first lamp flare in his study window—he will spend sunrise explaining a shortfall he never spent.",
      },
      {
        name: "Empty Hands at Dawn",
        secret: false,
        prose:
          "You slip through the service door into the river fog with cold rain on your collar—no settled account, no bearer paper, no share of the books, only memorized columns and a narrow escape. At nine sharp the clearinghouse opens as usual, its midnight vault still intact.",
      },
      {
        name: "Rung Out at Three",
        secret: false,
        prose:
          "Before your hand clears the latch, the iron bell overhead tolls three heavy strokes—pulled straight from the clerk's desk. Boots seal off both ends of the arcade. Whatever story the torn receipt told, you won't be the one telling it tonight.",
      },
    ],
    stripBadges: (locals) => {
      const hours = typeof locals["hoursLeft"] === "number" ? locals["hoursLeft"] : null
      const trust = typeof locals["trust"] === "number" ? locals["trust"] : null
      const suspicion = typeof locals["suspicion"] === "number" ? locals["suspicion"] : null
      const bellMuted = locals["bellMuted"] === true
      const pocket = Array.isArray(locals["pocket"]) ? locals["pocket"].map(String) : null
      const forged = locals["forged"] === true
      return [
        {
          label: "hours",
          value: hours === null ? "—" : `${hours}h left`,
          ...(hours !== null && hours <= 1 ? { tone: "accent" as const } : {}),
        },
        {
          label: "trust",
          value: trust === null ? "—" : String(trust),
          ...(trust !== null && trust >= 2 ? { tone: "good" as const } : {}),
        },
        {
          label: "suspicion",
          value: suspicion === null ? "—" : String(suspicion),
          ...(suspicion !== null && suspicion >= 2 && !bellMuted ? { tone: "bad" as const } : {}),
        },
        ...(bellMuted ? [{ label: "bell", value: "muted", tone: "good" as const }] : []),
        ...(forged ? [{ label: "ledger", value: "stamped", tone: "accent" as const }] : []),
        { label: "pocket", value: pocket === null ? "—" : pocket.join(", ") },
      ]
    },
  },
  "room-4b": {
    id: "room-4b",
    romanNum: "II.",
    title: "Room 4B",
    shortTitle: "Room 4B",
    fileName: "room-4b.ts",
    entryName: "room4b",
    subtitle: "2:10 AM psychological interrogation · divergent Act II · nested helper · 6 endings",
    bridgeCopy:
      "A branching-and-reconverging 3-act interrogation: your opening move opens one of three completely different Act II scenes before reconverging inside pressContradiction(). Fork any exchange to test a bluff, wiretap, or proffer.",
    secretEnding: "The Wiretap Flip",
    cleanCondition: `if (leveraged && has("director recording") && trust >= Threshold.FlipTrust && closing === "wire-offer") {`,
    brokenCondition: `if (leveraged && has("director recording") && has("counsel pact") && trust >= Threshold.FlipTrust && closing === "wire-offer") {`,
    bugLineMatch: `has("director recording") && has("counsel pact")`,
    bugExplanation:
      "Broken Draft demands both director recording and counsel pact to unlock The Wiretap Flip—but Act II splits into mutually exclusive scenes (Director's Backchannel Call vs. Hallway Smoke Break), so no single playthrough can ever collect both clues.",
    openingsFallback: "opening",
    passages: {
      opening: {
        title: "Opening Move",
        shortTitle: "Opening Move",
        beatLabel: "Act I · 2:10 AM Across the Steel Table",
        stageTag: "ACT I",
        prose: [
          "Mara Vance sits straight-backed under the buzzing fluorescent tube, trench coat still buttoned, fingers folded around a cold paper cup. She signed off overnight wire settlements until three hours ago, when forty million disappeared in a twelve-minute window.",
          "Three avenues open before her defense attorney clears security: roll the hallway security monitor, meet Arthur Penn in the corridor first, or pick up the blinking unlisted red line from the clearinghouse director.",
        ],
      },
      footage: {
        title: "Vault Footage Screening",
        shortTitle: "Vault Footage",
        beatLabel: "Act II-A · Viewing Monitor in 4B",
        stageTag: "ACT II · TAPE",
        prose: [
          "You wheel the heavy CRT monitor beside the steel table and roll the grainy 2:04 AM corridor tape. Mara watches the monochrome timestamp without blinking, arms folded tight.",
          "The corridor clock runs eleven seconds off the badge-reader log—real enough to corner her cleanly, or easy to embellish if you are willing to gamble the record.",
        ],
      },
      hallway: {
        title: "Hallway Smoke Break",
        shortTitle: "Hallway Break",
        beatLabel: "Act II-B · Outside Room 4B with Counsel",
        stageTag: "ACT II · COUNSEL",
        prose: [
          "Outside the frosted glass, Arthur Penn stands beside the humming vending machine, unlit cigarette tapped against his watch crystal. He knows his client is exposed, and he also knows how fast a bad warrant collapses in arraignment.",
          "You have ninety seconds of off-mic air before he steps inside and shuts the interview down.",
        ],
      },
      backchannel: {
        title: "The Director's Backchannel Call",
        shortTitle: "Director's Call",
        beatLabel: "Act II-C · Unlisted Red Line",
        stageTag: "ACT II · CALL",
        prose: [
          "The clearinghouse director doesn't waste breath on greetings. His voice comes through the handset smooth and practiced: call the wire a clearing glitch, seal the folder tonight, and your transfer to Major Frauds lands on Monday's desk.",
          "Your spare cassette recorder sits six inches from the phone cradle, blank tape queued.",
        ],
      },
      contradiction: {
        title: "Cross-Examination",
        shortTitle: "Cross-Exam",
        beatLabel: "Reconvergence · pressContradiction()",
        stageTag: "NESTED FN",
        prose: [
          "Back across the steel table, the cassette reels turn in steady rhythm. Mara lifts her gaze from the paper cup—reading exactly what you brought back from Act II.",
        ],
        reactiveBeat: (locals) => {
          const anchor = localStr(locals, "anchor")
          const tainted = localBool(locals, "tainted")
          if (anchor === "director recording") {
            return tainted
              ? "ForkScript pauses inside pressContradiction(story, anchor): the desk tape holds the clearinghouse director's voice—alongside your off-book promise to keep his name off the log. Handle the tape carefully; Arthur Penn will tear a tainted record apart at arraignment."
              : "ForkScript pauses inside pressContradiction(story, anchor): a clean recording of the director's backchannel call sits warm in your coat—proof he is already preparing to cut Mara loose before sunrise."
          }
          if (anchor === "timestamp gap") {
            return tainted
              ? "ForkScript pauses inside pressContradiction(story, anchor): you have the eleven-second corridor clock skew, yet splicing a grainy silhouette into the screening already tainted the record."
              : "ForkScript pauses inside pressContradiction(story, anchor): the eleven-second skew between the 2:04 AM badge scan and the corridor camera sits printed in front of you—clean, verifiable, and impossible for Mara to talk past."
          }
          if (anchor === "counsel pact") {
            return "ForkScript pauses inside pressContradiction(story, anchor): Arthur Penn's hallway concession hangs unspoken across the steel table—Mara has no idea how much her own lawyer just traded outside the frosted glass."
          }
          return tainted
            ? "ForkScript pauses inside pressContradiction(story, anchor): you came back with only the raw badge log, and threatening Penn in the corridor already stained the record if this ever reaches a judge."
            : "ForkScript pauses inside pressContradiction(story, anchor): all you hold is the raw 2:04 AM badge log—no corroborated footage, no hallway deal, only twelve missing minutes and Mara's steady stare."
        },
      },
      leverage: {
        title: "The Quiet Offer",
        shortTitle: "Quiet Offer",
        beatLabel: "Act III-A · 2:24 AM — Six Minutes Left",
        stageTag: "ACT III-A",
        prose: [
          "The radiator clanks along the concrete wall. Outside the door, the elevator chimes on the fourth floor. Mara looks from the spinning tape to your folder, weighing prison years against who she would have to name.",
        ],
        reactiveBeat: (locals) => {
          const leveraged = localBool(locals, "leveraged")
          const tainted = localBool(locals, "tainted")
          const evidence = localList(locals, "evidence")
          const has = (clue: string) => evidence.includes(clue)

          if (tainted && leveraged) {
            return "Mara's alibi is cracked, yet your off-book shortcut hangs over the spinning cassette like a fuse—press on a tainted record and risk mistrial, or click the tape off now to own the bluff and start a clean reel."
          }
          if (tainted) {
            return "Her alibi still holds and the record is already tainted—unless you purge the tape or turn your Act II leverage on her now, Arthur Penn walks her out clean in four minutes."
          }
          if (leveraged && has("director recording")) {
            return "Her facade has cracked and the director's taped threat still sits on your desk—press her alone, or invite Arthur Penn in early to hear his client's boss hang her out to dry."
          }
          if (leveraged && has("timestamp gap")) {
            return "The eleven-second timestamp skew broke her rhythm—pin the server clock reset to the executive floor to force a full confession, or ease off the mic to turn her against the board."
          }
          if (leveraged && has("counsel pact")) {
            return "Penn's hallway proffer cracked her defense—hold counsel to his terms before he steps inside, or offer Mara a sealed shield."
          }
          if (!leveraged && has("counsel pact")) {
            return "She weathered cross-examination with her alibi intact—but you still hold Arthur Penn's hallway proffer terms to pry her defense back open before the elevator doors part."
          }
          if (!leveraged) {
            return "Her composure hasn't broken yet. Unless you find a late crack in the raw badge log—or float enough immunity to keep her seated—counsel walks her out at 2:30."
          }
          return "Her alibi is broken, the tape is clean, and six minutes remain before the marshal's elevator chimes—one move sets the terms of the showdown."
        },
      },
      showdown: {
        title: "The Tape & Immunity Showdown",
        shortTitle: "Tape Showdown",
        beatLabel: "Act III-B · 2:28 AM — Counsel at the Door",
        stageTag: "CLIMAX",
        prose: [
          "The reception intercom buzzes once—Arthur Penn stepping off the elevator with a federal marshal waiting downstairs. Mara sets both palms flat on the steel table as the cassette tape nears the end of Side A.",
        ],
        reactiveBeat: (locals) => {
          const leveraged = localBool(locals, "leveraged")
          const tainted = localBool(locals, "tainted")
          const trust = localNum(locals, "trust", 0)
          const pressure = localNum(locals, "pressure", 0)
          const evidence = localList(locals, "evidence")
          const has = (clue: string) => evidence.includes(clue)

          if (tainted) {
            return "The spinning cassette still carries an unpurged procedural stain—demand a taped confession or slide a wire across the steel now and Penn will bury the entire case in a mistrial."
          }
          if (leveraged && has("director recording") && trust >= 2) {
            return "Her alibi is broken, the record is spotless, and she trusts you enough to believe the director is cutting her loose—slide the concealed lapel wire across the table now and she might actually wear it."
          }
          if (leveraged && pressure >= 3) {
            return "Clean evidence has pinned her to the wall with nowhere left to pivot—tap the spinning cassette and she is one heartbeat from putting every keystroke on tape."
          }
          if (leveraged && trust >= 1) {
            return "Her alibi is gone, the tape is clean, and her eyes keep drifting to the federal immunity folder—push the pen across the steel before the doorknob turns."
          }
          if (!leveraged) {
            return "Her alibi is still standing and Arthur Penn is twenty feet down the hall—without leverage on the record, pushing too hard hands her the door."
          }
          return "Side A is almost out of tape on a clean record—choose whether to gamble on a wire, demand the confession, or slide the immunity proffer across the steel."
        },
      },
    },
    endings: [
      {
        name: "The Wiretap Flip",
        secret: true,
        prose:
          "Mara stares at the concealed lapel wire for three quiet heartbeats, then slips it inside her collar before her attorney knocks. At 9:00 AM tomorrow she walks into the clearinghouse boardroom wired straight to your van—and the director puts his own signature on federal tape.",
      },
      {
        name: "Full Confession on Tape",
        secret: false,
        prose:
          "The silence stretches five seconds too long, and then it snaps. Cornered by clean, unassailable timestamps, Mara leans toward the microphone, states her name clearly for the cassette, and walks through every keystroke of the 2:04 AM wire.",
      },
      {
        name: "Witness Protection Deal",
        secret: false,
        prose:
          "Mara uncaps the pen without glancing at the door. She initials every page of the immunity proffer and slides the director's routing sheet beside the recorder. When counsel enters thirty seconds later, she already has federal protection—and you have the board.",
      },
      {
        name: "Mistrial — Tainted Record",
        secret: false,
        prose:
          "At arraignment it takes Arthur Penn four minutes to play back your off-book shortcut and collapse the entire tape. The judge suppresses the transcript before lunch, and forty million stays buried behind a procedural dismissal.",
      },
      {
        name: "Walked Out with Counsel",
        secret: false,
        prose:
          "Mara buttons her trench coat without hurrying. Without a cracked alibi on the record, every push told her the one thing she needed to know: you don't have enough to hold her. At 2:31 AM Arthur Penn holds the door open.",
      },
      {
        name: "Pulled Off the Case",
        secret: false,
        prose:
          "The cassette clicks off with a flat metallic snap. By 2:45 AM the Deputy Chief steps into the corridor, collects your 4B folder without meeting your eyes, and reassigns the wire inquiry to a desk that never rings after midnight.",
      },
    ],
    stripBadges: (locals) => {
      const trust = typeof locals["trust"] === "number" ? locals["trust"] : null
      const pressure = typeof locals["pressure"] === "number" ? locals["pressure"] : null
      const leveraged = typeof locals["leveraged"] === "boolean" ? locals["leveraged"] : null
      const tainted = locals["tainted"] === true
      const evidence = Array.isArray(locals["evidence"]) ? locals["evidence"].map(String) : null
      return [
        {
          label: "trust",
          value: trust === null ? "—" : String(trust),
          ...(trust !== null && trust >= 2 ? { tone: "good" as const } : {}),
        },
        {
          label: "pressure",
          value: pressure === null ? "—" : String(pressure),
          ...(pressure !== null && pressure >= 3 ? { tone: "accent" as const } : {}),
        },
        {
          label: "alibi",
          value: leveraged === null ? "—" : leveraged ? "cracked" : "intact",
          ...(leveraged === true ? { tone: "good" as const } : {}),
        },
        ...(tainted ? [{ label: "record", value: "tainted", tone: "bad" as const }] : []),
        { label: "evidence", value: evidence === null ? "—" : evidence.join(", ") },
      ]
    },
  },
}

export const storySpec = (story: StoryId): StorySpec => StoryCatalog[story]
export const endingsOf = (story: StoryId): ReadonlyArray<EndingInfo> => StoryCatalog[story].endings
export const secretEndingOf = (story: StoryId): string => StoryCatalog[story].secretEnding

/** Back-compat aliases for Story I (`glass-ledger`). */
export const Endings: ReadonlyArray<EndingInfo> = StoryCatalog["glass-ledger"].endings
export const SecretEnding = StoryCatalog["glass-ledger"].secretEnding

/** A passage's title and prose; an edited story's new passage gets its id as a title. */
export const passageInfo = (story: StoryId, passage: string): PassageInfo =>
  StoryCatalog[story].passages[passage] ?? {
    title: passage.charAt(0).toUpperCase() + passage.slice(1),
    beatLabel: "Custom Passage",
    prose: ["A passage added in your edited script. The story reached it cleanly in the VM."],
  }

/** The live state-reactive situational paragraph for a passage, or `null` when static. */
export const passageReactiveBeat = (story: StoryId, passage: string, locals: Locals): string | null => {
  const beat = passageInfo(story, passage).reactiveBeat?.(locals) ?? null
  return beat !== null && beat.trim() !== "" ? beat : null
}

/** Full rendered prose paragraphs for a passage, including any live state-reactive beat. */
export const passageProse = (story: StoryId, passage: string, locals: Locals): ReadonlyArray<string> => {
  const info = passageInfo(story, passage)
  const reactive = passageReactiveBeat(story, passage, locals)
  return reactive !== null ? [...info.prose, reactive] : info.prose
}

export const endingInfo = (story: StoryId, name: string): EndingInfo =>
  StoryCatalog[story].endings.find((ending) => ending.name === name) ?? {
    name,
    secret: false,
    prose: "An ending added in your edited script. The story reached it cleanly in the VM.",
  }

const romans: ReadonlyArray<readonly [number, string]> = [
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"],
]

/** `4` is `IV`. */
export const roman = (value: number): string => {
  let rest = Math.max(1, Math.floor(value))
  let out = ""
  for (const [size, glyph] of romans) {
    while (rest >= size) {
      out += glyph
      rest -= size
    }
  }
  return out
}

/** A local's value as the ledger prints it. */
export const formatLocal = (value: LocalValue): string =>
  Array.isArray(value) ? `[${value.map((item) => JSON.stringify(item)).join(", ")}]` : JSON.stringify(value)

// ---------------------------------------------------------------------------------------------------------------
// Draft bug injection & script analysis
// ---------------------------------------------------------------------------------------------------------------

/** Introduces the story's classic state-mismatch bug so its secret ending becomes unreachable. */
export const injectStoryBug = (story: StoryId, source: string): Option.Option<string> => {
  const spec = StoryCatalog[story]
  return source.includes(spec.cleanCondition)
    ? Option.some(source.replace(spec.cleanCondition, spec.brokenCondition))
    : Option.none()
}

/** Whether `source` carries this story's Broken Draft state bug. */
export const hasStoryBug = (story: StoryId, source: string): boolean =>
  source.includes(StoryCatalog[story].bugLineMatch)

/** Matches a string literal for `value` in double quotes, single quotes, or template backticks. */
const quotedForms = (value: string): ReadonlyArray<string> => {
  const dbl = JSON.stringify(value)
  const inner = dbl.slice(1, -1)
  const sgl = `'${inner.replace(/\\"/g, '"').replace(/'/g, "\\'")}'`
  const btk = `\`${inner.replace(/\\"/g, '"').replace(/`/g, "\\`")}\``
  return [dbl, sgl, btk]
}

/** The 1-based line of the script that asks at `passage`, for the margin's highlight. */
export const askLineOf = (source: string, passage: string): number | null => {
  const needles = quotedForms(passage).map((q) => `story.ask(${q}`)
  const index = source.split("\n").findIndex((line) => needles.some((n) => line.includes(n)))
  return index < 0 ? null : index + 1
}

/** The 1-based lines that return `ending`. */
export const returnLinesOf = (source: string, ending: string): ReadonlyArray<number> => {
  const needles = quotedForms(ending).map((q) => `return ${q}`)
  return source.split("\n").flatMap((line, index) => (needles.some((n) => line.includes(n)) ? [index + 1] : []))
}

const decodeStringLiteral = (raw: string): string | null => {
  if (raw.length < 2) return null
  const quote = raw[0]
  if (quote === '"') {
    try {
      const parsed: unknown = JSON.parse(raw)
      return typeof parsed === "string" ? parsed : null
    } catch {
      return null
    }
  }
  if (quote === "`" && raw.includes("${")) return null
  if (quote === "'" || quote === "`") {
    const inner = raw.slice(1, -1)
    let out = ""
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i]!
      if (ch === "\\" && i + 1 < inner.length) {
        const next = inner[++i]!
        out += next === "n" ? "\n" : next === "r" ? "\r" : next === "t" ? "\t" : next
      } else {
        out += ch
      }
    }
    return out
  }
  return null
}

/**
 * Extracts ending string literals declared by `return` statements inside `function <entryName>(...)`.
 * Comments and nested function bodies are skipped so helper returns never leak in.
 */
export const declaredEndingsOf = (source: string, entryName = "glassLedger"): ReadonlyArray<string> => {
  type Tok = {
    readonly kind: "ident" | "string" | "punct" | "other"
    readonly text: string
    readonly start: number
    readonly end: number
  }
  const tokens: Array<Tok> = []
  const n = source.length
  let i = 0
  while (i < n) {
    const ch = source[i]!
    if (/\s/.test(ch)) {
      i += 1
      continue
    }
    if (ch === "/" && source[i + 1] === "/") {
      i += 2
      while (i < n && source[i] !== "\n") i += 1
      continue
    }
    if (ch === "/" && source[i + 1] === "*") {
      i += 2
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i += 1
      i += 2
      continue
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const start = i
      const quote = ch
      i += 1
      while (i < n) {
        if (source[i] === "\\") {
          i += 2
          continue
        }
        if (source[i] === quote) {
          i += 1
          break
        }
        i += 1
      }
      tokens.push({ kind: "string", text: source.slice(start, i), start, end: i })
      continue
    }
    if (/[A-Za-z_$]/.test(ch)) {
      const start = i
      i += 1
      while (i < n && /[A-Za-z0-9_$]/.test(source[i]!)) i += 1
      tokens.push({ kind: "ident", text: source.slice(start, i), start, end: i })
      continue
    }
    if (ch === "=" && source[i + 1] === ">") {
      tokens.push({ kind: "punct", text: "=>", start: i, end: i + 2 })
      i += 2
      continue
    }
    if ("{}()[],;.:=?+-*/%&|^!<>~".includes(ch)) {
      tokens.push({ kind: "punct", text: ch, start: i, end: i + 1 })
      i += 1
      continue
    }
    tokens.push({ kind: "other", text: ch, start: i, end: i + 1 })
    i += 1
  }

  const closeOf = (open: number, openCh: string, closeCh: string): number => {
    let depth = 0
    for (let k = open; k < tokens.length; k++) {
      if (tokens[k]!.kind === "punct") {
        if (tokens[k]!.text === openCh) depth += 1
        else if (tokens[k]!.text === closeCh) {
          depth -= 1
          if (depth === 0) return k
        }
      }
    }
    return -1
  }

  const constStrings = new Map<string, ReadonlyArray<string>>()

  const evalStaticStrings = (slice: ReadonlyArray<Tok>, seen = new Set<string>()): ReadonlyArray<string> => {
    if (slice.length === 0) return []
    if (slice[slice.length - 1]!.kind === "punct" && slice[slice.length - 1]!.text === "!") {
      return evalStaticStrings(slice.slice(0, -1), seen)
    }
    if (slice[0]!.kind === "punct" && slice[0]!.text === "(") {
      let depth = 0
      let matchesEnd = false
      for (let idx = 0; idx < slice.length; idx++) {
        if (slice[idx]!.kind === "punct") {
          if (slice[idx]!.text === "(") depth += 1
          else if (slice[idx]!.text === ")") {
            depth -= 1
            if (depth === 0) {
              matchesEnd = idx === slice.length - 1
              break
            }
          }
        }
      }
      if (matchesEnd) return evalStaticStrings(slice.slice(1, -1), seen)
    }
    if (slice.length === 1 && slice[0]!.kind === "string") {
      const decoded = decodeStringLiteral(slice[0]!.text)
      return decoded !== null && decoded.trim() !== "" ? [decoded] : []
    }
    if (slice.length === 1 && slice[0]!.kind === "ident") {
      const name = slice[0]!.text
      if (!seen.has(name) && constStrings.has(name)) return constStrings.get(name)!
      return []
    }
    let depth = 0
    let qIdx = -1
    let colonIdx = -1
    let ternaryDepth = 0
    for (let idx = 0; idx < slice.length; idx++) {
      const tok = slice[idx]!
      if (tok.kind === "punct") {
        if (tok.text === "(" || tok.text === "[" || tok.text === "{") depth += 1
        else if (tok.text === ")" || tok.text === "]" || tok.text === "}") depth = Math.max(0, depth - 1)
        else if (depth === 0 && tok.text === "?") {
          if (qIdx < 0) qIdx = idx
          else ternaryDepth += 1
        } else if (depth === 0 && tok.text === ":" && qIdx >= 0) {
          if (ternaryDepth === 0) {
            colonIdx = idx
            break
          }
          ternaryDepth -= 1
        }
      }
    }
    if (qIdx >= 0 && colonIdx > qIdx) {
      return [
        ...evalStaticStrings(slice.slice(qIdx + 1, colonIdx), seen),
        ...evalStaticStrings(slice.slice(colonIdx + 1), seen),
      ]
    }
    depth = 0
    for (let idx = 1; idx < slice.length; idx++) {
      const tok = slice[idx]!
      if (tok.kind === "punct") {
        if (tok.text === "(" || tok.text === "[" || tok.text === "{") depth += 1
        else if (tok.text === ")" || tok.text === "]" || tok.text === "}") depth = Math.max(0, depth - 1)
      } else if (depth === 0 && tok.kind === "ident" && (tok.text === "as" || tok.text === "satisfies")) {
        return evalStaticStrings(slice.slice(0, idx), seen)
      }
    }
    depth = 0
    const parts: Array<Array<Tok>> = [[]]
    let hasPlus = false
    for (let idx = 0; idx < slice.length; idx++) {
      const tok = slice[idx]!
      if (tok.kind === "punct") {
        if (tok.text === "(" || tok.text === "[" || tok.text === "{") depth += 1
        else if (tok.text === ")" || tok.text === "]" || tok.text === "}") depth = Math.max(0, depth - 1)
        else if (depth === 0 && tok.text === "+") {
          hasPlus = true
          parts.push([])
          continue
        }
      }
      parts[parts.length - 1]!.push(tok)
    }
    if (hasPlus) {
      let combined = ""
      for (const part of parts) {
        const vals = evalStaticStrings(part, seen)
        if (vals.length !== 1) return []
        combined += vals[0]!
      }
      return combined.trim() !== "" ? [combined] : []
    }
    return []
  }

  const collectConstStrings = (startIdx: number, endIdx: number): void => {
    for (let k = startIdx; k < endIdx; k++) {
      const t = tokens[k]!
      if (t.kind === "ident" && t.text === "function") {
        let j = k + 1
        while (j < endIdx && !(tokens[j]!.kind === "punct" && tokens[j]!.text === "{")) j += 1
        const c = j < endIdx ? closeOf(j, "{", "}") : -1
        if (c > j) k = c
        continue
      }
      if (t.kind === "punct" && t.text === "=>" && tokens[k + 1]?.kind === "punct" && tokens[k + 1]?.text === "{") {
        const c = closeOf(k + 1, "{", "}")
        if (c > k + 1) k = c
        continue
      }
      if (t.kind === "ident" && t.text === "const" && tokens[k + 1]?.kind === "ident") {
        const name = tokens[k + 1]!.text
        let eqIdx = k + 2
        if (tokens[eqIdx]?.kind === "punct" && tokens[eqIdx]?.text === ":") {
          let td = 0
          eqIdx += 1
          while (eqIdx < endIdx) {
            const cur = tokens[eqIdx]!
            if (cur.kind === "punct") {
              if (cur.text === "(" || cur.text === "[" || cur.text === "{" || cur.text === "<") td += 1
              else if (cur.text === ")" || cur.text === "]" || cur.text === "}" || cur.text === ">")
                td = Math.max(0, td - 1)
              else if (td === 0 && (cur.text === "=" || cur.text === ";")) break
            }
            eqIdx += 1
          }
        }
        if (tokens[eqIdx]?.kind === "punct" && tokens[eqIdx]?.text === "=") {
          let depth = 0
          let j = eqIdx + 1
          const rhs: Array<Tok> = []
          while (j < endIdx) {
            const cur = tokens[j]!
            const prev = tokens[j - 1]!
            if (depth === 0 && j > eqIdx + 1 && source.slice(prev.end, cur.start).includes("\n")) {
              const continues =
                (prev.kind === "punct" && ["?", ":", "+", "(", "["].includes(prev.text)) ||
                (cur.kind === "punct" && ["?", ":", "+"].includes(cur.text)) ||
                (cur.kind === "ident" && (cur.text === "as" || cur.text === "satisfies"))
              if (!continues) break
            }
            if (
              cur.kind === "punct" &&
              (cur.text === ";" || (cur.text === "," && depth === 0) || (cur.text === "}" && depth === 0))
            )
              break
            if (cur.kind === "punct" && (cur.text === "(" || cur.text === "[" || cur.text === "{")) depth += 1
            else if (cur.kind === "punct" && (cur.text === ")" || cur.text === "]" || cur.text === "}"))
              depth = Math.max(0, depth - 1)
            rhs.push(cur)
            j += 1
          }
          const vals = evalStaticStrings(rhs, new Set([name]))
          if (vals.length > 0) constStrings.set(name, vals)
        }
      }
    }
  }

  let bodyOpen = -1
  for (let k = 0; k + 3 < tokens.length; k++) {
    if (
      tokens[k]!.kind === "ident" &&
      tokens[k]!.text === "function" &&
      tokens[k + 1]!.kind === "ident" &&
      tokens[k + 1]!.text === entryName
    ) {
      let j = k + 2
      while (j < tokens.length && !(tokens[j]!.kind === "punct" && tokens[j]!.text === "{")) j += 1
      if (j < tokens.length) {
        bodyOpen = j
        break
      }
    }
  }
  if (bodyOpen < 0) return []
  const bodyClose = closeOf(bodyOpen, "{", "}")
  if (bodyClose < 0) return []

  collectConstStrings(0, bodyOpen)
  collectConstStrings(bodyOpen + 1, bodyClose)

  const found: Array<string> = []
  const add = (value: string) => {
    if (value.trim() !== "" && !found.includes(value)) found.push(value)
  }

  for (let k = bodyOpen + 1; k < bodyClose; k++) {
    const t = tokens[k]!
    if (t.kind === "ident" && t.text === "function") {
      let j = k + 1
      while (j < bodyClose && !(tokens[j]!.kind === "punct" && tokens[j]!.text === "{")) j += 1
      const c = j < bodyClose ? closeOf(j, "{", "}") : -1
      if (c > j) k = c
      continue
    }
    if (t.kind === "punct" && t.text === "=>" && tokens[k + 1]?.kind === "punct" && tokens[k + 1]?.text === "{") {
      const c = closeOf(k + 1, "{", "}")
      if (c > k + 1) k = c
      continue
    }
    if (t.kind === "ident" && t.text === "return" && tokens[k - 1]?.text !== ".") {
      let depth = 0
      let j = k + 1
      const exprTokens: Array<Tok> = []
      while (j < bodyClose) {
        const cur = tokens[j]!
        const prev = tokens[j - 1]!
        if (depth === 0 && j > k + 1 && source.slice(prev.end, cur.start).includes("\n")) {
          const continues =
            (prev.kind === "punct" && ["?", ":", "+", "(", "["].includes(prev.text)) ||
            (cur.kind === "punct" && ["?", ":", "+"].includes(cur.text))
          if (!continues) break
        }
        if (cur.kind === "punct" && (cur.text === ";" || (cur.text === "}" && depth === 0))) break
        if (cur.kind === "punct" && (cur.text === "(" || cur.text === "[" || cur.text === "{")) {
          depth += 1
        } else if (cur.kind === "punct" && (cur.text === ")" || cur.text === "]" || cur.text === "}")) {
          depth = Math.max(0, depth - 1)
        }
        exprTokens.push(cur)
        j += 1
      }
      for (const value of evalStaticStrings(exprTokens)) add(value)
      k = j - 1
    }
  }
  return found
}

/**
 * The endings a verification certificate, reachability graph, and endings table should track for `proof`.
 */
export const proofEndings = (story: StoryId, source: string | null, proof: StoryProof): ReadonlyArray<string> => {
  const canonical = StoryCatalog[story].endings
  const reached = Object.keys(proof.endings)
  if (source === null) {
    const extras = reached.filter((name) => !canonical.some((ending) => ending.name === name))
    return [...canonical.map((ending) => ending.name), ...extras]
  }
  const declared = declaredEndingsOf(source, StoryCatalog[story].entryName)
  const present = new Set([...declared, ...reached])
  if (present.size === 0) return []
  const ordered: Array<string> = []
  for (const ending of canonical) {
    if (present.has(ending.name)) ordered.push(ending.name)
  }
  for (const name of declared) {
    if (!ordered.includes(name)) ordered.push(name)
  }
  for (const name of reached) {
    if (!ordered.includes(name)) ordered.push(name)
  }
  return ordered
}
