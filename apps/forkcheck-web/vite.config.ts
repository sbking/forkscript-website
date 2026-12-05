import { DevToolsVite } from "@effect/ui-devtools/node"
import { plugin as htmlServer } from "@effect/ui/html/HtmlServerVite"
import { defineConfig } from "vite"

/** The public base path, such as `/forkcheck/web/` behind a reverse proxy. Always starts and ends with `/`. */
const basePath = (raw: string | undefined): string => {
  const trimmed = (raw ?? "/").trim().replace(/^\/+|\/+$/g, "")
  return trimmed === "" ? "/" : `/${trimmed}/`
}

export default defineConfig({
  base: basePath(process.env["BASE_PATH"]),
  plugins: [
    // `vite dev` renders every page on the server; `vite build` builds the client, then the server entry, and
    // prerenders `prerender` from `src/entry.server.ts`. `dist/server/index.js` is the production SSR handler that
    // `src/server.ts` serves.
    htmlServer({ entry: "/src/entry.server.ts", serverOutDir: "dist/server" }),
    DevToolsVite.plugin({ overlay: { position: "BottomLeft" } }),
  ],
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    target: "es2022",
    // forkcheck-core ships its search engine to the ForkScript VM as a prebuilt source string
    // (`searchGuestSource`), so renaming host identifiers can't break the guest: minify like any other app.
    minify: true,
  },
  worker: {
    format: "es",
  },
})
