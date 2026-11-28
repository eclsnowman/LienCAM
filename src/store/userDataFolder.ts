// G19 (docs/planning/G19-USER-DATA-FOLDER.md, ADR-0061): all user data lives in ONE folder,
// with one subfolder per User data category. This module is the folder FORMAT: it splits a
// shop-data bundle (the same verified bundle Backup writes) into files and joins the files
// back into a bundle. Where the folder is (desktop fs, the dev server, a browser folder
// handle) is a FolderTransport; this file never touches storage itself.
//
//   LienCAM\
//     liencam-data.json                 the inventory: the files LienCAM wrote, the counts
//     Machines\<machine>.machine.json   one per machine, the Export profile format
//     Machines\selection.json           active machine, work offsets, removed machines
//     Tool libraries\<library>.tools.json
//     ...one subfolder per category (PERSISTED_COLLECTIONS)...
//     Recovery\                         the open project and its autosave files
//
// The folder belongs to the operator: every file that parses is the truth, hand edits
// included. A file is known by where it sits and what it is called, never by a hash. The
// inventory is written last and only orders and counts; a missing or stale one is rebuilt
// and never stops the folder loading. A file that does not parse is replaced by its .prev
// (the one generation each write keeps) and named.
import {
  DEFAULT_USER_SPACE_STORAGE_KEY,
  persistedCollectionLayout,
  readShopDataBundleContent,
  writeShopDataBundleText,
  type ShopDataFolderContent,
} from './userSpaceStorage'
import { operatorText } from '../i18n/locales/en/console-and-operator-messages'

export const USER_DATA_FOLDER_MANIFEST = 'liencam-data.json'
/** Beside a file a write replaced: its bytes before that write (one generation). */
export const PREVIOUS_SUFFIX = '.prev'
const FOLDER_SCHEMA = 'liencam-data-folder'
const FOLDER_SCHEMA_VERSION = 2

/** The subfolder for each User data category. Fixed English names: the folder is moved,
 *  copied and backed up by hand, so its names never change with the interface language. */
export const USER_DATA_SUBFOLDERS: Readonly<Record<string, string>> = {
  'active-project': 'Recovery',
  preferences: 'Preferences',
  machines: 'Machines',
  'tool-libraries': 'Tool libraries',
  holders: 'Tool holders',
  'imported-fonts': 'Fonts',
  'recipe-templates': 'Recipe templates',
  'ui-customization': 'Preferences',
  'post-profiles': 'Post profiles',
  'cutting-data': 'Cutting data',
  fixtures: 'Fixtures',
  probing: 'Probing routines',
  'controller-macros': 'Controller profiles and macros',
  'machine-tool-tables': 'Machine tool tables',
  'shared-libraries': 'Block library, project templates and machining recipes',
  'active-project-recovery': 'Recovery',
}

/** Where the folder lives. Paths are relative, '/'-separated, under the folder root. */
export interface FolderTransport {
  read(path: string): Promise<Uint8Array | null>
  /** whole-file and atomic: a temp file, flushed, renamed over the target */
  write(path: string, bytes: Uint8Array): Promise<void>
  list(): Promise<string[]>
  /** when the file was last written (ms), null when it does not exist */
  modifiedAt(path: string): Promise<number | null>
}

/** The inventory. It informs (order, counts, files a write retired); it never decides. */
interface FolderInventory {
  schema: typeof FOLDER_SCHEMA
  schemaVersion: typeof FOLDER_SCHEMA_VERSION
  writtenAt: string
  /** the persisted store's wrapper version, null when there is no stored state */
  persistVersion: number | null
  /** the data files of the last write, machines and tool libraries in library order */
  files: string[]
  /** files an earlier write produced that the shop no longer has (a removed or renamed
   *  item). Left on disk, never deleted; skipped at load while this inventory says so. */
  retired: string[]
  /** the per-category item counts of the data written, as the User data inventory counts them */
  counts: Array<{ id: string; itemCount: number }>
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i

/** A file name from a record's NAME (the folder is read by people): letters, digits, space,
 *  dot, dash, underscore, brackets. A name Windows reserves (CON, NUL, COM1...) or an empty
 *  one takes the fallback. Same-named records get " (2)", " (3)" in library order. */
function safeName(name: string, fallback: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9 ._()-]+/g, '_').replace(/^[ .]+|[ .]+$/g, '').slice(0, 80)
  return cleaned === '' || WINDOWS_RESERVED.test(cleaned) ? fallback : cleaned
}

