// Rate limiter: allow or block each bucket.
const ACTION_BLOCK = "block"
const ACTION_ALLOW = "allow"
const STUFFING_FAIL_RATIO = 0.5
const HUMAN_CHALLENGE_PASS_MIN = 0.5

export default function policy(traffic: Load, params: Params) {
  const burstLimit = params.burstThreshold
  return traffic.buckets.map((bucket) => {
    // Credential stuffing: login requests fail at high rates.
    if (bucket.failRatio >= STUFFING_FAIL_RATIO) return ACTION_BLOCK
    // Fast clients passing the JS challenge are people (NAT pools, launch spikes).
    const isBursting = bucket.rps > burstLimit
    const failsChallenge = bucket.challengePass < HUMAN_CHALLENGE_PASS_MIN
    return isBursting && failsChallenge ? ACTION_BLOCK : ACTION_ALLOW
  })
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
