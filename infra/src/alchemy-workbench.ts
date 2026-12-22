import { dispatchAlarmCallbacks, initializeAlarmCallbacks } from "@alchemy.run/cloudflare/Workers/AlarmCallback"
import {
  DurableObjectState as AlchemyState,
  fromDurableObjectState,
} from "@alchemy.run/cloudflare/Workers/DurableObjectState"
import { makeWorkerRuntimeContext } from "@alchemy.run/cloudflare/Workers/WorkerRuntimeContext"
import type { DurableObjectState as CallbackState } from "@cloudflare/workers-types"
import { CheckpointId, RootId, Sandbox } from "@forkscript/alchemy"
import type { SandboxError } from "@forkscript/alchemy"
import { makeDurableObjectRuntimeLayers } from "@forkscript/alchemy/cloudflare"
import { CapabilityDenied } from "alchemy/CapabilityGraph"
import { RuntimeContext } from "alchemy/RuntimeContext"
import { DurableObject } from "cloudflare:workers"
import { Context, Effect, Layer, ManagedRuntime, Predicate, Schema, Struct } from "effect"
import { SecureRandom } from "effect/crypto"
import { Host } from "forkscript/effect"

import { fingerprint, invoiceFor, readInvoice } from "./invoices.ts"

interface Environment {
  readonly INVOICES: R2Bucket
  readonly WORKBENCH_KEY: string
}

interface CapabilityEvent {
  readonly kind:
    | "r2.get"
    | "vm.exec"
    | "vm.suspend"
    | "vm.resume"
    | "vm.fork"
    | "vm.abort"
    | "do.checkpoint"
    | "alarm.schedule"
    | "alarm.wake"
    | "webhook.mint"
    | "webhook.verify"
    | "policy.deny"
  readonly label: string
  readonly detail: string
  readonly atMs: number
}

const Trace = Context.Reference<CapabilityEvent[] | null>("workbench/Trace", {
  defaultValue: () => null,
})

const record = (events: CapabilityEvent[], kind: CapabilityEvent["kind"], label: string, detail: string) => {
  events.push({ kind, label, detail, atMs: Date.now() })
}

const readInvoiceFrom = (bucket: R2Bucket) =>
  Host.fn(([key]) =>
    Effect.gen(function* invoiceRead() {
      const seed = Predicate.isString(key) ? invoiceFor(key) : undefined

      if (!seed) {
        return yield* Effect.die(
          new CapabilityDenied({
            kind: "Sandbox",
            term: "workbench",
            binding: "R2.ReadBucket",
            targets: ["Invoices"],
            message: "Invoice outside demo catalog",
          })
        )
      }

      const { invoice } = yield* Effect.tryPromise({
        try: () => readInvoice(bucket, seed),
        catch: () => Host.fail("R2Error", "Invoice unavailable"),
      })

      const events = yield* Trace

      if (events) {
        record(events, "r2.get", "Invoices", seed.key)
      }

      return invoice
    })
  )

const WorkbenchSandbox = Context.Service<Sandbox>("workbench/Sandbox")

const buildRuntime = (state: DurableObjectState, env: Environment, baseUrl: string) => {
  const secret = `${env.WORKBENCH_KEY}:${state.id.toString()}`

  const setup = Effect.gen(function* setupWorkbench() {
    const sandbox = yield* Sandbox.make("workbench", {
      continuationKey: `continuation:${secret}`,
      webhook: { key: `webhook:${secret}`, baseUrl, allowFork: true, maxTtlMs: 300_000 },
      limits: { timeoutMs: 2000, maxLiveObjects: 10_000, maxOutputBytes: 32_768 },
      init: Effect.succeed({ globals: { readInvoice: readInvoiceFrom(env.INVOICES) } }),
    })

    return Layer.merge(Layer.succeed(WorkbenchSandbox, sandbox), makeDurableObjectRuntimeLayers(sandbox))
  })

  return ManagedRuntime.make(
    Layer.unwrap(setup).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          Layer.succeed(AlchemyState, fromDurableObjectState(state)),
          Layer.succeed(RuntimeContext, makeWorkerRuntimeContext("Website")),
          SecureRandom.layerWebCrypto
        )
      )
    )
  )
}

const readTree = (sandbox: Sandbox, root: RootId) =>
  Effect.gen(function* readLineage() {
    const nodes = yield* sandbox.tree(root)

    return yield* Effect.all(
      nodes.map((node) =>
        Effect.gen(function* withFingerprint() {
          const { bytes } = yield* sandbox.exportCheckpoint(node.id)
          const digest = yield* Effect.promise(() => fingerprint(new Uint8Array(bytes).buffer))

          return Struct.assign(node, { byteLength: bytes.byteLength, fingerprint: digest })
        })
      )
    )
  })

const runBody = Schema.Struct({
  code: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8192)),
  input: Schema.optionalKey(Schema.Json),
  preset: Schema.optionalKey(Schema.String),
})

const actionBody = Schema.Struct({
  value: Schema.optionalKey(Schema.Json),
  label: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.Json),
  error: Schema.optionalKey(Schema.Json),
})

const badRequest = () => Response.json({ error: "invalid request" }, { status: 400 })

