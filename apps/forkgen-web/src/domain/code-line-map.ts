import { Schema } from "effect"

import type { StepView } from "./replay.ts"
import { solverCode } from "./solver-source.ts"

export const SourcePointer = Schema.Struct({ line: Schema.Int, op: Schema.String })

export const ReplayPointer = Schema.Struct({
  step: Schema.Int,
  generator: Schema.NullOr(SourcePointer),
  solver: Schema.NullOr(SourcePointer),
})

type Pointer = typeof SourcePointer.Type

interface CallSite {
  readonly line: number
  readonly op: string
  readonly args: string
}

const callPattern = /\b(?<op>(?:gen|g)\.(?:choose|sample|fail|unsat))\s*\(\s*(?<args>.*)/u

const sites = (source: string): readonly CallSite[] => {
  const found: CallSite[] = []

  for (const [index, line] of source.split("\n").entries()) {
    const groups = callPattern.exec(line.split("//", 1)[0] ?? "")?.groups

    if (groups?.op !== undefined && groups.args !== undefined) {
      found.push({ line: index + 1, op: groups.op, args: groups.args })
    }
  }

  return found
}

export const generatorEntryLine = (source: string) => {
  const choices = sites(source).filter(({ op }) => /\.(?:sample|choose)$/u.test(op))

  return (choices.find(({ args }) => args.startsWith('"corridor"')) ?? choices[0])?.line ?? 1
}

const quotedArgument = /^(?<delimiter>["'`])(?<label>.*?)\k<delimiter>/u

const explains = (args: string, reason: string) => {
  const literal = quotedArgument.exec(args)?.groups?.label

  if (literal === undefined) {
    return false
  }

  const pieces = literal.split(/\$\{[^}]*\}/u)

  if (!reason.startsWith(pieces[0] ?? "") || !reason.endsWith(pieces.at(-1) ?? "")) {
    return false
  }

  return pieces.every((part) => reason.includes(part))
}

const pinpoint = (site: CallSite | undefined): Pointer | null =>
  site === undefined ? null : { line: site.line, op: site.op }

const locate = (source: string, pattern: RegExp, op: string): Pointer | null => {
  const index = source.split("\n").findIndex((line) => pattern.test(line))

  return index === -1 ? null : { line: index + 1, op }
}

const handler = {
  decide: locate(solverCode, /^\s*const branch = k\.resume\(value\)/u, "k.resume(value)"),
  fail: locate(solverCode, /^\s*k\.abort\(\)/u, "k.abort()"),
  rewind: locate(solverCode, /^\s*recordRewind\(op, value, snapAt\)/u, "recordRewind"),
  solved: locate(solverCode, /^\s*return:/u, "return:"),
  exhausted: locate(solverCode, /^\s*return finishChoice\(k, exhausted\(\)\)/u, "exhausted()"),
  budget: locate(solverCode, /^\s*if \(overBudget\(\)\)/u, "overBudget()"),
}

export const generatorLine = (view: StepView, source: string): Pointer | null => {
  const { event, snapshot } = view

  if (event === undefined) {
    return null
  }

  if (event.k === "solved") {
    return locate(source, /^\s*return\s+\{(?:\s*caption:|\s*$)/u, "return")
  }

  const calls = sites(source)

  if (event.k === "decide" || event.k === "rewind") {
    return pinpoint(
      calls.find(
        ({ op, args }) => /\.(?:sample|choose)$/u.test(op) && quotedArgument.exec(args)?.groups?.label === event.l
      )
    )
  }

  if (event.k !== "fail") {
    return null
  }

  const op = event.proof === true ? ".unsat" : ".fail"
  const candidates = calls.filter((call) => call.op.endsWith(op))
  const matches = candidates.filter(({ args }) => explains(args, event.r))

  if (matches.length > 1 && snapshot.marks.inlet !== undefined) {
    return pinpoint(
      matches.find(({ args }) => args.endsWith(event.c === snapshot.marks.inlet ? ", inlet)" : ", nextCell)"))
    )
  }

  if (matches.length === 1) {
    return pinpoint(matches[0])
  }

  const unquoted = candidates.filter(({ args }) => !quotedArgument.test(args))

  return unquoted.length === 1 ? pinpoint(unquoted[0]) : null
}

export const pointerAt = (view: StepView, source: string): typeof ReplayPointer.Type => ({
  step: view.index + 1,
  generator: generatorLine(view, source),
  solver: view.event === undefined ? null : handler[view.event.k],
})
