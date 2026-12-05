import type { CheckAPI } from '../src/types.ts'

export default function bankTransfer(m: CheckAPI) {
  m.exploreAsync(
    async () => {
      const accounts = { checking: 100, savings: 0 }

      let lock = Promise.resolve()
      function serialize(work: () => Promise<void>) {
        lock = lock.then(work)
        return lock
      }

      async function transfer() {
        const before = accounts.checking
        await Promise.resolve()
        accounts.checking = before - 30
        accounts.savings += 30
      }

      async function deposit() {
        await Promise.resolve()
        accounts.checking += 20
      }

      await Promise.all([serialize(transfer), serialize(deposit)])
      return accounts
    },
    accounts => {
      const total = accounts.checking + accounts.savings
      return total === 120
        ? null
        : `Lost deposit: total balance is ${total} (expected 120)`
    },
  )
}