function uniquePath(taken: Set<string>, folder: string, base: string, extension: string): string {
  let path = `${folder}/${base}${extension}`
  for (let n = 2; taken.has(path.toLowerCase()); n += 1) path = `${folder}/${base} (${n})${extension}`
  taken.add(path.toLowerCase())
  return path
}

function json(value: unknown): Uint8Array {
  return encoder.encode(`${JSON.stringify(value, null, 2)}\n`)
}

/** The file each machine and tool library was loaded from, by id. An item keeps its file
 *  for good (a rename keeps it too), so the folder never holds two copies of one machine. */
export interface ItemHomes {
  machines: Map<unknown, string>
  toolLibraries: Map<unknown, string>
}

export const NO_HOMES: ItemHomes = { machines: new Map(), toolLibraries: new Map() }

/** Splits a verified shop-data bundle into the folder's data files and its inventory
 *  (without `retired`, which only the writer knows). An item with a home in `homes` is
 *  written there; a new one gets a file named after it. `categories` names the User data
 *  category of each file (two categories can share one subfolder). */
export async function splitShopDataBundle(bundleText: string, homes: ItemHomes = NO_HOMES): Promise<{ files: Map<string, Uint8Array>; inventory: FolderInventory; categories: Map<string, string> }> {
  const content = await readShopDataBundleContent(bundleText)
  const files = new Map<string, Uint8Array>()
  const taken = new Set<string>()
  const place = (items: unknown[], home: Map<unknown, string>, folder: string, fallback: string, extension: string) => {
    const at = items.map((item) => home.get((item as { id?: unknown }).id))
    for (const path of at) if (path !== undefined) taken.add(path.toLowerCase())
    items.forEach((item, index) => {
      const i = item as { id?: unknown; name?: unknown }
      files.set(at[index] ?? uniquePath(taken, folder, safeName(String(i.name ?? i.id ?? ''), `${fallback}-${index + 1}`), extension), json(item))
    })
  }
  let state: Record<string, unknown> = {}
  let persistVersion: number | null = null
  if (content.primaryPayload !== null) {
    const parsed = JSON.parse(content.primaryPayload) as { state?: Record<string, unknown>; version?: number }
    state = parsed.state ?? {}
    persistVersion = typeof parsed.version === 'number' ? parsed.version : null
  }
  const placed = new Set<string>()
  const categories = new Map<string, string>()
  for (const category of persistedCollectionLayout()) {
    const folder = USER_DATA_SUBFOLDERS[category.id]
    if (folder === undefined) throw new Error(operatorText('userDataFolderNoSubfolder', { id: category.id }))
    const keys = category.primaryKeys.filter((key) => key in state)
    let rest = keys
    if (category.id === 'machines' && Array.isArray(state.machineLibrary)) {
      place(state.machineLibrary, homes.machines, folder, 'machine', '.machine.json')
      rest = keys.filter((key) => key !== 'machineLibrary')
    }
    if (category.id === 'tool-libraries' && Array.isArray(state.toolLibraries)) {
      place(state.toolLibraries, homes.toolLibraries, folder, 'library', '.tools.json')
      rest = keys.filter((key) => key !== 'toolLibraries')
    }
    if (rest.length > 0) {
      files.set(uniquePath(taken, folder, stateFileName(category.id), '.json'), json(Object.fromEntries(rest.map((key) => [key, state[key]]))))
    }
    for (const key of keys) placed.add(key)
    for (const key of category.localKeys) {
      const record = content.localRecords[key]
      if (record !== undefined) files.set(uniquePath(taken, folder, safeName(key, 'record'), '.json'), encoder.encode(record))
    }
    if (category.recovery) {
      for (const file of content.recoveryFiles) {
        const extension = file.path.match(/\.(json|zip)$/i)?.[0] ?? ''
        files.set(uniquePath(taken, folder, file.path.slice(0, file.path.length - extension.length), extension), file.bytes)
      }
    }
    for (const path of files.keys()) if (!categories.has(path)) categories.set(path, category.id)
  }
  const unplaced = Object.keys(state).filter((key) => !placed.has(key))
  if (unplaced.length > 0) throw new Error(operatorText('userDataFolderUnplaced', { keys: unplaced.join(', ') }))
  const inventory: FolderInventory = {
    schema: FOLDER_SCHEMA,
    schemaVersion: FOLDER_SCHEMA_VERSION,
    writtenAt: content.createdAt,
    persistVersion,
    files: [...files.keys()],
    retired: [],
    counts: bundleCounts(bundleText),
  }
  return { files, inventory, categories }
}

function stateFileName(categoryId: string): string {
  return categoryId === 'machines' ? 'selection' : categoryId === 'active-project' ? 'open-project' : categoryId
}

