import { Option, Predicate } from "effect"

import type { StoryId } from "./seal-token.ts"
import { declaredEndingsOf } from "./story-endings.ts"
import type { LocalValue, Locals, StoryProof } from "./story-types.ts"

export { declaredEndingsOf }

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
  readonly prose: readonly string[]
  readonly reactiveBeat?: (locals: Locals) => string | null
}

const localList = (locals: Locals, key: string): readonly string[] => {
  const value = locals[key]

  return Array.isArray(value) ? value.map(String) : []
}

const localBool = (locals: Locals, key: string): boolean => locals[key] === true

const localNum = (locals: Locals, key: string, fallback = 0): number => {
  const value = locals[key]

  return Predicate.isNumber(value) ? value : fallback
}

const localStr = (locals: Locals, key: string): string => {
  const value = locals[key]

  return Predicate.isString(value) ? value : ""
}

export interface StateBadge {
  readonly label: string
  readonly value: string
  readonly tone?: "good" | "bad" | "accent" | undefined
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
  readonly endings: readonly EndingInfo[]
  readonly stripBadges: (locals: Locals) => readonly StateBadge[]
}

const alibiStatus = (leveraged: boolean) => (leveraged ? "cracked" : "intact")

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
      "A midnight clearinghouse heist inside a while (hoursLeft > 0) loop and a nested crackVaultLatch() helper. Visit three of the four wings in any order before 3:00 AM, or click any earlier beat to fork a parallel heist.",
    secretEnding: "The Ghost Ledger",
    cleanCondition: 'exit === "bell-gate" &&\n    suspicion === 0',
    brokenCondition: 'exit === "bell-gate" &&\n    suspicion === 0 && bellMuted',
    bugLineMatch: "suspicion === 0 && bellMuted",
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

          const notes: string[] = []

          if (forged) {
            notes.push("the freshly stamped receipt dries inside your glove")
          } else if (framed) {
            notes.push("the clerk's own monogram sits inked on his missing column")
          } else if (has("bearer bond")) {
            notes.push("the stolen bearer bond and retired wax seal weigh down your lining")
          } else if (has("cipher slip") && has("audit notes")) {
            notes.push("the clerk's cipher slip and copied audit totals sit together in your coat")
          } else if (has("wax seal")) {
            notes.push("the retired brass wax seal rides heavy in your pocket")
          } else if (has("brass key")) {
            notes.push("the clerk's spare brass key waits for the glass vitrine")
          } else if (has("audit notes")) {
            notes.push("your copied column totals from the study are folded in your palm")
          }

          if (bellMuted) {
            notes.push("overhead, the felt-packed alarm bell hangs dead in its frame")
          } else if (has("patrol sheet")) {
            notes.push("the watchman's 3:00 AM patrol cadence is memorized in your pocket")
          }

          const heatTail =
            suspicion >= 1 && !bellMuted
              ? " Footsteps echo sharper down the arcade—one more slip before three rings the house."
              : ""

          const [firstNote, ...otherNotes] = notes

          const carryLine =
            firstNote === undefined
              ? " Three wings still wait in the dark."
              : ` ${firstNote.charAt(0).toUpperCase()}${firstNote.slice(1)}${otherNotes.length > 0 ? `, and ${otherNotes.join(", ")}` : ""}.`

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
            return "The clerk's brass key fits the recessed tumbler cleanly, and the muffled bell overhead guarantees silence whether you leave a wax decoy or pocket the bearer bond beside it."
          }

          if (has("brass key")) {
            return "The clerk's brass key slides smoothly into the tumbler. Leave a clean wax decoy and no one will know you stood here; pocket the bearer bond too and the missing paper will draw heat by three."
          }

          if (bellMuted) {
            return "Without the brass key you must work the pins blind with a pocketknife, though the felt jammed in the belfry keeps the wire from ringing out the arcade."
          }

          if (has("patrol sheet")) {
            return "You lack the brass key, but the watchman's patrol sheet gives you a narrow blind window to pick the pins before the next round passes."
          }

          return "You carry neither the brass key nor a quiet approach—working the wired pins blind risks ringing the tower, and shattering the vitrine wakes the entire house."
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
      const hours = Predicate.isNumber(locals.hoursLeft) ? locals.hoursLeft : null
      const trust = Predicate.isNumber(locals.trust) ? locals.trust : null
      const suspicion = Predicate.isNumber(locals.suspicion) ? locals.suspicion : null
      const bellMuted = locals.bellMuted === true
      const pocket = Array.isArray(locals.pocket) ? locals.pocket.map(String) : null
      const forged = locals.forged === true

      return [
        {
          label: "hours",
          value: hours === null ? "—" : `${hours}h`,
          tone: hours !== null && hours <= 1 ? "accent" : undefined,
        },
        {
          label: "trust",
          value: trust === null ? "—" : String(trust),
          tone: trust !== null && trust >= 2 ? "good" : undefined,
        },
        {
          label: "suspicion",
          value: suspicion === null ? "—" : String(suspicion),
          tone: suspicion !== null && suspicion >= 2 && !bellMuted ? "bad" : undefined,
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
      "A branching three-act interrogation where your opening move chooses one of three Act II scenes before reconverging inside pressContradiction(). Click any earlier beat to test a different bluff, tape, or proffer.",
    secretEnding: "The Wiretap Flip",
    cleanCondition: 'has("director recording") &&',
    brokenCondition: 'has("director recording") &&\n    has("counsel pact") &&',
    bugLineMatch: 'has("counsel pact") &&',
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
              ? "The desk tape holds the clearinghouse director's voice—alongside your off-book promise to keep his name off the log. Handle the tape carefully; Arthur Penn will tear a tainted record apart at arraignment."
              : "A clean recording of the director's backchannel call sits warm in your coat—proof he is already preparing to cut Mara loose before sunrise."
          }

          if (anchor === "timestamp gap") {
            return tainted
              ? "You have the eleven-second corridor clock skew, yet splicing a grainy silhouette into the screening already tainted the record."
              : "The eleven-second skew between the 2:04 AM badge scan and the corridor camera sits printed in front of you—clean, verifiable, and impossible for Mara to talk past."
          }

          if (anchor === "counsel pact") {
            return "Arthur Penn's hallway concession hangs unspoken across the steel table—Mara has no idea how much her own lawyer just traded outside the frosted glass."
          }

          return tainted
            ? "You came back with only the raw badge log, and threatening Penn in the corridor already stained the record if this ever reaches a judge."
            : "All you hold is the raw 2:04 AM badge log—no corroborated footage, no hallway deal, only twelve missing minutes and Mara's steady stare."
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
      const trust = Predicate.isNumber(locals.trust) ? locals.trust : null
      const pressure = Predicate.isNumber(locals.pressure) ? locals.pressure : null
      const leveraged = Predicate.isBoolean(locals.leveraged) ? locals.leveraged : null
      const tainted = locals.tainted === true
      const evidence = Array.isArray(locals.evidence) ? locals.evidence.map(String) : null

      return [
        {
          label: "trust",
          value: trust === null ? "—" : String(trust),
          tone: trust !== null && trust >= 2 ? "good" : undefined,
        },
        {
          label: "pressure",
          value: pressure === null ? "—" : String(pressure),
          tone: pressure !== null && pressure >= 3 ? "accent" : undefined,
        },
        {
          label: "alibi",
          value: leveraged === null ? "—" : alibiStatus(leveraged),
          tone: leveraged === true ? "good" : undefined,
        },
        ...(tainted ? [{ label: "record", value: "tainted", tone: "bad" as const }] : []),
        { label: "evidence", value: evidence === null ? "—" : evidence.join(", ") },
      ]
    },
  },
}

