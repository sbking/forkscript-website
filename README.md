# ForkScript Showcase

Interactive web showcase and ten browser applications built on [ForkScript](https://github.com/sbking/forkscript), an independent, MIT-licensed fork of [PsychoScript](https://github.com/anomalyco/psychoscript).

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
  serve-ssr.mjs         Production entry point
  smoke-ssr.ts          HTTP probes for every entry point and its client assets
tools/                  Workspace lint plugins
```

## Local Development

### Prerequisites

Use Node.js 26 or newer and the pnpm version pinned in [package.json](./package.json). ForkFlow’s server-side save preview uses the typed-array Base64 APIs. A page shell can still render on a runtime that cannot restore a saved decision.

The VM bridge depends on a built [ForkScript](https://github.com/sbking/forkscript) checkout at `../forkscript`. Build that dependency with Bun before installing the website. Keep both checkouts at compatible revisions.

```sh
(cd ../forkscript && bun install --frozen-lockfile && bun run build)
pnpm install --frozen-lockfile
```

### Checks

`pnpm run check:foundation` checks formatting, lint with warnings denied, types, guest bundles and tests for the shared packages, gateway and Gallery. It also checks the root configs, typechecks the lint plugins and runs their tests against the installed CLI tools. Run `lint:foundation`, `typecheck:foundation` or `test:foundation` individually to diagnose a failure.

`pnpm run lint` and `pnpm run check` include all ten standalone apps. Those apps still have outstanding diagnostics. The foundation gate does not change their rules.

`pnpm run test:unit` runs all Vitest projects. For native parity, build the locked Rust runners with `pnpm run build:rust` or use `pnpm test` for the native build and full suite. To require ForkCheck parity in the foundation tests, set `FORKCHECK_REQUIRE_RUST=1` and point `FORKCHECK_RUST_RUNNER` at a compatible executable.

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
| `PUBLIC_ORIGIN` | `https://forkscript.dev` | HTTP(S) origin without credentials, path, query or fragment |
| `HTML_CACHE_BYTES` | 8388608 | 0–268435456 bytes |
| `ASSET_CACHE_BYTES` | 33554432 | 0–268435456 bytes |
| `REQUEST_TIMEOUT_MS` | 15000 | 1–300000 milliseconds |
| `DRAIN_TIMEOUT_MS` | 5000 | 1–300000 milliseconds |

A zero byte budget disables that cache. Each cache counts identity, gzip and Brotli payloads together. Page requests carrying a query, cookies or authorization bypass the shared root cache. `GET /readyz` checks all eleven mounted handlers directly, including hydration state and the initial ForkFlow question. SIGTERM and SIGINT stop new connections and drain active requests before disposing the handlers.

## Container and Fly.io

Build with a named BuildKit context for the same prebuilt VM. The image checks both VM entry points before installing dependencies and runs the HTTP smoke test as the unprivileged runtime user.

```sh
docker buildx build --load --build-context forkscript=../forkscript -t forkscript-website .
docker run --rm -p 127.0.0.1:4748:4748 forkscript-website
```

For Fly.io, build the image for the target architecture with that named context, publish it to the app registry and deploy the prebuilt image with `fly deploy --image <image-reference>`. A plain remote build of this checkout lacks the sibling VM. [fly.toml](./fly.toml) routes health checks to `/readyz`.

## License

MIT. See [LICENSE](./LICENSE).
