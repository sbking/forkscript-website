import { defineConfig } from "vitest/config"

const browserTests = ["test/app.ssr.test.ts", "test/app.play.test.ts", "test/forkdeck-webmcp.test.ts"]

export default defineConfig({
  test: {
    projects: [
      { test: { name: "guest", environment: "node", include: ["test/**/*.test.ts"], exclude: browserTests } },
      { test: { name: "browser", environment: "happy-dom", include: browserTests } },
    ],
  },
})
