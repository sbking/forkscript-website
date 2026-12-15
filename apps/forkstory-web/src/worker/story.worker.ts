import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { attachWorkerEndpoint } from "@forkscript-website/forkscript-runtime/WorkerChannel"
import { Effect } from "effect"

import { StoryVmInline } from "../services/inline-story-vm.ts"
import { StoryVmProtocol } from "../services/story-vm-protocol.ts"
import { StoryVm } from "../services/story-vm.ts"

installBrowserYieldShim()

const program = Effect.gen(function* storyStep1() {
  const vm = yield* StoryVm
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

Effect.runFork(Effect.scoped(program).pipe(Effect.provide(StoryVmInline)))
