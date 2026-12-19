#!/usr/bin/env node
import { runForkCheck } from "./cli-command.ts"

export { forkcheck } from "./cli-command.ts"

export { formatResult } from "./format-result.ts"

if (import.meta.main) {
  runForkCheck(process.argv.slice(2), "0.1.0")
}
