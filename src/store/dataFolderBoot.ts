// G19 step 2 (ADR-0061): the dev tab's data folder. The dev server serves the folder
// (tools/dev/userDataFolderSource.mts); this side reads it before the stores load and
// writes it after they have. Desktop and hosted-browser hosts follow in steps 3 and 4.
// No store import here: prepareDevDataFolder runs before the store module is loaded.
import { operatorText } from '../i18n/locales/en/console-and-operator-messages'
import { readRegisteredLocalData, writeRegisteredLocalData } from './persistedKeys'
import { browserDataFolder } from './browserDataFolder'
import type { FolderTransport } from './userDataFolder'
import { loadCacheFromFolder, syncFolderFromCache, type DataFolderDeps } from './userDataFolderSync'

export const USER_DATA_ROUTE = '/__liencam/user-data'

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>

/** The folder through the dev server's route. */
export function httpFolderTransport(fetcher: Fetcher = (i, o) => fetch(i, o), base = USER_DATA_ROUTE): FolderTransport {
  const fileUrl = (path: string) => `${base}/file?path=${encodeURIComponent(path)}`
  const fail = async (response: Response, path: string) => new Error(`${path}: ${response.status} ${await response.text()}`.trim())
  return {
    async read(path) {
      const response = await fetcher(fileUrl(path))
      if (response.status === 404) return null
      if (!response.ok) throw await fail(response, path)
      return new Uint8Array(await response.arrayBuffer())
    },
    async write(path, bytes) {
      const response = await fetcher(fileUrl(path), { method: 'PUT', body: bytes as Uint8Array<ArrayBuffer> })
      if (!response.ok) throw await fail(response, path)
    },
    async list() {
      const response = await fetcher(`${base}/list`)
      if (!response.ok) throw await fail(response, 'list')
      return (await response.json()) as string[]
    },
    async modifiedAt(path) {
      const response = await fetcher(`${base}/modified?path=${encodeURIComponent(path)}`)
      if (response.status === 404) return null
      if (!response.ok) throw await fail(response, path)
      return (await response.json()) as number
    },
  }
}

/** The desktop app's folder handlers (electron/preload.cjs, electron/userDataIpc.cjs). */
export interface DesktopUserDataHost {
  info(): Promise<{ folder: string; movable?: boolean } | null>
  read(path: string): Promise<Uint8Array | null>
  write(path: string, bytes: Uint8Array): Promise<void>
  list(): Promise<string[]>
  modifiedAt(path: string): Promise<number | null>
  /** shows the folder in Explorer */
  open?(): Promise<void>
  /** Settings > Change: null when cancelled; LienCAM restarts into the folder it returns */
  change?(): Promise<DataFolderMove | null>
}

export interface DataFolderMove {
  folder: string
  /** copied: the data was copied there; existing: that folder already held LienCAM data; same: no change */
  outcome: 'copied' | 'existing' | 'same'
  files: number
}

export function desktopUserDataHost(): DesktopUserDataHost | null {
  return (globalThis as typeof globalThis & { liencamHost?: { userData?: DesktopUserDataHost } }).liencamHost?.userData ?? null
}

/** The folder through the desktop app's main process. */
export function ipcFolderTransport(host: DesktopUserDataHost): FolderTransport {
  return {
    read: async (path) => { const bytes = await host.read(path); return bytes === null ? null : new Uint8Array(bytes) },
    write: (path, bytes) => host.write(path, bytes),
    list: () => host.list(),
    modifiedAt: (path) => host.modifiedAt(path),
  }
}

/**
 * Before the stores load (desktop app): finds the main process's folder and brings the
 * browser cache in step with it. Null when the process has no folder (a test process).
 */
export async function prepareDesktopDataFolder(
  host: DesktopUserDataHost,
  marker: DataFolderDeps['marker'] = registeredMarker,
): Promise<BootedDataFolder | null> {
  let info: { folder: string; movable?: boolean } | null
  try { info = await host.info() } catch { return null }
  if (info === null) return null
  const actions: DataFolderActions = {
    open: host.open ? () => host.open!() : undefined,
    change: host.change && info.movable === true ? () => host.change!() : undefined,
  }
  return prepareFolder(ipcFolderTransport(host), info.folder, marker, undefined, actions)
}

async function prepareFolder(folder: FolderTransport, folderLabel: string, marker: DataFolderDeps['marker'], log?: (message: string) => void, actions: DataFolderActions = {}): Promise<BootedDataFolder> {
  // lines said before the app's console exists wait for it (installDataFolderSync)
  const deps: BootedDataFolder = { folder, marker, log: log ?? ((m) => deps.early!.push(m)), folderLabel, actions }
  if (log === undefined) deps.early = []
  // a folder that could not be read is never written this session: it may hold newer data
  if (await loadCacheFromFolder(deps) === 'unreachable') deps.paused = true
  return deps
}

const registeredMarker: DataFolderDeps['marker'] = {
  read: () => readRegisteredLocalData('dataFolderSynced'),
  write: (value) => writeRegisteredLocalData('dataFolderSynced', value),
}

