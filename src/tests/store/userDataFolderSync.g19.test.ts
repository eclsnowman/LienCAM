// G19 step 2 (ADR-0061): the folder is the source, browser storage the cache. The first
// sync copies the shop into the folder and says where it lives; a wiped browser profile
// gets the whole shop back from the folder at the next start; a start with nothing new in
// the folder leaves the cache alone; a change made in the folder wins, and the browser copy
// it replaces is kept in Recovery.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size }, clear: () => mem.clear(), key: (i: number) => [...mem.keys()][i] ?? null,
    getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, String(v)) }, removeItem: (k: string) => { mem.delete(k) },
  } satisfies Storage,
})

const { useCamStore, persistPartialize, PERSIST_STORE_VERSION } = await import('../../store')
const { DEFAULT_USER_SPACE_STORAGE_KEY } = await import('../../store/userSpaceStorage')
const { memoryFolderTransport } = await import('../../store/userDataFolder')
const { loadCacheFromFolder, syncFolderFromCache } = await import('../../store/userDataFolderSync')
const { prepareDevDataFolder, installDataFolderSync } = await import('../../store/dataFolderBoot')

const profile = JSON.parse(readFileSync(join(process.cwd(), 'docs/machine/profiles/LienCNCV2.machine.json'), 'utf8'))

/** One browser profile: its localStorage, holding the persisted store and a user post. */
function browser(entries: Array<[string, string]> = []) {
  const store = new Map(entries)
  return {
    store,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v) },
    removeItem: (k: string) => { store.delete(k) },
  }
}

function shop(): Array<[string, string]> {
  const s = useCamStore.getState()
  useCamStore.setState({ machineLibrary: [s.machineLibrary[0], profile] })
  return [
    [DEFAULT_USER_SPACE_STORAGE_KEY, JSON.stringify({ state: persistPartialize(useCamStore.getState()), version: PERSIST_STORE_VERSION })],
    ['liencam.userPosts', JSON.stringify([{ id: 'p1', name: 'My post' }])],
    // a record stored as a bare word, not JSON (the shop PC profile, 11-15)
    ['liencam.machine.programPreviewGrid', 'machine'],
  ]
}

function machinesIn(profileStore: Map<string, string>) {
  return (JSON.parse(profileStore.get(DEFAULT_USER_SPACE_STORAGE_KEY)!).state.machineLibrary as Array<{ id: string; notes?: string }>)
}

