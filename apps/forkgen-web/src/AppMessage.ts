import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { Constraints } from "#domain/Sheet"

import { AppRoute } from "./routes.ts"
import { ViewPrefs } from "./SheetWorkspace.ts"

/**
 * Forkgen's root messages, one fact each. The route arrives from the Router; everything else is an event of the sheet
 * workspace, named for the event and the App's name for the child (`ToggledConstraintWorkspace`).
 */
export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ClickedHome: {},
  ClickedDemosLink: {},
  ToggledConstraintWorkspace: { key: Schema.String, checked: Schema.Boolean },
  EditedCodeWorkspace: { source: Schema.String },
  RanCodeWorkspace: { source: Schema.String },
  ResetCodeWorkspace: {},
  AdjustedViewWorkspace: { view: ViewPrefs },
  LeftWorkspace: { constraints: Constraints, view: ViewPrefs },
})
export type AppMessage = typeof AppMessage.Type
