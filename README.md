# ForkScript Showcase

[forkscript.com](https://forkscript.com) is an interactive showcase and ten browser applications built on [ForkScript](https://github.com/sbking/forkscript), an independent, MIT-licensed fork of [PsychoScript](https://github.com/anomalyco/psychoscript).

Every application in this repository compiles and executes real ForkScript bytecode client-side inside browser Web Workers, exercising delimited continuations, copy-on-write heap snapshots, and multi-shot branching directly in the browser.

## Showcase & Applications

### Eurorack Effect Patchbay (`apps/gallery-web`, mounted at `/`)

A 3D WebGPU/WebGL2 Eurorack patchbay where algebraic effect handlers, middleware modules, and multi-shot branches can be wired live against the ForkScript VM, with cartridges launching each standalone browser app below.

### Playable Browser Apps

| App | Route | Description |
| --- | --- | --- |
| `apps/forkcheck-web` | `/forkcheck/web/` | Deterministic concurrency and fault-injection checker for imperative TypeScript actors, exploring interleavings in BFS order to find minimal counterexamples. |
| `apps/forkgame-web` | `/forkgame/` | Turn-based puzzle game backed by live VM snapshots: branch timelines, run lookahead search over future moves, and serialize a paused turn into a URL. |
| `apps/forkrace-web` | `/forkrace/` | Async race-condition lab inspecting four realistic pull requests across every legal Promise microtask interleaving. |
| `apps/forkprob-web` | `/forkprob/` | Probabilistic programming workbench (Wordle, sonar tracking, Bayes/Monty Hall, TrueSkill) solved via exact search, importance sampling, and particle filtering. |
| `apps/forkdeck-web` | `/forkdeck/` | One-turn card-combat puzzle solver running a single mutable `playTurn()` with branching undo, optimal line search, and exact draw probabilities. |
| `apps/forkgen-web` | `/forkgen/` | Procedural generators written as ordinary imperative loops with automatic VM-driven backtracking on constraint failure. |
| `apps/forkstory-web` | `/forkstory/` | Interactive fiction player and exhaustive narrative QA tool that forks any past beat and verifies reachability of every ending. |
| `apps/forkflow-web` | `/forkflow/` | Durable workflow runner that pauses TypeScript code for human approvals, forks parallel decision branches without replaying prior steps, checks policy invariants, and encodes suspended state in a shareable link. |
| `apps/forkparse-web` | `/forkparse/` | Ambiguous grammar and catastrophic regex backtracking explorer using recursive-descent parsers and a backtracking matcher on the VM. |
| `apps/forksim-web` | `/forksim/` | Speculative policy simulator that evaluates editable TypeScript rules across isolated forks and searches for safe parameter settings. |

## Workspace Structure

```text
apps/                   11 web apps (gallery-web + 10 standalone showcase apps)
packages/
  forkscript-runtime/   Browser/worker VM bridge, TypeScript stripping, guest bundler
  forkcheck-core/       Shared concurrency model checker engine and models
forkcheck/              Standalone CLI, models, and optional native Rust runner
scripts/
  gateway/              Node HTTP adapter, route manifest, SSR mounts and cache policy
  serve-ssr.mjs         Local SSR entry point
  smoke-ssr.ts          HTTP probes for every entry point and its client assets
  build-static.ts       Prerender and assemble the eleven production routes
  check-static.ts       Verify HTML, metadata and local asset references
infra/                  Cloudflare Worker, Alchemy stack and edge tests
tools/                  Workspace lint plugins
```

## Local Development

### Prerequisites

Use Node.js 26 or newer and the pnpm version pinned in [package.json](./package.json). The VM bridge installs [forkscript@0.2.0-alpha.1](https://www.npmjs.com/package/forkscript/v/0.2.0-alpha.1) from npm. This checkout contains everything else needed to build the site.

```sh
pnpm install --frozen-lockfile
```

### Checks

`pnpm run check:foundation` checks formatting, lint with warnings denied, types, guest bundles and tests for the shared packages, gateway and Gallery. It also checks the root configs, typechecks the lint plugins and runs their tests against the installed CLI tools. Run `lint:foundation`, `typecheck:foundation` or `test:foundation` individually to diagnose a failure.

`pnpm run lint` and `pnpm run check` cover the shared foundation and all ten standalone showcase apps with zero warnings or errors.

`pnpm run test:unit` runs all Vitest projects. For native parity, install Rust 1.99.1 or newer. Both runners use the matching `forkscript` crate from crates.io. Build them with `pnpm run build:rust` or use `pnpm test` for the native build and full suite. To require ForkCheck parity in the foundation tests, set `FORKCHECK_REQUIRE_RUST=1` and point `FORKCHECK_RUST_RUNNER` at a compatible executable.

### Build and serve

```sh
pnpm run build
pnpm run smoke:ssr
node scripts/serve-ssr.mjs
```

The [route manifest](./scripts/gateway/routes.ts) supplies the production base paths for the build, gateway and smoke test. The smoke test opens an ephemeral loopback server, sends HEAD before GET on each cold route and checks the body, validators, entry assets, redirects, compression and readiness. To check a running instance, use `pnpm run smoke:ssr http://127.0.0.1:4748` with the same `PUBLIC_ORIGIN` as the server.

| Setting | Default | Valid values |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Hostname, IPv4 or bare IPv6 address |
| `PORT` | `4748` | 0–65535, with 0 selecting an ephemeral port |
| `PUBLIC_ORIGIN` | `https://forkscript.com` | HTTP(S) origin without credentials, path, query or fragment |
| `HTML_CACHE_BYTES` | 8388608 | 0–268435456 bytes |
| `ASSET_CACHE_BYTES` | 33554432 | 0–268435456 bytes |
| `REQUEST_TIMEOUT_MS` | 15000 | 1–300000 milliseconds |
| `DRAIN_TIMEOUT_MS` | 5000 | 1–300000 milliseconds |

A zero byte budget disables that cache. Each cache counts identity, gzip and Brotli payloads together. Page requests carrying a query, cookies or authorization bypass the shared root cache. `GET /readyz` checks all eleven mounted handlers directly, including hydration state and the initial ForkFlow question. SIGTERM and SIGINT stop new connections and drain active requests before disposing the handlers.

## Cloudflare Workers

### Build and verify

Run from the repository root after installing the website dependencies. The [Alchemy stack](./infra/alchemy.run.ts) has its own pnpm workspace and lockfile so its Effect version stays independent of the apps.

```sh
pnpm run build
pnpm run build:static
pnpm --dir infra install --frozen-lockfile
pnpm run lint:infra
pnpm --dir infra run typecheck
pnpm --dir infra test
```

`build:static` renders each app through the gateway at `https://forkscript.com`, copies the client files to their production paths, then verifies the result before replacing `dist/cloudflare/`. Run `pnpm run check:static` to recheck that directory. The infra tests bundle the [Worker](./infra/src/worker.ts) with Alchemy and exercise it in Miniflare against those files without Cloudflare credentials.

The Worker runs before static asset matching. It handles redirects, cache headers, `/readyz` and ForkSim’s API. The native Rust runner is unavailable at the edge. For a URL with a query, the browser receives the prerendered page with `Cache-Control: no-store` and restores the requested state during hydration. **Share ForkFlow saves with `#save=`**. Fragments stay in the browser. The local SSR gateway can preview `?save=` links, but large saves exceed [Cloudflare’s 16 KB URL limit](https://developers.cloudflare.com/workers/platform/limits/).

### Deploy with Alchemy

Run these commands from `infra/` in the checkout that will manage the deployment. Alchemy keeps local state under `.alchemy/`. Keep that directory private and backed up across deploys.

```sh
cd infra
pnpm exec alchemy profile edit --add Cloudflare
pnpm exec alchemy plan --stage preview
pnpm exec alchemy deploy --stage preview
```

Connect the Cloudflare account once. Check the printed `workers.dev` URL and its `/readyz` endpoint. Only the `prod` stage attaches custom domains.

1. Add `forkscript.com` and `forkscript.dev` to the same Cloudflare account. Compare the imported DNS records with the existing zones, including mail and verification records.
2. Follow [Cloudflare’s nameserver instructions](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/) for each domain. If DNSSEC is enabled, remove the old DS record before changing nameservers. Set each domain’s assigned nameservers at its registrar, wait until both zones are active and re-enable DNSSEC with the new settings.
3. At cutover, clear conflicting web records on the two apex and two `www` hostnames. [Workers Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) manages their DNS records and certificates.

```sh
pnpm exec alchemy plan --stage prod
pnpm exec alchemy deploy --stage prod
curl -fsS https://forkscript.com/readyz
curl -I 'https://www.forkscript.dev/forkflow/?wf=tax-return'
```

Expect `{"ok":true,"mounts":11}` and a 301 to `https://forkscript.com/forkflow/?wf=tax-return`. The Worker redirects `forkscript.dev` and both `www` hostnames to `forkscript.com`, preserving paths and queries. Production disables `workers.dev`.

## License

MIT. See [LICENSE](./LICENSE).
