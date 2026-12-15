import { fileURLToPath } from "node:url"

import { DevToolsVite } from "@effect/ui-devtools/node"
import { plugin as htmlServer } from "@effect/ui/html/HtmlServerVite"
import { defineConfig, transformWithOxc } from "vite"
import type { Plugin } from "vite"

const basePath = (raw: string | undefined): string => {
  const trimmed = (raw ?? "/").trim().replaceAll(/^\/+|\/+$/gu, "")

  return trimmed === "" ? "/" : `/${trimmed}/`
}

const browserSnapshotGlobals = (): Plugin => ({
  name: "forkflow-browser-snapshot-globals",
  applyToEnvironment: (environment) => environment.name === "ssr",
  transform: {
    filter: { id: /\/forkscript\/dist\/runtime\/globals\.js$/u },
    handler: (code, id) => transformWithOxc(code, id, { define: { Buffer: "undefined" } }),
  },
})

const ssrPreviewWorker = (): Plugin => ({
  name: "forkflow-ssr-preview-worker",
  enforce: "post",
  config: () => ({
    environments: {
      ssr: {
        build: {
          rolldownOptions: {
            input: {
              "ssr-preview.worker": fileURLToPath(new URL("src/worker/ssr-preview.worker.ts", import.meta.url)),
            },
          },
        },
      },
    },
  }),
})

const sharedGroups = [
  { name: "effect", test: /\/node_modules\/effect\//u },
  { name: "parser", test: /\/(?:acorn\/|forkscript\/dist\/(?:compiler\/typescript|runtime\/model)\.js$)/u },
  { name: "runtime", test: /\/forkscript\/dist\/(?:runtime|stdlib)\//u },
  { name: "prelude", test: /\/forkscript\/dist\/prelude\/(?:bytecode\.json|source\.js)$/u },
]

export default defineConfig({
  base: basePath(process.env.BASE_PATH),
  plugins: [
    htmlServer({ entry: "/src/entry.server.ts", serverOutDir: "dist/server" }),
    DevToolsVite.plugin({ overlay: { position: "BottomLeft" } }),
    browserSnapshotGlobals(),
    ssrPreviewWorker(),
  ],
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    target: "es2022",
    minify: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [...sharedGroups, { name: "ui", test: /\/@effect\/ui(?:-kit)?\//u }],
        },
      },
    },
  },
  worker: {
    format: "es",
    rolldownOptions: { output: { codeSplitting: { includeDependenciesRecursively: false, groups: sharedGroups } } },
  },
})
