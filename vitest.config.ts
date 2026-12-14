import { defineConfig } from "vitest/config"

const appsWithTheirOwnVitestConfig = [
  "forkcheck-web",
  "forkgame-web",
  "forkprob-web",
  "forkdeck-web",
  "forkgen-web",
  "forkstory-web",
  "forkflow-web",
  "forkparse-web",
  "forkrace-web",
  "forksim-web",
] as const

const galleryServerRenderTests = "test/app-ssr.test.ts"

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "gateway",
          include: ["scripts/test/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "oxlint-plugins",
          include: ["tools/oxlint/**/*.test.ts"],
          globals: true,
        },
      },
      {
        test: {
          name: "forkscript-runtime",
          root: "./packages/forkscript-runtime",
          include: ["test/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "forkcheck-core",
          root: "./packages/forkcheck-core",
          include: ["test/**/*.test.ts"],
        },
      },
      ...appsWithTheirOwnVitestConfig.map((name) => ({
        extends: `./apps/${name}/vitest.config.ts`,
        test: {
          name,
          root: `./apps/${name}`,
        },
      })),
      {
        test: {
          name: "gallery-web",
          root: "./apps/gallery-web",
          environment: "node",
          include: ["test/**/*.test.ts"],
          exclude: [galleryServerRenderTests],
        },
      },
      {
        test: {
          name: "gallery-web-dom",
          root: "./apps/gallery-web",
          environment: "happy-dom",
          include: [galleryServerRenderTests],
        },
      },
    ],
  },
})
