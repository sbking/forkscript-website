import { document } from "virtual:@effect/ui/document"

import { AppRoute } from "./routes.ts"
import { serverPages } from "./server-pages.ts"

export default serverPages({ document, base: import.meta.env.BASE_URL })

export const prerender = [AppRoute.Flow.href({ search: {} })]
