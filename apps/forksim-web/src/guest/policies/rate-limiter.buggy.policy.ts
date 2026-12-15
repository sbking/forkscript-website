// Decide which requests to admit.
export default function policy(
  traffic: Load,
  params: Params
): Action[] {
  const limit = params.burstThreshold

  // Treat every burst as bot traffic.
  return traffic.buckets.map((bucket) =>
    bucket.rps > limit ? "block" : "allow"
  )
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
