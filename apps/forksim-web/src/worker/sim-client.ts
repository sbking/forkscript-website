import { Predicate } from "effect"

import { layerBrowser } from "../services/sim-engine-browser.ts"
import type { BrowserEngineOptions } from "../services/sim-engine-browser.ts"

const spawnSimulation = () => new Worker(new URL("sim.worker.ts", import.meta.url), { type: "module" })

export const layerBrowserEngine = (options?: BrowserEngineOptions) =>
  layerBrowser(
    Predicate.isUndefined(globalThis.Worker) ? null : spawnSimulation,
    `${import.meta.env.BASE_URL}api/run`,
    fetch,
    options
  )

export const browserEngine = layerBrowserEngine()
