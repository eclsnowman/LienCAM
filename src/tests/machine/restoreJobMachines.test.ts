// "So put my machines back. FIXED." (11-14). A lost library (the pre-#1187
// unclean-exit save wrote the default library over the stored one) is rebuilt
// from the machines the operator's saved jobs carry: each job keeps a full copy
// in project.machine. The restore adds a missing machine once, with the SAME id,
// says so in one console line, and never replaces an entry the library has.
import { describe, it, expect, beforeEach } from 'vitest'
import type { MachineConfig } from '../../types'

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { useCamStore } = await import('../../store')
const { restoreJobMachines, defaultJobMachineSources, restoreDevMachines, devRestoreSource, RESTORE_MACHINES_ROUTE } = await import('../../lib/machine/restoreJobMachines')
const { restoreMachinesSource, RESTORE_MACHINES_ROUTE: SERVED_ROUTE } = await import('../../../tools/dev/restoreMachinesSource.mts')
const { mkdtempSync, writeFileSync, readFileSync } = await import('node:fs')
const { tmpdir } = await import('node:os')
const { join } = await import('node:path')
const { noteJob, jobLedger, resetJobLedgerForTest } = await import('../../ui2/home/jobLedger')

const state = () => useCamStore.getState()
const sample = (): MachineConfig => structuredClone(state().machineLibrary[0])
const v2 = (): MachineConfig => ({ ...sample(), id: 'liencnc-v2-job', name: 'LienCNC V2', controller: 'uccnc', travel: { x: 600, y: 400, z: 129.1 } })
const job = (name: string, machine: MachineConfig) => JSON.stringify({ id: name, name, machine, setups: [] })
const restoredLines = () => state().consoleEvents.filter(e => e.message.includes('restored to your machines'))

describe('restore the machines saved jobs carry', () => {
  let wiped: MachineConfig[]
  beforeEach(() => {
    wiped = [sample()]
    useCamStore.setState({ machineLibrary: wiped, consoleEvents: [] })
  })

  it('(a) a wiped library gets the jobs\' machine back once, same id, one console line', async () => {
    const sources = [async () => [job('07 Relief medallion', v2()), job('03 Soft jaws', v2())]]
    await restoreJobMachines(sources)
    expect(state().machineLibrary.map(m => m.id)).toEqual([wiped[0].id, 'liencnc-v2-job'])
    expect(state().machineLibrary[1].name).toBe('LienCNC V2')
    expect(restoredLines().map(e => e.message)).toEqual(['LienCNC V2 restored to your machines from your saved jobs.'])
  })

  it('(b) a second boot adds nothing', async () => {
    const sources = [async () => [job('07 Relief medallion', v2()), job('03 Soft jaws', v2())]]
    await restoreJobMachines(sources)
    const after = state().machineLibrary
    await restoreJobMachines(sources)
    expect(state().machineLibrary).toBe(after)
    expect(restoredLines()).toHaveLength(1)
  })

  it('(c) an entry with the same id is kept, never replaced; unreadable jobs are skipped', async () => {
    const mine = { ...v2(), name: 'LienCNC V2 (edited)' }
    useCamStore.setState({ machineLibrary: [...wiped, mine] })
    const kept = state().machineLibrary[1]
    await restoreJobMachines([async () => [job('07 Relief medallion', v2()), 'not json', JSON.stringify({ machine: { id: 7 } })], async () => { throw new Error('gone') }])
    expect(state().machineLibrary).toHaveLength(2)
    expect(state().machineLibrary[1]).toBe(kept)
    expect(restoredLines()).toHaveLength(0)
  })

  it('(e) a machine the operator removed is not put back; adding it again clears that', async () => {
    useCamStore.setState({ machineLibrary: [...wiped, v2()] })
    state().removeMachineFromLibrary('liencnc-v2-job')
    await restoreJobMachines([async () => [job('03 Soft jaws', v2())]])
    expect(state().machineLibrary.map(m => m.id)).toEqual([wiped[0].id])
    expect(restoredLines()).toHaveLength(0)
    state().addMachineToLibrary(v2())
    expect(state().removedMachineIds).not.toContain('liencnc-v2-job')
  })

  it('(d) the Home job ledger keeps each job machine once, and the restore reads it from there', async () => {
    mem.clear()
    resetJobLedgerForTest()
    const row = (name: string) => ({ name, beds: 1, setups: 1, machines: ['LienCNC V2'], needsRecalc: 0, ready: 1, ops: 1, seenAt: new Date().toISOString() })
    noteJob({ ...row('03 Soft jaws'), machineRecords: [v2()] })
    noteJob({ ...row('07 Relief medallion'), machineRecords: [v2()] })
    expect(jobLedger().map(r => (r.machineRecords ?? []).map(m => m.id))).toEqual([['liencnc-v2-job'], []])
    await restoreJobMachines(defaultJobMachineSources())
    expect(state().machineLibrary.map(m => m.id)).toEqual([wiped[0].id, 'liencnc-v2-job'])
    expect(restoredLines()).toHaveLength(1)
  })
})

