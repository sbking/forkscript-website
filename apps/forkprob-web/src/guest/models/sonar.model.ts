import type { Prob, SonarInput } from "#forkprob"

export function model(prob: Prob, input: SonarInput) {
  const maxCoord = input.size - 1
  const clamp = (coord: number) => Math.min(maxCoord, Math.max(0, coord))

  // The submarine starts uniformly at random anywhere on the grid.
  let x = prob.uniformInt(0, maxCoord, "x")
  let y = prob.uniformInt(0, maxCoord, "y")

  for (let step = 0; step <= input.steps; step++) {
    if (step > 0) {
      const [dx, dy] = prob.categorical(DRIFT_WEIGHTS, DRIFT_OFFSETS, "drift")
      x = clamp(x + dx)
      y = clamp(y + dy)
    }

    // Score the current cell against every sonar ping taken at this step.
    for (const ping of input.pings) {
      if (ping.t !== step) continue
      const distance = Math.hypot(x - ping.x, y - ping.y)
      const logLikelihood = gaussianLogLikelihood(distance, ping.d, input.sigma)
      const column = GRID_COLUMNS[ping.x]
      prob.factor(logLikelihood, `ping ${column}${ping.y + 1}`)
    }
  }

  return { x, y }
}

// Stay, up, right, down, left (holding position is twice as likely as any drift step).
type DriftOffset = readonly [number, number]
const DRIFT_OFFSETS: ReadonlyArray<DriftOffset> = [
  [0, 0],
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
]
const DRIFT_WEIGHTS = [2, 1, 1, 1, 1]
const GRID_COLUMNS = "ABCDEFGH"
const GAUSSIAN_VARIANCE_SCALE = 2

// Sensor model: true distance plus Gaussian noise of scale `sigma`, rounded to
// 0.1 and clamped at 0. Scored continuously as a close approximation.
function gaussianLogLikelihood(distance: number, reading: number, sigma: number) {
  const error = distance - reading
  return -(error * error) / (GAUSSIAN_VARIANCE_SCALE * sigma * sigma)
}
