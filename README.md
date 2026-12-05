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
  serve-ssr.mjs         Multi-app Node SSR and static asset gateway
tools/                  Workspace lint plugins
```

## Local Development

### Prerequisites

- Node.js >= 24 and `pnpm` (see `packageManager` in `package.json`).
- A sibling checkout of the core [ForkScript](https://github.com/sbking/forkscript) repository at `../forkscript`. `packages/forkscript-runtime` links it locally via `file:../../../forkscript`.
- Optional: a Rust toolchain if building the native runners (`pnpm build:rust` / `pnpm test`).

```sh
git clone https://github.com/sbking/forkscript.git ../forkscript
pnpm install
```

### Build, Check, Test, and Serve

```sh
# Format, lint, typecheck, and verify guest bundles
pnpm check

# Build all packages and all 11 SSR/client app bundles
pnpm build

# Run unit tests (no Rust toolchain required)
pnpm test:unit

# Build native Rust runners and run the full test suite including Rust parity
pnpm test

# Serve the built gallery and all 10 apps (default http://127.0.0.1:4748)
node scripts/serve-ssr.mjs
```

Set `HOST`, `PORT`, and `PUBLIC_ORIGIN` (default `https://forkscript.dev`) to override the bind address or canonical origin of `scripts/serve-ssr.mjs`.

## Deploy (Fly.io)

Build and deploy the multi-stage Node 24 container with [fly.toml](./fly.toml) and [Dockerfile](./Dockerfile):
- Before `forkscript` is published to npm (while `packages/forkscript-runtime` links `../forkscript`), pass the sibling checkout as a BuildKit context: `docker build --build-context forkscript=../forkscript -t forkscript-website .`
- Once `forkscript@0.2.0-alpha.1` is published and referenced from npm, run `fly deploy` directly (override `PUBLIC_ORIGIN` in `fly.toml` or via `fly secrets`/`--env` for staging domains).

## License

MIT. See [LICENSE](./LICENSE).
