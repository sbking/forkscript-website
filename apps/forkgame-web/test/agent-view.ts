import type { AgentSnapshot } from "../src/webmcp/forkgame-tools.ts"

const firstStep = {
  index: 0,
  id: "first-step",
  name: "First Step",
  objective: "Push the crate south.",
  par: 5,
  maxTurns: 12,
  best: null,
}

export const bridgeBurn = { ...firstStep, index: 1, id: "bridge-burn", name: "Bridge Burn", par: 9, maxTurns: 18 }

export const opening: AgentSnapshot = {
  page: "Play",
  live: true,
  activity: "idle",
  level: firstStep,
  levels: [firstStep, bridgeBurn],
  rows: ["#####", "#@.G#", "#####"],
  turn: 1,
  turnsLeft: 11,
  outcome: "playing",
  reason: null,
  rootId: 0,
  activeId: 1,
  canRedo: false,
  nodes: [
    { id: 0, parentId: null, move: null, turn: 0, status: "playing" },
    { id: 1, parentId: 0, move: "E", turn: 1, status: "playing" },
    { id: 2, parentId: 0, move: "S", turn: 1, status: "dead" },
  ],
  verdict: "winnable",
  inherited: false,
  solution: ["E", "E"],
  statesExplored: 42,
  ghosts: false,
  showPath: false,
  explainGuide: false,
  explainTopic: null,
  codeModal: false,
  sealModal: false,
  refusals: 0,
  notice: null,
}
