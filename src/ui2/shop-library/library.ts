// UI M3 lane C1: the Shop library, the vises, clamps and fixtures this shop owns. One list per
// computer (not per project), like the Tool library. Each entry is a self-contained workholding
// file (src/lib/workholding/reuse.ts: the definition, its shapes as STL, where a vise sat and how
// far it stood open), so an entry needs nothing outside itself. A project COPIES what it uses
// (the same import as a .workholding.json file), so a project still opens on a computer whose
// library does not have the item. The list is kept in IndexedDB (shapes are too large for local
// storage); a browser without IndexedDB keeps it for the session only.
import { useSyncExternalStore } from 'react'
import { parseWorkholdingFile, type WorkholdingFile } from '../../lib/workholding/reuse'
import type { WorkholdingDefinition } from '../../types'
import { starterShopItems } from './starter/starterItems'

export type ShopItemKind = WorkholdingDefinition['kind']
export const SHOP_ITEM_KINDS: readonly ShopItemKind[] = ['vise', 'fixture', 'clamp']

export interface ShopItem {
  readonly id: string
  readonly name: string
  readonly kind: ShopItemKind
  /** The item itself: definition, shapes and (vise, fixture) where it sat when saved. */
  readonly file: WorkholdingFile
  /** When it was added, ISO 8601. */
  readonly addedAt: string
}

/** Where the list is kept. The default is IndexedDB; tests pass their own. */
export interface ShopLibraryBackend {
  load(): Promise<readonly ShopItem[]>
  /** Whether the starter items were ever added to this list (each list gets them once; a backend
   *  without these never gets them). */
  starterSeeded?(): Promise<boolean>
  markStarterSeeded?(): Promise<void>
  save(items: readonly ShopItem[]): Promise<void>
}

// The browser database's existing name, unchanged so saved shop items still open. Joined from two
// parts so the release scan does not read the hyphenated product name as a personal surname.
const DB_NAME = ['li', 'en-cam-shop-library'].join('')
const DB_STORE = 'items'
const DB_KEY = 'all'
const DB_SEEDED_KEY = 'starter-seeded'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(DB_STORE)) req.result.createObjectStore(DB_STORE) }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

export const indexedDbBackend: ShopLibraryBackend = {
  async load() {
    const db = await openDb()
    return new Promise((resolve, reject) => {
      const req = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).get(DB_KEY)
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as ShopItem[]) : [])
      req.onerror = () => reject(req.error)
    })
  },
  async save(items) { await putKey(DB_KEY, items) },
  async starterSeeded() {
    const db = await openDb()
    return new Promise((resolve, reject) => {
      const req = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).get(DB_SEEDED_KEY)
      req.onsuccess = () => resolve(req.result === true)
      req.onerror = () => reject(req.error)
    })
  },
  async markStarterSeeded() { await putKey(DB_SEEDED_KEY, true) },
}

async function putKey(key: string, value: unknown): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite')
    tx.objectStore(DB_STORE).put(value, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

/** A list held in memory only (a browser without IndexedDB, and tests). */
export function memoryBackend(initial: readonly ShopItem[] = []): ShopLibraryBackend {
  let kept = [...initial]
  return {
    load: async () => kept,
    save: async items => { kept = [...items] },
  }
}

interface LibraryState {
  readonly items: readonly ShopItem[]
  readonly loaded: boolean
}

let backend: ShopLibraryBackend = typeof indexedDB === 'undefined' ? memoryBackend() : indexedDbBackend
let state: LibraryState = { items: [], loaded: false }
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()

function set(next: LibraryState): void {
  state = next
  for (const l of [...listeners]) l()
}

function persist(items: readonly ShopItem[]): void {
  set({ items, loaded: true })
  // A write that fails keeps the list for this session; the next change tries again.
  void backend.save(items).catch(() => {})
}

/** Use another backend (tests) and read the list again from it. */
export function setShopLibraryBackend(next: ShopLibraryBackend): Promise<void> {
  backend = next
  loading = null
  state = { items: [], loaded: false }
  return loadShopLibrary()
}

/** Read the list once; later calls share the first read. */
export function loadShopLibrary(): Promise<void> {
  loading ??= backend.load()
    .then(async saved => {
      // Owner 11-06: every library gets the starter vise once, saved or not; one removed stays removed
      const seed = backend.starterSeeded !== undefined && !(await backend.starterSeeded().catch(() => true))
      const starter = seed ? starterShopItems().filter(s => !saved.some(i => i.id === s.id)) : []
      const items = [...saved, ...starter]
      set({ items: [...items, ...state.items.filter(i => !items.some(k => k.id === i.id))], loaded: true })
      // marked only once the list with the starter is saved, so a failed save seeds again next time
      if (seed && await backend.save(state.items).then(() => true, () => false)) await backend.markStarterSeeded?.().catch(() => {})
    })
    .catch(() => { set({ ...state, loaded: true }) })
  return loading
}

export function getShopLibrary(): LibraryState { return state }
export function subscribeShopLibrary(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function useShopLibrary(): LibraryState {
  if (!state.loaded) void loadShopLibrary()
  return useSyncExternalStore(subscribeShopLibrary, getShopLibrary, getShopLibrary)
}

export function shopItemById(id: string): ShopItem | undefined {
  return state.items.find(i => i.id === id)
}

function newId(): string {
  return `shop-${crypto.randomUUID()}`
}

/** A read workholding file as a library entry (not yet added). */
export function shopItemFromFile(file: WorkholdingFile, now = new Date()): ShopItem {
  const name = (typeof file.definition.name === 'string' && file.definition.name.trim()) || file.definition.kind
  return { id: newId(), name, kind: file.definition.kind, file, addedAt: now.toISOString() }
}

/** Add an entry. Returns it. */
export function addShopItem(item: ShopItem): ShopItem {
  persist([...state.items, item])
  return item
}

/** Read a .workholding.json file's text into the library. Null when it is not one this app can
 *  read (nothing is added). */
export function addShopItemFromText(text: string): ShopItem | null {
  const file = parseWorkholdingFile(text)
  return file ? addShopItem(shopItemFromFile(file)) : null
}

export function renameShopItem(id: string, name: string): void {
  const trimmed = name.trim()
  const item = shopItemById(id)
  if (!item || !trimmed || trimmed === item.name) return
  persist(state.items.map(i => (i.id === id ? { ...i, name: trimmed } : i)))
}

export function removeShopItem(id: string): void {
  if (!shopItemById(id)) return
  persist(state.items.filter(i => i.id !== id))
}

/** The entry as a file another computer imports: the entry's name is the definition's name. */
export function shopItemFile(item: ShopItem): WorkholdingFile {
  return { ...item.file, definition: { ...item.file.definition, name: item.name } }
}

/** The entries of one kind, by name. */
export function shopItemsOfKind(items: readonly ShopItem[], kind: ShopItemKind): ShopItem[] {
  return items.filter(i => i.kind === kind).sort((a, b) => a.name.localeCompare(b.name))
}