export const storySpec = (story: StoryId): StorySpec => StoryCatalog[story]

export const endingsOf = (story: StoryId): readonly EndingInfo[] => StoryCatalog[story].endings

export const secretEndingOf = (story: StoryId): string => StoryCatalog[story].secretEnding

export const Endings: readonly EndingInfo[] = StoryCatalog["glass-ledger"].endings

export const SecretEnding = StoryCatalog["glass-ledger"].secretEnding

export const passageInfo = (story: StoryId, passage: string): PassageInfo =>
  StoryCatalog[story].passages[passage] ?? {
    title: passage.charAt(0).toUpperCase() + passage.slice(1),
    beatLabel: "Custom Passage",
    prose: ["A passage added in your edited script. The story reached it cleanly in the VM."],
  }

export const passageReactiveBeat = (story: StoryId, passage: string, locals: Locals): string | null => {
  const beat = passageInfo(story, passage).reactiveBeat?.(locals) ?? null

  return beat !== null && beat.trim() !== "" ? beat : null
}

export const passageProse = (story: StoryId, passage: string, locals: Locals): readonly string[] => {
  const info = passageInfo(story, passage)
  const reactive = passageReactiveBeat(story, passage, locals)

  return reactive === null ? info.prose : [...info.prose, reactive]
}

