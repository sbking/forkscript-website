// @effect-diagnostics nodeBuiltinImport:off -- This build entry runs each package's pnpm script with its production base path.
import { execFileSync } from "node:child_process"

import { routes } from "./gateway/routes.ts"

for (const { name, base } of routes) {
  execFileSync("pnpm", ["--filter", `@forkscript-website/${name}`, "run", "build"], {
    env: { ...process.env, BASE_PATH: base },
    stdio: "inherit",
  })
}
