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

export const resolveRoute = (url: URL) => {
  const { pathname, search } = url

  const route =
    routes.find(({ base, redirects }) => redirects.includes(pathname) || pathname.startsWith(base)) ?? gallery

  return {
    route,
    relative: pathname.slice(route.base.length),
    redirect: route.redirects.includes(pathname) ? route.base + search : undefined,
  }
}
