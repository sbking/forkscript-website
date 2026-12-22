import { Head } from "@effect/ui"
import { HtmlHead } from "@effect/ui/html"
import { Predicate } from "effect"

import type { AppRoute } from "./routes.ts"

export const pageHead = (route: AppRoute) => {
  if (Predicate.isTagged(route, "NotFound")) {
    return [HtmlHead.lang("en"), Head.title("Signal Lost · ForkScript")]
  }

  const open = Predicate.isTagged(route, "Alchemy")
  const url = open ? "https://forkscript.com/alchemy/" : "https://forkscript.com/"

  const title = open
    ? "Pause a function and resume it later · ForkScript for Alchemy"
    : "ForkScript — Fork running code mid-loop"

  const description = open
    ? "A TypeScript sandbox for Alchemy apps. Code can stop for an approval or a timer, and nothing runs while it waits."
    : "Swappable algebraic effect handlers and isolated multi-shot branching in TypeScript and pure Rust. Patch the live 3D bench and explore 10 interactive VM apps."

  const image = open ? "https://forkscript.com/og/alchemy-v3.png" : "https://forkscript.com/og/rack-hero-v2.png"

  const alt = open
    ? "Pause a function and resume it later. An open ForkScript chassis shows the Alchemy circuit board inside."
    : "ForkScript 3D Eurorack effect patchbay with glowing cyan and orange patch cables, a vector CRT maze scope, and a walnut rack of ten live apps."

  return [
    HtmlHead.lang("en"),
    Head.title(title),
    HtmlHead.link({ rel: "canonical", href: url }),
    HtmlHead.meta({ name: "description", content: description }),
    HtmlHead.meta({ property: "og:url", content: url }),
    ...Object.entries({ title, description, image, "image:alt": alt }).flatMap(([key, content]) => [
      HtmlHead.meta({ property: `og:${key}`, content }),
      HtmlHead.meta({ name: `twitter:${key}`, content }),
    ]),
  ]
}
