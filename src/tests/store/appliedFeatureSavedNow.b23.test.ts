// B-23 (workflow review rank 6): a Fillet applied just before a reload came back missing. Every
// applied feature marks the part's document dirty, and autosave waited a second of quiet before
// writing it; a reload or crash inside that second lost the feature. Now the store writes the
// document as soon as a feature is applied, so the part comes back with it.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { Project } from '../../types'
import { installFakeIndexedDB, type FakeIndexedDBHandle } from '../helpers/fakeIndexedDB'

const { useCamStore } = await import('../../store')
const {
  resetDocumentHolder, setDocumentStorage, registerLiveDocument, startDocumentAutosave, documentIdForProject,
} = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage, readAutosaveSnapshot } = await import('../../doc/persist')
const { FeatureDag } = await import('../../doc/dag')

const PROJECT_ID = 'p-b23'
const ITEM = 'part-1'

function dag(features: string[]): InstanceType<typeof FeatureDag> {
  const d = new FeatureDag()
  for (const id of features) d.insertNode({ id, kind: 'feature', payload: { opType: id === 'F1' ? 'extrude' : 'fillet', height: 10 } })
  return d
}

let idb: FakeIndexedDBHandle
let storage: InstanceType<typeof InMemoryDocumentStorage>

beforeEach(() => {
  idb = installFakeIndexedDB()
  resetDocumentHolder()
  storage = new InMemoryDocumentStorage()
  setDocumentStorage(storage)
  useCamStore.setState(s => ({ project: { ...s.project, id: PROJECT_ID, modelItems: [{ id: ITEM, name: 'Part 1', documentState: 'empty' }] } as Project }))
})

afterEach(() => {
  vi.useRealTimers()
  idb.restore()
})

describe('B-23: an applied feature is saved before a reload can lose it', () => {
  it('the Fillet is in the durable document at once, inside the autosave quiet second', async () => {
    vi.useFakeTimers()
    const documentId = documentIdForProject(PROJECT_ID, ITEM)
    startDocumentAutosave({ documentId }, ITEM)
    registerLiveDocument(() => ({ dag: dag(['F1', 'F2']), elementMapDeltas: [] }), ITEM)
    useCamStore.getState().markModelItemDocumentDirty(ITEM)
    // a reload 10 ms after Apply: before the fix nothing was durable until 1000 ms
    await vi.advanceTimersByTimeAsync(10)
    const saved = await readAutosaveSnapshot(storage, documentId)
    expect(saved?.unclean).toBe(true)
  })
})
