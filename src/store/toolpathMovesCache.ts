// C-10 (workflow review rank 6): generated toolpaths survive a reload.
//
// The browser blob (persistPartialize) leaves every operation's toolpathMoves out, because a job
// of generated moves would blow the localStorage quota, and the load census then turns each
// "ready" operation without moves back to "outdated" (CAM-12: green means a real toolpath). So a
// reload, or recovery after a crash, came back "0 of 13 generated", throwing away minutes of
// generation. This is the other home for those moves: IndexedDB, keyed by project and operation,
// each entry tagged with the generationFingerprint the moves were made under. A reload puts back
// only moves whose fingerprint is still the operation's own, so nothing stale turns green.
//
// Fire-and-forget, like the model-body display cache: no IndexedDB (tests, private windows, a
// full quota) only means the operations stay "outdated" and Generate makes them again.
import type { Operation, Project, ToolpathMove } from '../types'

const DB_NAME = 'liencam-toolpath-moves'
const STORE = 'moves'
const VERSION = 1

export interface CachedMoves {
  readonly fingerprint: string
  readonly moves: ToolpathMove[]
}

let dbPromise: Promise<IDBDatabase> | null = null
let lastOpIds = ''

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('no IndexedDB')); return }
    const req = indexedDB.open(DB_NAME, VERSION)
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  dbPromise.catch(() => { dbPromise = null })
  return dbPromise
}

const keyOf = (projectId: string, opId: string) => `${projectId}/${opId}`

async function put(key: string, value: CachedMoves): Promise<void> {
  const db = await openDB()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(value, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

async function get(key: string): Promise<CachedMoves | null> {
  const db = await openDB()
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key)
    req.onsuccess = () => resolve((req.result as CachedMoves | undefined) ?? null)
    req.onerror = () => reject(req.error)
  })
}

/** Drop the entries of `projectId` whose operation is no longer in `keep`. */
async function prune(projectId: string, keep: ReadonlySet<string>): Promise<void> {
  const db = await openDB()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    const range = IDBKeyRange.bound(`${projectId}/`, `${projectId}/￿`)
    const req = tx.objectStore(STORE).openKeyCursor(range)
    req.onsuccess = () => {
      const cursor = req.result
      if (!cursor) return
      const opId = String(cursor.key).slice(projectId.length + 1)
      if (!keep.has(opId)) tx.objectStore(STORE).delete(cursor.key)
      cursor.continue()
    }
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

/** Where the moves live: IndexedDB in the app; a test can hand in its own. */
export interface ToolpathMovesBackend {
  put(key: string, value: CachedMoves): Promise<void>
  get(key: string): Promise<CachedMoves | null>
  prune(projectId: string, keep: ReadonlySet<string>): Promise<void>
}

let backend: ToolpathMovesBackend = { put, get, prune }

export function setToolpathMovesBackend(next: ToolpathMovesBackend): void {
  backend = next
  lastOpIds = ''
}

/** A ready operation whose moves can be kept: real moves, made under a known fingerprint. */
function keepable(op: Operation): op is Operation & { toolpathMoves: ToolpathMove[]; generationFingerprint: string } {
  return op.status === 'ready' && Array.isArray(op.toolpathMoves) && op.toolpathMoves.length > 0
    && typeof op.generationFingerprint === 'string' && op.generationFingerprint.length > 0
}

// the moves arrays already written (a store change that leaves an op's moves alone writes nothing)
const written = new WeakSet<object>()

// Speed S5 A2: a moves list whose copy a worker holds (toolpathMovesHold.ts) is written by that
// worker, so the structured clone of a large toolpath leaves the page. Same key, same entry.
type OffPageWriter = (key: string, fingerprint: string) => Promise<void>
const offPageWriters = new WeakMap<object, OffPageWriter>()
export function registerOffPageMoveWriter(moves: readonly ToolpathMove[], write: OffPageWriter): void {
  offPageWriters.set(moves, write)
}
/** The app's own IndexedDB write, for the worker that holds the moves. */
export function writeCachedMoves(key: string, value: CachedMoves): Promise<void> {
  return put(key, value)
}

/** Write every ready operation's new moves, and forget operations that are gone. */
export function rememberToolpathMoves(project: Pick<Project, 'id' | 'setups'>): Promise<void> {
  const writes: Promise<void>[] = []
  const ids: string[] = []
  for (const setup of project.setups ?? []) {
    for (const op of setup.operations ?? []) {
      ids.push(op.id)
      if (!keepable(op) || written.has(op.toolpathMoves)) continue
      written.add(op.toolpathMoves)
      const key = keyOf(project.id, op.id)
      const value: CachedMoves = { fingerprint: op.generationFingerprint, moves: op.toolpathMoves }
      const offPage = backend.put === put ? offPageWriters.get(op.toolpathMoves) : undefined
      writes.push(offPage ? offPage(key, value.fingerprint).catch(() => backend.put(key, value)) : backend.put(key, value))
    }
  }
  const idKey = `${project.id}:${ids.join(',')}`
  if (idKey !== lastOpIds) {
    lastOpIds = idKey
    writes.push(backend.prune(project.id, new Set(ids)))
  }
  return Promise.all(writes).then(() => undefined, () => undefined)
}

/** The operations a reload turned "outdated" only because their moves were not in the blob. */
export function opsAwaitingMoves(project: Pick<Project, 'setups'>): Operation[] {
  return (project.setups ?? []).flatMap(s => s.operations ?? []).filter(op =>
    op.status === 'outdated' && op.outdatedReason?.kind === 'no-toolpath'
    && typeof op.generationFingerprint === 'string' && op.generationFingerprint.length > 0)
}

/** The kept moves for each operation awaiting them whose fingerprint is still its own. */
export async function recallToolpathMoves(project: Pick<Project, 'id' | 'setups'>): Promise<Map<string, ToolpathMove[]>> {
  const found = new Map<string, ToolpathMove[]>()
  for (const op of opsAwaitingMoves(project)) {
    try {
      const cached = await backend.get(keyOf(project.id, op.id))
      if (cached && cached.fingerprint === op.generationFingerprint && Array.isArray(cached.moves) && cached.moves.length > 0) {
        found.set(op.id, cached.moves)
        written.add(cached.moves)
      }
    } catch {
      return found
    }
  }
  return found
}

/** `project` with the recalled moves put back: each of those operations is ready again. */
export function withRecalledMoves<P extends Pick<Project, 'setups'>>(project: P, moves: ReadonlyMap<string, ToolpathMove[]>): P {
  if (moves.size === 0) return project
  let changed = false
  const setups = project.setups.map(setup => {
    let touched = false
    const operations = setup.operations.map(op => {
      const kept = moves.get(op.id)
      if (!kept || op.status !== 'outdated' || op.outdatedReason?.kind !== 'no-toolpath') return op
      touched = true
      const { outdatedReason: _reason, ...rest } = op
      void _reason
      return { ...rest, status: 'ready' as const, toolpathMoves: kept }
    })
    if (!touched) return setup
    changed = true
    return { ...setup, operations }
  })
  return changed ? { ...project, setups } : project
}
