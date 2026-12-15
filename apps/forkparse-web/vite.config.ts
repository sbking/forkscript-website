import { DevToolsVite } from "@effect/ui-devtools/node"
import { plugin as htmlServer } from "@effect/ui/html/HtmlServerVite"
import { defineConfig } from "vite"

const basePath = (raw: string | undefined): string => {
  const trimmed = (raw ?? "/").trim().replaceAll(/^\/+|\/+$/gu, "")

  return trimmed === "" ? "/" : `/${trimmed}/`
}

const rolldownOptions = {
  output: {
    codeSplitting: {
      groups: [
        { name: "effect", test: "/node_modules/effect/" },
        { name: "effect-ui", test: "/node_modules/@effect/ui" },
        { name: "forkscript-library", test: /forkscript\/dist\/(?:compiler|stdlib)\//u },
        { name: "forkscript", test: "/node_modules/forkscript/" },
      ],
    },
  },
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
    rolldownOptions,
  },
  worker: {
    format: "es",
    rolldownOptions,
  },
})
