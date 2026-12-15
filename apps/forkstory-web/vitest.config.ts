import { defineConfig } from "vitest/config"

const dom = ["test/app-ssr.test.ts", "test/app-play.test.ts", "test/forkstory-webmcp-play.test.ts"]

export default defineConfig({
  test: {
    projects: [
      { test: { name: "vm", environment: "node", include: ["test/**/*.test.ts"], exclude: dom } },
      { test: { name: "ui", environment: "happy-dom", include: dom } },
    ],
  },
})
