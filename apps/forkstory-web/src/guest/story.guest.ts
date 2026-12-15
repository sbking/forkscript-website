function glassLedger(story: Story): string {
  // Midnight. Three hours until the bell.
  const Threshold = {
    ShiftHours: 3,
    CaughtSuspicion: 2,
    PatrolSlipSuspicion: 1,
    InsiderTrust: 2,
  } as const

  let hoursLeft: number = Threshold.ShiftHours
  let trust = 0
  let suspicion = 0
  let forged = false
  let framed = false
  let bellMuted = false
  const pocket: string[] = ["torn receipt"]
  const visited: string[] = []

  type Choice = { id: string; label: string }
  const labels = (options: readonly Choice[]) =>
    options.map((option) => option.label)

  const has = (item: string) => pocket.includes(item)
  const been = (wing: string) =>
    visited.includes(wing)

  function crackVaultLatch(
    story: Story,
    hasKey: boolean,
    quietApproach: boolean,
  ): "sealed" | "tripped" {
    const latchOptions = hasKey
      ? ([
          {
            id: "swap-decoy",
            label:
              "Seat the brass key and leave a wax " +
              "decoy on the velvet",
          },
          {
            id: "take-bond",
            label:
              "Unlock the case and pocket both " +
              "the wax seal and bearer bond",
          },
        ] as const)
      : ([
          {
            id: "pick-pins",
            label:
              "Work the brass latch pins blind " +
              "with a pocketknife",
          },
          {
            id: "smash-case",
            label:
              "Shatter the glass vitrine and " +
              "snatch the seal",
          },
        ] as const)

    const move = latchOptions[
      story.ask("vault-latch", labels(latchOptions))
    ]?.id

    if (move === "smash-case") return "tripped"

    pocket.push("wax seal")

    if (move === "take-bond") {
      pocket.push("bearer bond")
      suspicion += 1
    } else if (move === "pick-pins") {
      suspicion += quietApproach
        ? Threshold.PatrolSlipSuspicion
        : Threshold.CaughtSuspicion
    }

    return "sealed"
  }

  const wingCatalog = [
    {
      id: "counting",
      label:
        "Enter the Counting Room — the night " +
        "clerk behind the brass grille",
    },
    {
      id: "vault",
      label:
        "Slip into the Glass Vault — the retired " +
        "brass seal on velvet",
    },
    {
      id: "study",
      label:
        "Step into the Clerk's Study — the open " +
        "ledger under the green lamp",
    },
    {
      id: "belfry",
      label:
        "Climb the Bell Tower — the iron alarm " +
        "bell and patrol sheet",
    },
  ] as const

  // Each visit costs an hour. Pick three wings.
  while (hoursLeft > 0) {
    const wingOptions = wingCatalog.filter(
      (entry) => !been(entry.id),
    )
    const wing = wingOptions[
      story.ask("clearinghouse", labels(wingOptions))
    ]?.id
    if (wing !== undefined) visited.push(wing)

    if (wing === "counting") {
      const countingOptions: Choice[] =
        has("wax seal")
        ? [
            {
              id: "offer-cut",
              label:
                "Slide the wax seal across the " +
                "grille and offer the clerk a cut",
            },
            {
              id: "slip-cipher",
              label:
                "Pocket the clerk's cipher slip " +
                "while he checks the gas lamp",
            },
          ]
        : [
            ...(has("torn receipt")
              ? [
                  {
                    id: "show-receipt",
                    label:
                      "Show the clerk the torn " +
                      "receipt and ask for his " +
                      "ledger key",
                  },
                ]
              : []),
            {
              id: "lift-key",
              label:
                "Lift his spare brass key while " +
                "he totals the margin",
            },
            ...(has("audit notes")
              ? [
                  {
                    id: "leverage-audit",
                    label:
                      "Slide your copied column " +
                      "totals under the grille " +
                      "and demand his cipher slip",
                  },
                ]
              : []),
          ]

      const move = countingOptions[
        story.ask("counting",
          labels(countingOptions),
        )
      ]?.id

      if (move === "offer-cut") {
        trust += Threshold.InsiderTrust
      } else if (move === "slip-cipher") {
        suspicion += 1
        pocket.push("cipher slip")
      } else if (move === "leverage-audit") {
        pocket.push("brass key")
        pocket.push("cipher slip")
      } else if (move === "show-receipt") {
        trust += 1
        pocket.push("brass key")
      } else {
        suspicion += 1
        pocket.push("brass key")
      }
    } else if (wing === "vault") {
      const outcome = crackVaultLatch(
        story,
        has("brass key"),
        bellMuted || has("patrol sheet"),
      )
      if (outcome === "tripped") {
        return "The Shattered Vault"
      }
    } else if (wing === "study") {
      const studyOptions = has("wax seal")
        ? ([
            {
              id: "stamp-ledger",
              label:
                "Stamp the midnight ledger with " +
                "the clearinghouse wax seal",
            },
            {
              id: "frame-clerk",
              label:
                "Stamp the clerk's private margin " +
                "to pin the shortfall on him",
            },
          ] as const)
        : ([
            {
              id: "copy-totals",
              label:
                "Copy the doctored column totals " +
                "silently before he returns",
            },
            {
              id: "wait-clerk",
              label:
                "Wait under the green lamp to " +
                "strike a quiet deal with the " +
                "clerk",
            },
          ] as const)

      const move = studyOptions[
        story.ask("study", labels(studyOptions))
      ]?.id

      if (move === "stamp-ledger") {
        forged = true
        pocket.push("settled receipt")
      } else if (move === "frame-clerk") {
        framed = true
        suspicion += 1
      } else if (move === "copy-totals") {
        pocket.push("audit notes")
      } else {
        trust += 1
      }
    } else {
      const belfryOptions = [
        {
          id: "muffle-bell",
          label:
            "Pack heavy felt around the iron bell " +
            "clapper",
        },
        {
          id: "watch-log",
          label:
            "Read the watchman's 3:00 AM patrol " +
            "sheet and erase your trail",
        },
      ] as const

      const move = belfryOptions[
        story.ask("belfry", labels(belfryOptions))
      ]?.id

      if (move === "muffle-bell") {
        bellMuted = true
      } else {
        if (suspicion > 0) suspicion -= 1
        pocket.push("patrol sheet")
      }
    }

    hoursLeft -= 1

    if (
      suspicion >= Threshold.CaughtSuspicion &&
      !bellMuted
    ) {
      return "Rung Out at Three"
    }
  }

  // The bell gate, 3:00 AM.
  const slippedWatch =
    suspicion === Threshold.PatrolSlipSuspicion &&
    has("patrol sheet")

  const exitOptions: Choice[] = [
    {
      id: "bell-gate",
      label: has("settled receipt")
        ? "Present the settled receipt at the " +
            "iron bell gate under the clerk's " +
            "lamp"
        : slippedWatch && !bellMuted
          ? "Time the watchman's patrol sheet " +
              "and slip past the iron bell gate"
          : "Walk straight through the iron " +
              "bell gate under the clerk's lamp",
    },
    {
      id: "river-door",
      label:
        "Slip out the narrow service door into " +
        "the river fog",
    },
  ]

  if (has("bearer bond")) {
    exitOptions.push({
      id: "bribe-gate",
      label:
        "Fold the bearer bond into the clerk's " +
        "ledger to buy silent passage",
    })
  }

  if (has("cipher slip") && has("audit notes")) {
    exitOptions.push({
      id: "blackmail-gate",
      label:
        "Lay the decoded cipher and audit notes " +
        "under the lamp to force a cut",
    })
  } else if (has("cipher slip")) {
    exitOptions.push({
      id: "barter-cipher",
      label:
        "Trade the clerk's cipher slip back at " +
        "the gate for a silent share",
    })
  }

  const exit = exitOptions[
    story.ask("gate", labels(exitOptions))
  ]?.id

  if (
    forged &&
    exit === "bell-gate" &&
    suspicion === 0
  ) {
    return "The Ghost Ledger"
  }

  if (
    exit === "bribe-gate" ||
    exit === "blackmail-gate"
  ) {
    return "The Insider's Cut"
  }

  if (exit === "barter-cipher") {
    if (
      bellMuted ||
      suspicion <= Threshold.PatrolSlipSuspicion
    ) {
      return "The Insider's Cut"
    }
    return "Rung Out at Three"
  }

  if (
    suspicion >= Threshold.PatrolSlipSuspicion &&
    exit === "bell-gate" &&
    !bellMuted &&
    !slippedWatch
  ) {
    return "Rung Out at Three"
  }

  if (
    trust >= Threshold.InsiderTrust &&
    exit === "bell-gate"
  ) {
    return "The Insider's Cut"
  }

  if (
    framed &&
    (exit === "river-door" ||
    bellMuted ||
    has("patrol sheet"))
  ) {
    return "The Double Cross"
  }

  if (has("bearer bond")) {
    return "The Bearer's Ransom"
  }

  return "Empty Hands at Dawn"
}

