import { Router } from "@effect/ui"
import { TestHost } from "@effect/ui/testing"
import { Effect, Layer, Predicate } from "effect"

import { bundledSource } from "#domain/studio-state"
import { CheckerClient } from "#services/checker-client"
import { Clipboard } from "#services/clipboard"
import { Preferences } from "#services/preferences"
import { SoundEngine } from "#services/sound-engine"

import { AppRoute } from "../src/routes.ts"

export const buggyLock = bundledSource("fencing-lock", "buggy")

export const fixedLock = bundledSource("fencing-lock", "fixed")

export const message = "Storage accepted stale token 1 after fence 2"

export const appAt = (url: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    CheckerClient.layerInline,
    Clipboard.layerMemory,
    Preferences.layerMemory,
    SoundEngine.layerNoop
  )

export const settleRun = (root: { readonly pending: () => readonly TestHost.Pending[] }) =>
  Effect.gen(function* finishVmWork() {
    while (
      root
        .pending()
        .some(
          (work) =>
            Predicate.isTagged(work, "Fetch") ||
            (Predicate.isTagged(work, "Command") &&
              work.name.startsWith("forkcheck/") &&
              !work.name.endsWith("ExpireCopy"))
        )
    ) {
      yield* Effect.yieldNow
      yield* TestHost.settle
    }
  })

export const present = <A>(value: A | null | undefined, name: string): A => {
  if (value === null || value === undefined) {
    throw new Error(`Missing ${name}`)
  }

  return value
}

export const playAt = (url: string) => appAt(url).pipe(Layer.provideMerge(TestHost.layer()))
