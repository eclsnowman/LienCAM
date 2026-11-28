// G19 step 3 (ADR-0061): the desktop app reaches the data folder only through the main
// process. Only the LienCAM window may use it, every path stays inside the folder, a test
// process never sees the operator's folder, and a shop written through it reads back whole.
import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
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
const { writeShopDataBundleText, readShopDataBundleContent } = await import('../../store/userSpaceStorage')
const { createUserDataFolderWriter, joinUserDataFolder } = await import('../../store/userDataFolder')
const { ipcFolderTransport } = await import('../../store/dataFolderBoot')
type Host = import('../../store/dataFolderBoot').DesktopUserDataHost
const { registerUserDataIpc, userDataFolderRoot } = createRequire(import.meta.url)('../../../electron/userDataIpc.cjs') as {
  registerUserDataIpc(o: { ipcMain: unknown; isTrustedSender: (s: unknown) => boolean; where: unknown; desk?: unknown }): void
  userDataFolderRoot(o: { env: Record<string, string>; userDataDir: string; documentsDir: string; automated: boolean }): { root: string | null; label: string; enabled: boolean }
}

/** The main process's handlers, called as the window (or another sender) would. */
function mainProcess(where: unknown, desk?: unknown) {
  const handlers = new Map<string, (event: { sender: unknown }, ...args: unknown[]) => unknown>()
  const window = {}
  registerUserDataIpc({ ipcMain: { handle: (name: string, fn: never) => handlers.set(name, fn) }, isTrustedSender: s => s === window, where, desk })
  const as = (sender: unknown) => (name: string, ...args: unknown[]) => Promise.resolve(handlers.get(`liencam:user-data:${name}`)!({ sender }, ...args))
  const call = as(window)
  const host: Host = {
    info: () => call('info') as never, read: p => call('read', p) as never, write: (p, b) => call('write', p, b) as never,
    list: () => call('list') as never, modifiedAt: p => call('modified', p) as never,
    change: () => call('change') as never,
  }
  return { host, stranger: as({}) }
}

describe('G19 the desktop app reaches the data folder only through the main process', () => {
  it('only the window, only inside the folder, never in a test process; a shop reads back whole', async () => {
    const documents = mkdtempSync(join(tmpdir(), 'liencam-docs-'))
    const where = userDataFolderRoot({ env: {}, userDataDir: join(documents, 'no-pointer'), documentsDir: documents, automated: false })
    expect(where).toEqual({ root: join(documents, 'LienCAM'), label: 'Documents\\LienCAM', enabled: true })
    expect(userDataFolderRoot({ env: {}, userDataDir: documents, documentsDir: documents, automated: true }).enabled).toBe(false)
    expect(userDataFolderRoot({ env: { LIENCAM_DATA_DIR: documents }, userDataDir: documents, documentsDir: documents, automated: true }).root).toBe(documents)

    const { host, stranger } = mainProcess(where)
    expect(await host.info()).toEqual({ folder: 'Documents\\LienCAM', movable: false })
    await expect(stranger('list')).rejects.toThrow(/Refused/)
    for (const bad of ['../escape.json', 'C:/x.json', '/etc/passwd']) await expect(host.write(bad, new Uint8Array())).rejects.toThrow(/Refused/)
    await expect(host.write('Machines/x.json', 'text' as never)).rejects.toThrow(/Refused/)

    useCamStore.setState(s => ({ machineLibrary: [s.machineLibrary[0], { ...s.machineLibrary[0], id: 'desk-mill', name: 'Desk mill' }] }))
    const bundle = await writeShopDataBundleText({
      createdAt: '2026-11-14T20:00:00.000Z', storageKey: 'cnc-cam-project',
      primaryPayload: JSON.stringify({ state: persistPartialize(useCamStore.getState()), version: PERSIST_STORE_VERSION }),
      localRecords: {}, recoveryFiles: [],
    })
    const folder = ipcFolderTransport(host)
    expect(await createUserDataFolderWriter(folder, () => true).write(bundle)).toBe('written')
    expect(readdirSync(join(documents, 'LienCAM', 'Machines'))).toContain('Desk mill.machine.json')
    const joined = (await joinUserDataFolder(folder, PERSIST_STORE_VERSION))!
    expect(JSON.parse((await readShopDataBundleContent(joined.bundle)).primaryPayload!).state.machineLibrary.map((m: { id: string }) => m.id))
      .toEqual([useCamStore.getState().machineLibrary[0].id, 'desk-mill'])

    const off = mainProcess(userDataFolderRoot({ env: {}, userDataDir: documents, documentsDir: documents, automated: true }))
    expect(await off.host.info()).toBeNull()
    await expect(off.host.list()).rejects.toThrow(/Refused/)
  })

  it('Change copies the folder, checks it, and restarts into it; the old folder is left as it was', async () => {
    const documents = mkdtempSync(join(tmpdir(), 'liencam-docs-'))
    const appData = join(documents, 'appdata')
    const old = join(documents, 'LienCAM')
    mkdirSync(join(old, 'Machines'), { recursive: true })
    writeFileSync(join(old, 'Machines', 'Desk mill.machine.json'), '{"id":"desk-mill"}')
    writeFileSync(join(old, 'liencam-data.json'), '{"files":[]}')
    let chosen: string | null = null
    let relaunched = 0
    const desk = { chooseFolder: async () => chosen, openFolder: async () => {}, userDataDir: () => appData, relaunch: () => { relaunched += 1 } }
    const where = () => userDataFolderRoot({ env: {}, userDataDir: appData, documentsDir: documents, automated: false })
    const { host } = mainProcess(where, desk)
    expect(await host.info()).toEqual({ folder: 'Documents\\LienCAM', movable: true })
    expect(await host.change!()).toBeNull()
    for (const [pick, why] of [[join(old, 'Sub'), /inside/], [documents, /inside/]] as const) {
      chosen = pick
      await expect(host.change!()).rejects.toThrow(why)
    }
    const busy = join(documents, 'Photos')
    mkdirSync(busy); writeFileSync(join(busy, 'cat.jpg'), 'x')
    chosen = busy
    await expect(host.change!()).rejects.toThrow(/other files/)
    expect(existsSync(join(appData, 'data-folder.json'))).toBe(false)

    chosen = join(documents, 'USB', 'LienCAM')
    expect(await host.change!()).toEqual({ folder: chosen, outcome: 'copied', files: 2 })
    expect(readFileSync(join(chosen, 'Machines', 'Desk mill.machine.json'), 'utf8')).toBe('{"id":"desk-mill"}')
    expect(readFileSync(join(old, 'Machines', 'Desk mill.machine.json'), 'utf8')).toBe('{"id":"desk-mill"}')
    expect(JSON.parse(readFileSync(join(appData, 'data-folder.json'), 'utf8'))).toEqual({ folder: chosen })
    expect(where().root).toBe(chosen)
    await new Promise(done => setTimeout(done, 1700))
    expect(relaunched).toBe(1)

    // a folder already holding LienCAM data (copied from another PC) is used as it is
    const fresh = mainProcess(where, desk)
    chosen = old
    expect(await fresh.host.change!()).toEqual({ folder: old, outcome: 'existing', files: 2 })
    // a run that names its folder cannot move it
    const pinned = mainProcess(userDataFolderRoot({ env: { LIENCAM_DATA_DIR: old }, userDataDir: appData, documentsDir: documents, automated: true }), desk)
    expect(await pinned.host.info()).toEqual({ folder: old, movable: false })
    await expect(pinned.host.change!()).rejects.toThrow(/LIENCAM_DATA_DIR/)
  })
})
