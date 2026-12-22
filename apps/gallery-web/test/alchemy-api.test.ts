import { assert, it } from "@effect/vitest"
import { Effect, Schema } from "effect"

import { ReplySchema } from "../src/alchemy/protocol.ts"
import { wakeAt } from "../src/alchemy/state.ts"

it.effect("tracks relative sleeps and absolute alarms only while a checkpoint is suspended", () =>
  Effect.gen(function* timings() {
    const reply = yield* Schema.decodeEffect(ReplySchema)({
      rootId: "r",
      tree: [
        {
          id: "a",
          branchId: "b",
          effect: "Alchemy.sleep",
          version: 0,
          status: "suspended",
          createdAt: 1024,
          timing: { after: 3000 },
          byteLength: 77,
          fingerprint: "aabbccddeeff",
        },
      ],
    })

    const [node] = reply.tree
    assert.isDefined(node)
    assert.strictEqual(wakeAt(node), 4024)
    assert.strictEqual(wakeAt({ ...node, timing: { wakeAt: 5000 } }), 5000)
    assert.isUndefined(wakeAt({ ...node, status: "completed" }))
  })
)
