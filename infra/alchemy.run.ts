import * as Cloudflare from "@alchemy.run/cloudflare"
import * as Alchemy from "alchemy"
import { Effect } from "effect"

import { domain } from "./src/routing.ts"

export const workerProps = (stage: string) =>
  ({
    main: "./src/worker.ts",
    compatibility: { date: "2026-11-16", flags: ["no_nodejs_compat"] },
    assets: { directory: "../dist/cloudflare", htmlHandling: "none", runWorkerFirst: true },
    domain: stage === "prod" ? domain : null,
    workersDev: stage !== "prod",
  }) satisfies Cloudflare.WorkerProps

export default Alchemy.Stack(
  "ForkScript",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* website() {
    const stage = yield* Alchemy.Stage
    const worker = yield* Cloudflare.Worker("Website", workerProps(stage))

    return { url: worker.url }
  })
)
