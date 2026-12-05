import { field, HTTP_NOT_FOUND, HTTP_OK, HTTP_UNAUTHORIZED, makeContext, quote, str } from "../helpers.ts"
import { observed, trackedPromise } from "../hooks.ts"
import type { AuthSnapshot, LaneSpec, Recorder, Verdict, Widget, World } from "../types.ts"

const INITIAL_ACCESS_TOKEN = "at_v1"
const INITIAL_REFRESH_TOKEN = "rt_v1"
const BILLING_PATH = "/billing"
const PROFILE_PATH = "/profile"

export function authWorld(): World {
  const lanes: ReadonlyArray<LaneSpec> = [
    { label: "Billing API", arg: BILLING_PATH },
    { label: "Profile API", arg: PROFILE_PATH },
  ]
  const page: { accessToken: string; refreshToken: string; billing: Widget; profile: Widget } = {
    accessToken: INITIAL_ACCESS_TOKEN,
    refreshToken: INITIAL_REFRESH_TOKEN,
    billing: "loading",
    profile: "loading",
  }
  const server: {
    version: number
    validAccess: Array<string>
    current: string
    used: Array<string>
    revoked: boolean
    reusedToken: string | null
    refreshes: number
  } = {
    version: 1,
    validAccess: [],
    current: INITIAL_REFRESH_TOKEN,
    used: [],
    revoked: false,
    reusedToken: null,
    refreshes: 0,
  }
  const had401ByPath: Array<Record<string, boolean>> = lanes.map(() => Object.create(null) as Record<string, boolean>)
  const everLoaded: Record<string, boolean> = Object.create(null) as Record<string, boolean>
  const loadedAfterRefresh: Record<string, boolean> = Object.create(null) as Record<string, boolean>
  const renderedRetry401: Record<string, boolean> = Object.create(null) as Record<string, boolean>
  let any401 = false
  const refreshedLanes: Array<number> = []
  const spentBy: Record<string, number> = Object.create(null) as Record<string, number>
  let reusedByLane: number | null = null
  const isAccessValid = () => !server.revoked && server.validAccess.indexOf(page.accessToken) >= 0
  const snapshot = (): AuthSnapshot => ({
    _tag: "auth",
    session: server.revoked ? "revoked" : "active",
    accessToken: page.accessToken,
    accessValid: isAccessValid(),
    refreshToken: page.refreshToken,
    reusedToken: server.reusedToken,
    refreshes: server.refreshes,
    billing: page.billing,
    profile: page.profile,
  })
  const verdict = (): Verdict => {
    if (server.revoked) {
      const spender = server.reusedToken !== null ? spentBy[server.reusedToken] : undefined
      const bothWidgets = spender !== undefined && reusedByLane !== null && spender !== reusedByLane
      return {
        verdict: "incident",
        verdictLabel: any401 ? "401 SESSION REVOKED" : "SESSION REVOKED",
        summary: bothWidgets
          ? "Both widgets spent the same single-use refresh token; the auth server took the reuse for theft and " +
            "revoked the whole session."
          : (lanes[reusedByLane ?? 0]?.label ?? "A widget") +
            " reused spent refresh token " +
            (server.reusedToken ?? INITIAL_REFRESH_TOKEN) +
            "; the auth server took the reuse for theft and revoked the whole session.",
      }
    }
    if (page.billing === "ok" && page.profile === "ok") {
      if (!isAccessValid() || page.refreshToken !== server.current) {
        return {
          verdict: "incident",
          verdictLabel: "INVALID TOKENS",
          summary: "Both widgets loaded, but the stored session tokens are no longer valid.",
        }
      }
      if (server.refreshes === 1) {
        if (loadedAfterRefresh[BILLING_PATH] !== true || loadedAfterRefresh[PROFILE_PATH] !== true) {
          return {
            verdict: "incident",
            verdictLabel: "LOADED BEFORE REFRESH",
            summary: "A widget rendered 200 before the session was refreshed.",
          }
        }
        return {
          verdict: "clean",
          verdictLabel: "SESSION ACTIVE",
          summary: "Both widgets loaded after one refresh; the user stays signed in.",
        }
      }
      return {
        verdict: "incident",
        verdictLabel: server.refreshes > 1 ? "EXTRA REFRESHES" : "NO REFRESH",
        summary:
          server.refreshes > 1
            ? refreshedLanes.length === 1
              ? "Both widgets loaded, but " +
                lanes[refreshedLanes[0]!]!.label +
                " refreshed the session " +
                server.refreshes +
                " times for one expired token."
              : "Both widgets loaded, but the session was refreshed " +
                server.refreshes +
                " times: each widget rotated " +
                "the tokens on its own instead of sharing one refresh."
            : "Both widgets loaded without the refresh the expired token needs.",
      }
    }
    const billingRetry401 =
      page.billing === "unauthorized" && renderedRetry401[BILLING_PATH] === true && everLoaded[BILLING_PATH] !== true
    const profileRetry401 =
      page.profile === "unauthorized" && renderedRetry401[PROFILE_PATH] === true && everLoaded[PROFILE_PATH] !== true
    const failedRetry = billingRetry401 || profileRetry401
    const regressedAfterLoad =
      (page.billing !== "ok" && everLoaded[BILLING_PATH] === true) ||
      (page.profile !== "ok" && everLoaded[PROFILE_PATH] === true)
    const stillLoading = page.billing === "loading" || page.profile === "loading"
    const anyError = page.billing === "error" || page.profile === "error"
    const anyUnauthorized = page.billing === "unauthorized" || page.profile === "unauthorized"
    return {
      verdict: "incident",
      verdictLabel: "WIDGET FAILED",
      summary: failedRetry
        ? "A widget never loaded: its retry still answered 401."
        : regressedAfterLoad
          ? "A widget failed after an earlier load."
          : stillLoading
            ? "A widget never finished loading."
            : anyUnauthorized && !anyError
              ? "A widget rendered 401 unauthorized instead of loading."
              : page.billing === "error" && page.profile === "error"
                ? "Both widgets rendered an error instead of loading."
                : "A widget rendered an error instead of loading.",
    }
  }
  const contexts = (rec: Recorder) =>
    lanes.map((spec, lane) => {
      const name = spec.label
      const session = makeContext(
        {
          accessToken: () => page.accessToken,
          refreshToken: () => {
            rec.read(
              lane,
              "session.refreshToken → " + page.refreshToken,
              name + " reads the refresh token: " + page.refreshToken + ".",
            )
            return page.refreshToken
          },
        },
        {},
      )
      return makeContext(
        { session: () => session },
        {
          request: (line, args) => {
            const path = str(args[0], String(spec.arg))
            const token = str(args[1], "")
            const knownEndpoint = path === BILLING_PATH || path === PROFILE_PATH
            const authed = !server.revoked && server.validAccess.indexOf(token) >= 0
            const status = !knownEndpoint ? HTTP_NOT_FOUND : authed ? HTTP_OK : HTTP_UNAUTHORIZED
            const byPath = had401ByPath[lane]!
            const isRetry401 = status === HTTP_UNAUTHORIZED && byPath[path] === true
            if (status === HTTP_UNAUTHORIZED) any401 = true
            const endpointName = path === BILLING_PATH ? "Billing API" : path === PROFILE_PATH ? "Profile API" : path
            const call = rec.request(
              lane,
              line,
              "GET " + path,
              name + " calls " + path + " with " + (token === "" ? "no token" : token) + ".",
              {
                label: status + " " + path,
                detail:
                  status === HTTP_OK
                    ? path + " answers 200 with " + endpointName + "'s data."
                    : status === HTTP_NOT_FOUND
                      ? path + " answers 404: unknown endpoint."
                      : path +
                        " answers 401: " +
                        (token === INITIAL_ACCESS_TOKEN
                          ? "the access token " + INITIAL_ACCESS_TOKEN + " has expired."
                          : "that token isn't valid."),
              },
              status === HTTP_UNAUTHORIZED
                ? () => {
                    byPath[path] = true
                  }
                : undefined,
            )
            rec.markSyncResolved(call)
            return trackedPromise(
              rec,
              lane,
              call,
              Promise.resolve(observed(rec, lane, call, { status, path, _retry401: isRetry401 })),
            )
          },
          refreshToken: (line, args) => {
            rec.flush(lane)
            const rt = str(args[0], "")
            let tokens = { ok: false, accessToken: "", refreshToken: "" }
            let reuse = false
            if (!server.revoked && rt === server.current) {
              server.version += 1
              server.refreshes += 1
              if (refreshedLanes.indexOf(lane) < 0) refreshedLanes.push(lane)
              spentBy[rt] = lane
              const access = "at_v" + server.version
              const refresh = "rt_v" + server.version
              server.validAccess.push(access)
              server.used.push(rt)
              server.current = refresh
              tokens = { ok: true, accessToken: access, refreshToken: refresh }
            } else if (!server.revoked && server.used.indexOf(rt) >= 0) {
              server.revoked = true
              server.reusedToken = rt
              reusedByLane = lane
              server.validAccess = []
              reuse = true
            }
            const call = rec.request(lane, line, "POST /oauth/token " + rt, name + " spends refresh token " + rt + ".", {
              label: tokens.ok ? "200 token ✓ " + tokens.accessToken : "400 invalid_grant",
              detail: tokens.ok
                ? "The auth server rotates the session: " + tokens.accessToken + " + " + tokens.refreshToken + "."
                : "The auth server refuses " + rt + ".",
            })
            if (reuse) {
              rec.fault(lane, "REUSE DETECTED", rt + " was already spent: the auth server revokes the whole session.", line)
            }
            rec.markSyncResolved(call)
            return trackedPromise(rec, lane, call, Promise.resolve(observed(rec, lane, call, tokens)))
          },
          storeTokens: (line, args) => {
            rec.flush(lane)
            const tokens = args[0]
            if (field(tokens, "ok") === true) {
              page.accessToken = str(field(tokens, "accessToken"), page.accessToken)
              page.refreshToken = str(field(tokens, "refreshToken"), page.refreshToken)
              rec.emit(
                lane,
                "state",
                "storeTokens(" + page.accessToken + ")",
                "The page keeps " + page.accessToken + " and " + page.refreshToken + ".",
                line,
              )
            } else {
              rec.emit(
                lane,
                "state",
                "storeTokens(failed)",
                isAccessValid()
                  ? "The refresh failed: the page keeps its active token " + page.accessToken + "."
                  : "The refresh failed: the page holds no valid access token.",
                line,
              )
            }
            return undefined
          },
          render: (line, args) => {
            rec.flush(lane)
            const path = str(args[0], String(spec.arg))
            const resStatus = field(args[1], "status")
            const resPath = field(args[1], "path")
            const knownWidget = path === BILLING_PATH || path === PROFILE_PATH
            const targetName = path === BILLING_PATH ? "Billing API" : path === PROFILE_PATH ? "Profile API" : path
            const wrongEndpoint = resStatus === HTTP_OK && resPath !== path
            const ok = knownWidget && resStatus === HTTP_OK && !wrongEndpoint
            const widgetState: Widget = ok ? "ok" : resStatus === HTTP_UNAUTHORIZED ? "unauthorized" : "error"
            if (path === BILLING_PATH) {
              page.billing = widgetState
              if (ok) {
                everLoaded[BILLING_PATH] = true
                if (server.refreshes > 0) loadedAfterRefresh[BILLING_PATH] = true
              } else {
                loadedAfterRefresh[BILLING_PATH] = false
              }
              renderedRetry401[BILLING_PATH] = field(args[1], "_retry401") === true && resPath === BILLING_PATH
            } else if (path === PROFILE_PATH) {
              page.profile = widgetState
              if (ok) {
                everLoaded[PROFILE_PATH] = true
                if (server.refreshes > 0) loadedAfterRefresh[PROFILE_PATH] = true
              } else {
                loadedAfterRefresh[PROFILE_PATH] = false
              }
              renderedRetry401[PROFILE_PATH] = field(args[1], "_retry401") === true && resPath === PROFILE_PATH
            }
            rec.emit(
              lane,
              ok ? "state" : "fault",
              ok
                ? "render(" + path + ") 200"
                : !knownWidget
                  ? "render(" + path + ") unknown widget"
                  : wrongEndpoint
                    ? "render(" + path + ") wrong endpoint"
                    : resStatus === HTTP_UNAUTHORIZED
                      ? "render(" + path + ") 401"
                      : "render(" + path + ") " + String(resStatus ?? "error"),
              ok
                ? targetName + " draws its data."
                : !knownWidget
                  ? name + " tried to render unknown widget " + path + "."
                  : wrongEndpoint
                    ? targetName + " received " + str(resPath, "another endpoint") + " instead of " + path + "."
                    : resStatus === HTTP_UNAUTHORIZED
                      ? targetName + " shows " + quote("401 · Sign in again") + "."
                      : targetName + " shows an error response (" + String(resStatus ?? "invalid") + ").",
              line,
            )
            return undefined
          },
        },
      )
    })
  return { lanes, settled: () => undefined, snapshot, verdict, contexts }
}
