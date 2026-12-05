// Rate limiter: allow or block each bucket.
const ACTION_BLOCK = "block"
const ACTION_ALLOW = "allow"

export default function policy(traffic: Load, params: Params) {
  const burstLimit = params.burstThreshold
  // Faster than the burst threshold is treated as a bot.
  return traffic.buckets.map((bucket) =>
    bucket.rps > burstLimit ? ACTION_BLOCK : ACTION_ALLOW
  )
}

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