/** The per-category counts a (verified) bundle carries. */
function bundleCounts(bundleText: string): Array<{ id: string; itemCount: number }> {
  const manifest = (JSON.parse(bundleText) as { content: { manifest: Array<{ id: string; itemCount: number }> } }).content.manifest
  return manifest.map(({ id, itemCount }) => ({ id, itemCount }))
}

/** The inventory if it reads; anything else is treated as no inventory (rebuilt next write). */
function readInventory(bytes: Uint8Array | null): FolderInventory | null {
  if (bytes === null) return null
  try {
    const value = JSON.parse(decoder.decode(bytes)) as Partial<FolderInventory>
    if (value.schema !== FOLDER_SCHEMA || !Array.isArray(value.files)) return null
    return {
      ...(value as FolderInventory),
      files: value.files.filter((f) => typeof f === 'string'),
      retired: Array.isArray(value.retired) ? value.retired.filter((f) => typeof f === 'string') : [],
    }
  } catch { return null }
}

/** What a file is, from where it sits and what it is called. Null: not LienCAM data. */
type FileRole =
  | { kind: 'machine' }
  | { kind: 'tool-library' }
  | { kind: 'state'; keys: readonly string[] }
  | { kind: 'local'; key: string }
  | { kind: 'recovery'; name: string }

function fileRoles(): (path: string) => FileRole | null {
  const exact = new Map<string, FileRole>()
  const recoveryFolders = new Set<string>()
  for (const category of persistedCollectionLayout()) {
    const folder = USER_DATA_SUBFOLDERS[category.id]
    if (folder === undefined) continue
    if (category.primaryKeys.length > 0) {
      exact.set(`${folder}/${stateFileName(category.id)}.json`.toLowerCase(), { kind: 'state', keys: category.primaryKeys })
    }
    for (const key of category.localKeys) exact.set(`${folder}/${safeName(key, 'record')}.json`.toLowerCase(), { kind: 'local', key })
    if (category.recovery) recoveryFolders.add(folder)
  }
  return (path) => {
    if (path === USER_DATA_FOLDER_MANIFEST || path.endsWith(PREVIOUS_SUFFIX) || path.endsWith('.tmp')) return null
    const known = exact.get(path.toLowerCase())
    if (known !== undefined) return known
    const slash = path.indexOf('/')
    if (slash < 0) return null
    const folder = path.slice(0, slash)
    const name = path.slice(slash + 1)
    if (folder === USER_DATA_SUBFOLDERS.machines && !name.includes('/') && name.toLowerCase().endsWith('.machine.json')) return { kind: 'machine' }
    if (folder === USER_DATA_SUBFOLDERS['tool-libraries'] && !name.includes('/') && name.toLowerCase().endsWith('.tools.json')) return { kind: 'tool-library' }
    if (recoveryFolders.has(folder) && !name.startsWith('browser-store-')) return { kind: 'recovery', name }
    return null
  }
}

export interface JoinedUserDataFolder {
  /** the shop-data bundle the folder holds */
  bundle: string
  /** the file each machine and tool library came from; a save writes it back there */
  homes: ItemHomes
  /** files that did not parse: each was replaced by its .prev where that parses, and is
   *  named in one console line */
  problems: string[]
  /** older files holding a machine or tool library a newer file also holds (a renamed
   *  item's old file, with no inventory to retire it): not loaded, named in one line */
  duplicates: FolderDuplicate[]
}

/** Two files holding the same machine or tool library: the older one is not loaded. */
export interface FolderDuplicate { used: string; ignored: string }

/**
 * Joins the folder back into a shop-data bundle. Null when the folder holds no LienCAM data.
 * Every data file that parses is used, wherever it came from; the inventory only orders the
 * machines and tool libraries and skips the files a write retired. A file that does not
 * parse is replaced by its .prev and named in `problems`. Never refuses the folder.
 * `persistVersion` is the store version the data is taken to be when no inventory says.
 * `knownOrder` (the ids in the browser cache's order) orders machines and tool libraries
 * when there is no inventory, so a lost inventory does not reorder the library.
 */
