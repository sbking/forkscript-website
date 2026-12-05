import { Mount } from "@effect/ui"
import { Tooltip, TooltipProvider } from "@effect/ui-kit"
import type { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"

/**
 * The 48px top bar: a link back to every demo, the brand and a one-line premise on the left, and on the right the
 * "How it works" button and the theme toggle. Its mounts restore the saved preferences (the theme, and the rhythm
 * grid mode that automated audits set in storage) and warm the check worker once the page is live. The worker's
 * state is a hidden hook (`#vm[data-state]`) for tests and audits; the bar only speaks up when the worker fails to
 * load. "How it works" opens `VmPeekModal`, which the studio draws in the top layer with the run's counters.
 */
import { RhythmGridMode, ThemeMode } from "#domain/StudioState"

import { CheckerClient } from "../services/CheckerClient.ts"
import { Preferences } from "../services/Preferences.ts"

/** What the browser remembers between visits, and what it is. */
export interface BrowserPreferences {
  readonly theme: ThemeMode | null
  readonly grid: RhythmGridMode | null
  /** Whether the run shortcut reads ⌘↵ (Apple platforms) or Ctrl ↵. */
  readonly apple: boolean
}

/**
 * The platform's name: the User-Agent Client Hints' `platform` where the browser has them, else the deprecated
 * `navigator.platform`. Empty where there is no navigator.
 */
export const platformName = (): string => {
  if (typeof navigator === "undefined") return ""
  const hints: unknown = Reflect.get(navigator, "userAgentData")
  const platform: unknown = typeof hints === "object" && hints !== null ? Reflect.get(hints, "platform") : undefined
  return typeof platform === "string" && platform !== "" ? platform : navigator.platform
}

export const isApplePlatform = (platform: string): boolean => /mac|iphone|ipad|ios/i.test(platform)

/** Reads the saved theme and grid mode, and the platform's modifier key. */
export const RestorePreferences = Mount.make("RestorePreferences", {}, (_node: HTMLElement) =>
  Effect.gen(function* () {
    const preferences = yield* Preferences
    const stored = yield* preferences.load
    return { ...stored, apple: isApplePlatform(platformName()) } satisfies BrowserPreferences
  })
)

/** How warming the check worker ended. */
export const WarmOutcome = Schema.Union([
  Schema.TaggedStruct("Ready", { kind: Schema.Literals(["worker", "inline"]) }),
  Schema.TaggedStruct("Failed", { message: Schema.String }),
])
export type WarmOutcome = typeof WarmOutcome.Type

/** Waits for the check worker to load the ForkScript VM, and reports where checks run, or why they can't. */
export const WarmVm = Mount.make("WarmVm", {}, (_node: HTMLElement) =>
  Effect.gen(function* () {
    const checker = yield* CheckerClient
    return yield* checker.warm.pipe(
      Effect.match({
        onSuccess: (): WarmOutcome => ({ _tag: "Ready", kind: checker.kind }),
        onFailure: (failure): WarmOutcome => ({ _tag: "Failed", message: failure.message }),
      })
    )
  })
)

export type VmState = "loading" | "ready" | "failed"

/** The top bar's tooltips: one shows at a time. */
export const TopBarTip = Schema.Literals(["theme"])
export type TopBarTip = typeof TopBarTip.Type

export interface TopBarOptions<M> {
  readonly vm: VmState
  readonly theme: ThemeMode
  /** The tooltip that is open, if any. */
  readonly tip: TopBarTip | null
  /** Whether the "How it works" dialog is open, so its button reads as pressed. */
  readonly vmPeekOpen: boolean
  /** Whether the global "? Explain" X-ray guide overlay is active. */
  readonly explainOpen?: boolean
  readonly onToggleTheme: M
  readonly onToggleExplain?: M
  readonly onOpenVmPeek: M
  readonly onRestored: (preferences: BrowserPreferences) => M
  readonly onWarmed: (outcome: WarmOutcome) => M
  readonly onRequestOpenTip: (tip: TopBarTip) => M
  readonly onRequestCloseTip: (tip: TopBarTip) => M
}

/** Where the link back to every demo goes: the site's root, above this app's base path. */
export const ALL_DEMOS_HREF = "/"

/**
 * The studio's premise, in one line, beside the brand on a wide screen. It names no runtime: "forkcheck" is the one
 * name a first visit meets, and How it works introduces ForkScript where it explains the mechanism.
 */
export const PREMISE = "Explores schedules of mutable TypeScript to catch race conditions."

export const BrandMark = <M>(h: Html.H<M>) =>
  h.svg
    .class("brand-mark")
    .attrs({ viewBox: "0 0 16 16", "aria-hidden": "true" })
    .children(
      h.path.attrs({
        d: "M4.5 2.5v5A2.5 2.5 0 0 0 7 10h4M4.5 7v6.5",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.5",
        "stroke-linecap": "round",
      }),
      h.circle.attrs({ cx: "11.6", cy: "10", r: "1.6", fill: "var(--red)" })
    )

const ThemeIcon = <M>(h: Html.H<M>) =>
  h.svg
    .attrs({ viewBox: "0 0 16 16", "aria-hidden": "true" })
    .children(
      h.circle.attrs({ cx: "8", cy: "8", r: "5.25", fill: "none", stroke: "currentColor", "stroke-width": "1.3" }),
      h.path.attrs({ d: "M8 2.75a5.25 5.25 0 0 1 0 10.5z", fill: "currentColor" })
    )

const TipPopup = <M>(h: Html.H<M>, text: string) => h.div.class("tip").children(text)

export const TopBar = <M>(h: Html.H<M>, options: TopBarOptions<M>) =>
  h.header
    .class("topbar")
    .attrs({ "data-rhythm-surface": "chrome", "data-rhythm-label": "topbar" })
    .onMount(RestorePreferences().pipe(Mount.map(options.onRestored)))
    .children(
      h.div
        .class("topbar-left")
        .children(
          h.a
            .class("back-link")
            .attrs({ href: ALL_DEMOS_HREF })
            .children(
              h.span.class("back-arrow").attr("aria-hidden", "true").children("←"),
              h.span.class("back-wide").children("All 10 Demos"),
              h.span.class("back-narrow").children("Demos")
            ),
          h.span.class("topbar-divider").attr("aria-hidden", "true"),
          h.div
            .class("brand")
            .children(
              BrandMark(h),
              h.span.class("brand-name").children("forkcheck"),
              h.span.class("brand-premise").children(PREMISE)
            )
        ),
      TooltipProvider(h, {
        props: {},
        view: () =>
          h.div.class("topbar-right").children(
            // The check worker's state, for tests and audits. It says nothing while the worker loads or runs.
            h.span
              .class("vm")
              .attrs({ id: "vm", "data-state": options.vm, "aria-live": "polite" })
              .onMount(WarmVm().pipe(Mount.map(options.onWarmed)))
              .children(options.vm === "failed" ? "Checks can't run in this browser" : ""),
            options.onToggleExplain !== undefined &&
              h.button
                .class("how-btn", "explain-toggle-btn")
                .attrs({
                  id: "explain-toggle-btn",
                  type: "button",
                  "aria-label": "Explain this screen",
                  "aria-pressed": options.explainOpen === true ? "true" : "false",
                  title: "Highlight and explain every part of the screen (Esc to close)",
                })
                .on("click", options.onToggleExplain)
                .children(
                  h.span.class("explain-toggle-q").attr("aria-hidden", "true").children("?"),
                  h.span.class("explain-toggle-label").children("Explain")
                ),
            h.button
              .class("how-btn")
              .attrs({
                id: "vm-peek-btn",
                type: "button",
                "aria-haspopup": "dialog",
                "aria-expanded": options.vmPeekOpen ? "true" : "false",
              })
              .on("click", options.onOpenVmPeek)
              .children("How it works"),
            Tooltip(h, {
              key: "theme",
              props: { open: options.tip === "theme", side: "bottom", align: "end", sideOffset: 6, delay: 400 },
              onEmit: {
                RequestedOpen: () => options.onRequestOpenTip("theme"),
                RequestedClose: () => options.onRequestCloseTip("theme"),
              },
              view: (tooltip) =>
                h.span.class("tip-anchor").children(
                  tooltip
                    .trigger(
                      h.button
                        .class("icon-btn")
                        .attrs({ id: "theme", type: "button", "aria-label": "Switch colour theme" })
                    )
                    .on("click", options.onToggleTheme)
                    .children(ThemeIcon(h)),
                  tooltip
                    .positioner(h.div.class("tip-positioner").attr("data-rhythm-ignore", "true"))
                    .children(
                      tooltip.popup(TipPopup(h, `Switch to the ${options.theme === "dark" ? "light" : "dark"} theme`))
                    )
                ),
            })
          ),
      })
    )
