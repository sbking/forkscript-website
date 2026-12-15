import { DevToolsVite } from "@effect/ui-devtools/node"
import { plugin as htmlServer } from "@effect/ui/html/HtmlServerVite"
import { defineConfig } from "vite"

const basePath = (raw: string | undefined): string => {
  const trimmed = (raw ?? "/").trim().replaceAll(/^\/+|\/+$/gu, "")

  return trimmed === "" ? "/" : `/${trimmed}/`
}

const browserChunks = {
  output: {
    codeSplitting: {
      includeDependenciesRecursively: true,
      groups: [
        { name: "effect", test: /[/\\]node_modules[/\\]effect[/\\]/u },
        { name: "ui", test: /[/\\]node_modules[/\\]@effect[/\\](?:ui|ui-kit)[/\\]/u },
        { name: "parsers", test: /[/\\]node_modules[/\\](?:acorn|sucrase)[/\\]/u },
        { name: "prelude", test: /[/\\]forkscript[/\\]dist[/\\]prelude[/\\]bytecode\.json/u },
        { name: "compiler", test: /[/\\]forkscript[/\\]dist[/\\]compiler[/\\]/u },
        { name: "forkscript", test: /[/\\]forkscript[/\\]dist[/\\]/u },
      ],
    },
  },
}

export default defineConfig({
  base: basePath(process.env.BASE_PATH),
  plugins: [
    htmlServer({ entry: "/src/entry.server.ts", serverOutDir: "dist/server" }),
    DevToolsVite.plugin({ overlay: { position: "BottomRight" } }),
  ],
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    target: "es2022",
    minify: true,
  },
  environments: {
    client: { build: { rolldownOptions: browserChunks } },
  },
  worker: {
    format: "es",
    rolldownOptions: browserChunks,
  },
})