export async function joinUserDataFolder(
  folder: Pick<FolderTransport, 'read' | 'list' | 'modifiedAt'>,
  persistVersion: number,
  knownOrder: { machines?: readonly unknown[]; toolLibraries?: readonly unknown[] } = {},
): Promise<JoinedUserDataFolder | null> {
  const inventory = readInventory(await folder.read(USER_DATA_FOLDER_MANIFEST))
  const roleOf = fileRoles()
  const retired = new Set((inventory?.retired ?? []).filter((path) => !(inventory?.files ?? []).includes(path)))
  const order = new Map((inventory?.files ?? []).map((path, index) => [path, index]))
  const paths = (await folder.list())
    .filter((path) => roleOf(path) !== null && !retired.has(path))
    .sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity) || (a < b ? -1 : a > b ? 1 : 0))
  if (paths.length === 0) return null
  const problems: string[] = []
  const state: Record<string, unknown> = {}
  const machines: LibraryFile[] = []
  const libraries: LibraryFile[] = []
  const localRecords: Record<string, string> = {}
  const recoveryFiles: ShopDataFolderContent['recoveryFiles'] = []
  for (const path of paths) {
    const role = roleOf(path)!
    const bytes = await folder.read(path)
    if (bytes === null) continue
    if (role.kind === 'recovery') { recoveryFiles.push({ path: role.name, bytes }); continue }
    // a local record is the stored value byte for byte; it need not be JSON (a choice
    // stored as a bare word, such as the program preview grid's "machine")
    if (role.kind === 'local') { localRecords[role.key] = decoder.decode(bytes); continue }
    let text = decoder.decode(bytes)
    let value = parseJson(text)
    if (value === undefined) {
      problems.push(path)
      const previous = await folder.read(path + PREVIOUS_SUFFIX)
      text = previous === null ? '' : decoder.decode(previous)
      value = parseJson(text)
      if (value === undefined) continue
    }
    if (role.kind === 'machine' || role.kind === 'tool-library') {
      const { [WRITTEN_AT]: stamp, ...item } = value as Record<string, unknown>
      const stampedAt = typeof stamp === 'string' ? Date.parse(stamp) : NaN
      const modifiedAt = await folder.modifiedAt(path) ?? 0
      ;(role.kind === 'machine' ? machines : libraries).push({
        path,
        value: item as { id?: unknown },
        writtenAt: Number.isFinite(stampedAt) ? stampedAt : modifiedAt,
        modifiedAt,
      })
    }
    else if (typeof value === 'object' && value !== null) {
      for (const key of role.keys) if (key in value) state[key] = (value as Record<string, unknown>)[key]
    }
  }
  const removed = new Set(Array.isArray(state.removedMachineIds) ? state.removedMachineIds : [])
  const duplicates: FolderDuplicate[] = []
  const ordered = <T extends { id?: unknown }>(items: T[], ids: readonly unknown[] | undefined): T[] => {
    if (inventory !== null || ids === undefined) return items
    const rank = (item: T) => { const at = ids.indexOf(item.id); return at < 0 ? Infinity : at }
    return items.map((item, at) => ({ item, at })).sort((a, b) => rank(a.item) - rank(b.item) || a.at - b.at).map(({ item }) => item)
  }
  const homes: ItemHomes = { machines: new Map(), toolLibraries: new Map() }
  if (machines.length > 0) state.machineLibrary = ordered(newestOfEachId(machines, duplicates, homes.machines).filter((m) => !removed.has(m.id)), knownOrder.machines)
  if (libraries.length > 0) state.toolLibraries = ordered(newestOfEachId(libraries, duplicates, homes.toolLibraries), knownOrder.toolLibraries)
  const version = inventory?.persistVersion ?? persistVersion
  const primaryPayload = Object.keys(state).length === 0 ? null : JSON.stringify({ state, version })
  const bundle = await writeShopDataBundleText({
    createdAt: inventory?.writtenAt ?? new Date(0).toISOString(),
    storageKey: DEFAULT_USER_SPACE_STORAGE_KEY,
    primaryPayload,
    localRecords,
    recoveryFiles,
  })
  return { bundle, homes, problems, duplicates }
}

function parseJson(text: string): unknown {
  try { return JSON.parse(text) as unknown } catch { return undefined }
}

interface LibraryFile {
  path: string
  value: { id?: unknown }
  /** the stamp LienCAM wrote into the file; a file without one (a hand-made file) uses its modified time */
  writtenAt: number
  modifiedAt: number
}

/** One item per id: the newest file wins (a renamed item's old file is the older one); a
 *  tie goes to the later modified time, then folder order. Each file passed over is named
 *  with the one used. Items stay in folder order. */
