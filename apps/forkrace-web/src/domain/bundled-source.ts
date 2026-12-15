import {
  authBuggySource,
  authFixedSource,
  cartBuggySource,
  cartFixedSource,
  checkoutBuggySource,
  checkoutFixedSource,
  searchBuggySource,
  searchFixedSource,
} from "../guest/race.guest.bundle.ts"
import type { ScenarioId, Variant } from "./scenario-catalog.ts"

export const bundledSource: Readonly<Record<ScenarioId, Readonly<Record<Variant, string>>>> = {
  checkout: { buggy: checkoutBuggySource, fixed: checkoutFixedSource },
  search: { buggy: searchBuggySource, fixed: searchFixedSource },
  cart: { buggy: cartBuggySource, fixed: cartFixedSource },
  auth: { buggy: authBuggySource, fixed: authFixedSource },
}