// DEV ONLY (11-14, "you import it"): the dev server serves .local/restore-machines/*.machine.json
// and the app adds the ones its library lacks at startup. A build has no route.
describe('dev-only restore from .local/restore-machines', () => {
  const profile = (): MachineConfig => JSON.parse(readFileSync(join(process.cwd(), 'docs/machine/profiles/LienCNCV2.machine.json'), 'utf8'))
  /** The dev server's middleware, served from a temp folder holding the profile. */
  function served(): typeof fetch {
    const dir = mkdtempSync(join(tmpdir(), 'restore-machines-'))
    writeFileSync(join(dir, 'LienCNCV2.machine.json'), JSON.stringify(profile()))
    writeFileSync(join(dir, 'notes.txt'), 'not a machine')
    let handler: ((req: unknown, res: unknown) => void) | null = null
    const plugin = restoreMachinesSource(dir)
    ;(plugin.configureServer as (s: unknown) => void)({ middlewares: { use: (route: string, fn: typeof handler) => { if (route === SERVED_ROUTE) handler = fn } } })
    return (async (url: string) => {
      expect(url).toBe(RESTORE_MACHINES_ROUTE)
      let body = ''
      handler!({ method: 'GET' }, { statusCode: 200, setHeader: () => {}, end: (text: string) => { body = text } })
      return { ok: true, json: async () => JSON.parse(body) } as Response
    }) as unknown as typeof fetch
  }
  const devLines = () => state().consoleEvents.filter(e => e.message === 'LienCNC V2 restored to your machines.')

  beforeEach(() => { useCamStore.setState({ machineLibrary: [sample()], consoleEvents: [] }) })

  it('(a) the served profile is imported once into an empty library, with its id', async () => {
    await restoreDevMachines(devRestoreSource(served()))
    expect(state().machineLibrary.map(m => m.id)).toEqual([sample().id, profile().id])
    expect(state().machineLibrary[1].name).toBe('LienCNC V2')
    expect(devLines()).toHaveLength(1)
  })

  it('(b) a second boot imports nothing', async () => {
    const fetcher = served()
    await restoreDevMachines(devRestoreSource(fetcher))
    const after = state().machineLibrary
    await restoreDevMachines(devRestoreSource(fetcher))
    expect(state().machineLibrary).toBe(after)
    expect(devLines()).toHaveLength(1)
  })

  it('(c) a library entry with the same id is kept, not overwritten', async () => {
    const mine = { ...profile(), name: 'LienCNC V2 (mine)' }
    useCamStore.setState({ machineLibrary: [sample(), mine] })
    const kept = state().machineLibrary[1]
    await restoreDevMachines(devRestoreSource(served()))
    expect(state().machineLibrary).toHaveLength(2)
    expect(state().machineLibrary[1]).toBe(kept)
    expect(devLines()).toHaveLength(0)
  })

  it('(d) the route exists only on the dev server: the plugin applies to serve, never to a build', () => {
    expect(restoreMachinesSource('/nowhere').apply).toBe('serve')
    expect(SERVED_ROUTE).toBe(RESTORE_MACHINES_ROUTE)
  })
})

