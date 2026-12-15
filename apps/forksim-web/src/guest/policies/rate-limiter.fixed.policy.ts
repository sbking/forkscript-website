// Decide which requests to admit.
export default function policy(
  traffic: Load,
  params: Params
): Action[] {
  const limit = params.burstThreshold

  return traffic.buckets.map((bucket) => {
    // Reject repeated login failures.
    if (bucket.failRatio >= 0.5) {
      return "block"
    }

    // Check fast clients before blocking.
    const burst = bucket.rps > limit
    const failed = bucket.challengePass < 0.5
    return burst && failed ? "block" : "allow"
  })
}

type Action = "block" | "allow"

type Bucket = {
  kind: string
  clients: number
  rps: number
  failRatio: number
  challengePass: number
}
type Load = {
  endpoint: string
  profile: string
  buckets: Array<Bucket>
}
type Params = { burstThreshold: number }
