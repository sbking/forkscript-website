# ForkScript Showcase

**Interactive 3D Eurorack effect patchbay and ten live browser apps running the real ForkScript VM in Web Workers.**

[![Live at forkscript.com](https://img.shields.io/badge/Live-forkscript.com-0ea5e9?style=flat-square)](https://forkscript.com)
[![Core VM](https://img.shields.io/badge/Core_VM-sbking%2Fforkscript-111827?style=flat-square)](https://github.com/sbking/forkscript)

[![ForkScript 3D Eurorack effect patchbay and 10 live browser apps](https://raw.githubusercontent.com/sbking/forkscript-website/main/.github/assets/showcase-hero.webp)](https://forkscript.com)

[forkscript.com](https://forkscript.com) is the live showcase for [ForkScript](https://github.com/sbking/forkscript), an independent, MIT-licensed fork of [PsychoScript](https://github.com/anomalyco/psychoscript). Every app compiles and executes real ForkScript bytecode client-side — exercising swappable algebraic effect handlers, isolated multi-shot branching, and portable continuations with no backend mocking.

## Showcase & Applications

<table>
  <tr>
    <td><a href="https://forkscript.com/forkflow/"><img src="https://raw.githubusercontent.com/sbking/forkscript-website/main/.github/assets/app-forkflow.png" alt="ForkFlow durable resumable TypeScript workflows" /></a></td>
    <td><a href="https://forkscript.com/forkrace/"><img src="https://raw.githubusercontent.com/sbking/forkscript-website/main/.github/assets/app-forkrace.png" alt="ForkRace async race condition explorer" /></a></td>
  </tr>
  <tr>
    <td align="center"><a href="https://forkscript.com/forkflow/"><strong>ForkFlow</strong></a> — pause workflows mid-function, fork branches without replaying intake, freeze to URL</td>
    <td align="center"><a href="https://forkscript.com/forkrace/"><strong>ForkRace</strong></a> — inspect every legal <code>async</code>/<code>await</code> interleaving to catch race bugs</td>
  </tr>
</table>

| App | Description |
| --- | --- |
| **[Eurorack Patchbay](https://forkscript.com/)**<br>[source](apps/gallery-web) | 3D WebGPU/WebGL2 effect patchbay wiring `Branch All`, `Budget Cap`, `Monte Carlo`, and `Trace` handlers live onto one unchanged loop, with cartridges launching each app below. |
| **[ForkCheck](https://forkscript.com/forkcheck/web/)**<br>[web source](apps/forkcheck-web) · [CLI source](https://github.com/sbking/forkcheck) | Deterministic concurrency and fault-injection checker for imperative TypeScript actors, exploring interleavings in BFS order to find minimal counterexamples. |
| **[ForkGame](https://forkscript.com/forkgame/)**<br>[source](apps/forkgame-web) | Turn-based puzzle game backed by live VM snapshots: branch timelines, run lookahead search over future moves, and serialize a paused turn into a URL. |
| **[ForkRace](https://forkscript.com/forkrace/)**<br>[source](apps/forkrace-web) | Async race-condition lab inspecting four realistic pull requests across every legal Promise microtask interleaving. |
| **[ForkProb](https://forkscript.com/forkprob/)**<br>[source](apps/forkprob-web) | Probabilistic programming workbench (Wordle, sonar tracking, Bayes/Monty Hall, TrueSkill) solved via exact search, importance sampling, and particle filtering. |
| **[ForkDeck](https://forkscript.com/forkdeck/)**<br>[source](apps/forkdeck-web) | One-turn card-combat puzzle solver running a single mutable `playTurn()` with branching undo, optimal line search, and exact draw probabilities. |
| **[ForkGen](https://forkscript.com/forkgen/)**<br>[source](apps/forkgen-web) | Procedural generators written as ordinary imperative loops with automatic VM-driven backtracking on constraint failure. |
| **[ForkStory](https://forkscript.com/forkstory/)**<br>[source](apps/forkstory-web) | Interactive fiction player and exhaustive narrative QA tool that forks any past beat and verifies reachability of every ending. |
| **[ForkFlow](https://forkscript.com/forkflow/)**<br>[source](apps/forkflow-web) | Durable workflow runner that pauses TypeScript code for human approvals, forks parallel decision branches without replaying prior steps, checks policy invariants, and encodes suspended state in a shareable link. |
| **[ForkParse](https://forkscript.com/forkparse/)**<br>[source](apps/forkparse-web) | Ambiguous grammar and catastrophic regex backtracking explorer using recursive-descent parsers and a backtracking matcher on the VM. |
| **[ForkSim](https://forkscript.com/forksim/)**<br>[source](apps/forksim-web) | Speculative policy simulator that evaluates editable TypeScript rules across isolated forks and searches for safe parameter settings. |

## ForkCheck CLI & Coding Agents (60-second quickstart)

With Node.js 22 or newer and the standalone ForkCheck v0.2 CLI, run each command separately. The fencing-lock example deliberately finds a stale write (exit 1). Copy the printed replay command and prefix it with `npx` to see the same failure again.

```sh
npx forkcheck scenario fencing-lock
npx forkcheck init --skill
npx forkcheck model.ts --strategy hybrid
```

`init --skill` creates `example.forkcheck.ts` and installs the skill in `.agents/skills/forkcheck/`. Use your own model for the last command, or run `npx forkcheck example.forkcheck.ts` to check the starter.

To install just the [ForkCheck skill](https://github.com/sbking/forkcheck), run `npx skills add sbking/forkcheck --skill forkcheck`.

Paste this prompt into a coding agent that can read the [ForkCheck guide](https://forkscript.com/forkcheck/llms.txt).

> Read https://forkscript.com/forkcheck/llms.txt and use the ForkCheck v0.2 CLI to check this repo’s concurrent TypeScript flows. Model I/O arrivals with check.io inside exploreAsync and keep FIFO microtasks. Show each failure with its replay command. Flag TRUNCATED or VACUOUS results and ask before changing code.

## Workspace Structure

```text
apps/                   11 web apps (gallery-web + 10 standalone showcase apps)
packages/
  forkscript-runtime/   Browser/worker VM bridge, TypeScript stripping, guest bundler
  forkcheck-core/       Shared concurrency model checker engine, CLI, and models
forkcheck/              Original CLI, models, and optional native Rust runner
skills/forkcheck/       Skill embedded in the workspace CLI by forkcheck-core
scripts/
  agent-docs/           Hosted guides and skill for the standalone ForkCheck CLI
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

Use Node.js 26 or newer and the pnpm version pinned in [package.json](./package.json). The VM bridge installs [forkscript@0.2.0-alpha.1](https://www.npmjs.com/package/forkscript/v/0.2.0-alpha.1) from npm.

```sh
pnpm install --frozen-lockfile
```

### Checks

```sh
pnpm run check       # format, lint, typecheck, and bundles across foundation + all 10 apps
pnpm run test:unit   # all Vitest projects

# Optional native Rust parity (Rust 1.99.1+; uses forkscript on crates.io)
pnpm run build:rust && pnpm test
```

<details>
<summary>Targeted foundation checks &amp; Rust runner overrides</summary>

- Run `pnpm run check:foundation` (or `lint:foundation`, `typecheck:foundation`, `test:foundation`) to check shared packages, gateway, Gallery, and workspace lint plugins in isolation.
- Set `FORKCHECK_REQUIRE_RUST=1` and point `FORKCHECK_RUST_RUNNER` at a compatible executable to require ForkCheck native parity during foundation tests.

</details>

### Build and serve

```sh
pnpm run build
pnpm run smoke:ssr
node scripts/serve-ssr.mjs
```

<details>
<summary><strong>SSR server configuration &amp; Cloudflare Workers deployment (Alchemy)</strong></summary>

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

### Cloudflare Workers (Alchemy)

Run from the repository root after installing the website dependencies. The [Alchemy stack](./infra/alchemy.run.ts) has its own pnpm workspace and lockfile so its dependencies stay independent of the apps.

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

From `infra/`, connect Cloudflare once (`pnpm exec alchemy profile edit --add Cloudflare`), keep `infra/.alchemy/` private and backed up across deploys, and deploy with:

```sh
cd infra
pnpm exec alchemy plan --stage preview
pnpm exec alchemy deploy --stage preview
pnpm exec alchemy plan --stage prod
pnpm exec alchemy deploy --stage prod
curl -fsS https://forkscript.com/readyz
curl -I 'https://www.forkscript.dev/forkflow/?wf=tax-return'
```

Only `prod` attaches the four custom domains (`forkscript.com`, `www.forkscript.com`, `forkscript.dev`, `www.forkscript.dev`) and disables `workers.dev`. Expect `{"ok":true,"mounts":11}` and a `301` to `https://forkscript.com/forkflow/?wf=tax-return`. Before first cutover on a zone, clear conflicting apex `A` and `www` `CNAME` records (preserving mail/verification TXT records) and remove old DS records before switching nameservers (re-enabling DNSSEC after zones become active).

</details>

## License

MIT. See [LICENSE](./LICENSE).
