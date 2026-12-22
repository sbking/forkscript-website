import assert from "node:assert/strict"

import { NodeServices } from "@effect/platform-node"
import type { Context } from "effect"
import { ConfigProvider, Effect, FileSystem, Path } from "effect"

import { checkStatic } from "./check-static.ts"
import { defaultOrigin, gatewayConfig } from "./gateway/config.ts"
import { createGateway } from "./gateway/gateway.ts"
import { acquireMounts } from "./gateway/mounts.ts"
import type { LoadApp } from "./gateway/mounts.ts"
import { isHtml } from "./gateway/policy.ts"
import { agentDocuments, apps, routes } from "./gateway/routes.ts"

process.env.FORKSIM_RUST_RUNNER = "off"

interface PrerenderModule {
  readonly handler: (request: Request, context: Context.Context<never>) => Promise<Response>
  readonly prerenderContext: Context.Context<never>
  readonly dispose: () => Promise<void>
}

const loadPrerender: LoadApp = ({ name }) => {
  const url = new URL(`../apps/${name}/dist/server/index.js`, import.meta.url)

  return Effect.promise((): Promise<PrerenderModule> => import(url.href)).pipe(
    Effect.map(({ handler, prerenderContext, dispose }) => ({
      handler: (request: Request) => handler(request, prerenderContext),
      dispose,
    })),
    Effect.runPromise
  )
}

const build = Effect.gen(function* buildStatic() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = path.resolve(import.meta.dirname, "..")
  const dist = path.join(root, "dist")
  const output = path.join(dist, "cloudflare")
  const config = yield* gatewayConfig.parse(ConfigProvider.fromUnknown({ PUBLIC_ORIGIN: defaultOrigin }))
  const render = createGateway(config, yield* acquireMounts(loadPrerender))

  yield* fs.makeDirectory(dist, { recursive: true })

  const staging = yield* fs.makeTempDirectoryScoped({ directory: dist, prefix: "cloudflare-" })

  for (const { name, base } of apps) {
    yield* fs.copy(path.join(root, "apps", name, "dist/client"), path.join(staging, base), { overwrite: false })
  }

  for (const { base } of routes) {
    const directory = path.join(staging, base)
    const reply = yield* render(new Request(new URL(base, config.publicOrigin)))
    assert.equal(reply.status, 200, base)
    assert.ok(isHtml(reply.headers), `${base} did not return HTML`)

    yield* fs.makeDirectory(directory, { recursive: true })
    yield* fs.writeFile(path.join(directory, "index.html"), reply.body)
  }

  for (const doc of agentDocuments) {
    const file = path.join(staging, doc.path)
    yield* fs.makeDirectory(path.dirname(file), { recursive: true })
    yield* fs.copyFile(path.join(root, doc.source), file)
  }

  yield* checkStatic(staging)
  yield* fs.remove(output, { recursive: true, force: true })
  yield* fs.rename(staging, output)
})

await Effect.runPromise(build.pipe(Effect.scoped, Effect.provide(NodeServices.layer)))
