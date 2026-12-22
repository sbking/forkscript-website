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

export const workbenchLimit = {
  namespaceId: 4301,
  simple: { limit: 60, period: 60 },
} satisfies Cloudflare.RateLimitProps

export default Alchemy.Stack(
  "ForkScript",
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* website() {
    const stage = yield* Alchemy.Stage

    const invoices = yield* Cloudflare.R2.Bucket(
      "Invoices",
      stage === "prod" ? { name: "forkscript-alchemy-invoices" } : {}
    )

    const signingKey = yield* Alchemy.makeRandom("WorkbenchSigningKey")

    const worker = yield* Cloudflare.Worker("Website", {
      ...workerProps(stage),
      env: {
        INVOICES: invoices,
        WORKBENCH_DO: Cloudflare.DurableObject("Workbench", { storage: "sqlite" }),
        WORKBENCH_KEY: signingKey,
        WORKBENCH_LIMIT: Cloudflare.RateLimit("WORKBENCH_LIMIT", workbenchLimit),
      },
    })

    return { url: worker.url }
  })
)
