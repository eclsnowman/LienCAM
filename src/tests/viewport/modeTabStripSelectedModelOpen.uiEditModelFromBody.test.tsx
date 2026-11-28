// @vitest-environment jsdom
//
// UI-EDIT-MODEL-FROM-BODY (Operator navigation-law addendum): when the current
// Design Tree/CAM selection is a model-origin geometry row (has a
// modelItemId resolving to a REAL Model Item), clicking the mode strip's
// "Model" tab opens THAT item's editor (openModelItem) instead of whatever
// was last edited. A non-model selection or no selection keeps today's
// unchanged behavior (setWorkspace('part') alone, activeModelItemId untouched).
//
// Same App-level mock harness as tabStripModelDefault.ui77.test.tsx (Viewport
// stubbed — no WebGL in jsdom; SolidsWorkbenchPage a thin mount stub) so the
// real ModeTabStrip + real store wiring is exercised end to end.
//
// WO-2707 repin (WO-2700 154b13a79, owner 10-09 'Keep it'): the plain Model tab
// now always opens the New Model dialog and never acts on the selection or the
// last-edited item. Opening the SELECTED body's own item is the operator's
// explicit Edit Model on that body's setup-tree row (model-edit-btn-<item>),
// which calls the same openModelItem. The "selection ignored / stale id" cases
// now pin that the tab leaves workspace, active item and selection untouched.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { typedMock } from '../support/typedMock'



const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

vi.mock('../../components/viewport/Viewport', () => typedMock<typeof import('../../components/viewport/Viewport')>({
  Viewport: () => <div data-testid="viewport-stub" />,
}))

vi.mock('../../components/model3d/runtime/ModelSceneRuntime', () => typedMock<typeof import('../../components/model3d/runtime/ModelSceneRuntime')>({
  ModelSceneRuntime: () => <div data-testid="solids-workbench-status">Ready</div>,
}))

const { default: App } = await import('../../App')
const { useCamStore } = await import('../../store')
type ImportedGeometry = import('../../types').ImportedGeometry

const { closeOpenPart } = await import('../../ui2/model/openPart')
const st = () => useCamStore.getState()

function modelGeo(id: string, modelItemId: string, name: string): ImportedGeometry {
  return {
    id, name, filename: name, type: 'brep', format: 'model',
    boundingBox: {
      min: { x: 0, y: 0, z: 0 }, max: { x: 1, y: 1, z: 1 },
      size: { x: 1, y: 1, z: 1 }, center: { x: 0.5, y: 0.5, z: 0.5 },
    },
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
    modelItemId,
    modelBody: {
      ref: { bodyId: `${id}-body`, stableIds: [`${id}-body:F0`], version: 1 },
      display: {
        positions: [0, 0, 0, 1, 0, 0, 1, 1, 0], normals: [0, 0, 1, 0, 0, 1, 0, 0, 1],
        indices: [0, 1, 2], edgePositions: [], edgeOffsets: [0],
        bbox: { min: [0, 0, 0], max: [1, 1, 1] },
      },
    },
  }
}

beforeEach(() => {
  closeOpenPart()
  window.history.pushState(null, '', '/')
  act(() => {
    st().newProject()
    useCamStore.setState({ workspace: 'cam' })
  })
})

afterEach(() => {
  cleanup()
  window.history.pushState(null, '', '/')
})

// Owner 2026-10-28 F6 / WO-3463: Design opens the selected editable part (11-03 ruling).
async function showDesign() { render(<App />); await act(async () => { fireEvent.click(screen.getByTestId('ui2-tab-design')) }) }
function items() { return [
  { id: 'item-a', name: 'Item A', documentState: 'empty' as const },
  { id: 'item-b', name: 'Item B', documentState: 'empty' as const },
] }
describe('New UI Design selected model entry', () => {
  it('opens the selected body own item rather than the previously edited item', async () => {
    act(() => { useCamStore.setState(s => ({ project: { ...s.project,
      geometry: [modelGeo('gA1', 'item-a', 'Bracket'), modelGeo('gB1', 'item-b', 'Gusset')], modelItems: items(),
    }, viewer: { ...s.viewer, selectedGeometryId: 'gA1' }, activeModelItemId: 'item-b' })) })
    await showDesign()
    expect(st().workspace).toBe('part')
    expect(st().activeModelItemId).toBe('item-a')
  })
  it('no selection shows Design home without creating or guessing an item', async () => {
    act(() => { useCamStore.setState(s => ({ project: { ...s.project, modelItems: items() } })) })
    await showDesign()
    expect(st().activeModal).toBeNull()
    expect(st().activeModelItemId).toBeNull()
    expect(st().project.modelItems).toHaveLength(2)
    expect(screen.getByTestId('design-home')).toBeTruthy()
  })
  it('an uneditable row does not open a different model item', async () => {
    act(() => { useCamStore.setState(s => ({ project: { ...s.project,
      geometry: [{ ...modelGeo('g1', 'missing', 'Drawing'), format: 'dxf', modelItemId: undefined }], modelItems: items(),
    }, viewer: { ...s.viewer, selectedGeometryId: 'g1' } })) })
    await showDesign()
    expect(st().activeModal).toBeNull()
    expect(st().activeModelItemId).toBeNull()
    expect(st().viewer.selectedGeometryId).toBe('g1')
  })
  it('a stale model item reference never opens an unrelated item', async () => {
    act(() => { useCamStore.setState(s => ({ project: { ...s.project,
      geometry: [modelGeo('gA1', 'ghost-item', 'Bracket')], modelItems: items(),
    }, viewer: { ...s.viewer, selectedGeometryId: 'gA1' } })) })
    await showDesign()
    expect(st().activeModal).toBeNull()
    expect(st().activeModelItemId).toBeNull()
    expect(st().viewer.selectedGeometryId).toBe('gA1')
  })
})