const execute = (sandbox: Sandbox, action: string, id: string, body: Schema.Json, trace: CapabilityEvent[]) =>
  Effect.gen(function* executeAction() {
    if (action === "run") {
      if (!Schema.is(runBody)(body)) {
        return yield* Effect.fail(badRequest())
      }

      record(trace, "vm.exec", "Sandbox.run", body.preset ?? "workbench")
      const outcome = yield* sandbox.run(body.code, { input: body.input ?? null })

      return { outcome, rootId: "rootId" in outcome ? outcome.rootId : null }
    }

    if (!Schema.is(actionBody)(body) || (action === "fail" && body.error === undefined)) {
      return yield* Effect.fail(badRequest())
    }

    const checkpoint = CheckpointId.make(id)

    const {
      record: { rootId },
    } = yield* sandbox.exportCheckpoint(checkpoint)

    if (action === "abort") {
      record(trace, "vm.abort", "Sandbox.abort", id)
      yield* sandbox.abort(checkpoint, body.reason)

      return { rootId, outcome: undefined }
    }

    if (action === "fork") {
      record(trace, "vm.fork", "Sandbox.fork", id)
      const options = body.label === undefined ? {} : { label: body.label }

      return { rootId, outcome: yield* sandbox.fork(checkpoint, body.value, options) }
    }

    record(trace, "vm.resume", `Sandbox.${action}`, id)

    const outcome =
      action === "fail"
        ? yield* sandbox.fail(checkpoint, body.error ?? null)
        : yield* sandbox.resume(checkpoint, body.value)

    return { rootId, outcome }
  })

const handle = (request: Request, trace: CapabilityEvent[]) =>
  Effect.gen(function* handleRequest() {
    const started = Date.now()
    const sandbox = yield* WorkbenchSandbox
    const segments = new URL(request.url).pathname.split("/")
    const [resource, id = "", operation = ""] = segments.slice(3)

    if (resource === "roots") {
      const rootId = RootId.make(id)
      const tree = yield* readTree(sandbox, rootId)

      return tree.length === 0
        ? Response.json({ error: "root not found" }, { status: 404 })
        : Response.json({ rootId, tree, serverNowMs: Date.now() })
    }

    const body = yield* Effect.tryPromise({ try: () => request.json<Schema.Json>(), catch: badRequest })

    if (resource === "webhooks") {
      const outcome = yield* sandbox.webhook(segments.at(-1) ?? "", body)
      record(trace, "webhook.verify", "Sandbox.webhook", "verified")

      return Response.json({ _tag: outcome._tag }, { status: 202 })
    }

    const { rootId, outcome } = yield* execute(sandbox, resource === "run" ? "run" : operation, id, body, trace)
    const tree = rootId === null ? [] : yield* readTree(sandbox, rootId)

    if (outcome && "checkpointId" in outcome) {
      const node = tree.find((item) => item.id === outcome.checkpointId)
      record(trace, "vm.suspend", outcome.effect, outcome.checkpointId)
      record(trace, "do.checkpoint", "DO.SQLite", outcome.checkpointId)

      if (node?.timing) {
        record(trace, "alarm.schedule", "WakeScheduler", JSON.stringify(node.timing))
      }

      if (outcome.webhookUrl !== undefined) {
        record(trace, "webhook.mint", "HMAC", outcome.checkpointId)
      }
    }

    const result = outcome ? { outcome } : { aborted: true }

    return Response.json({ ...result, rootId, tree, trace, elapsedMs: Date.now() - started })
  })

const statusCodes = {
  SandboxConfigurationError: 400,
  SandboxCapabilityDenied: 403,
  CheckpointNotFound: 404,
  CheckpointConflict: 409,
  WebhookSignatureError: 401,
  CheckpointStoreError: 500,
  WakeSchedulerError: 500,
  SandboxExecutionError: 500,
} satisfies Record<SandboxError["_tag"], number>

const failure = (error: Response | SandboxError, trace: CapabilityEvent[]) => {
  if (error instanceof Response) {
    return error
  }

  const status = statusCodes[error._tag]

  if (status === 403) {
    record(trace, "policy.deny", "Sandbox", "capability denied")
  }

  return Response.json({ error: error._tag, trace }, { status })
}

export class Workbench extends DurableObject<Environment> {
  get #callbackState() {
    const native: unknown = this.ctx

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- SAFETY: Alchemy callbacks use the imported declaration of the same workerd state as the ambient Workers API.
    return native as CallbackState
  }

  #runtime?: ReturnType<typeof buildRuntime>

  async #initialize(origin?: string) {
    if (!this.#runtime) {
      await this.ctx.blockConcurrencyWhile(async () => {
        const baseUrl =
          origin === undefined
            ? await this.ctx.storage.get<string>("webhookBase")
            : `${origin}/alchemy/api/webhooks/${this.ctx.id.name}`

        if (baseUrl === undefined) {
          throw new Error("Missing webhook base")
        }

        if (origin !== undefined) {
          await this.ctx.storage.put("webhookBase", baseUrl)
        }

        const close = initializeAlarmCallbacks(this.#callbackState)
        const runtime = buildRuntime(this.ctx, this.env, baseUrl)
        await runtime.context()
        close()
        this.#runtime = runtime
      })
    }

    if (!this.#runtime) {
      throw new Error("Workbench initialization failed")
    }

    return this.#runtime
  }

  override async fetch(request: Request) {
    const runtime = await this.#initialize(new URL(request.url).origin)
    const trace: CapabilityEvent[] = []

    return await runtime.runPromise(
      handle(request, trace).pipe(
        Effect.provideService(Trace, trace),
        Effect.catch((error) => Effect.succeed(failure(error, trace)))
      )
    )
  }

  override async alarm() {
    const runtime = await this.#initialize()
    // oxlint-disable-next-line typescript/no-unsafe-argument -- Alchemy beta.88 erases registered callback requirements. Dispatch uses the same runtime that registered them.
    await runtime.runPromise(dispatchAlarmCallbacks(this.#callbackState, false))
  }
}
