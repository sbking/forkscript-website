import type { ScenarioId } from "../../../domain/Scenarios.ts"
import type { World } from "../types.ts"
import { authWorld } from "./auth.ts"
import { cartWorld } from "./cart.ts"
import { checkoutWorld } from "./checkout.ts"
import { searchWorld } from "./search.ts"

export function worldOf(scenario: ScenarioId): World {
  switch (scenario) {
    case "checkout":
      return checkoutWorld()
    case "search":
      return searchWorld()
    case "cart":
      return cartWorld()
    case "auth":
      return authWorld()
  }
}
