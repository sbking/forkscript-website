import { DevToolsVite } from "@effect/ui-devtools/node"
import { plugin as htmlServer } from "@effect/ui/html/HtmlServerVite"
import { defineConfig } from "vite"

const basePath = (raw: string | undefined): string => {
  const trimmed = (raw ?? "/").trim().replaceAll(/^\/+|\/+$/gu, "")

  return trimmed === "" ? "/" : `/${trimmed}/`
}

const sharedGroups = [
  { name: "stripper", includeDependenciesRecursively: true, test: /\/sucrase\//u },
  { name: "effect", test: /\/node_modules\/effect\//u },
  { name: "parser", test: /\/(?:acorn\/|forkscript\/dist\/(?:compiler\/typescript|runtime\/model)\.js$)/u },
  { name: "prelude", test: /\/forkscript\/dist\/prelude\/(?:bytecode\.json|source\.js)$/u },
  { name: "vm", test: /\/forkscript\/dist\//u },
]

export default defineConfig({
  base: basePath(process.env.BASE_PATH),
  plugins: [
    htmlServer({ entry: "/src/entry.server.ts", serverOutDir: "dist/server" }),

    DevToolsVite.plugin({ overlay: { position: "BottomLeft", exclude: ["PlaybackTick"] } }),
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
