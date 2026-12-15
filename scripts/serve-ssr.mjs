import { Effect } from "effect"

import { main } from "./gateway/server.ts"

process.env.FORKSIM_RUST_RUNNER ??= "off"

await Effect.runPromise(main)
