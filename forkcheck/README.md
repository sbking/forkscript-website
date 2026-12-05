# forkcheck

Deterministic concurrency & fault-injection testing for ordinary imperative TypeScript — powered by ForkScript's delimited continuations and Copy-on-Write heap.

Write normal TypeScript actors with local variables on live call stacks, loops, closures, and mutable objects. ForkScript suspends and forks your actors at every `m.yield()`, `m.waitUntil()`, `m.maybe()`, `m.choose()`, and `m.exploreAsync()` point — exploring every legal interleaving and fault combination in BFS order to find the shortest counterexample plus deterministic `--replay`.

## Quick start

```sh
bun run src/cli.ts models/fencing-lock.ts
bun run src/cli.ts models/fencing-lock-fixed.ts
bun test
```

Use `--vm rust` after building the native runner once:

```sh
(cd rust-runner && cargo build --release --locked)
bun run src/cli.ts models/fencing-lock.ts --vm rust
```

## API (`CheckAPI`)

- `m.spawn(actor, body)` — spawn a concurrent actor fiber with its own live call stack and local variables.
- `m.yield(event?, detail?)` — suspend the current actor so sibling actors can interleave here.
- `m.waitUntil(condition)` — suspend the current actor until `condition()` becomes true.
- `m.join()` — explore all spawned actors to completion (called automatically when the model returns if omitted).
- `m.step(event)` / `m.step(actor, event, detail?)` — log an event on a swimlane and snapshot watched state.
- `m.maybe(label)` / `m.choose(label, options)` — nondeterministic fault injection & inputs.
- `m.exploreAsync(asyncFn, check)` — explore every legal Promise microtask interleaving of real `async/await` code.
- `m.assert(condition, message)` / `m.assume(condition)` / `m.watch(() => ({ ... }))`.

## Included scenarios (8 buggy / fixed pairs)

1. `fencing-lock` — GC pause + lease expiry + stale fencing token write
2. `bank-transfer` — real `async/await` read-modify-write lost deposit (`exploreAsync`)
3. `optimistic-ui` — out-of-order search responses overwriting newer query
4. `token-refresh` — single-use OAuth refresh token rotation stampede
5. `webhook-saga` — duplicate payment/refund webhooks + worker crash before ack
6. `outbox-relay` — transactional outbox relay restart + consumer visibility timeout
7. `child-cancel` — stale child completion racing parent cancellation & replacement scope
8. `cache-stampede` — concurrent reader poisoning cache with stale DB version after invalidation
