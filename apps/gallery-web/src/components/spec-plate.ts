import { Mount } from "@effect/ui"
import type { Html } from "@effect/ui/html"

import {
  AuthorProfile,
  CargoInstallCommand,
  CratesPackage,
  ForkScriptRepository,
  NpmInstallCommand,
  NpmPackage,
} from "#domain/install"

import type { AppMessageType, CopyTarget } from "../app-message.ts"
import { AppMessage } from "../app-message.ts"
import { MountCopyButton } from "./copy-button.ts"

type H = Html.H<AppMessageType>

const CommandPlate = (
  h: H,
  options: {
    readonly id: string
    readonly label: string
    readonly command: string
    readonly target: CopyTarget
    readonly copied: boolean
  }
) =>
  h.div.class("spec-cmd-bay").children(
    h.span.class("spec-cmd-label").children(options.label),
    h.div.class("spec-cmd-row").children(
      h.code.class("spec-cmd-code").attr("id", `${options.id}-code`).children(options.command),
      h.button
        .class("spec-copy-btn", options.copied && "is-copied")
        .attrs({
          type: "button",
          id: `${options.id}-copy`,
          "aria-label": `Copy ${options.label} install command`,
        })
        .onMount(
          MountCopyButton({ text: options.command, target: options.target }).pipe(
            Mount.map((target) => AppMessage.CopiedInstallCommand({ target }))
          )
        )
        .children(options.copied ? "COPIED" : "COPY")
    )
  )

export const SpecPlate = (h: H, copiedTarget: CopyTarget | null) =>
  h.footer
    .class("spec-plate-wrap")
    .attrs({ id: "spec-plate", "aria-labelledby": "spec-plate-title" })
    .children(
      h.div.class("spec-plate").children(
        h.span.class("screw", "s-tl").attr("aria-hidden", "true"),
        h.span.class("screw", "s-tr").attr("aria-hidden", "true"),
        h.span.class("screw", "s-bl").attr("aria-hidden", "true"),
        h.span.class("screw", "s-br").attr("aria-hidden", "true"),
        h.div.class("spec-plate-grid").children(
          h.div.class("spec-lineage").children(
            h.p.class("spec-eyebrow").attr("id", "spec-plate-title").children("SPECIFICATION PLATE · MIT LICENSE"),
            h.p.class("spec-copy").children(
              "ForkScript is an independent, MIT-licensed fork of ",
              h.a
                .class("spec-inline-link")
                .attrs({
                  href: "https://github.com/anomalyco/psychoscript",
                  target: "_blank",
                  rel: "noopener noreferrer",
                })
                .children("PsychoScript"),
              ". On top of PsychoScript's resumable VM, ForkScript adds algebraic effects with swappable handlers and multi-shot branching with isolated per-branch state across matching TypeScript and Rust runtimes. ",
              h.span.class("spec-credit").children("Built with Effect v4, Effect UI, forkscript/effect, and Alchemy.")
            ),
            h.nav
              .class("spec-links")
              .attr("aria-label", "Package links")
              .children(
                h.a
                  .class("spec-link")
                  .attrs({
                    href: ForkScriptRepository,
                    target: "_blank",
                    rel: "noopener noreferrer",
                  })
                  .children("GitHub ↗"),
                h.a
                  .class("spec-link")
                  .attrs({
                    href: NpmPackage,
                    target: "_blank",
                    rel: "noopener noreferrer",
                  })
                  .children("npm ↗"),
                h.a
                  .class("spec-link")
                  .attrs({
                    href: CratesPackage,
                    target: "_blank",
                    rel: "noopener noreferrer",
                  })
                  .children("crates.io ↗"),
                h.a
                  .class("spec-link")
                  .attrs({ href: "https://effect.website", target: "_blank", rel: "noopener noreferrer" })
                  .children("Effect ↗"),
                h.a
                  .class("spec-link")
                  .attrs({
                    href: AuthorProfile,
                    target: "_blank",
                    rel: "noopener noreferrer",
                  })
                  .children("by @sbkingio")
              )
          ),
          h.div.class("spec-installs").children(
            CommandPlate(h, {
              id: "install-npm",
              label: "TYPESCRIPT / NODE",
              command: NpmInstallCommand,
              target: "npm",
              copied: copiedTarget === "npm",
            }),
            CommandPlate(h, {
              id: "install-cargo",
              label: "RUST / CARGO.TOML",
              command: CargoInstallCommand,
              target: "cargo",
              copied: copiedTarget === "cargo",
            })
          )
        )
      )
    )
