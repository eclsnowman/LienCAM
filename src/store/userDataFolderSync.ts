// G19 step 2 (ADR-0061, docs/planning/G19-USER-DATA-FOLDER.md): the data folder is the
// source, browser storage the cache.
//
// Before the app loads its stores, loadCacheFromFolder brings the folder's data into the
// browser cache whenever the folder changed since this browser last wrote it (a hand edit,
// a wiped profile, a folder copied in from another PC). After the stores have loaded,
// syncFolderFromCache writes the cache into the folder. The first time, that is the switch:
// the cache is split and joined back in memory and its per-category counts matched to the
// User data inventory before anything reaches the folder; a category that would come back
// with fewer items stays out of the folder. Browser storage is never
// deleted, and a browser copy the folder replaces is first kept in the folder's Recovery.
import { operatorText } from '../i18n/locales/en/console-and-operator-messages'
import { PERSIST_STORE_VERSION } from './persistVersion'
import {
  createUserDataFolderWriter,
  joinUserDataFolder,
  memoryFolderTransport,
  splitShopDataBundle,
  NO_HOMES,
  USER_DATA_SUBFOLDERS,
  type ItemHomes,
  type FolderTransport,
  type JoinedUserDataFolder,
} from './userDataFolder'
import {
  createShopDataBackup,
  inspectShopData,
  readShopDataBundleContent,
  restoreShopDataBackup,
  type ShopDataServiceOptions,
} from './userSpaceStorage'

export interface DataFolderDeps {
  folder: FolderTransport
  /** the digest of the folder's data as this browser last wrote or loaded it
   *  (registry key dataFolderSynced, in this browser's localStorage) */
  marker: { read(): string | null; write(value: string): void }
  /** the browser cache (OPFS + localStorage) as the backup service opens it */
  cache?: ShopDataServiceOptions
  /** one console line */
  log(message: string): void
  /** the folder as the operator knows it, e.g. Documents\LienCAM */
  folderLabel: string
  now?: () => Date
  /** this window's view, kept in memory between saves: the folder's files as this window
   *  last read or wrote them, and the browser copy's files as of that moment. A save writes
   *  only what this window changed since then, on top of whatever the folder holds now. */
  session?: { folder: Map<string, Uint8Array>; local: Map<string, Uint8Array>; behind?: boolean }
}

const encoder = new TextEncoder()

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** What a bundle holds, as one digest: its folder files, path by path. */
async function dataDigest(bundleText: string, homes: ItemHomes): Promise<string> {
  const { files } = await splitShopDataBundle(bundleText, homes)
  const parts: string[] = []
  for (const path of [...files.keys()].sort()) parts.push(`${path}\n${await sha256(files.get(path)!)}`)
  return sha256(encoder.encode(parts.join('\n')))
}

async function filesOf(bundleText: string, homes: ItemHomes): Promise<Map<string, Uint8Array>> {
  return (await splitShopDataBundle(bundleText, homes)).files
}

function sameBytes(a: Uint8Array | undefined, b: Uint8Array | undefined): boolean {
  if (a === undefined || b === undefined) return a === b
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false
  return true
}

/** When the folder's copy of `path` was written: its stamp, else its modified time. */
async function writtenAt(folder: FolderTransport, path: string): Promise<number> {
  const bytes = await folder.read(path)
  try {
    const stamp = (JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array())) as { writtenAt?: unknown }).writtenAt
    if (typeof stamp === 'string' && Number.isFinite(Date.parse(stamp))) return Date.parse(stamp)
  } catch { /* not JSON: its modified time */ }
  return (await folder.modifiedAt(path)) ?? 0
}