/**
 * Before the stores load (dev tab): finds the dev server's folder and brings the browser
 * cache in step with it. Null when there is no folder host (a build, or an automated
 * browser the folder was not named for).
 */
export async function prepareDevDataFolder(
  fetcher: Fetcher = (i, o) => fetch(i, o),
  automated = typeof navigator !== 'undefined' && navigator.webdriver === true,
  marker: DataFolderDeps['marker'] = registeredMarker,
  log?: (message: string) => void,
): Promise<BootedDataFolder | null> {
  let info: { folder: string; automation: boolean }
  try {
    const response = await fetcher(`${USER_DATA_ROUTE}/info`)
    if (!response.ok) return null
    info = (await response.json()) as { folder: string; automation: boolean }
  } catch { return null }
  if (automated && !info.automation) return null
  const open = async () => {
    const response = await fetcher(`${USER_DATA_ROUTE}/open`, { method: 'POST' })
    if (!response.ok) throw new Error(await response.text())
  }
  return prepareFolder(httpFolderTransport(fetcher), info.folder, marker, log, { open })
}

/**
 * Before the stores load (hosted browser): the folder picked in Settings, when the browser
 * still grants it. Null otherwise; the app then keeps its data in browser storage.
 */
export async function prepareBrowserDataFolder(marker: DataFolderDeps['marker'] = registeredMarker): Promise<BootedDataFolder | null> {
  let found: Awaited<ReturnType<typeof browserDataFolder>>
  try { found = await browserDataFolder() } catch { return null }
  if (found === null) return null
  return prepareFolder(found.folder, found.label, marker)
}

/** What Settings > User data can do with the folder on this host. */
export interface DataFolderActions {
  open?(): Promise<void>
  change?(): Promise<DataFolderMove | null>
}

/** The folder as the boot left it: lines said before the console existed, and whether the
 *  folder could not be read (then nothing is written to it this session). */
export interface BootedDataFolder extends DataFolderDeps {
  early?: string[]
  paused?: boolean
  actions?: DataFolderActions
}

/** The data folder this window uses, for Settings > User data. */
export interface ActiveDataFolder {
  folder: string
  /** it could not be read at start: nothing is written to it until LienCAM restarts */
  paused: boolean
  open?(): Promise<void>
  /** saves everything to the folder first, then moves it (desktop only) */
  change?(): Promise<DataFolderMove | null>
}

let active: ActiveDataFolder | null = null

/** Null when this window keeps its data only in browser storage. */
export function activeDataFolder(): ActiveDataFolder | null {
  return active
}

export interface DataFolderStoreHooks {
  hasHydrated(): boolean
  onFinishHydration(run: () => void): () => void
  subscribe(listener: () => void): () => void
  /** every state write still waiting is on disk */
  flush(): Promise<void>
  /** one line in the app's console */
  log(message: string): void
}

/**
 * After the stores have loaded: the folder follows the cache, a short while after each
 * change and once a minute (records kept outside the store). Never in the hydration
 * window (#1187). One console line per distinct failure.
 */
export function installDataFolderSync(deps: BootedDataFolder, store: DataFolderStoreHooks, delayMs = 1500): () => void {
  for (const line of deps.early?.splice(0) ?? []) store.log(line)
  deps.log = (message) => store.log(message)
  const actions = deps.actions ?? {}
  active = { folder: deps.folderLabel, paused: deps.paused === true, open: actions.open }
  if (deps.paused === true) {
    store.log(operatorText('userDataFolderPaused', { folder: deps.folderLabel }))
    return () => {}
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  let running: Promise<void> = Promise.resolve()
  let lastFailure = ''
  // when this window's newest unsaved change was made (a file both windows changed keeps the newer)
  let changedAt: number | undefined
  // set while the folder moves: this window saves nothing more to the old folder
  let moving = false
  const sync = () => {
    if (moving) return
    running = running.then(async () => {
      try {
        await store.flush()
        const at = changedAt ?? Date.now()
        changedAt = undefined
        await syncFolderFromCache(deps, at)
        lastFailure = ''
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        if (message !== lastFailure) deps.log(message)
        lastFailure = message
      }
    })
  }
  const later = () => {
    if (moving) return
    changedAt = Date.now()
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(sync, delayMs)
  }
  if (actions.change !== undefined) {
    const change = actions.change
    active.change = async () => {
      // the folder holds every change before it moves; nothing is saved to the old one after
      if (timer !== undefined) clearTimeout(timer)
      sync()
      await running
      if (lastFailure !== '') throw new Error(lastFailure)
      moving = true
      try {
        const moved = await change()
        if (moved === null || moved.outcome === 'same') moving = false
        return moved
      } catch (error) {
        moving = false
        throw error
      }
    }
  }
  const stops: Array<() => void> = []
  const start = () => {
    sync()
    stops.push(store.subscribe(later))
    const every = setInterval(sync, 60_000)
    stops.push(() => clearInterval(every))
  }
  if (store.hasHydrated()) start()
  else {
    const stop = store.onFinishHydration(() => { stop(); start() })
    stops.push(stop)
  }
  return () => {
    if (timer !== undefined) clearTimeout(timer)
    for (const stop of stops) stop()
  }
}
