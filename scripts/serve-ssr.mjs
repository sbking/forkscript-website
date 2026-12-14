import { Effect } from "effect"

import { main } from "./gateway/server.ts"

await Effect.runPromise(main)
