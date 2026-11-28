// G19 step 1 (docs/planning/G19-USER-DATA-FOLDER.md): the user-data folder format. One
// folder, one subfolder per User data category; a shop-data bundle splits into it and
// joins back; every file that parses is the truth; the disk transport stays inside its root; nothing is written
// before the stored state has loaded.
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size }, clear: () => mem.clear(), key: (i: number) => [...mem.keys()][i] ?? null,
    getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, String(v)) }, removeItem: (k: string) => { mem.delete(k) },
  } satisfies Storage,
})

const { useCamStore, persistPartialize, PERSIST_STORE_VERSION } = await import('../../store')
const { readShopDataBundleContent, writeShopDataBundleText } = await import('../../store/userSpaceStorage')
const { splitShopDataBundle, joinUserDataFolder, createUserDataFolderWriter, memoryFolderTransport, USER_DATA_FOLDER_MANIFEST } =
  await import('../../store/userDataFolder')
type Folder = import('../../store/userDataFolder').FolderTransport
const { createNodeFolderTransport } = createRequire(import.meta.url)('../../../electron/userDataFs.cjs') as {
  createNodeFolderTransport: (root: string) => import('../../store/userDataFolder').FolderTransport
}

const profile = JSON.parse(readFileSync(join(process.cwd(), 'docs/machine/profiles/LienCNCV2.machine.json'), 'utf8'))
const text = (b: Uint8Array | null | undefined) => new TextDecoder().decode(b ?? new Uint8Array())

/** A real persisted payload: the store's own partialize over a shop with two machines. */
async function shopBundle(machineName = 'LienCNC V2'): Promise<string> {
  const s = useCamStore.getState()
  useCamStore.setState({ machineLibrary: [s.machineLibrary[0], { ...profile, name: machineName }] })
  const payload = JSON.stringify({ state: persistPartialize(useCamStore.getState()), version: PERSIST_STORE_VERSION })
  return writeShopDataBundleText({
    createdAt: '2026-11-14T18:00:00.000Z',
    storageKey: 'cnc-cam-project',
    primaryPayload: payload,
    localRecords: { 'liencam.userPosts': JSON.stringify([{ id: 'p1', name: 'My post' }]) },
    recoveryFiles: [{ path: 'autosave-1.json', bytes: new TextEncoder().encode('{"a":1}') }],
  })
}

const MACHINE = 'Machines/LienCNC V2.machine.json'

/** A shop whose LienCNC V2 carries `notes`. */
async function shopWithNotes(notes: string): Promise<string> {
  await shopBundle()
  useCamStore.setState(s => ({ machineLibrary: s.machineLibrary.map((m, i) => i === 1 ? { ...m, notes } : m) }))
  const payload = JSON.stringify({ state: persistPartialize(useCamStore.getState()), version: PERSIST_STORE_VERSION })
  return writeShopDataBundleText({ ...(await readShopDataBundleContent(await shopBundle())), primaryPayload: payload })
}

/** What the folder loads as: its problems, machine ids in order, LienCNC V2's notes. */
async function loaded(folder: Pick<Folder, 'read' | 'list' | 'modifiedAt'>) {
  const joined = (await joinUserDataFolder(folder, PERSIST_STORE_VERSION))!
  const state = JSON.parse((await readShopDataBundleContent(joined.bundle)).primaryPayload!).state
  const machines = state.machineLibrary as Array<{ id: string; notes?: string }>
  return { problems: joined.problems, ids: machines.map(m => m.id), notes: machines.find(m => m.id === profile.id)?.notes, tools: state.toolLibraries.length }
}

/** A folder whose writes stop (throw) at write number `stopAt`, counting from 0. */
function stopping(folder: Folder & { files: Map<string, Uint8Array> }, stopAt: number): Folder {
  let n = 0
  return { ...folder, write: async (p, b) => { if (n++ === stopAt) throw new Error('power cut'); await folder.write(p, b) } }
}

