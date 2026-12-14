import { DevToolsVite } from "@effect/ui-devtools/node"
import { plugin as htmlServer } from "@effect/ui/html/HtmlServerVite"
import { defineConfig } from "vite"

const basePath = (raw: string | undefined): string => {
  const trimmed = (raw ?? "/").trim().replaceAll(/^\/+|\/+$/gu, "")

  return trimmed === "" ? "/" : `/${trimmed}/`
}

const codeSplitting = {
  groups: [
    { name: "parsers", test: /\/(?:acorn|sucrase)\//u },
    { name: "prelude", test: /\/prelude\/bytecode\.json$/u },
    { name: "effect", test: /\/node_modules\/effect\//u },
    { name: "compiler", test: /\/forkscript\/dist\/compiler\//u },
    { name: "forkscript", test: /\/forkscript\/dist\//u },
    { name: "ui", test: /\/@effect\/ui(?:-kit)?\//u },
  ],
}

export default defineConfig({
  base: basePath(process.env.BASE_PATH),
  plugins: [
    htmlServer({ entry: "/src/entry.server.ts", serverOutDir: "dist/server" }),

    DevToolsVite.plugin({ overlay: { position: "BottomRight", exclude: ["TickedPlayback"] } }),
  ],
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    target: "es2022",

    minify: true,
    rolldownOptions: { output: { codeSplitting } },
  },
  worker: {
    format: "es",
    rolldownOptions: { output: { codeSplitting } },
  },
})
