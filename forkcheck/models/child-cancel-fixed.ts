import type { CheckAPI } from '../src/types.ts'

export default function childCancel(m: CheckAPI) {
  let scopeState: 'active' | 'cancelled' = 'active'
  let generation = 1
  let committedGeneration: number | null = null

  m.watch(() => ({ scopeState, generation, committedGeneration }))

  function spawnChild(name: string, myGen: number) {
    m.spawn(name, () => {
      m.step(`started in gen ${myGen}`)
      m.yield(`computing result for gen ${myGen}`)

      if (scopeState !== 'active' || myGen !== generation) {
        m.step(`drops stale completion from gen ${myGen}`)
        return
      }
      committedGeneration = myGen
      m.step(`committed result for gen ${myGen}`)
    })
  }

  spawnChild('workerA', 1)

  m.spawn('parent', () => {
    m.yield()
    if (!m.maybe('parent cancels scope')) return

    scopeState = 'cancelled'
    generation++
    committedGeneration = null
    m.step(`cancelled scope (now gen ${generation})`)

    if (m.maybe('parent spawns replacement scope')) {
      m.yield()
      scopeState = 'active'
      generation++
      m.step(`spawned replacement scope gen ${generation}`)
      spawnChild('workerB', generation)
    }
  })

  m.join()

  m.assert(
    !(scopeState === 'active' && generation % 2 === 0),
    'Stale child completion reactivated a cancelled scope',
  )
  m.assert(
    committedGeneration === null || committedGeneration === generation,
    `Stale child from gen ${committedGeneration} overwrote gen ${generation}`,
  )
}
