// G19 step 4 (ADR-0061): the hosted browser keeps the shop in a folder the operator picked
// (File System Access). The folder is used at start only while the browser still grants it;
// otherwise Settings offers Reconnect. Picking takes an empty folder or one holding LienCAM
// data, never a folder of other files. A shop written through the handle reads back whole.
import { describe, it, expect } from 'vitest'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size }, clear: () => mem.clear(), key: (i: number) => [...mem.keys()][i] ?? null,
    getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, String(v)) }, removeItem: (k: string) => { mem.delete(k) },
  } satisfies Storage,
})

const { useCamStore, persistPartialize, PERSIST_STORE_VERSION } = await import('../../store')
const { writeShopDataBundleText, readShopDataBundleContent } = await import('../../store/userSpaceStorage')
const { createUserDataFolderWriter, joinUserDataFolder } = await import('../../store/userDataFolder')
const { browserDataFolder, browserFolderOffer, directoryFolderTransport } = await import('../../store/browserDataFolder')

type Node = Map<string, Node | Uint8Array>
const missing = () => new DOMException('missing', 'NotFoundError')

/** A directory handle over a plain map, as the browser hands one out. */
function directory(name: string, node: Node = new Map(), permission: { state: 'granted' | 'prompt' } = { state: 'granted' }): FileSystemDirectoryHandle {
  const handle = {
    kind: 'directory', name,
    async getDirectoryHandle(child: string, o?: { create?: boolean }) {
      let next = node.get(child)
      if (next === undefined && o?.create) node.set(child, next = new Map())
      if (!(next instanceof Map)) throw missing()
      return directory(child, next, permission)
    },
    async getFileHandle(child: string, o?: { create?: boolean }) {
      if (!node.has(child)) { if (!o?.create) throw missing(); node.set(child, new Uint8Array()) }
      return {
        kind: 'file', name: child,
        getFile: async () => { const bytes = node.get(child) as Uint8Array; return { arrayBuffer: async () => bytes.slice().buffer, lastModified: 1 } },
        createWritable: async () => { let held = new Uint8Array(); return { write: async (b: Uint8Array) => { held = new Uint8Array(b) }, close: async () => { node.set(child, held) } } },
      }
    },
    async *entries() {
      for (const [child, value] of node) yield [child, value instanceof Map ? directory(child, value, permission) : { kind: 'file', name: child }]
    },
    queryPermission: async () => permission.state,
    requestPermission: async () => { permission.state = 'granted'; return permission.state },
  }
  return handle as unknown as FileSystemDirectoryHandle
}

describe('G19 the hosted browser keeps the shop in a folder it was given', () => {
  it('picks, remembers, asks again after a restart, and reads the shop back whole', async () => {
    const remembered: { handle: FileSystemDirectoryHandle | null } = { handle: null }
    const handles = { load: async () => remembered.handle, save: async (h: FileSystemDirectoryHandle) => { remembered.handle = h } }
    let reloads = 0
    const reload = () => { reloads += 1 }
    const pick = { next: directory('x') }
    Object.defineProperty(globalThis, 'showDirectoryPicker', { configurable: true, value: async () => pick.next })

    // nothing chosen yet: browser storage, and Settings offers Choose
    expect(await browserDataFolder(handles, reload)).toBeNull()
    pick.next = directory('Photos', new Map([['cat.jpg', new Uint8Array([1])]]))
    await expect(browserFolderOffer()!.choose()).rejects.toThrow(/other files/)
    expect(remembered.handle).toBeNull()
    const shopNode: Node = new Map()
    const permission = { state: 'granted' as 'granted' | 'prompt' }
    pick.next = directory('LienCAM', shopNode, permission)
    expect(await browserFolderOffer()!.choose()).toBe('empty')
    expect(reloads).toBe(1)

    // the next start uses it; a shop written through the handle reads back whole
    const found = (await browserDataFolder(handles, reload))!
    expect(found.label).toBe('LienCAM')
    useCamStore.setState(s => ({ machineLibrary: [s.machineLibrary[0], { ...s.machineLibrary[0], id: 'web-mill', name: 'Web mill' }] }))
    const bundle = await writeShopDataBundleText({
      createdAt: '2026-11-14T22:00:00.000Z', storageKey: 'cnc-cam-project',
      primaryPayload: JSON.stringify({ state: persistPartialize(useCamStore.getState()), version: PERSIST_STORE_VERSION }),
      localRecords: {}, recoveryFiles: [],
    })
    expect(await createUserDataFolderWriter(found.folder, () => true).write(bundle)).toBe('written')
    expect((shopNode.get('Machines') as Node).has('Web mill.machine.json')).toBe(true)
    const joined = (await joinUserDataFolder(directoryFolderTransport(remembered.handle!), PERSIST_STORE_VERSION))!
    expect(JSON.parse((await readShopDataBundleContent(joined.bundle)).primaryPayload!).state.machineLibrary.map((m: { id: string }) => m.id))
      .toEqual([useCamStore.getState().machineLibrary[0].id, 'web-mill'])
    await expect(found.folder.write('../out.json', new Uint8Array())).rejects.toThrow(/Refused/)

    // a restart where the browser wants the OK again: browser storage, and Settings offers Reconnect
    permission.state = 'prompt'
    expect(await browserDataFolder(handles, reload)).toBeNull()
    expect(browserFolderOffer()!.waiting).toBe('LienCAM')
    expect(await browserFolderOffer()!.reconnect!()).toBe(true)
    expect(reloads).toBe(2)
    // a folder that already holds LienCAM data is used as it is
    pick.next = directory('Copy', shopNode)
    expect(await browserFolderOffer()!.choose()).toBe('existing')

    // a browser without the picker keeps its data in its own storage
    Object.defineProperty(globalThis, 'showDirectoryPicker', { configurable: true, value: undefined })
    expect(await browserDataFolder(handles, reload)).toBeNull()
    expect(browserFolderOffer()).toBeNull()
  })
})
