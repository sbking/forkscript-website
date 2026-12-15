import type { ExplainTopic } from "../app-message.ts"

export const guideLead =
  "Ordinary single-run tests follow one happy path where promises resolve in order. ForkRace runs your async/await handler inside the ForkScript VM and branches at every point where two promises can resume, surfacing hidden interleavings."

export const guideItems = [
  {
    id: "code",
    title: "Code & Compare",
    text: "Inspect the handler, switch between Broken, Compare Fix, and Fixed, or toggle Edit Live to test your own fix in the browser.",
  },
  {
    id: "wall",
    title: "Outcomes",
    text: "Every distinct final UI state appears as a live preview. Click any outcome to inspect the exact interleavings that produced it.",
  },
  {
    id: "timeline",
    title: "Signal Bus",
    text: "Copper and indigo lanes trace both concurrent calls across await gates. Click any timing pill or drag the scrubber to step through the collision line by line.",
  },
] as const

export const guideItem = (topic: ExplainTopic) => {
  if (topic === "code") {
    return guideItems[0]
  }

  if (topic === "wall" || topic === "verdict") {
    return guideItems[1]
  }

  return guideItems[2]
}
