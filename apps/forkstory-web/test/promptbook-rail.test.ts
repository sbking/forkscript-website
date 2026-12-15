import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"

import { enclosingHelperOf } from "#components/promptbook-rail"
import { canonicalStoryTypeScript } from "#domain/programs"
import { askLineOf, storySpec } from "#domain/story-catalog"

import { present } from "./fixtures.ts"

describe("Promptbook call stack", () => {
  for (const [story, passage, helper] of [
    ["glass-ledger", "clearinghouse", null],
    ["glass-ledger", "vault-latch", "crackVaultLatch(story, hasKey, quietApproach)"],
    ["room-4b", "hallway", null],
    ["room-4b", "contradiction", "pressContradiction(story, anchor)"],
  ] as const) {
    it.effect(`shows only functions enclosing the ${passage} pause`, () =>
      Effect.sync(() => {
        const source = canonicalStoryTypeScript(story)
        const line = present(askLineOf(source, passage))
        assert.strictEqual(enclosingHelperOf(source, line, storySpec(story).entryName), helper)
      })
    )
  }

  it.effect("matches nested blocks without counting braces in strings or comments", () =>
    Effect.sync(() => {
      const source = [
        "function read(story: Story) {",
        "  function askInside(",
        "    story: Story,",
        "    clue: string,",
        "  ): number",
        "  {",
        '    if (clue === "}") { /* } */',
        '      return story.ask("inside", ["{", "}"])',
        "    }",
        "    return 0",
        "  }",
        '  return story.ask("after", ["{"])',
        "}",
      ].join("\n")

      assert.strictEqual(enclosingHelperOf(source, 8, "read"), "askInside(story, clue)")
      assert.isNull(enclosingHelperOf(source, 12, "read"))
    })
  )
})
