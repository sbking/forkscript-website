export class ByteLru<Value> {
  readonly #entries = new Map<string, { readonly value: Value; readonly bytes: number }>()
  readonly #limit: number
  #bytes = 0

  constructor(limit: number) {
    this.#limit = limit
  }

  get bytes() {
    return this.#bytes
  }

  get(key: string) {
    const hit = this.#entries.get(key)

    if (hit) {
      this.#entries.delete(key)
      this.#entries.set(key, hit)
    }

    return hit?.value
  }

  #remove(key: string) {
    const old = this.#entries.get(key)

    if (old) {
      this.#bytes -= old.bytes
      this.#entries.delete(key)
    }
  }

  set(key: string, value: Value, bytes: number) {
    this.#remove(key)

    if (bytes <= 0 || bytes > this.#limit) {
      return
    }

    while (this.#bytes + bytes > this.#limit || this.#entries.size >= 256) {
      const oldest = this.#entries.keys().next()

      if (oldest.done === true) {
        break
      }

      this.#remove(oldest.value)
    }

    this.#bytes += bytes
    this.#entries.set(key, { value, bytes })
  }
}
