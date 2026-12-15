import { defineConfig } from "vitest/config"

const browserTests = [
  "test/app-play.test.ts",
  "test/app-scene.test.ts",
  "test/app-ssr.test.ts",
  "test/preferences.test.ts",
]

export default defineConfig({
  test: {
    projects: [
      { test: { name: "dom", environment: "happy-dom", include: browserTests } },
      { test: { name: "node", environment: "node", include: ["test/**/*.test.ts"], exclude: browserTests } },
    ],
  },
})
