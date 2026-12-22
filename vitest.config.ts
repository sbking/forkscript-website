import { defineConfig } from "vitest/config"

const domOnlyApps = ["forkcheck-web", "forkgen-web"] as const

const splitApps = [
  {
    name: "forkdeck-web",
    dom: ["test/app.ssr.test.ts", "test/app.play.test.ts", "test/forkdeck-webmcp.test.ts"],
  },
  {
    name: "forkflow-web",
    dom: ["test/app-*.test.ts"],
  },
  {
    name: "forkgame-web",
    dom: ["test/app-play.test.ts", "test/app-scene.test.ts", "test/app-ssr.test.ts", "test/preferences.test.ts"],
  },
  {
    name: "forkparse-web",
    dom: ["test/app-*.test.ts"],
  },
  {
    name: "forkprob-web",
    dom: ["test/app.*.test.ts"],
  },
  {
    name: "forkrace-web",
    dom: ["test/app-*.test.ts"],
  },
  {
    name: "forksim-web",
    dom: ["test/app-*.test.ts"],
  },
  {
    name: "forkstory-web",
    dom: ["test/app-ssr.test.ts", "test/app-play.test.ts", "test/forkstory-webmcp-play.test.ts"],
  },
  {
    name: "gallery-web",
    dom: ["test/app-ssr.test.ts", "test/app-alchemy.test.ts"],
  },
] as const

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
      ...domOnlyApps.map((name) => ({
        test: {
          name,
          root: `./apps/${name}`,
          environment: "happy-dom" as const,
          include: ["test/**/*.test.ts"],
        },
      })),
      ...splitApps.flatMap(({ name, dom }) => [
        {
          test: {
            name,
            root: `./apps/${name}`,
            environment: "node" as const,
            include: ["test/**/*.test.ts"],
            exclude: [...dom],
          },
        },
        {
          test: {
            name: `${name}-dom`,
            root: `./apps/${name}`,
            environment: "happy-dom" as const,
            include: [...dom],
          },
        },
      ]),
    ],
  },
})
