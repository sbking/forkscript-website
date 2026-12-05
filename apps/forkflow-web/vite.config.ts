import { fileURLToPath } from "node:url"

import { DevToolsVite } from "@effect/ui-devtools/node"
import { plugin as htmlServer } from "@effect/ui/html/HtmlServerVite"
import { defineConfig, type Plugin } from "vite"

/** The public base path, such as `/forkflow/` behind a reverse proxy. Always starts and ends with `/`. */
const basePath = (raw: string | undefined): string => {
  const trimmed = (raw ?? "/").trim().replace(/^\/+|\/+$/g, "")
  return trimmed === "" ? "/" : `/${trimmed}/`
}

/**
 * Builds the server's `?save=` preview process (`src/worker/ssr-preview.worker.ts`) as a second server entry,
 * `dist/server/ssr-preview.worker.js`, beside the handler that spawns it with `node`. `post`, so the SSR plugin's own entry
 * (`index`) stays the first input, which is the one it prerenders with.
 */
const ssrPreviewWorker = (): Plugin => ({
  name: "forkflow-ssr-preview-worker",
  enforce: "post",
  config: () => ({
    environments: {
      ssr: {
        build: {
          rolldownOptions: {
            input: {
              "ssr-preview.worker": fileURLToPath(new URL("./src/worker/ssr-preview.worker.ts", import.meta.url)),
            },
          },
        },
      },
    },
  }),
})

export default defineConfig({
  base: basePath(process.env["BASE_PATH"]),
  plugins: [
    // `vite dev` renders every page on the server; `vite build` builds the client, then the server entry into
    // `dist/server/index.js` (the handler `src/server.ts` serves), and prerenders `prerender`.
    htmlServer({ entry: "/src/entry.server.ts", serverOutDir: "dist/server" }),
    DevToolsVite.plugin({ overlay: { position: "BottomLeft" } }),
    ssrPreviewWorker(),
  ],
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
    target: "es2022",
    // The guest reaches the ForkScript VM as string literals (`src/guest/workflow.guest.bundle.ts`, built by
    // `scripts/build-guest.ts`), which a minifier keeps byte for byte: minify like any other app.
    minify: true,
  },
  worker: {
    format: "es",
  },
})
