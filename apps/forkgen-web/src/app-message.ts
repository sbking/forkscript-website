import { UiSchema } from "@effect/ui"
import { Schema } from "effect"

import { ConstraintsSchema } from "#domain/sheet"

import { AppRoute } from "./routes.ts"
import { ViewPrefsSchema } from "./sheet-workspace.ts"

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ClickedHome: {},
  ToggledSoundWorkspace: {},
  ClickedDemosLink: {},
  ToggledConstraintWorkspace: { key: Schema.String, checked: Schema.Boolean },
  EditedCodeWorkspace: { source: Schema.String },
  RanCodeWorkspace: { source: Schema.String },
  ResetCodeWorkspace: {},
  AdjustedViewWorkspace: { view: ViewPrefsSchema },
  LeftWorkspace: { constraints: ConstraintsSchema, view: ViewPrefsSchema },
})
