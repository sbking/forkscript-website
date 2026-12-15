import type { Prob, SonarInput } from "#forkprob"

export function model(prob: Prob, input: SonarInput) {
  const maxCoord = input.size - 1
  const clamp = (coord: number) =>
    Math.min(maxCoord, Math.max(0, coord))

  // Every starting cell is equally likely.
  let x = prob.uniformInt(0, maxCoord, "x")
  let y = prob.uniformInt(0, maxCoord, "y")

  for (let step = 0; step <= input.steps; step++) {
    if (step > 0) {
      const [dx, dy] = prob.categorical(
        DRIFT_WEIGHTS, DRIFT_OFFSETS, "drift"
      )
      x = clamp(x + dx)
      y = clamp(y + dy)
    }

    // Score this cell against this step's pings.
    for (const ping of input.pings) {
      if (ping.t !== step) continue
      const distance = Math.hypot(
        x - ping.x, y - ping.y
      )
      const fit = gaussianLogLikelihood(
        distance, ping.d, input.sigma
      )
      const column = GRID_COLUMNS[ping.x]
      prob.factor(fit, `ping ${column}${ping.y + 1}`)
    }
  }

  return { x, y }
}

// Stay, up, right, down, left. Staying is twice
// as likely as moving in any one direction.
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

// Readings add Gaussian noise, round to 0.1 and
// clamp at zero. A continuous Gaussian score
// approximates that sensor.
function gaussianLogLikelihood(
  distance: number, reading: number, sigma: number
) {
  const error = distance - reading
  const scale =
    GAUSSIAN_VARIANCE_SCALE * sigma * sigma
  return -(error * error) / scale
}
