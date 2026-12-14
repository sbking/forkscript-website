import { installBrowserYieldShim } from "@forkscript-website/forkscript-runtime/BrowserYield"
import { Effect } from "effect"

import { attachDeck } from "#services/deck-endpoint"
import { DeckVm } from "#services/deck-vm"

installBrowserYieldShim()

Effect.runFork(attachDeck().pipe(Effect.andThen(Effect.never), Effect.scoped, Effect.provide(DeckVm.layerInline)))
