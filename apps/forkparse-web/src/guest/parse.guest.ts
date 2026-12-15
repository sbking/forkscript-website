/**
 * ForkParse guest entrypoint: dispatches incoming `ParseRequest`s to the focused parser modules (`english.guest.ts`,
 * `bnf.guest.ts`, and `regex.guest.ts`) and converts user-facing diagnostics into tagged `GuestOutcome` values.
 *
 * `scripts/build-guest.ts` strips each guest module line-for-line into `parse.guest.bundle.ts`. The host appends
 * `return runParse(request)` to the assembled engine.
 */
import type { GuestOutcome, ParseRequest } from "../domain/parse.ts"
import type { BnfGuestExports } from "./bnf.guest.ts"
import type { EnglishGuestExports } from "./english.guest.ts"
import type { ParseCoreExports } from "./parse.core.guest.ts"
import type { RegexGuestExports } from "./regex.guest.ts"

declare const isDiagnostic: ParseCoreExports["isDiagnostic"]
declare const englishReport: EnglishGuestExports["englishReport"]
declare const grammarReport: BnfGuestExports["grammarReport"]
declare const regexReport: RegexGuestExports["regexReport"]

/** The engine entrypoint. `request` is bound by the host. */
function runParse(request: ParseRequest): GuestOutcome {
  try {
    const input = request.input
    switch (input._tag) {
      case "telescope":
      case "timeflies":
        return {
          _tag: "Report",
          report: englishReport(input._tag, input.sentence, input.lexicon, request.maxBranches),
        }
      case "precedence":
        return {
          _tag: "Report",
          report: grammarReport(input.grammar, input.input, request.maxBranches),
        }
      case "redos":
        return {
          _tag: "Report",
          report: regexReport(input.pattern, input.input, request.maxBranches),
        }
    }
  } catch (error) {
    if (isDiagnostic(error)) {
      return { _tag: "Diagnostic", message: error.message, line: error.line }
    }
    throw error
  }
}

/** The entry function, by the name the program `ParseEngine` builds calls it. */
export interface GuestEntries {
  readonly runParse: typeof runParse
}