describe('G19 the data folder is the source, browser storage the cache', () => {
  it('a wiped browser loses nothing; the folder wins a change made in it', async () => {
    const folder = memoryFolderTransport()
    const lines: string[] = []
    const depsFor = (b: ReturnType<typeof browser>) => ({
      folder, marker: { read: () => b.getItem('marker'), write: (v: string) => b.setItem('marker', v) }, cache: { durableStorage: null, legacyStorage: b }, log: (m: string) => lines.push(m), folderLabel: 'Documents\\LienCAM',
    })
    const first = browser(shop())
    expect(await loadCacheFromFolder(depsFor(first))).toBe('empty')
    expect(await syncFolderFromCache(depsFor(first))).toBe('switched')
    expect(lines).toEqual(['Your data now lives in Documents\\LienCAM.'])
    expect(folder.files.has('Machines/LienCNC V2.machine.json')).toBe(true)
    expect(await syncFolderFromCache(depsFor(first))).toBe('unchanged')

    // the browser profile is wiped: the next start brings the whole shop back
    const wiped = browser()
    expect(await loadCacheFromFolder(depsFor(wiped))).toBe('restored')
    expect(machinesIn(wiped.store).map(m => m.id)).toEqual(machinesIn(first.store).map(m => m.id))
    expect(JSON.parse(wiped.store.get(DEFAULT_USER_SPACE_STORAGE_KEY)!).state).toEqual(JSON.parse(first.store.get(DEFAULT_USER_SPACE_STORAGE_KEY)!).state)
    expect(wiped.store.get('liencam.userPosts')).toBe(first.store.get('liencam.userPosts'))
    expect(wiped.store.get('liencam.machine.programPreviewGrid')).toBe('machine')
    // relaunch with nothing new in the folder: the cache is left alone
    expect(await loadCacheFromFolder(depsFor(wiped))).toBe('cache-current')

    // a change made in the folder wins; the browser copy it replaces is kept in Recovery
    const path = 'Machines/LienCNC V2.machine.json'
    folder.files.set(path, new TextEncoder().encode(JSON.stringify({ ...JSON.parse(new TextDecoder().decode(folder.files.get(path))), notes: 'shop edit' })))
    expect(await loadCacheFromFolder(depsFor(wiped))).toBe('restored')
    expect(machinesIn(wiped.store).find(m => m.id === profile.id)!.notes).toBe('shop edit')
    expect([...folder.files.keys()].filter(p => p.startsWith('Recovery/browser-store-'))).toHaveLength(1)
    expect(lines.slice(1)).toEqual([
      'Loaded your data from Documents\\LienCAM.',
      expect.stringMatching(/^Loaded your data from Documents\\LienCAM \(it changed outside this browser\); this browser's copy is in Recovery\/browser-store-.*\.json\.$/),
    ])
  })

  it('a subfolder that went missing never empties that category; it is named and written back', async () => {
    const folder = memoryFolderTransport()
    const lines: string[] = []
    const b = browser(shop())
    const deps = { folder, marker: { read: () => b.getItem('marker'), write: (v: string) => b.setItem('marker', v) }, cache: { durableStorage: null, legacyStorage: b }, log: (m: string) => lines.push(m), folderLabel: 'Documents\\LienCAM' }
    await syncFolderFromCache(deps)
    const before = machinesIn(b.store).map(m => m.id)
    for (const path of [...folder.files.keys()]) if (path.startsWith('Machines/')) folder.files.delete(path)
    expect(await loadCacheFromFolder(deps)).toBe('restored')
    expect(machinesIn(b.store).map(m => m.id)).toEqual(before)
    expect(lines).toContain('Machines in Documents\\LienCAM held nothing; this browser\'s copy is kept and will be written back.')
    await syncFolderFromCache(deps)
    expect(folder.files.has('Machines/LienCNC V2.machine.json')).toBe(true)
  })

  it('a folder that could not be read is never written that session', async () => {
    const asked: string[] = []
    const fetcher = async (url: string, init?: RequestInit) => {
      asked.push(`${init?.method ?? 'GET'} ${url}`)
      if (url.endsWith('/info')) return new Response(JSON.stringify({ folder: 'Documents\\LienCAM', automation: true }), { status: 200 })
      return new Response('drive not ready', { status: 500 })
    }
    const booted = (await prepareDevDataFolder(fetcher, false, { read: () => null, write: () => {} }))!
    const lines: string[] = []
    installDataFolderSync(booted, { hasHydrated: () => true, onFinishHydration: () => () => {}, subscribe: () => () => {}, flush: async () => {}, log: m => lines.push(m) }, 0)
    await new Promise(done => setTimeout(done, 50))
    expect(asked.filter(a => a.startsWith('PUT'))).toEqual([])
    expect(lines.at(-1)).toBe('Nothing is written to Documents\\LienCAM until LienCAM restarts and can read it.')
    expect(lines[0]).toMatch(/could not be read/)
  })

  it('two browser stores on one folder, alternating edits: nothing is lost, an idle one writes nothing', async () => {
    const folder = memoryFolderTransport()
    const lines: string[] = []
    let clock = Date.parse('2026-11-14T21:00:00.000Z')
    const windowOf = (b: ReturnType<typeof browser>) => ({
      folder, marker: { read: () => b.getItem('marker'), write: (v: string) => b.setItem('marker', v) },
      cache: { durableStorage: null, legacyStorage: b }, log: (m: string) => lines.push(m), folderLabel: 'Documents\\LienCAM',
      now: () => new Date(clock),
    })
    const edit = (b: ReturnType<typeof browser>, id: string, notes: string) => {
      const saved = JSON.parse(b.store.get(DEFAULT_USER_SPACE_STORAGE_KEY)!)
      saved.state.machineLibrary = saved.state.machineLibrary.map((m: { id: string }) => m.id === id ? { ...m, notes } : m)
      b.store.set(DEFAULT_USER_SPACE_STORAGE_KEY, JSON.stringify(saved))
    }
    const inFolder = (id: string) => [...folder.files].filter(([p]) => p.startsWith('Machines/') && p.endsWith('.machine.json'))
      .map(([, b]) => JSON.parse(new TextDecoder().decode(b))).find((m: { id: string }) => m.id === id)?.notes
    const devTab = browser(shop())
    const generic = machinesIn(devTab.store)[0].id
    const a = windowOf(devTab)
    expect(await syncFolderFromCache(a)).toBe('switched')
    const desktop = browser()
    const b = windowOf(desktop)
    expect(await loadCacheFromFolder(b)).toBe('restored')

    const writes = () => [...folder.files.keys()].length + [...folder.times.values()].reduce((x, y) => Math.max(x, y), 0)
    const idle = writes()
    expect(await syncFolderFromCache(b)).toBe('unchanged')
    expect(writes()).toBe(idle)

    edit(devTab, profile.id, 'A1'); clock += 1000
    expect(await syncFolderFromCache(a)).toBe('written')
    edit(desktop, generic, 'B1'); clock += 1000
    expect(await syncFolderFromCache(b)).toBe('merged')
    edit(devTab, generic === profile.id ? profile.id : profile.id, 'A2'); clock += 1000
    expect(await syncFolderFromCache(a)).toBe('merged')
    expect([inFolder(profile.id), inFolder(generic)]).toEqual(['A2', 'B1'])
    // the idle window, still showing old data, writes nothing
    const before = writes()
    expect(await syncFolderFromCache(b)).toBe('unchanged')
    expect(writes()).toBe(before)
    // both change one machine: the newer change is kept, and named
    edit(devTab, generic, 'A3'); const aAt = (clock += 1000)
    edit(desktop, generic, 'B3'); const bAt = (clock += 1000)
    await syncFolderFromCache(b, bAt)
    await syncFolderFromCache(a, aAt)
    expect(inFolder(generic)).toBe('B3')
    expect(inFolder(profile.id)).toBe('A2')
    expect(lines.some(l => /changed here and in another LienCAM window; kept the newer one \(the other\)/.test(l))).toBe(true)
    // each window's next start shows everything both saved
    for (const w of [devTab, desktop]) {
      expect(await loadCacheFromFolder(windowOf(w))).toBe('restored')
      expect(machinesIn(w.store).map(m => [m.id, m.notes]).sort()).toEqual([[generic, 'B3'], [profile.id, 'A2']].sort())
    }
  })

  it('only the shop checkout on port 5173 uses Documents\\LienCAM; a worktree or other port gets its own folder', async () => {
    const { userDataRoot } = await import('../../../tools/dev/userDataFolderSource.mts')
    const home = '/home/shop'
    expect(userDataRoot({}, '/work/wt-1', home, 5173)).toEqual({ root: join('/work/wt-1', '.local', 'user-data'), label: join('/work/wt-1', '.local', 'user-data'), automation: false })
    expect(userDataRoot({}, '/work/wt-1', home, 5174).root).toBe(join('/work/wt-1', '.local', 'user-data'))
    expect(userDataRoot({ LIENCAM_DATA_DIR: '/tmp/x' }, '/work/wt-1', home, 5174).root).toBe(resolve('/tmp/x'))
  })

  it('an automated browser never touches a folder the run did not name', async () => {
    const asked: string[] = []
    const fetcher = async (url: string) => {
      asked.push(url)
      return new Response(JSON.stringify({ folder: 'Documents\\LienCAM', automation: false }), { status: 200 })
    }
    expect(await prepareDevDataFolder(fetcher, true)).toBeNull()
    expect(asked).toEqual(['/__liencam/user-data/info'])
  })

  it("The shop PC UI customization (alpha.3.3) goes into the folder on the first write and reads back byte for byte", async () => {
    const folder = memoryFolderTransport()
    const lines: string[] = []
    const state = JSON.parse(readFileSync(join(process.cwd(), 'src/tests/fixtures/g19/shop-pc-ui-customization.json'), 'utf8'))
    const prefs = JSON.stringify({ state, version: 1 })
    const b = browser([...shop(), ['liencam-ui-prefs', prefs], ['liencam.machine.programPreviewGrid', 'machine']])
    const deps = { folder, marker: { read: () => b.getItem('marker'), write: (v: string) => b.setItem('marker', v) }, cache: { durableStorage: null, legacyStorage: b }, log: (m: string) => lines.push(m), folderLabel: 'Documents\\LienCAM' }
    expect(await syncFolderFromCache(deps)).toBe('switched')
    expect(lines).toEqual(['Your data now lives in Documents\\LienCAM.'])
    const wiped = browser()
    expect(await loadCacheFromFolder({ ...deps, cache: { durableStorage: null, legacyStorage: wiped }, marker: { read: () => null, write: () => {} } })).toBe('restored')
    expect(wiped.store.get('liencam-ui-prefs')).toBe(prefs)
    expect(wiped.store.get('liencam.machine.programPreviewGrid')).toBe('machine')
  })

  it('a category that reads back with fewer items is held back; every other category is written', async () => {
    const folder = memoryFolderTransport()
    const lines: string[] = []
    const entries = shop()
    // two machine entries with one id: the folder would read back one of them
    const stored = JSON.parse(entries[0][1])
    stored.state.machineLibrary = [...stored.state.machineLibrary, { ...profile, notes: 'second copy' }]
    entries[0] = [entries[0][0], JSON.stringify(stored)]
    const b = browser(entries)
    const deps = { folder, marker: { read: () => b.getItem('marker'), write: (v: string) => b.setItem('marker', v) }, cache: { durableStorage: null, legacyStorage: b }, log: (m: string) => lines.push(m), folderLabel: 'Documents\\LienCAM' }
    expect(await syncFolderFromCache(deps)).toBe('switched')
    expect(lines).toEqual([
      'Machines, selection, and operator offsets did not all read back from Documents\\LienCAM; the folder keeps its own copy and browser storage keeps all of it.',
      'Your data now lives in Documents\\LienCAM.',
    ])
    const paths = [...folder.files.keys()]
    expect(paths.some(p => p.startsWith('Machines/'))).toBe(false)
    expect(paths.some(p => p.startsWith('Tool libraries/'))).toBe(true)
    expect(paths.some(p => p.startsWith('Post profiles/'))).toBe(true)
    // browser storage keeps every entry
    expect(machinesIn(b.store)).toHaveLength(3)
    // a later edit of the held category keeps the folder's copy (none); other edits are written
    const changed = JSON.parse(b.store.get(DEFAULT_USER_SPACE_STORAGE_KEY)!)
    changed.state.machineLibrary[0] = { ...changed.state.machineLibrary[0], notes: 'edited' }
    b.store.set(DEFAULT_USER_SPACE_STORAGE_KEY, JSON.stringify(changed))
    b.store.set('liencam.userPosts', JSON.stringify([{ id: 'p1', name: 'My post' }, { id: 'p2', name: 'Second post' }]))
    await syncFolderFromCache(deps)
    expect([...folder.files.keys()].some(p => p.startsWith('Machines/'))).toBe(false)
    expect([...folder.files.values()].some(bytes => new TextDecoder().decode(bytes).includes('Second post'))).toBe(true)
    expect(machinesIn(b.store)).toHaveLength(3)
  })
})
