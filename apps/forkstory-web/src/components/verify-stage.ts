import type { Html } from "@effect/ui/html"
import type * as View from "@effect/ui/View"

import type { StoryId } from "#domain/seal-token"
import { endingInfo, endingsOf, hasStoryBug, passageInfo, proofEndings, storySpec } from "#domain/story-catalog"
import { inconclusiveCause, isConclusive, isReached, verdictOf } from "#domain/story-types"
import type { StoryProof, EndingVerdict } from "#domain/story-types"
import type { InitialStage } from "#queries/initial-stage"

import { AppMessageSchema } from "../app-message.ts"
import type { AppMessage } from "../app-message.ts"
import type { AppModel } from "../app-state.ts"
import { ReachabilityGraph, unverifiedWhy } from "./reachability-graph.ts"

type H = Html.H<AppMessage>

const storyProofOf = (model: AppModel, initial: InitialStage | null): StoryProof | null => {
  if (model.proof?.story === model.story) {
    return model.proof.report
  }

  return initial?.story === model.story ? initial.proof : null
}

const verdictBadge = (h: H, proof: StoryProof, verdict: EndingVerdict) => {
  if (verdict.kind === "unverified") {
    return h.span
      .class("verdict-badge", "is-unverified")
      .children(`unverified · ${inconclusiveCause(proof) ?? "budget"}`)
  }

  if (verdict.kind === "unreachable") {
    return h.span.class("verdict-badge", "is-unreachable").children("UNREACHABLE")
  }

  if (verdict.kind === "disproved") {
    return h.span
      .class("verdict-badge", "is-disproved")
      .attr("title", `Replayed from a fresh start, it reached ${verdict.instead}`)
      .children(`disproved · replay reached ${verdict.instead}`)
  }

  return null
}

const actionLabels = {
  reached: "Replay path →",
  unreachable: "Unreachable",
  disproved: "—",
  unverified: "—",
}

const EndingsLedger = (h: H, model: AppModel, proof: StoryProof, names: readonly string[], stale: boolean) =>
  h.table
    .class("endings")
    .attr("aria-label", "Endings ledger")
    .children(
      h.thead.children(
        h.tr.children(
          h.th.attr("scope", "col").children("Ending"),
          h.th.attr("scope", "col").children("Steps"),

          h.th.attr("scope", "col").children(h.span.class("sr-only").children("Replay"))
        )
      ),
      h.tbody.children(
        names.map((name) => {
          const verdict = verdictOf(proof, name)
          const path = verdict.kind === "reached" ? verdict.path : undefined
          const info = endingInfo(model.story, name)

          const badge = verdictBadge(h, proof, verdict)

          return h.tr
            .key(name)
            .class(
              verdict.kind === "unreachable" && "is-unreachable",
              verdict.kind === "unverified" && "is-unverified",
              verdict.kind === "disproved" && "is-disproved",
              model.ending === name && "is-selected"
            )
            .attrs({ "data-ending": name, "data-verdict": verdict.kind })
            .children(
              h.th.attr("scope", "row").children(
                h.button
                  .class("ending-name")
                  .attrs({
                    type: "button",
                    disabled: model.live ? undefined : "",
                  })
                  .on("click", AppMessageSchema.SelectedEnding({ ending: name }))
                  .children(name, info.secret && h.span.class("secret-mark").children("secret")),
                badge !== null && h.span.class("verdict-inline").children(badge)
              ),
              h.td
                .class("num")
                .children(
                  path === undefined
                    ? "—"
                    : [String(path.steps), h.span.class("step-unit").children(path.steps === 1 ? " step" : " steps")]
                ),

              h.td.children(
                h.button
                  .class("btn", "link")
                  .attrs({
                    type: "button",
                    disabled: path === undefined || stale || !model.live || model.proof === null ? "" : undefined,
                    "data-testid": `jump-${name}`,
                  })
                  .on("click", AppMessageSchema.ClickedJumpToEnding({ ending: name }))
                  .children(actionLabels[verdict.kind])
              )
            )
        })
      )
    )

