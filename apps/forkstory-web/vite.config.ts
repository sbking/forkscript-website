import { DevToolsVite } from "@effect/ui-devtools/node"
import { plugin as htmlServer } from "@effect/ui/html/HtmlServerVite"
import { defineConfig } from "vite"

/** The public base path, such as `/forkstory/` behind a reverse proxy. Always starts and ends with `/`. */
const basePath = (raw: string | undefined): string => {
  const trimmed = (raw ?? "/").trim().replace(/^\/+|\/+$/g, "")
  return trimmed === "" ? "/" : `/${trimmed}/`
}

export default defineConfig({
  base: basePath(process.env["BASE_PATH"]),
  plugins: [
    // `vite dev` renders every page on the server; `vite build` builds the client, then the server entry into
    // `dist/server/index.js` (the handler `src/server.ts` serves).
    htmlServer({ entry: "/src/entry.server.ts", serverOutDir: "dist/server" }),
    DevToolsVite.plugin({ overlay: { position: "BottomRight" } }),
  ],
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    target: "es2022",
    // The stories reach the ForkScript VM as string literals (`src/guest/*.guest.bundle.ts`, built by
    // `scripts/build-guest.ts`), which a minifier keeps byte for byte, so production minification stays on.
    minify: true,
  },
  worker: {
    format: "es",
  },
})
