import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "node",
          environment: "node",
          include: ["test/**/*.test.ts"],
          exclude: ["test/app-ssr.test.ts", "test/app-alchemy.test.ts"],
        },
      },
      {
        test: {
          name: "dom",
          environment: "happy-dom",
          include: ["test/app-ssr.test.ts", "test/app-alchemy.test.ts"],
        },
      },
    ],
  },
})