const WitnessCaption = (h: H, story: StoryId, ending: string | null, proof: StoryProof) => {
  if (ending === null) {
    return h.figcaption.class("graph-caption").children("Click any ending to illuminate its shortest witness path.")
  }

  const verdict = verdictOf(proof, ending)

  if (verdict.kind === "reached") {
    const { labels, passages, steps } = verdict.path

    return h.figcaption
      .class("graph-caption", "witness-ribbon")
      .attr("data-testid", "witness-ribbon")
      .children(
        h.div
          .class("witness-head")
          .children(
            h.span.class("witness-kicker").children("Shortest Witness"),
            h.strong.class("witness-target").children(ending),
            h.span.class("witness-steps-count").children(`${steps} ${steps === 1 ? "step" : "steps"}`)
          ),
        h.ol.class("witness-steps").children(
          labels.map((choiceLabel, idx) => {
            const scene = passages[idx]

            const sceneTitle =
              scene === undefined ? "" : (passageInfo(story, scene).shortTitle ?? passageInfo(story, scene).title)

            return h.li
              .key(`${scene}-${choiceLabel}`)
              .class("witness-step")
              .children(
                h.span
                  .class("witness-step-num")
                  .attr("aria-hidden", "true")
                  .children(String(idx + 1)),
                h.span
                  .class("witness-step-body")
                  .children(
                    sceneTitle !== "" && h.span.class("witness-step-scene").children(`${sceneTitle}: `),
                    h.span.class("witness-step-choice").children(choiceLabel)
                  )
              )
          })
        )
      )
  }

  if (verdict.kind === "unreachable") {
    return h.figcaption
      .class("graph-caption", "is-unreachable")
      .attr("data-testid", "witness-ribbon")
      .children(`${ending} is unreachable — no combination of choices can reach it.`)
  }

  if (verdict.kind === "disproved") {
    return h.figcaption
      .class("graph-caption", "is-warn")
      .children(
        `${ending}'s shortest path, replayed from a fresh start, reached ${verdict.instead} instead: disproved.`
      )
  }

  const why = proof.truncated ? "before the search budget ran out" : `and ${unverifiedWhy(proof)}`

  return h.figcaption.class("graph-caption", "is-warn").children(`${ending} was not reached ${why}: unverified.`)
}

const GraphLegend = (h: H, story: StoryId, proof: StoryProof) => {
  const hasLoops = proof.transitions.some((t) => !t.ending && t.to === proof.passages[0])

  const topologyTag =
    story === "glass-ledger"
      ? "Hub & Loop · while (hoursLeft > 0) + crackVaultLatch()"
      : "Branch & Reconverge · Divergent Act II + pressContradiction()"

  return h.div.class("graph-legend").children(
    h.h2.class("graph-topology-tag").attr("title", topologyTag).children("Reachability Graph"),
    h.ul
      .class("graph-legend-keys")
      .attr("aria-hidden", "true")
      .children(
        h.li.class("legend-key").children(h.span.class("legend-swatch", "is-scene"), "Scene"),
        h.li.class("legend-key").children(h.span.class("legend-swatch", "is-helper"), "Nested fn"),
        hasLoops && h.li.class("legend-key").children(h.span.class("legend-swatch", "is-loop"), "Loop return"),
        h.li.class("legend-key").children(h.span.class("legend-swatch", "is-witness"), "Witness path")
      )
  )
}

const inconclusiveHeadline = (proof: StoryProof): string => {
  const cause = inconclusiveCause(proof)

  if (cause === null) {
    return "Verification stopped early"
  }

  return {
    budget: "Search budget reached — inconclusive",
    cancelled: "Search cancelled — inconclusive",
    "shared state": "Shared state — inconclusive",
    "clock or randomness": "Clock or randomness — inconclusive",
    "cross-branch state": "State crosses branches — inconclusive",
    witness: "A witness didn't replay — inconclusive",
  }[cause]
}

