import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "forksim-vm",
          environment: "node",
          include: ["test/**/*.test.ts"],
          exclude: ["test/app-*.test.ts"],
        },
      },
      { test: { name: "forksim-ui", environment: "happy-dom", include: ["test/app-*.test.ts"] } },
    ],
  },
})
