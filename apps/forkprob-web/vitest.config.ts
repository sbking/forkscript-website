import { defineConfig } from "vitest/config"

// Tests run without the SSR and devtools Vite plugins: `vite.config.ts` is for `vite dev` and `vite build` only.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 120_000,
    hookTimeout: 60_000,
  },
})
