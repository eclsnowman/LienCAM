// G19 step 4 (ADR-0061): the hosted browser's data folder, through the File System Access
// API (Chrome, Edge). The operator picks the folder once in Settings > User data; the
// browser keeps the folder handle in IndexedDB. At each start the folder is used only when
// the browser still grants it without asking (a page cannot ask before a click); otherwise
// the app starts from browser storage and Settings offers Reconnect, which asks and reloads.
// A browser without the API keeps its data in its own storage, and Settings says so.
// No store import here: this runs before the store module is loaded.
import type { FolderTransport } from './userDataFolder'
import { USER_DATA_FOLDER_MANIFEST } from './userDataFolder'

type Permission = 'granted' | 'denied' | 'prompt'
interface PermissionHandle {
  queryPermission?(o: { mode: 'readwrite' }): Promise<Permission>
  requestPermission?(o: { mode: 'readwrite' }): Promise<Permission>
}
type DirectoryHandle = FileSystemDirectoryHandle & PermissionHandle & {
  entries(): AsyncIterableIterator<[string, FileSystemHandle]>
}
type Picker = (o?: { id?: string; mode?: 'readwrite' }) => Promise<FileSystemDirectoryHandle>

function picker(): Picker | null {
  const show = (globalThis as typeof globalThis & { showDirectoryPicker?: Picker }).showDirectoryPicker
  return typeof show === 'function' ? show : null
}

const notFound = (error: unknown) => error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'TypeMismatchError')

/** The folder through the browser's directory handle. Paths are relative, `/`-separated. */
export function directoryFolderTransport(root: FileSystemDirectoryHandle): FolderTransport {
  const parts = (path: string) => {
    const split = path.split('/')
    if (path === '' || split.some((p) => p === '' || p === '.' || p === '..')) throw new Error(`Refused user-data path "${path}".`)
    return split
  }
  const dirOf = async (names: string[], create: boolean) => {
    let dir = root
    for (const name of names) dir = await dir.getDirectoryHandle(name, { create })
    return dir
  }
  const fileOf = async (path: string) => {
    const names = parts(path)
    try {
      return await (await dirOf(names.slice(0, -1), false)).getFileHandle(names[names.length - 1])
    } catch (error) {
      if (notFound(error)) return null
      throw error
    }
  }
  return {
    async read(path) {
      const handle = await fileOf(path)
      return handle === null ? null : new Uint8Array(await (await handle.getFile()).arrayBuffer())
    },
    async write(path, bytes) {
      const names = parts(path)
      const dir = await dirOf(names.slice(0, -1), true)
      const handle = await dir.getFileHandle(names[names.length - 1], { create: true })
      // the browser writes to a swap file and puts it in place on close: whole or not at all
      const writable = await handle.createWritable()
      await writable.write(bytes as Uint8Array<ArrayBuffer>)
      await writable.close()
    },
    async list() {
      const out: string[] = []
      const walk = async (dir: FileSystemDirectoryHandle, prefix: string) => {
        for await (const [name, handle] of (dir as DirectoryHandle).entries()) {
          if (handle.kind === 'directory') await walk(handle as FileSystemDirectoryHandle, `${prefix}${name}/`)
          else if (!name.endsWith('.tmp') && !name.endsWith('.crswap')) out.push(`${prefix}${name}`)
        }
      }
      await walk(root, '')
      return out.sort()
    },
    async modifiedAt(path) {
      const handle = await fileOf(path)
      return handle === null ? null : (await handle.getFile()).lastModified
    },
  }
}

// The handle lives in IndexedDB (a handle cannot be put in localStorage).
const DB = 'liencam-data-folder'
const STORE = 'handles'
const KEY = 'folder'

function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((done, fail) => {
    const open = indexedDB.open(DB, 1)
    open.onupgradeneeded = () => { open.result.createObjectStore(STORE) }
    open.onerror = () => fail(open.error)
    open.onsuccess = () => {
      const db = open.result
      const request = run(db.transaction(STORE, mode).objectStore(STORE))
      request.onsuccess = () => { done(request.result); db.close() }
      request.onerror = () => { fail(request.error); db.close() }
    }
  })
}

export interface HandleStore {
  load(): Promise<FileSystemDirectoryHandle | null>
  save(handle: FileSystemDirectoryHandle): Promise<void>
}

export const indexedDbHandleStore: HandleStore = {
  load: async () => (await withStore<FileSystemDirectoryHandle | undefined>('readonly', (s) => s.get(KEY))) ?? null,
  save: async (handle) => { await withStore('readwrite', (s) => s.put(handle, KEY)) },
}

/** What the hosted browser can do about a data folder, for Settings > User data. */
export interface BrowserFolderOffer {
  /** the folder the browser remembers but no longer has leave to use (asks on Reconnect) */
  waiting?: string
  /** picks a folder: an empty one gets this browser's data, one holding LienCAM data is
   *  used as it is; then the page reloads to use it. 'cancelled' when the picker is closed. */
  choose(): Promise<'cancelled' | 'empty' | 'existing'>
  /** asks the browser again for the remembered folder; reloads when it is granted */
  reconnect?(): Promise<boolean>
}

let offer: BrowserFolderOffer | null = null

/** Null when this browser cannot keep its data in a folder (no File System Access). */
export function browserFolderOffer(): BrowserFolderOffer | null {
  return offer
}

/**
 * Before the stores load (hosted browser): the remembered folder, when the browser still
 * grants it, else null. Sets up what Settings can offer either way.
 */
export async function browserDataFolder(
  handles: HandleStore = indexedDbHandleStore,
  reload: () => void = () => globalThis.location.reload(),
): Promise<{ folder: FolderTransport; label: string } | null> {
  const show = picker()
  offer = null
  if (show === null) return null
  let remembered: (FileSystemDirectoryHandle & PermissionHandle) | null = null
  try { remembered = await handles.load() } catch { /* no IndexedDB: nothing remembered */ }
  const choose: BrowserFolderOffer['choose'] = async () => {
    let chosen: FileSystemDirectoryHandle
    try { chosen = await show({ id: 'liencam-data', mode: 'readwrite' }) } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled'
      throw error
    }
    const present = await directoryFolderTransport(chosen).list()
    const kind = present.includes(USER_DATA_FOLDER_MANIFEST) ? 'existing' : present.length === 0 ? 'empty' : null
    if (kind === null) throw new Error('That folder holds other files. Choose an empty folder, or one that holds LienCAM data.')
    await handles.save(chosen)
    reload()
    return kind
  }
  if (remembered === null) {
    offer = { choose }
    return null
  }
  const handle = remembered
  const state = await handle.queryPermission?.({ mode: 'readwrite' }).catch(() => 'prompt' as const) ?? 'granted'
  if (state === 'granted') {
    offer = { choose }
    return { folder: directoryFolderTransport(handle), label: handle.name }
  }
  offer = {
    waiting: handle.name,
    choose,
    reconnect: async () => {
      const asked = await handle.requestPermission?.({ mode: 'readwrite' }) ?? 'granted'
      if (asked !== 'granted') return false
      reload()
      return true
    },
  }
  return null
}
