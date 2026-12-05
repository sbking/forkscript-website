import { DevToolsVite } from "@effect/ui-devtools/node"
import { plugin as htmlServer } from "@effect/ui/html/HtmlServerVite"
import { defineConfig } from "vite"

/** The public base path, such as `/forkgen/` behind a reverse proxy. Always starts and ends with `/`. */
const basePath = (raw: string | undefined): string => {
  const trimmed = (raw ?? "/").trim().replace(/^\/+|\/+$/g, "")
  return trimmed === "" ? "/" : `/${trimmed}/`
}

export default defineConfig({
  base: basePath(process.env["BASE_PATH"]),
  plugins: [
    // `vite dev` renders every page on the server; `vite build` builds the client, then the server entry into
    // `dist/server/index.js` (the handler `src/server.ts` serves), and prerenders `prerender`.
    htmlServer({ entry: "/src/entry.server.ts", serverOutDir: "dist/server" }),
    // Playback ticks several times a second while it plays; leave those out of the overlay's message log.
    DevToolsVite.plugin({ overlay: { position: "BottomRight", exclude: ["TickedPlayback"] } }),
  ],
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    target: "es2022",
    // The solver and the generators reach the ForkScript VM as string literals (`src/guest/solver.guest.bundle.ts`,
    // built by `scripts/build-guest.ts`), which a minifier keeps byte for byte.
    minify: true,
  },
  worker: {
    format: "es",
  },
})
