// @vitest-environment jsdom
//
// Architect order B (11-03): Discard asks first only when the part changed. On a real model part it
// still asked every time (11-04): loading the part's document into the editor counted as an edit and
// re-wrote its bytes, so the part never looked "as it opened". What the part is as it opened is now
// taken once the open finishes; a real edit after that still asks.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from '@testing-library/react'
import { useCamStore } from '../../store'
import { FeatureDag } from '../../doc/dag'
import { createDocumentArchive, InMemoryDocumentStorage } from '../../doc/persist'
import {
  markDocumentDirty, registerLiveDocument, resetDocumentHolder, setDocumentStorage, startDocumentAutosave, stashLoadedDocument,
} from '../../doc/documentHolder'
import { EMPTY_SNAPSHOT, setModelPort } from '../../ui2/model/modelPort'
import { endPartOpening, enterFlatPartSketch, openModelWithProgress, partOpening } from '../../ui2/model/partOpening'
import { openPartId } from '../../ui2/model/openPart'
import { openPartChanged } from '../../ui2/model/partChanges'
import * as runtime from '../../components/model3d/runtime/modelRuntimeTools'
import { workbenchText } from '../../components/model3d/runtime/workbenchBasics'

const base = useCamStore.getState()
const ID = 'm-bracket'
const dagOf = (id: string) => { const d = new FeatureDag(); d.insertNode({ id, kind: 'feature', payload: { opType: 'extrude', height: 5 } }); return d }

beforeEach(() => {
  resetDocumentHolder()
  setDocumentStorage(new InMemoryDocumentStorage())
  useCamStore.setState(s => ({ workspace: 'cam', activeModelItemId: null, activeSketch: null, project: { ...s.project, modelItems: [{ id: ID, name: 'Bracket', documentState: 'saved' }] } }) as never)
})
afterEach(() => { endPartOpening(); vi.useRealTimers(); vi.restoreAllMocks(); resetDocumentHolder(); setDocumentStorage(null); useCamStore.setState(base, true) })

describe('Discard on a model part that was only opened', () => {
  it('does not count the document load as a change; a real edit still does', () => {
    // the file's bytes, held until the editor mounts
    stashLoadedDocument(createDocumentArchive({ dag: dagOf('F1'), elementMapDeltas: [] }), ID)
    const ready = workbenchText('SolidsWorkbenchPage.ready')
    const spy = vi.spyOn(runtime, 'getModelRuntimeState').mockReturnValue({ mounted: false, status: 'booting', busy: false, mode: null, picking: false, sections: [] })
    let loading = true
    setModelPort({ snapshot: () => (loading ? { ...EMPTY_SNAPSHOT, loading: true } : EMPTY_SNAPSHOT), subscribe: () => () => {}, actions: {} })
    vi.useFakeTimers()
    act(() => { openModelWithProgress('Bracket', ID, () => { useCamStore.setState({ workspace: 'part', activeModelItemId: ID }) }) })
    expect(openPartId()).toBe(ID)
    // the editor mounts and loads the document: its own bytes, and the load marks the document dirty
    let live = dagOf('F1-loaded')
    registerLiveDocument(() => ({ dag: live, elementMapDeltas: [] }), ID, true)
    startDocumentAutosave({ documentId: 'doc-bracket', debounceMs: 0 }, ID)
    markDocumentDirty(ID)
    spy.mockReturnValue({ mounted: true, status: ready, busy: false, mode: null, picking: false, sections: [] })
    loading = false
    act(() => { vi.advanceTimersByTime(150) })
    expect(partOpening()).toBeNull()
    expect(openPartChanged()).toBe(false)
    // part editor audit (11-04): entering a sketch marks the document dirty without changing it;
    // with the part's bytes to compare that is not a change (repinned: the edit below now changes
    // the document, as a real edit does, instead of only marking it dirty)
    markDocumentDirty(ID)
    expect(openPartChanged()).toBe(false)
    // an edit after the open
    live = dagOf('F2')
    markDocumentDirty(ID)
    expect(openPartChanged()).toBe(true)
  })
})

describe('part editor audit: a flat part opens straight into its sketch', () => {
  const row = (id: string, kind: 'sketch' | 'feature' | 'datum', extra: Record<string, unknown> = {}) =>
    ({ id, kind, name: id, suppressed: false, inheritedSuppressed: false, rolledBack: false, hidden: false, degraded: false, genesis: false, ...extra })
  const port = (features: ReturnType<typeof row>[], bodies: number) => {
    const edited: string[] = []
    return { edited, port: { snapshot: () => ({ ...EMPTY_SNAPSHOT, features, bodies: Array.from({ length: bodies }, (_, i) => ({ id: `b${i}` })) }) as never,
      subscribe: () => () => {}, actions: { editFeature: (id: string) => { edited.push(id) } } } }
  }
  it('enters the last sketch of a part with no body', () => {
    const p = port([row('xy', 'datum', { genesis: true }), row('s1', 'sketch'), row('s2', 'sketch'), row('s3', 'sketch', { suppressed: true })], 0)
    expect(enterFlatPartSketch(p.port)).toBe(true)
    expect(p.edited).toEqual(['s2'])
  })
  it('leaves a part with a body, or one with no sketch yet, as it opened', () => {
    const solid = port([row('s1', 'sketch'), row('e1', 'feature')], 1)
    expect(enterFlatPartSketch(solid.port)).toBe(false)
    const empty = port([row('xy', 'datum', { genesis: true })], 0)
    expect(enterFlatPartSketch(empty.port)).toBe(false)
    expect([...solid.edited, ...empty.edited]).toEqual([])
  })
})