export const endingInfo = (story: StoryId, name: string): EndingInfo =>
  StoryCatalog[story].endings.find((ending) => ending.name === name) ?? {
    name,
    secret: false,
    prose: "An ending added in your edited script. The story reached it cleanly in the VM.",
  }

const romans: readonly (readonly [number, string])[] = [
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"],
]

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

export const formatLocal = (value: LocalValue): string =>
  Array.isArray(value) ? `[${value.map((item) => JSON.stringify(item)).join(", ")}]` : JSON.stringify(value)

export const injectStoryBug = (story: StoryId, source: string): Option.Option<string> => {
  const spec = StoryCatalog[story]

  return source.includes(spec.cleanCondition)
    ? Option.some(source.replace(spec.cleanCondition, spec.brokenCondition))
    : Option.none()
}

export const hasStoryBug = (story: StoryId, source: string): boolean =>
  source.includes(StoryCatalog[story].bugLineMatch)

const quotedForms = (value: string): readonly string[] => {
  const dbl = JSON.stringify(value)
  const inner = dbl.slice(1, -1)
  const sgl = `'${inner.replaceAll('\\"', '"').replaceAll("'", "\\'")}'`
  const btk = `\`${inner.replaceAll('\\"', '"').replaceAll("`", "\\`")}\``

  return [dbl, sgl, btk]
}

export const askLineOf = (source: string, passage: string): number | null => {
  const needles = quotedForms(passage).map((q) => `story.ask(${q}`)
  const index = source.split("\n").findIndex((line) => needles.some((n) => line.includes(n)))

  return index === -1 ? null : index + 1
}

export const returnLinesOf = (source: string, ending: string): readonly number[] => {
  const needles = quotedForms(ending).map((q) => `return ${q}`)

  return source.split("\n").flatMap((line, index) => (needles.some((n) => line.includes(n)) ? [index + 1] : []))
}

export const proofEndings = (story: StoryId, source: string | null, proof: StoryProof): readonly string[] => {
  const canonical = StoryCatalog[story].endings
  const reached = Object.keys(proof.endings)

  if (source === null) {
    const extras = reached.filter((name) => !canonical.some((ending) => ending.name === name))

    return [...canonical.map((ending) => ending.name), ...extras]
  }

  const declared = declaredEndingsOf(source, StoryCatalog[story].entryName)
  const present = new Set([...declared, ...reached])

  if (present.size === 0) {
    return []
  }

  const ordered: string[] = []

  for (const ending of canonical) {
    if (present.has(ending.name)) {
      ordered.push(ending.name)
    }
  }

  for (const name of declared) {
    if (!ordered.includes(name)) {
      ordered.push(name)
    }
  }

  for (const name of reached) {
    if (!ordered.includes(name)) {
      ordered.push(name)
    }
  }

  return ordered
}