function newestOfEachId(files: LibraryFile[], duplicates: FolderDuplicate[], homes: Map<unknown, string>): Array<{ id?: unknown }> {
  const winner = new Map<unknown, LibraryFile>()
  for (const file of files) {
    if (file.value.id === undefined) continue
    const held = winner.get(file.value.id)
    if (held === undefined || file.writtenAt > held.writtenAt ||
      (file.writtenAt === held.writtenAt && file.modifiedAt > held.modifiedAt)) winner.set(file.value.id, file)
  }
  const kept: Array<{ id?: unknown }> = []
  for (const file of files) {
    const used = file.value.id === undefined ? file : winner.get(file.value.id)!
    if (used === file) {
      kept.push(file.value)
      if (file.value.id !== undefined) homes.set(file.value.id, file.path)
    } else duplicates.push({ ignored: file.path, used: used.path })
  }
  return kept
}

/**
 * Writes a bundle into the folder. Each file whose bytes changed is written whole and
 * atomically, its old bytes first kept beside it as .prev (one generation); the inventory
 * goes last. Nothing is deleted. Nothing is written before the stored state has loaded
 * (`ready`): a save made while storage is still being read carries the defaults from
 * before the load (#1187).
 */
export function createUserDataFolderWriter(transport: FolderTransport, ready: () => boolean, now: () => Date = () => new Date()) {
  const roleOf = fileRoles()
  return {
    async write(bundleText: string): Promise<'written' | 'unchanged' | 'not-ready'> {
      if (!ready()) return 'not-ready'
      // each item goes back to the file it lives in now; a file passed over for a newer
      // copy of the same item is retired (kept on disk, no longer read)
      const found = await joinUserDataFolder(transport, 0)
      const { files, inventory } = await splitShopDataBundle(bundleText, found?.homes ?? NO_HOMES)
      const old = readInventory(await transport.read(USER_DATA_FOLDER_MANIFEST))
      const passedOver = (found?.duplicates ?? []).map((d) => d.ignored)
      inventory.retired = [...new Set([...(old?.retired ?? []), ...(old?.files ?? []), ...passedOver])].filter((path) => !files.has(path)).sort()
      let changed = false
      const stamp = now().toISOString()
      for (const [path, bytes] of files) {
        const current = await transport.read(path)
        const stamped = STAMPED_KINDS.has(roleOf(path)?.kind ?? '')
        // the same data, whatever its stamp, key order or layout, is not written again
        if (current !== null && (sameBytes(current, bytes) || sameContent(current, bytes))) continue
        if (current !== null) await transport.write(path + PREVIOUS_SUFFIX, current)
        await transport.write(path, stamped ? json({ [WRITTEN_AT]: stamp, ...(JSON.parse(decoder.decode(bytes)) as object) }) : bytes)
        changed = true
      }
      const inventoryBytes = json(inventory)
      // the inventory's own time alone is no change (a backup is stamped when it is taken)
      const currentInventory = readInventory(await transport.read(USER_DATA_FOLDER_MANIFEST))
      if (!changed && currentInventory !== null && sameBytes(json({ ...currentInventory, writtenAt: '' }), json({ ...inventory, writtenAt: '' }))) return 'unchanged'
      await transport.write(USER_DATA_FOLDER_MANIFEST, inventoryBytes)
      return 'written'
    },
  }
}

/** Every JSON object file LienCAM writes carries when it wrote it, so a renamed item's old
 *  file can be told from its new one even with no inventory. Taken off again at load. */
const WRITTEN_AT = 'writtenAt'
const STAMPED_KINDS = new Set(['machine', 'tool-library', 'state'])

/** Two JSON files hold the same data: compared without the stamp, keys in any order (a
 *  record a newer build re-saves in another key order is no change). */
function sameContent(a: Uint8Array, b: Uint8Array): boolean {
  const canonical = (bytes: Uint8Array): string | undefined => {
    const value = parseJson(decoder.decode(bytes))
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
    const { [WRITTEN_AT]: _stamp, ...rest } = value as Record<string, unknown>
    const sorted = (v: unknown): unknown => Array.isArray(v) ? v.map(sorted)
      : typeof v === 'object' && v !== null ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted((v as Record<string, unknown>)[k])])) : v
    return JSON.stringify(sorted(rest))
  }
  const left = canonical(a)
  return left !== undefined && left === canonical(b)
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false
  return true
}

/** A folder in memory: tests, and a stand-in where no folder is reachable. */
export function memoryFolderTransport(
  files = new Map<string, Uint8Array>(),
  times = new Map<string, number>(),
): FolderTransport & { files: Map<string, Uint8Array>; times: Map<string, number> } {
  let clock = Math.max(0, ...times.values())
  return {
    files,
    times,
    async read(path) { return files.get(path) ?? null },
    async write(path, bytes) { files.set(path, bytes.slice()); times.set(path, ++clock) },
    async list() { return [...files.keys()].sort() },
    async modifiedAt(path) { return files.has(path) ? times.get(path) ?? 0 : null },
  }
}