function subfolderOf(path: string): string {
  const slash = path.indexOf('/')
  return slash < 0 ? '' : path.slice(0, slash)
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function bundleCounts(text: string): Map<string, number> {
  const rows = (JSON.parse(text) as { content: { manifest: Array<{ id: string; itemCount: number }> } }).content.manifest
  return new Map(rows.map((row) => [row.id, row.itemCount]))
}

/** The ids of the cache's machines and tool libraries, in order. */
async function cacheOrder(bundleText: string): Promise<{ machines?: unknown[]; toolLibraries?: unknown[] }> {
  const payload = (await readShopDataBundleContent(bundleText)).primaryPayload
  if (payload === null) return {}
  const state = (JSON.parse(payload) as { state?: Record<string, unknown> }).state ?? {}
  const ids = (list: unknown) => Array.isArray(list) ? list.map((item) => (item as { id?: unknown }).id) : undefined
  return { machines: ids(state.machineLibrary), toolLibraries: ids(state.toolLibraries) }
}

interface ReadBack {
  joined: JoinedUserDataFolder | null
  /** categories that came back with fewer items than browser storage holds */
  dropped: Array<{ id: string; label: string }>
  gained: Array<{ id: string; label: string }>
}

/** Writes the cache into a folder in memory and reads it back, category by category. */
async function readBack(deps: DataFolderDeps, bundleText: string): Promise<ReadBack> {
  const trial = memoryFolderTransport()
  await createUserDataFolderWriter(trial, () => true).write(bundleText)
  const joined = await joinUserDataFolder(trial, PERSIST_STORE_VERSION)
  const counts = joined === null ? new Map<string, number>() : bundleCounts(joined.bundle)
  const inventory = await inspectShopData(deps.cache)
  return {
    joined,
    dropped: inventory.collections.filter((row) => (counts.get(row.id) ?? 0) < row.itemCount),
    gained: inventory.collections.filter((row) => (counts.get(row.id) ?? 0) > row.itemCount),
  }
}

/** The cache files of the dropped categories (among `among`, when given), each category
 *  named in one line: the folder keeps its own copy of them. */
function heldFiles(deps: DataFolderDeps, categories: Map<string, string>, dropped: ReadBack['dropped'], among?: string[]): Set<string> {
  const held = new Set<string>()
  for (const row of dropped) {
    const files = [...categories].filter(([path, id]) => id === row.id && (among === undefined || among.includes(path))).map(([path]) => path)
    if (files.length === 0) continue
    for (const path of files) held.add(path)
    deps.log(operatorText('userDataFolderHeldBack', { name: row.label, folder: deps.folderLabel }))
  }
  return held
}

/** One console line per file the join could not use as it stands. */
function reportJoin(deps: DataFolderDeps, joined: JoinedUserDataFolder): void {
  if (joined.problems.length > 0) {
    deps.log(operatorText('userDataFolderUnreadable', { folder: deps.folderLabel, files: joined.problems.join(', ') }))
  }
  for (const { used, ignored } of joined.duplicates) {
    deps.log(operatorText('userDataFolderDuplicate', { folder: deps.folderLabel, used, ignored }))
  }
}

/**
 * Runs before the stores load. 'empty': the folder holds no LienCAM data yet.
 * 'cache-current': the folder has not changed since this browser last wrote or loaded it
 * (the cache may be newer; the next sync writes it). 'restored': the folder's data is now
 * in the cache; a cache holding other data was first kept as
 * Recovery/browser-store-<time>.json in the folder. 'unreachable': the app starts from the
 * cache, and one console line names the folder.
 */
export async function loadCacheFromFolder(deps: DataFolderDeps): Promise<'empty' | 'cache-current' | 'restored' | 'unreachable'> {
  try {
    const cached = await createShopDataBackup(deps.cache)
    const order = await cacheOrder(cached.text)
    let joined = await joinUserDataFolder(deps.folder, PERSIST_STORE_VERSION, order)
    if (joined === null) return 'empty'
    const asFound = joined
    reportJoin(deps, joined)
    const homes = joined.homes
    const folderDigest = await dataDigest(joined.bundle, homes)
    if (deps.marker.read() === folderDigest) {
      // the folder is as this browser left it; anything newer in the cache is this browser's
      // own unsaved edit, and the first save writes it
      deps.session = { folder: await filesOf(joined.bundle, homes), local: await filesOf(joined.bundle, homes) }
      return 'cache-current'
    }
    // A subfolder that holds nothing the browser has (moved, lost to a sync conflict) never
    // empties that category: the browser's copy is kept and the next sync writes it back.
    const inventory = await inspectShopData(deps.cache)
    const cacheFiles = (await splitShopDataBundle(cached.text, homes)).files
    const folderFiles = new Set(await deps.folder.list())
    const empty = new Set([...cacheFiles.keys()].map(subfolderOf).filter((sub) => ![...folderFiles].some((path) => subfolderOf(path) === sub && !path.endsWith('.prev'))))
    if (empty.size > 0) {
      deps.log(operatorText('userDataFolderMissingSubfolder', { folder: deps.folderLabel, names: [...empty].sort().join(', ') }))
      const kept = [...cacheFiles].filter(([path]) => empty.has(subfolderOf(path)))
      joined = (await joinUserDataFolder({
        read: async (path) => kept.find(([p]) => p === path)?.[1] ?? deps.folder.read(path),
        list: async () => [...folderFiles, ...kept.map(([path]) => path)],
        modifiedAt: (path) => deps.folder.modifiedAt(path),
      }, PERSIST_STORE_VERSION, order))!
    }
    let recovery: string | null = null
    if (inventory.collections.some((row) => row.itemCount > 0) && await dataDigest(cached.text, homes) !== await dataDigest(joined.bundle, homes)) {
      const stamp = (deps.now?.() ?? new Date()).toISOString().replace(/[:.]/g, '-')
      recovery = `Recovery/browser-store-${stamp}.json`
      await deps.folder.write(recovery, encoder.encode(cached.text))
    }
    // never switch silently: every category that comes back smaller is named
    const loaded = bundleCounts(joined.bundle)
    const fewer = inventory.collections.filter((row) => (loaded.get(row.id) ?? 0) < row.itemCount)
    if (fewer.length > 0) {
      deps.log(operatorText('userDataFolderFewer', { folder: deps.folderLabel, names: fewer.map((row) => row.label).join(', '), file: recovery ?? '' }))
    }
    await restoreShopDataBackup(joined.bundle, deps.cache)
    deps.marker.write(folderDigest)
    // a kept subfolder counts as this browser's change, so the first save writes it back
    deps.session = { folder: await filesOf(asFound.bundle, homes), local: await filesOf(asFound.bundle, homes) }
    deps.log(recovery === null
      ? operatorText('userDataFolderLoaded', { folder: deps.folderLabel })
      : operatorText('userDataFolderLoadedKept', { folder: deps.folderLabel, file: recovery }))
    return 'restored'
  } catch (error) {
    deps.log(operatorText('userDataFolderUnreachable', { folder: deps.folderLabel, reason: reason(error) }))
    return 'unreachable'
  }
}

/**
 * Runs after the stores have loaded (never in the hydration window). Saves this window's
 * changes into the folder. Before each write the cache is split and joined back in memory
 * and its per-category counts matched to the User data inventory: a category that comes
 * back with fewer items is held back (the folder keeps its own copy of it, or none on the
 * first write; browser storage keeps all of it, named in one line), and every other
 * category is written.
 *
 * Two windows on one folder (the dev tab and the desktop app, two browsers): a save writes
 * only the files this window changed since its last save, on top of what the folder holds
 * now, so another window's saved edits are never written over. A window with no changes
 * writes nothing. A file both windows changed keeps the newer one, named in one line.
 * `changedAt` is when this window's newest unsaved change was made.
 */
export async function syncFolderFromCache(
  deps: DataFolderDeps,
  changedAt: number = (deps.now?.() ?? new Date()).getTime(),
): Promise<'switched' | 'written' | 'merged' | 'unchanged'> {
  const current = await joinUserDataFolder(deps.folder, PERSIST_STORE_VERSION)
  const backup = await createShopDataBackup(deps.cache)
  const split = await splitShopDataBundle(backup.text, current?.homes ?? NO_HOMES)
  const local = split.files
  if (current === null) {
    const check = await readBack(deps, backup.text)
    if (check.joined === null) {
      throw new Error(operatorText('userDataFolderCountsDiffer', { names: [...check.dropped, ...check.gained].map((row) => row.label).join(', ') }))
    }
    // a category that reads back with more items still goes in, named in one line
    if (check.gained.length > 0) {
      const back = await filesOf(check.joined.bundle, check.joined.homes)
      for (const row of check.gained) {
        const sub = USER_DATA_SUBFOLDERS[row.id]
        const files = [...local.keys()].filter((path) => split.categories.get(path) === row.id && !sameBytes(local.get(path), back.get(path)))
        deps.log(operatorText('userDataFolderReadBackDiffers', { name: row.label, folder: deps.folderLabel, files: files.join(', ') || sub }))
      }
    }
    // a category that reads back with fewer items is held back (it stays in browser
    // storage); every other category is written
    const held = heldFiles(deps, split.categories, check.dropped)
    if (held.size > 0 && held.size === local.size) {
      throw new Error(operatorText('userDataFolderCountsDiffer', { names: check.dropped.map((row) => row.label).join(', ') }))
    }
    const bundle = held.size === 0
      ? backup.text
      : (await joinUserDataFolder(memoryFolderTransport(new Map([...local].filter(([path]) => !held.has(path)))), PERSIST_STORE_VERSION, await cacheOrder(backup.text)))!.bundle
    await createUserDataFolderWriter(deps.folder, () => true, deps.now).write(bundle)
    const written = await joinUserDataFolder(deps.folder, PERSIST_STORE_VERSION)
    if (written !== null) {
      deps.marker.write(await dataDigest(written.bundle, written.homes))
      deps.session = { folder: await filesOf(written.bundle, written.homes), local }
    }
    deps.log(operatorText('userDataFolderLive', { folder: deps.folderLabel }))
    return 'switched'
  }
  const now = await filesOf(current.bundle, current.homes)
  const base = deps.session ?? { folder: now, local: now }
  // what this window changed since its last save (a removed item is a change too)
  const changed = [...new Set([...local.keys(), ...base.local.keys()])].filter((path) => !sameBytes(local.get(path), base.local.get(path)))
  if (changed.length === 0) return 'unchanged'
  // a changed file of a category that reads back with fewer items keeps the folder's copy
  const held = heldFiles(deps, split.categories, (await readBack(deps, backup.text)).dropped, changed)
  const merged = new Map(now)
  let foreign = false
  for (const [path, bytes] of now) if (!sameBytes(bytes, base.folder.get(path))) foreign = true
  for (const path of changed) {
    if (held.has(path)) continue
    const theirs = now.get(path)
    const bothChanged = !sameBytes(theirs, base.folder.get(path)) && !sameBytes(theirs, local.get(path))
    if (bothChanged) {
      const theirsAt = theirs === undefined ? 0 : await writtenAt(deps.folder, path)
      const keepOurs = changedAt >= theirsAt
      deps.log(operatorText('userDataFolderBothChanged', { path, folder: deps.folderLabel, kept: keepOurs ? 'this window' : 'the other' }))
      if (!keepOurs) continue
    }
    const ours = local.get(path)
    if (ours === undefined) merged.delete(path)
    else merged.set(path, ours)
  }
  const joined = (await joinUserDataFolder(memoryFolderTransport(merged), PERSIST_STORE_VERSION, await cacheOrder(backup.text)))!
  const result = await createUserDataFolderWriter(deps.folder, () => true, deps.now).write(joined.bundle)
  const savedFiles = await filesOf(joined.bundle, joined.homes)
  const behind = foreign || base.behind === true
  deps.session = { folder: savedFiles, local, behind }
  if (behind) {
    // the folder holds another window's edits this window does not show: the marker no
    // longer matches, so the next start loads them
    deps.marker.write('')
    if (foreign && base.behind !== true) deps.log(operatorText('userDataFolderMerged', { folder: deps.folderLabel }))
    return foreign ? 'merged' : result === 'written' ? 'written' : 'unchanged'
  }
  deps.marker.write(await dataDigest(joined.bundle, joined.homes))
  return result === 'written' ? 'written' : 'unchanged'
}
