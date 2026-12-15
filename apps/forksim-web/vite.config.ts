import { DevToolsVite } from "@effect/ui-devtools/node"
import { plugin as htmlServer } from "@effect/ui/html/HtmlServerVite"
import { defineConfig } from "vite"

const basePath = (raw: string | undefined): string => {
  const trimmed = (raw ?? "/").trim().replaceAll(/^\/+|\/+$/gu, "")

  return trimmed === "" ? "/" : `/${trimmed}/`
}

export default defineConfig({
  base: basePath(process.env.BASE_PATH),
  plugins: [
    htmlServer({ entry: "/src/entry.server.ts", serverOutDir: "dist/server" }),
    DevToolsVite.plugin({ overlay: { position: "BottomLeft" } }),
  ],
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    target: "es2022",
    minify: true,
  },
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            codeSplitting: {
              includeDependenciesRecursively: false,
              groups: [
                { name: "effect", test: /\/node_modules\/effect\//u },
                { name: "ui", test: /\/node_modules\/@effect\//u },
                {
                  name: "syntax",
                  test: /\/node_modules\/(?:sucrase|acorn)\//u,
                  includeDependenciesRecursively: true,
                  priority: 2,
                },
                { name: "prelude", test: /\/forkscript\/dist\/prelude\/(?:source\.js|bytecode\.json)$/u },
                {
                  name: "compiler",
                  test: /\/forkscript\/dist\/compiler\//u,
                  includeDependenciesRecursively: true,
                  priority: 1,
                },
              ],
            },
          },
        },
      },
    },
  },
  worker: {
    format: "es",
  },
})
