/**
 * The stories' module Web Worker: the inline VM behind the shared `WorkerChannel` endpoint, so a proof or a long
 * livelock never runs on the page's thread.
 */
import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect } from "effect"

import { makeInlineStoryVmWithStripper } from "../services/InlineStoryVm.ts"
import { StoryVmProtocol } from "../services/StoryVmProtocol.ts"

installBrowserYieldShim()

const program = Effect.gen(function* () {
  const vm = yield* makeInlineStoryVmWithStripper
  yield* attachWorkerEndpoint(StoryVmProtocol, {
    OpenStory: ({ source, story, token }) => vm.openStory(story, source, token),
    PeekStory: ({ story, token }) => vm.peekStory(story, token),
    ChooseStory: ({ choice, from, sessionId }) => vm.chooseStory(sessionId, from, choice),
    PathStory: ({ choices, from, sessionId }) => vm.pathStory(sessionId, from, choices),
    SealStory: ({ node, sessionId }) => vm.sealStory(sessionId, node),
    ProveStory: ({ source, story, ...options }) => vm.proveStory(story, source, options),
    CloseSession: ({ sessionId }) => Effect.as(vm.closeSession(sessionId), null),
  })
  return yield* Effect.never
})

Effect.runFork(Effect.scoped(program))
