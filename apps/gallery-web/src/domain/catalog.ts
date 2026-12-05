import { Schema } from "effect"

export const WorkIdSchema = Schema.Literals([
  "forkcheck",
  "forkgame",
  "forkrace",
  "forkprob",
  "forkdeck",
  "forkgen",
  "forkstory",
  "forkflow",
  "forkparse",
  "forksim",
])

export type WorkId = typeof WorkIdSchema.Type

export interface Work {
  readonly id: WorkId
  readonly slot: string
  readonly label: string
  readonly code: string
  readonly name: string
  readonly path: string
  readonly accent: string
  readonly accentRgb: readonly [number, number, number]
  readonly bandTop: string
  readonly category: string
  readonly preview: string
}

export const works: readonly Work[] = [
  {
    id: "forkcheck",
    slot: "01",
    label: "FORKCHECK",
    code: "CHK-01",
    name: "ForkCheck",
    path: "/forkcheck/web/",
    accent: "#D94A4A",
    accentRgb: [0.91, 0.34, 0.34],
    bandTop: "#E86A66",
    category: "MODEL CHECK",
    preview: "Explore thousands of TypeScript actor schedules and scrub straight to the failing step.",
  },
  {
    id: "forkgame",
    slot: "02",
    label: "FORKGAME",
    code: "GAM-02",
    name: "ForkGame",
    path: "/forkgame/",
    accent: "#DC8634",
    accentRgb: [0.92, 0.56, 0.24],
    bandTop: "#EB9F52",
    category: "TIMELINE",
    preview: "Branch a turn-based tactics board from any paused turn with zero undo code.",
  },
  {
    id: "forkrace",
    slot: "03",
    label: "FORKRACE",
    code: "RAC-03",
    name: "ForkRace",
    path: "/forkrace/",
    accent: "#D5B63B",
    accentRgb: [0.9, 0.78, 0.28],
    bandTop: "#E6CB5C",
    category: "ASYNC RACES",
    preview: "Explore every tie between concurrent awaits and separate clean charges from double charges.",
  },
  {
    id: "forkprob",
    slot: "04",
    label: "FORKPROB",
    code: "PRB-04",
    name: "ForkProb",
    path: "/forkprob/",
    accent: "#6AB66C",
    accentRgb: [0.46, 0.8, 0.48],
    bandTop: "#85CA87",
    category: "INFERENCE",
    preview: "Swap exact search, importance sampling, and particle filtering over one unchanged model.",
  },
  {
    id: "forkdeck",
    slot: "05",
    label: "FORKDECK",
    code: "DCK-05",
    name: "ForkDeck",
    path: "/forkdeck/",
    accent: "#4E96C9",
    accentRgb: [0.36, 0.68, 0.9],
    bandTop: "#6DB0DE",
    category: "EXPECTIMAX",
    preview: "Solve card-combat turns with exact draw odds directly over mutable game state.",
  },
  {
    id: "forkgen",
    slot: "06",
    label: "FORKGEN",
    code: "GEN-06",
    name: "ForkGen",
    path: "/forkgen/",
    accent: "#45B08B",
    accentRgb: [0.32, 0.78, 0.62],
    bandTop: "#64C8A5",
    category: "PROC GEN",
    preview: "Write procedural room generators as plain loops that rewind automatically on constraint failure.",
  },
  {
    id: "forkstory",
    slot: "07",
    label: "FORKSTORY",
    code: "STR-07",
    name: "ForkStory",
    path: "/forkstory/",
    accent: "#A89E8E",
    accentRgb: [0.76, 0.71, 0.64],
    bandTop: "#C0B6A6",
    category: "STORY RPG",
    preview: "Pause a narrative function mid-sentence, save portable checkpoints, and verify every ending.",
  },
  {
    id: "forkflow",
    slot: "08",
    label: "FORKFLOW",
    code: "FLW-08",
    name: "ForkFlow",
    path: "/forkflow/",
    accent: "#5C85B8",
    accentRgb: [0.42, 0.62, 0.85],
    bandTop: "#7AA0CF",
    category: "WORKFLOWS",
    preview: "Pause a workflow at human input and branch What-If scenarios without re-running intake.",
  },
  {
    id: "forkparse",
    slot: "09",
    label: "FORKPARSE",
    code: "PRS-09",
    name: "ForkParse",
    path: "/forkparse/",
    accent: "#986DC2",
    accentRgb: [0.68, 0.5, 0.86],
    bandTop: "#B28AD8",
    category: "GRAMMARS",
    preview: "Collect competing parse trees from a recursive-descent parser and measure regex backtracking.",
  },
  {
    id: "forksim",
    slot: "10",
    label: "FORKSIM",
    code: "SIM-10",
    name: "ForkSim",
    path: "/forksim/",
    accent: "#D36950",
    accentRgb: [0.89, 0.48, 0.38],
    bandTop: "#E4866F",
    category: "POLICY SIM",
    preview: "Test one pricing or SLA rule across 50 isolated forks and auto-tune thresholds.",
  },
]

export const workById = (id: WorkId | null): Work | undefined =>
  id === null ? undefined : works.find((work) => work.id === id)