describe('G19 user-data folder format', () => {
  it('splits into one subfolder per category and joins back to the same data', async () => {
    const bundle = await shopBundle()
    const { files } = await splitShopDataBundle(bundle)
    const paths = [...files.keys()]
    expect(paths).toContain(MACHINE)
    expect(JSON.parse(text(files.get(MACHINE))).id).toBe(profile.id)
    expect(paths.some(p => p.startsWith('Tool libraries/') && p.endsWith('.tools.json'))).toBe(true)
    expect(paths).toContain('Preferences/preferences.json')
    expect(paths).toContain('Post profiles/liencam.userPosts.json')
    expect(paths).toContain('Recovery/open-project.json')
    expect(paths).toContain('Recovery/autosave-1.json')
    for (const p of paths) expect(p.includes('/')).toBe(true)

    const folder = memoryFolderTransport()
    await createUserDataFolderWriter(folder, () => true).write(bundle)
    expect(folder.files.has(USER_DATA_FOLDER_MANIFEST)).toBe(true)
    const joined = (await joinUserDataFolder(folder, PERSIST_STORE_VERSION))!
    expect(joined.problems).toEqual([])
    const before = await readShopDataBundleContent(bundle)
    const after = await readShopDataBundleContent(joined.bundle)
    expect(JSON.parse(after.primaryPayload!)).toEqual(JSON.parse(before.primaryPayload!))
    expect(after.localRecords).toEqual(before.localRecords)
    expect(after.recoveryFiles.map(f => [f.path, text(f.bytes)])).toEqual([['autosave-1.json', '{"a":1}']])
    expect(await joinUserDataFolder(memoryFolderTransport(), PERSIST_STORE_VERSION)).toBeNull()
  })

  it('the inventory never decides: copying only the subfolders, or losing liencam-data.json, loses nothing', async () => {
    const folder = memoryFolderTransport()
    await createUserDataFolderWriter(folder, () => true).write(await shopWithNotes('A'))
    // without the inventory, machines load in file-name order: the same machines
    const sorted = async (f: Pick<Folder, 'read' | 'list' | 'modifiedAt'>) => { const l = await loaded(f); return { ...l, ids: [...l.ids].sort() } }
    const whole = await sorted(folder)
    const copied = memoryFolderTransport(new Map([...folder.files].filter(([p]) => p !== USER_DATA_FOLDER_MANIFEST)), new Map(folder.times))
    expect(await sorted(copied)).toEqual(whole)
    folder.files.set(USER_DATA_FOLDER_MANIFEST, new TextEncoder().encode('{ damaged'))
    expect(await sorted(folder)).toEqual(whole)
    // H2 A: with no inventory the next write still keeps every replaced file's old bytes
    await createUserDataFolderWriter(copied, () => true).write(await shopWithNotes('Z'))
    expect(JSON.parse(text(copied.files.get(MACHINE + '.prev'))).notes).toBe('A')
    expect(await sorted(copied)).toEqual({ ...whole, notes: 'Z' })
    // a renamed machine stays in its own file; no second copy is made
    const machineFiles = () => [...copied.files.keys()].filter(p => p.startsWith('Machines/') && p.endsWith('.machine.json')).sort()
    const beforeRename = machineFiles()
    await createUserDataFolderWriter(copied, () => true, () => new Date(Date.now() + 60_000)).write(await shopBundle('Zeta router'))
    expect(machineFiles()).toEqual(beforeRename)
    const v2 = async () => {
      const joined = (await joinUserDataFolder(copied, PERSIST_STORE_VERSION))!
      const machine = JSON.parse((await readShopDataBundleContent(joined.bundle)).primaryPayload!).state.machineLibrary.find((m: { id: string }) => m.id === profile.id)
      return { name: machine.name, notes: machine.notes, duplicates: joined.duplicates }
    }
    expect(await v2()).toEqual({ name: 'Zeta router', notes: profile.notes, duplicates: [] })
    // a machine in a file of the operator's own naming is saved back into that file: the
    // folder never gains a second copy of it (dev box proof, 11-14)
    const own = memoryFolderTransport(new Map([[`Machines/LienCNCV2.machine.json`, folder.files.get(MACHINE)!]]))
    await createUserDataFolderWriter(own, () => true).write(await shopWithNotes('kept in place'))
    expect(own.files.has(MACHINE)).toBe(false)
    expect(JSON.parse(text(own.files.get('Machines/LienCNCV2.machine.json'))).notes).toBe('kept in place')
    // the same data in another key order, under an older stamp, is not written again (dev box proof, 11-14)
    const held = JSON.parse(text(own.files.get('Machines/LienCNCV2.machine.json')))
    const reordered = new TextEncoder().encode(JSON.stringify(Object.fromEntries(Object.entries({ ...held, writtenAt: '2026-01-01T00:00:00.000Z' }).reverse())))
    own.files.set('Machines/LienCNCV2.machine.json', reordered)
    await createUserDataFolderWriter(own, () => true).write(await shopWithNotes('kept in place'))
    expect(own.files.get('Machines/LienCNCV2.machine.json')).toBe(reordered)
  })

  it('a write stopped at any step, even twice in a row, loses no machine and the next write heals it', async () => {
    const start = memoryFolderTransport()
    await createUserDataFolderWriter(start, () => true).write(await shopWithNotes('A'))
    const B = await shopWithNotes('B')
    const C = await shopWithNotes('C')
    const D = await shopWithNotes('D')
    const ids = (await loaded(start)).ids
    let total = 0
    await createUserDataFolderWriter({ ...memoryFolderTransport(new Map(start.files), new Map(start.times)), write: async () => { total++ } }, () => true).write(B)
    expect(total).toBeGreaterThan(2)
    for (let first = 0; first <= total; first++) {
      for (const second of [0, 1, 2]) {
        const folder = memoryFolderTransport(new Map(start.files), new Map(start.times))
        await createUserDataFolderWriter(stopping(folder, first), () => true).write(B).catch(() => undefined)
        const afterOne = await loaded(folder)
        expect(afterOne.problems).toEqual([])
        expect(afterOne.ids).toEqual(ids)
        expect(['A', 'B']).toContain(afterOne.notes)
        await createUserDataFolderWriter(stopping(folder, second), () => true).write(C).catch(() => undefined)
        expect((await loaded(folder)).ids).toEqual(ids)
        await createUserDataFolderWriter(folder, () => true).write(D)
        expect(await loaded(folder)).toEqual({ problems: [], ids, notes: 'D', tools: 1 })
      }
    }
  })

  it('every file that parses is the truth; one that does not is replaced by its .prev and named', async () => {
    const folder = memoryFolderTransport()
    const writer = createUserDataFolderWriter(folder, () => true)
    await writer.write(await shopWithNotes('A'))
    await writer.write(await shopWithNotes('B'))
    const ids = (await loaded(folder)).ids
    folder.files.set(MACHINE, new TextEncoder().encode(JSON.stringify({ ...JSON.parse(text(folder.files.get(MACHINE))), notes: 'shop edit' })))
    expect(await loaded(folder)).toEqual({ problems: [], ids, notes: 'shop edit', tools: 1 })
    folder.files.set(MACHINE, new TextEncoder().encode('{ half a fi'))
    expect(await loaded(folder)).toEqual({ problems: [MACHINE], ids, notes: 'A', tools: 1 })
  })

  it('the disk transport keeps every write inside its root, atomically', async () => {
    const root = mkdtempSync(join(tmpdir(), 'liencam-data-'))
    const disk = createNodeFolderTransport(root)
    await createUserDataFolderWriter(disk, () => true).write(await shopBundle())
    expect(readdirSync(join(root, 'Machines')).sort()).toEqual(['LienCNC V2.machine.json', 'Sample hobby router (GRBL).machine.json', 'selection.json'])
    expect((await disk.list()).every(p => !p.endsWith('.tmp'))).toBe(true)
    expect((await loaded(disk)).ids).toEqual([useCamStore.getState().machineLibrary[0].id, profile.id])
    for (const bad of ['../escape.json', '/etc/passwd', 'C:/x.json', 'Machines/../../x.json', '']) {
      await expect(disk.write(bad, new Uint8Array())).rejects.toThrow(/Refused/)
    }
    expect(await disk.read('Machines/none.machine.json')).toBeNull()
  })

  it('writes nothing before the stored state has loaded, then only the files that changed', async () => {
    const folder = memoryFolderTransport()
    let ready = false
    const writer = createUserDataFolderWriter(folder, () => ready)
    expect(await writer.write(await shopBundle())).toBe('not-ready')
    expect(folder.files.size).toBe(0)
    ready = true
    expect(await writer.write(await shopBundle())).toBe('written')
    expect(await writer.write(await shopBundle())).toBe('unchanged')
    const writes: string[] = []
    const watched = { ...folder, write: async (p: string, b: Uint8Array) => { writes.push(p); await folder.write(p, b) } }
    await createUserDataFolderWriter(watched, () => true).write(await shopWithNotes('edited'))
    expect(writes).toEqual([MACHINE + '.prev', MACHINE, USER_DATA_FOLDER_MANIFEST])
  })
})