const coverageOf = (proof: StoryProof, expected: readonly string[]) => {
  const reached = expected.filter((name) => isReached(proof, name)).length
  const total = expected.length
  const conclusive = isConclusive(proof)
  const missing = total - reached

  if (!conclusive) {
    return {
      reached,
      total,
      missing,
      conclusive,
      tone: "is-warn",
      headline: "Verification stopped early",
      label: "endings reached before the search stopped",
    }
  }

  if (total === 0) {
    return {
      reached,
      total,
      missing,
      conclusive,
      tone: "is-bad",
      headline: "No endings declared",
      label: "endings found",
    }
  }

  return {
    reached,
    total,
    missing,
    conclusive,
    tone: missing === 0 ? "is-good" : "is-bad",
    headline:
      missing === 0
        ? `All ${total} endings verified reachable`
        : `${missing} ${missing === 1 ? "unreachable ending" : "unreachable endings"} caught`,
    label: missing === 0 ? "endings reachable" : `endings reachable · ${missing} unreachable`,
  }
}

type Coverage = ReturnType<typeof coverageOf>

const verifyHeadline = (model: AppModel, coverage: Coverage | null, dirty: boolean) => {
  if (model.problem !== null) {
    return "Script has a compile or runtime error"
  }

  if (coverage === null) {
    return `Verifying every path in ${storySpec(model.story).title}…`
  }

  if (dirty) {
    return model.proving === null ? "Script edited — click Verify Story" : "Verifying your edit…"
  }

  return coverage.headline
}

const staleMessageOf = (model: AppModel) => {
  if (model.problem !== null) {
    return "Showing the last valid run — fix the error below to verify your edit."
  }

  return model.proving === null
    ? "Showing the last valid run — click Verify Story below to check your edit."
    : "Showing the last valid run — verifying your edit…"
}

const Certificate = (h: H, proof: StoryProof, coverage: Coverage, staleMessage: string | null) => {
  const { reached, total, conclusive, missing, tone, label } = coverage

  return h.section
    .class("certificate", tone, staleMessage !== null && "is-stale")
    .attrs({
      "aria-live": "polite",
      "data-testid": "certificate",
    })
    .children(
      staleMessage !== null &&
        h.p.class("stale-banner").attrs({ role: "status", "data-testid": "stale-proof" }).children(staleMessage),
      !conclusive &&
        h.p.class("cert-headline").attr("data-testid", "cert-headline").children(inconclusiveHeadline(proof)),
      h.div.class("cert-score").children(
        h.span.class("cert-big").attr("data-testid", "story-score").children(`${reached}/${total}`),
        h.span.class("cert-label").children(label),
        h.div.class("qa-badges").children(
          h.span
            .class("qa-badge", proof.deadEnds === 0 ? "is-good" : "is-bad")
            .attr("data-testid", "softlock-badge")
            .children(
              proof.deadEnds === 0 ? "0 softlocks" : `${proof.deadEnds} dead ${proof.deadEnds === 1 ? "end" : "ends"}`
            ),
          conclusive &&
            missing > 0 &&
            h.span
              .class("qa-badge", "is-bad", "is-alert")
              .attr("data-testid", "unreachable-badge")
              .children(`${missing} ${missing === 1 ? "unreachable ending" : "unreachable endings"}`)
        )
      ),
      h.dl
        .class("cert-stats")
        .children(
          h.div.class("stat").children(h.dt("pauses explored"), h.dd(String(proof.explored))),
          h.div.class("stat").children(h.dt("k.resume() calls"), h.dd(String(proof.resumes))),
          h.div.class("stat").children(h.dt("unique states"), h.dd(String(proof.uniqueStates))),
          h.div.class("stat").children(h.dt("scenes"), h.dd(String(proof.passages.length))),
          h.div.class("stat").children(h.dt("softlocks"), h.dd(String(proof.deadEnds))),
          h.div.class("stat").children(h.dt("verified in"), h.dd(`${Math.round(proof.durationMs)} ms`))
        ),
      (proof.failures.length > 0 || proof.truncated || proof.inconclusive !== null) &&
        h.ul.class("failures").children(
          proof.truncated &&
            h.li
              .class("is-warn")
              .children(
                `The verifier stopped at its budget of ${proof.explored} passages. An ending it did not reach is unverified, not unreachable.`
              ),
          proof.inconclusive !== null &&
            h.li
              .class("is-warn")
              .attr("data-testid", "inconclusive-reason")
              .children(`${proof.inconclusive}. An ending it did not reach is unverified, not unreachable.`),
          proof.failures.map((failure) => h.li.key(failure).children(failure))
        )
    )
}

