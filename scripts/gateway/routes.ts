export interface Route {
  readonly name: string
  readonly base: string
  readonly redirects: readonly string[]
  readonly readyMarker?: string
}

const wing = (slug: string): Route => ({
  name: `${slug}-web`,
  base: `/${slug}/`,
  redirects: [`/${slug}`],
})

export const gallery: Route = { name: "gallery-web", base: "/", redirects: ["/index.html"] }

export const routes: readonly Route[] = [
  { name: "forkcheck-web", base: "/forkcheck/web/", redirects: ["/forkcheck", "/forkcheck/", "/forkcheck/web"] },
  wing("forkgame"),
  wing("forkprob"),
  wing("forkdeck"),
  wing("forkgen"),
  wing("forkstory"),
  { ...wing("forkflow"), readyMarker: 'class="prompt-question"' },
  wing("forkparse"),
  wing("forkrace"),
  wing("forksim"),
  gallery,
]

export const readyPath = "/readyz"

const plainText = "text/plain; charset=utf-8"

export const agentDocuments = [
  { path: "/llms.txt", source: "scripts/agent-docs/llms.txt", contentType: plainText },
  { path: "/forkcheck/llms.txt", source: "scripts/agent-docs/forkcheck/llms.txt", contentType: plainText },
  {
    path: "/forkcheck/SKILL.md",
    source: "scripts/agent-docs/forkcheck/SKILL.md",
    contentType: "text/markdown; charset=utf-8",
  },
] as const

export type AgentDocument = (typeof agentDocuments)[number]

export const resolveRoute = (url: URL) => {
  const { pathname, search } = url

  const route =
    routes.find(({ base, redirects }) => redirects.includes(pathname) || pathname.startsWith(base)) ?? gallery

  return {
    route,
    document: agentDocuments.find((entry) => entry.path === pathname),
    relative: pathname.slice(route.base.length),
    redirect: route.redirects.includes(pathname) ? route.base + search : undefined,
  }
}
