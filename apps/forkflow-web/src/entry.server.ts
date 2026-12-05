/**
 * The server entry `@effect/ui/html/HtmlServerVite` loads: in `vite dev` it renders every page, and in `vite build` it
 * becomes `dist/server/index.js`, the web handler `src/server.ts` serves.
 *
 * The render runs the ForkScript VM (`layerServer`, see `ServerPages.ts`): the `InitialWorkflowState` query runs the
 * workflow's intake to its first `wf.ask(...)` in-process, or wakes a `?save=` token in a bounded child process of its
 * own (capped heap, a 2.5-second deadline, a reply-size cap, two at a time), and in Audit Policy mode explores every
 * reachable path from that pause, so the first response already holds the real decision, ledger, source cursor and
 * proofs. That run ends with the fetch; no Command runs on the server, so no session is opened.
 */
import { document } from "virtual:@effect/ui/document"

import { AppRoute } from "./routes.ts"
import { serverPages } from "./ServerPages.ts"

export default serverPages({ document, base: import.meta.env.BASE_URL })

/** Written to `dist/client/index.html` for a static host. `src/server.ts` renders every page live instead. */
export const prerender = [AppRoute.Flow.href({ search: {} })]