const DraftToggle = (h: H, model: AppModel) => {
  const isCleanDraft = model.editorSource === null
  const isBrokenDraft = !isCleanDraft && hasStoryBug(model.story, model.editorSource)

  return h.div
    .class("bug-toggle-box")
    .attrs({ role: "group", "aria-label": "Test a story bug", "data-testid": "draft-toggle" })
    .children(
      h.span.class("bug-toggle-label").children("Test a Story Bug"),
      h.div.class("bug-toggle-pills").children(
        h.button
          .class("bug-pill", isCleanDraft && "is-selected")
          .attrs({
            type: "button",
            disabled: model.live ? undefined : "",
            "aria-pressed": isCleanDraft ? "true" : "false",
            "data-testid": "draft-clean",
          })
          .on("click", AppMessageSchema.SelectedDraftPreset({ preset: "clean" }))
          .children("Clean Draft"),
        h.button
          .class("bug-pill", "is-broken-pill", isBrokenDraft && "is-selected")
          .attrs({
            type: "button",
            disabled: model.live ? undefined : "",
            "aria-pressed": isBrokenDraft ? "true" : "false",
            "data-testid": "draft-broken",
          })
          .on("click", AppMessageSchema.SelectedDraftPreset({ preset: "broken" }))
          .children("Broken Draft")
      )
    )
}

export const LedgerProveStage = (
  h: H,
  model: AppModel,
  initial: InitialStage | null,
  slots: { readonly editor: View.Content<AppMessage> }
) => {
  const spec = storySpec(model.story)
  const proof = storyProofOf(model, initial)
  const provedSource = model.proof !== null && model.proof.story === model.story ? model.proof.source : null

  const expected =
    proof === null
      ? endingsOf(model.story).map((ending) => ending.name)
      : proofEndings(model.story, provedSource, proof)

  const coverage = proof === null ? null : coverageOf(proof, expected)
  const dirty = proof !== null && model.editorSource !== provedSource
  const stale = proof !== null && (model.problem !== null || dirty)
  const headline = verifyHeadline(model, coverage, dirty)

  return h.div
    .class("stage", "ledger-prove")
    .attr("aria-busy", model.proving === null ? "false" : "true")
    .children(
      h.div.class("folio", "prove-folio").children(
        h.header
          .class("folio-head", "verify-head")
          .children(
            h.div
              .class("verify-head-copy")
              .children(
                h.div
                  .class("verify-kicker-row")
                  .children(h.p.class("kicker").children(`${spec.romanNum} ${spec.title} · Exhaustive Narrative QA`)),
                h.h1.class("folio-title").attr("data-testid", "verify-headline").children(headline),
                h.p
                  .class("lede")
                  .children(
                    `ForkScript follows each choice in ${spec.fileName} and replays the shortest path to every ending it finds.`
                  )
              ),
            DraftToggle(h, model)
          ),

        proof === null || coverage === null
          ? h.p.class("loading").children(`Verifying ${spec.title}…`)
          : Certificate(h, proof, coverage, stale ? staleMessageOf(model) : null),
        proof !== null &&
          h.div.class("prove-grid").children(
            h.figure.class("graph-frame").children(
              GraphLegend(h, model.story, proof),
              h.div.class("graph-scroll").children(
                ReachabilityGraph(h, {
                  story: model.story,
                  proof,
                  selected: model.ending,
                  endings: expected,
                  narrow: model.narrow,
                  live: model.live,
                  onSelect: (ending) => AppMessageSchema.SelectedEnding({ ending }),
                })
              ),
              WitnessCaption(h, model.story, model.ending, proof)
            ),
            h.section
              .class("endings-ledger")
              .children(h.h2("Endings Ledger"), EndingsLedger(h, model, proof, expected, stale))
          ),
        slots.editor
      )
    )
}
