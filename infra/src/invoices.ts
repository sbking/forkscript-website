import { Schema } from "effect"
import * as Hex from "effect/encoding/Hex"

const invoices = [
  {
    id: "inv-4091",
    key: "inv-4091.json",
    vendor: "Acme Precision CNC",
    amountUsd: 18_400,
    currency: "USD",
    risk: "elevated",
  },
  { id: "inv-4092", key: "inv-4092.json", vendor: "Nordic Fiber Co", amountUsd: 2450, currency: "USD", risk: "low" },
  {
    id: "inv-4093",
    key: "inv-4093.json",
    vendor: "Orbital Foundry Ltd",
    amountUsd: 64_900,
    currency: "USD",
    risk: "high",
  },
]

const decodeInvoice = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      id: Schema.String,
      key: Schema.String,
      vendor: Schema.String,
      amountUsd: Schema.Number,
      currency: Schema.String,
      risk: Schema.String,
    })
  )
)

export const invoiceFor = (key: string) => invoices.find((invoice) => invoice.key === key || invoice.id === key)

export const readInvoice = async (bucket: R2Bucket, seed: (typeof invoices)[number]) => {
  let object = await bucket.get(seed.key)

  if (!object) {
    await bucket.put(seed.key, JSON.stringify(seed), {
      onlyIf: { etagDoesNotMatch: "*" },
      httpMetadata: { contentType: "application/json" },
    })
    object = await bucket.get(seed.key)
  }

  if (!object) {
    throw new Error("Invoice unavailable")
  }

  const bytes = await object.arrayBuffer()

  return { invoice: decodeInvoice(new TextDecoder().decode(bytes)), bytes }
}

export const fingerprint = async (bytes: ArrayBuffer) => {
  const hash = await crypto.subtle.digest("SHA-256", bytes)

  return Hex.encode(new Uint8Array(hash)).slice(0, 12)
}

export const listInvoices = async (bucket: R2Bucket) => {
  const objects = await Promise.all(
    invoices.map(async (seed) => {
      const { invoice, bytes } = await readInvoice(bucket, seed)

      return { ...invoice, sha256: await fingerprint(bytes) }
    })
  )

  return Response.json({ bucket: "forkscript-alchemy-invoices", objects })
}