/*
 * The leading `glassLedger` function is the canonical Glass Ledger script shown on the page and editable in Verify
 * mode. Below is its one capability, `story.ask`, and the shared unit (`storyUnit`) that runs either story's top
 * level, pauses before its first passage, and seals that opening continuation. The handler program
 * (`story.handler.guest.ts`) wakes it, resumes each passage with the reader's choice, and forks earlier passages as
 * often as the reader likes.
 */

function storyUnit(checkFirst?: boolean): (date: DateConstructor, scope: (date: DateConstructor) => typeof glassLedger) => StoryUnitSeal {
  const shared = Fx.shared
  let sharedRead = false
  Object.defineProperty(Fx, "shared", {
    configurable: true,
    enumerable: false,
    get() {
      sharedRead = true
      return shared
    }
  })
  const hostRead = watchHostInputs()
  hardenIntrinsics()
  return (date, scope) => {
    let trackedLine: number | null = null
    const StoryOp = Fx.define<{
      begin(): void
      ask(passage: string, choices: Array<string>, locals: Locals, line: number | null): unknown
    }>("Story")
    const storyHandler = Fx.handler(StoryOp, {
      begin: (k): StoryStep => ({ op: "begin", data: null, k }),
      ask: (passage, choices, locals, line, k): StoryStep =>
        line === null
          ? { op: "ask", data: { passage, choices, locals }, k }
          : { op: "ask", data: { passage, choices, locals }, line, k },
      return: (ending: string): StoryStep => {
        const line = trackedLine
        trackedLine = null
        return line === null ? { op: "end", data: ending } : { op: "end", data: ending, line }
      }
    })
    const root = Fx.use(storyHandler).run(() => {
      const tell = scope(date)
      const story: Story = {
        ask(passage, choices, locals) {
          const snap = locals === undefined ? {} : locals
          const line = trackedLine
          trackedLine = null
          let answer: unknown = StoryOp.ask(passage, choices, snap, line)
          // A handler that only wants to look (a bookmark waking) asks again: the same question comes back.
          while (typeof answer !== "number") answer = StoryOp.ask(passage, choices, snap, line)
          return answer
        }
      }
      Object.defineProperty(story, "__at", {
        value(line: number) {
          trackedLine = line
          return story
        },
        enumerable: false,
        configurable: false,
        writable: false
      })
      StoryOp.begin()
      return tell(story)
    })
    if (root.op !== "begin") {
      root.k?.abort("not an opening")
      throw new Error("The story paused before its first passage")
    }
    if (checkFirst === true) {
      const first = root.k.resume("peek")
      first.k?.abort("checked")
    }
    const sealed: unknown = root.k.toBytes()
    return {
      token: (sealed as GuestBytes).toBase64({ alphabet: "base64url", omitPadding: true }),
      sharedState: sharedRead,
      nondeterministic: hostRead()
    }
  }
}

declare const Fx: FxGlobal
declare function hardenIntrinsics(): number
declare function watchHostInputs(): () => boolean

interface GuestBytes {
  toBase64(options: { readonly alphabet: "base64url"; readonly omitPadding: boolean }): string
}

/** The story's one capability: show a passage and its choices, and pause until the reader picks one. */
export interface Story {
  ask(passage: string, choices: Array<string>, locals?: Locals): number
}

interface StoryUnitSeal {
  readonly token: string
  readonly sharedState: boolean
  readonly nondeterministic: boolean
}

type Locals = Readonly<Record<string, unknown>>

import type { Continuation, FxGlobal } from "@forkscript-website/forkscript-runtime"

/** What the unit's handler answers: a pause with its continuation, or the ending the story returned. */
export type StoryStep =
  | { readonly op: "begin" | "ask"; readonly data: unknown; readonly line?: number; readonly k: Continuation<any, StoryStep> }
  | { readonly op: "end"; readonly data: string; readonly line?: number; readonly k?: undefined }

/** The entry functions, by the names the programs in the bundle call them (the host never imports them). */
export interface StoryUnitEntries {
  readonly storyUnit: typeof storyUnit
}
