function room4b(story: Story): string {
  // Interview Room 4B, 2:10 AM.
  const Threshold = {
    FlipTrust: 2,
    ImmunityTrust: 1,
    ConfessionPressure: 3,
    WalkoutPressure: 3,
    MajorGain: 2,
  } as const

  let trust = 0
  let pressure = 0
  let leveraged = false
  let tainted = false
  const evidence: string[] = ["badge log"]

  type Choice = { id: string; label: string }
  const labels = (options: readonly Choice[]) =>
    options.map((option) => option.label)

  const has = (clue: string) =>
    evidence.includes(clue)

  function pressContradiction(
    story: Story,
    anchor: string,
  ): "broken" | "hardened" | "walkout" {
    const pressOptions =
      anchor === "director recording"
        ? ([
            {
              id: "play-voicemail",
              label:
                "Play the director's backchannel " +
                "recording on speaker",
            },
            {
              id: "hold-tape",
              label:
                "Keep the recording hidden and " +
                "warn her he is cutting her loose",
            },
            {
              id: "bluff-warrant",
              label:
                "Claim the director already " +
                "signed a sworn statement blaming " +
                "her",
            },
          ] as const)
        : anchor === "timestamp gap"
          ? ([
              {
                id: "freeze-frame",
                label:
                  "Freeze the 2:04 AM badge scan " +
                  "against the corridor clock",
              },
              {
                id: "bluff-audio",
                label:
                  "Claim the vault microphone " +
                  "picked up her voice",
              },
              {
                id: "share-skew",
                label:
                  "Show her the clock skew " +
                  "quietly and ask who held root " +
                  "access",
              },
            ] as const)
          : anchor === "counsel pact"
            ? ([
                {
                  id: "cite-counsel",
                  label:
                    "Show her Arthur Penn's " +
                    "off-record proffer terms",
                },
                {
                  id: "lean-prison",
                  label:
                    "Warn her counsel cannot " +
                    "shield her from federal wire " +
                    "fraud",
                },
                {
                  id: "quote-conflict",
                  label:
                    "Read the retainer clause " +
                    "linking Penn's firm to the " +
                    "board",
                },
              ] as const)
            : ([
                {
                  id: "push-alibi",
                  label:
                    "Press the missing twelve " +
                    "minutes without " +
                    "corroboration",
                },
                {
                  id: "soft-open",
                  label:
                    "Set the folder down and ask " +
                    "who signed the batch order",
                },
              ] as const)

    const move = pressOptions[
      story.ask("contradiction",
        labels(pressOptions)
      )
    ]?.id

    if (
      move === "play-voicemail" ||
      move === "quote-conflict"
    ) {
      trust += 1
      pressure += 1
      return "broken"
    }

    if (
      move === "hold-tape" ||
      move === "share-skew" ||
      move === "cite-counsel"
    ) {
      trust += Threshold.MajorGain
      return "broken"
    }

    if (move === "bluff-warrant") {
      pressure += Threshold.MajorGain
      tainted = true
      return "broken"
    }

    if (move === "freeze-frame") {
      pressure += Threshold.MajorGain
      return "broken"
    }

    if (move === "bluff-audio") {
      pressure += 1
      tainted = true
      return "broken"
    }

    if (move === "lean-prison") {
      pressure += Threshold.MajorGain
      return "hardened"
    }

    if (move === "push-alibi") return "walkout"

    trust += 1
    return "hardened"
  }

  // Act I. Choose the next room.
  const openingOptions = [
    {
      id: "screen-footage",
      label:
        "Wheel in the vault monitor and cue the " +
        "2:04 AM hallway tape",
    },
    {
      id: "step-hallway",
      label:
        "Step into the corridor to feel out her " +
        "defense counsel first",
    },
    {
      id: "take-call",
      label:
        "Answer the unlisted red-line buzz from " +
        "the clearinghouse director",
    },
  ] as const

  const opening = openingOptions[
    story.ask("opening", labels(openingOptions))
  ]?.id

  // Act II. Follow the lead.
  let anchor = "badge log"

  if (opening === "screen-footage") {
    pressure += 1

    const footageOptions = [
      {
        id: "sync-clocks",
        label:
          "Cross-check the 2:04 AM badge scan " +
          "against the corridor clock skew",
      },
      {
        id: "splice-reel",
        label:
          "Pause on a grainy silhouette and imply " +
          "it is Mara",
      },
      {
        id: "cut-feed",
        label:
          "Kill the monitor and ask why the vault " +
          "camera went dark weeks ago",
      },
    ] as const

    const move = footageOptions[
      story.ask("footage", labels(footageOptions))
    ]?.id

    if (move === "sync-clocks") {
      pressure += 1
      anchor = "timestamp gap"
      evidence.push(anchor)
    } else if (move === "splice-reel") {
      tainted = true
      pressure += 1
      anchor = "timestamp gap"
      evidence.push(anchor)
    } else {
      trust += 1
    }
  } else if (opening === "step-hallway") {
    trust += 1

    const hallwayOptions = [
      {
        id: "proffer-penn",
        label:
          "Outline a quiet queen-for-a-day " +
          "proffer to Arthur Penn",
      },
      {
        id: "wedge-counsel",
        label:
          "Hint that Penn's firm also represents " +
          "the clearinghouse board",
      },
      {
        id: "threaten-bar",
        label:
          "Warn Penn off-mic that obstructing " +
          "tonight risks his license",
      },
    ] as const

    const move = hallwayOptions[
      story.ask("hallway", labels(hallwayOptions))
    ]?.id

    if (move === "proffer-penn") {
      trust += 1
      anchor = "counsel pact"
      evidence.push(anchor)
    } else if (move === "wedge-counsel") {
      pressure += 1
      anchor = "counsel pact"
      evidence.push(anchor)
    } else {
      tainted = true
      pressure += 1
    }
  } else {
    const callOptions = [
      {
        id: "record-line",
        label:
          "Tap the desk recorder onto the handset " +
          "and let him talk",
      },
      {
        id: "play-along",
        label:
          "Promise to keep his name off the log " +
          "while fishing for motive",
      },
      {
        id: "accept-cover",
        label:
          "Accept the director's transfer order " +
          "and close the folder",
      },
    ] as const

    const move = callOptions[
      story.ask("backchannel", labels(callOptions))
    ]?.id

    if (move === "accept-cover") {
      return "Pulled Off the Case"
    }

    anchor = "director recording"
    evidence.push(anchor)
    if (move === "play-along") tainted = true
  }

  // Every lead brings us back to Mara.
  const reaction = pressContradiction(story, anchor)
  if (reaction === "walkout") {
    return "Walked Out with Counsel"
  }
  if (reaction === "broken") leveraged = true

  // Act III. The quiet offer.
  const leverageOptions: Choice[] = leveraged
    ? [
        {
          id: "show-warrant",
          label:
            "Lay the federal subpoena draft " +
            "face-up beside the tape",
        },
        {
          id: "promise-shield",
          label:
            "Promise to seal her name until the " +
            "director is in cuffs",
        },
      ]
    : [
        {
          id: "stall-clock",
          label:
            "Keep the tape rolling and wait for " +
            "her to slip",
        },
        {
          id: "float-deal",
          label:
            "Float limited immunity just to keep " +
            "her in the chair",
        },
      ]

  if (has("director recording")) {
    leverageOptions.push({
      id: "summon-penn",
      label:
        "Invite Arthur Penn in early to hear the " +
        "director's taped threat off-record",
    })
  } else if (has("timestamp gap")) {
    leverageOptions.push({
      id: "clock-reconstruct",
      label:
        "Pin the eleven-second server skew to the " +
        "executive floor while the tape rolls",
    })
  } else if (has("counsel pact")) {
    leverageOptions.push({
      id: "invoke-pact",
      label:
        "Hold Arthur Penn to his hallway proffer " +
        "terms before he can walk her out",
    })
  } else if (has("badge log")) {
    leverageOptions.push({
      id: "raw-badge-bluff",
      label:
        "Flip the raw badge log open and demand " +
        "why her card pinged twice at 2:04",
    })
  }

  if (tainted) {
    leverageOptions.push({
      id: "purge-record",
      label:
        "Click the cassette off, admit the " +
        "shortcut openly, and start a fresh clean " +
        "tape",
    })
  } else if (leveraged) {
    leverageOptions.push({
      id: "turn-off-mic",
      label:
        "Click the recorder off for sixty seconds " +
        "of plain talk",
    })
  }

  const leverage = leverageOptions[
    story.ask("leverage", labels(leverageOptions))
  ]?.id

  if (
    leverage === "show-warrant" ||
    leverage === "stall-clock"
  ) {
    pressure += 1
  } else if (leverage === "summon-penn") {
    trust += Threshold.MajorGain
    leveraged = true
  } else if (leverage === "clock-reconstruct") {
    pressure += Threshold.MajorGain
    leveraged = true
  } else if (leverage === "invoke-pact") {
    trust += 1
    leveraged = true
  } else if (leverage === "raw-badge-bluff") {
    pressure += 1
    leveraged = true
  } else if (leverage === "purge-record") {
    tainted = false
    trust += 1
    if (pressure > 0) pressure -= 1
  } else if (leverage === "turn-off-mic") {
    trust += 1
    if (pressure > 0) pressure -= 1
  } else {
    trust += 1
  }

  const closingOptions = [
    {
      id: "wire-offer",
      label:
        "Slide a concealed lapel wire across the " +
        "table for tomorrow's 9:00 AM board",
    },
    {
      id: "demand-tape",
      label:
        "Tap the spinning cassette and demand a " +
        "full confession on the record",
    },
    {
      id: "slide-immunity",
      label:
        "Push the federal immunity proffer and " +
        "pen across the steel table",
    },
  ] as const

  const closing = closingOptions[
    story.ask("showdown", labels(closingOptions))
  ]?.id

  if (
    tainted &&
    (closing === "demand-tape" ||
    closing === "wire-offer")
  ) {
    return "Mistrial — Tainted Record"
  }

  if (
    leveraged &&
    has("director recording") &&
    trust >= Threshold.FlipTrust &&
    closing === "wire-offer"
  ) {
    return "The Wiretap Flip"
  }

  if (
    leveraged &&
    pressure >= Threshold.ConfessionPressure &&
    closing === "demand-tape"
  ) {
    return "Full Confession on Tape"
  }

  if (
    leveraged &&
    trust >= Threshold.ImmunityTrust &&
    closing === "slide-immunity"
  ) {
    return "Witness Protection Deal"
  }

  if (
    !leveraged &&
    (closing === "demand-tape" ||
    closing === "slide-immunity" ||
    pressure >= Threshold.WalkoutPressure)
  ) {
    return "Walked Out with Counsel"
  }

  return "Pulled Off the Case"
}

import type { Story } from "./story.guest.ts"

/** Entry signature exported for typecheck and guest bundle verification. */
export interface Room4bEntries {
  readonly room4b: typeof room4b
}
