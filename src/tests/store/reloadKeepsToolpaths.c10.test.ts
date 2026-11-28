// @vitest-environment jsdom
// C-10 (workflow review rank 6): after a reload, or recovery from "Previous session ended
// unexpectedly", a job with 13 generated operations came back "0 of 13 generated": the browser
// blob leaves every operation's moves out (quota), and the load census turns a ready operation
// without moves back to outdated. Now the moves are kept in IndexedDB as they are made and come
// back on load, only where the operation's generation fingerprint still matches.
import { readFileSync } from 'node:fs'
import { describe, expect, it, beforeEach } from 'vitest'
import type { Operation, Project, ToolpathMove } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const store = await import('../../store')
const { useCamStore, persistPartialize, persistMerge } = store
/** What the app runs after hydration (none before C-10: nothing was put back). */
const restoreKeptToolpathMoves = async (): Promise<number> =>
  typeof store.restoreKeptToolpathMoves === 'function' ? store.restoreKeptToolpathMoves() : 0
const { setToolpathMovesBackend, rememberToolpathMoves } = await import('../../store/toolpathMovesCache')
const { migrateProjectData } = await import('../../store/migrations/projectMigrations')
type Kept = { fingerprint: string; moves: ToolpathMove[] }

const kept = new Map<string, Kept>()
setToolpathMovesBackend({
  put: async (key, value) => { kept.set(key, structuredClone(value)) },
  get: async key => kept.get(key) ?? null,
  prune: async (projectId, keep) => { for (const k of [...kept.keys()]) if (k.startsWith(`${projectId}/`) && !keep.has(k.slice(projectId.length + 1))) kept.delete(k) },
})

const MOVES: ToolpathMove[] = [
  { type: 'rapid', x: 0, y: 0, z: 5 }, { type: 'feed', x: 0, y: 0, z: -1, feed: 300 }, { type: 'feed', x: 20, y: 0, z: -1, feed: 800 },
]

/** The Fixture Plate sample with its first two operations generated (ready, moves, fingerprint)
 *  and the rest not. */
function generatedProject(): Project {
  const p = migrateProjectData(JSON.parse(readFileSync('examples/01-fixture-plate/fixture-plate.camproject', 'utf8')))
  let n = 0
  const setups = p.setups.map(s => ({ ...s, operations: s.operations.map((op): Operation => {
    n += 1
    return n <= 2 ? { ...op, status: 'ready', toolpathMoves: MOVES.map(m => ({ ...m, x: m.x + n })), generationFingerprint: `fp-${op.id}`, outdatedReason: undefined }
      : { ...op, status: 'outdated', toolpathMoves: undefined, generationFingerprint: undefined, outdatedReason: { kind: 'interrupted' } }
  }) }))
  return { ...p, setups }
}

const ops = () => useCamStore.getState().project.setups.flatMap(s => s.operations)

/** A browser reload: the blob persistPartialize writes, read back through persistMerge. */
function reload(): void {
  const blob = JSON.parse(JSON.stringify(persistPartialize(useCamStore.getState())))
  useCamStore.setState(persistMerge(blob, useCamStore.getState()), true)
}

beforeEach(() => { kept.clear() })

describe('C-10: generated toolpaths survive a reload', () => {
  it('the blob carries no moves, so the load census alone turns the ops outdated', async () => {
    useCamStore.setState(s => ({ project: generatedProject(), toolLibrary: s.toolLibrary }))
    reload()
    const [a, b] = ops()
    expect(a.status).toBe('outdated')
    expect(a.outdatedReason?.kind).toBe('no-toolpath')
    expect(b.toolpathMoves).toBeUndefined()
  })

  it('kept moves come back on load: the ops are ready with the moves they had', async () => {
    useCamStore.setState({ project: generatedProject() })
    await rememberToolpathMoves(useCamStore.getState().project)
    const before = ops().slice(0, 2).map(op => op.toolpathMoves)
    reload()
    // before the fix: 0 restored, both outdated
    expect(await restoreKeptToolpathMoves()).toBe(2)
    const [a, b] = ops()
    expect(a.status).toBe('ready')
    expect(a.outdatedReason).toBeUndefined()
    expect([a.toolpathMoves, b.toolpathMoves]).toEqual(before)
  })

  it('moves made under another fingerprint stay out: the op stays outdated', async () => {
    useCamStore.setState({ project: generatedProject() })
    await rememberToolpathMoves(useCamStore.getState().project)
    const first = ops()[0].id
    const [key] = [...kept.keys()].filter(k => k.endsWith(`/${first}`))
    kept.set(key, { ...kept.get(key)!, fingerprint: 'an older generation' })
    reload()
    expect(await restoreKeptToolpathMoves()).toBe(1)
    expect(ops()[0].status).toBe('outdated')
    expect(ops()[1].status).toBe('ready')
  })

  it('a deleted operation leaves nothing kept behind', async () => {
    useCamStore.setState({ project: generatedProject() })
    await rememberToolpathMoves(useCamStore.getState().project)
    expect(kept.size).toBe(2)
    const gone = ops()[0].id
    const p = useCamStore.getState().project
    await rememberToolpathMoves({ ...p, setups: p.setups.map(s => ({ ...s, operations: s.operations.filter(op => op.id !== gone) })) })
    expect([...kept.keys()].some(k => k.endsWith(`/${gone}`))).toBe(false)
    expect(kept.size).toBe(1)
  })
})
