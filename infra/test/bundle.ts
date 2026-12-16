import { readAssets } from "@alchemy.run/cloudflare/Workers/Assets"
import { getCompatibility } from "@alchemy.run/cloudflare/Workers/Compatibility"
import { WorkerBundle } from "@alchemy.run/cloudflare/Workers/Sources/Rolldown"
import { NodeServices } from "@effect/platform-node"
import { Effect } from "effect"

import stack, { workerProps } from "../alchemy.run.ts"

const build = Effect.gen(function* build() {
  const stage = "prod"
  const props = workerProps(stage)
  const compatibility = getCompatibility({ ...props, isExternal: true })
  const bundler = yield* WorkerBundle

  const bundle = yield* bundler.build({
    id: "Website",
    stack: { name: stack.stackName, stage },
    main: props.main,
    compatibility,
    entry: { kind: "external" },
    extraOptions: undefined,
  })

  const assets = yield* readAssets(props.assets)

  return { assets, bundle, compatibility }
})

export const bundleWorker = () => Effect.runPromise(build.pipe(Effect.provide(NodeServices.layer)))
