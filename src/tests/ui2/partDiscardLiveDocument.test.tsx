// Discard in the part editor crashed the app (React "maximum update depth", 11-04): Discard put the
// part's document back while the part's editor was still mounted. The holder's generation bump
// remounts that editor, and the old mount's unmount wrote its own (edited) document back on top of
// the restore, which bumped again, remounted the fresh mount, and so on. Discard must leave the
// document as it opened, with one remount, whatever the old mount does on its way out.
// Option C (11-05, rule 7 repin): Discard is now Revert part, which does the same restore and then
// opens the part again (it stays in the part instead of closing it).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from '@testing-library/react'
import { useCamStore } from '../../store'
import type { ImportedGeometry } from '../../types'
import { FeatureDag } from '../../doc/dag'
import { createDocumentArchive } from '../../doc/persist'
import {
  collectDocumentArchive, getDocumentGeneration, registerLiveDocument, resetDocumentHolder, stashLoadedDocument,
} from '../../doc/documentHolder'
import { openPartId, openPartVisit } from '../../ui2/model/openPart'
import { revertPart } from '../../ui2/model/partActions'

const base = useCamStore.getState()
const ID = 'm-bracket'
const dagOf = (height: number) => {
  const dag = new FeatureDag()
  dag.insertNode({ id: 'F1', kind: 'feature', payload: { opType: 'extrude', height } })
  return dag
}
const archiveOf = (height: number) => createDocumentArchive({ dag: dagOf(height), elementMapDeltas: [] })
const same = (a: Uint8Array | undefined, b: Uint8Array) => a !== undefined && a.length === b.length && a.every((v, i) => v === b[i])

beforeEach(() => {
  resetDocumentHolder()
  const body = { id: 'g-bracket', name: 'Bracket body', filename: 'Bracket', type: 'mesh', format: 'model', loaded: true, modelItemId: ID, modelBody: { bodyId: 'b1' } } as unknown as ImportedGeometry
  useCamStore.setState({
    project: { ...base.project, modelItems: [{ id: ID, name: 'Bracket', documentState: 'saved' }], geometry: [body] } as never,
    activeSketch: null, workspace: 'cam', activeModelItemId: null,
    requestConfirm: vi.fn(async () => true),
    openModelItem: vi.fn(async (id: string) => { useCamStore.setState({ workspace: 'part', activeModelItemId: id }) }),
  } as never)
})
afterEach(() => { resetDocumentHolder(); useCamStore.setState(base, true) })

describe('Revert part with the part editor mounted', () => {
  it('keeps the document as it opened: the old mount\'s unmount does not write its edits back', async () => {
    const original = archiveOf(5)
    stashLoadedDocument(original, ID)
    // the part editor mounts on the open document and registers its live collector
    let height = 5
    const unmountOld = registerLiveDocument(() => ({ dag: dagOf(height), elementMapDeltas: [] }), ID, true)
    act(() => { useCamStore.setState({ workspace: 'part', activeModelItemId: ID }) })
    expect(openPartId()).toBe(ID)
    expect(same(openPartVisit()?.archive, original)).toBe(true)
    // an edit in the editor
    height = 99
    const before = getDocumentGeneration(ID)
    let done = false
    await act(async () => { done = await revertPart() })
    expect(done).toBe(true)
    // it stays in the part
    expect(openPartId()).toBe(ID)
    // the bump remounts the editor: React runs the old mount's cleanup now
    unmountOld()
    expect(same(collectDocumentArchive(ID), original)).toBe(true)
    // one remount, not a chain of them
    expect(getDocumentGeneration(ID)).toBe(before + 1)
  })
})
