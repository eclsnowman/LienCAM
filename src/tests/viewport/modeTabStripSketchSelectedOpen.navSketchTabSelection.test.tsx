// @vitest-environment jsdom
//
// NAV-SKETCH-TAB-SELECTION (GEO-UNIFY Stage 5, NAV-PARITY-AUDIT Gap 1): the
// sketch-side mirror of UI-EDIT-MODEL-FROM-BODY (see
// modeTabStripSelectedModelOpen.uiEditModelFromBody.test.tsx for the Model
// tab's own version of this suite). When the current CAM selection is a
// sketchable Geometry row, clicking the mode strip's Sketch tab opens THAT
// part's sketch instead of a generic project-wide chooser or whatever was
// last open:
//   - exactly one sketch-editable layer on the selected part -> auto-open it
//   - 2+ sketch-editable layers -> the existing SketchEntryModal opens,
//     PRE-FILTERED to just that part's layers
//   - no usable selection -> today's unchanged behavior
//
// Same App-level mock harness as the Model-tab suite (Viewport stubbed — no
// WebGL in jsdom; SolidsWorkbenchPage a thin mount stub) so the real
// ModeTabStrip + real store wiring is exercised end to end.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { typedMock } from '../support/typedMock'



// The Design Tree panel ALSO renders every geometry row's name, so a bare
// screen.getByText('bracket.dxf') is ambiguous once both the tree and the
// chooser are mounted — scope chooser-list assertions to its own modal.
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

const BBOX = {
  min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 0 },
  size: { x: 10, y: 10, z: 0 }, center: { x: 5, y: 5, z: 0 },
}

function dxfGeo(id: string, name: string, layers2d: ImportedGeometry['layers2d']): ImportedGeometry {
  return {
    id, name, filename: name, type: 'curves_2d', format: 'dxf',
    boundingBox: BBOX,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
    layers2d,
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

// Owner 2026-10-28 F6 / WO-3463: one part editor replaces the Classic layer chooser.
async function enter() { render(<App />); await act(async () => { fireEvent.click(screen.getByTestId('ui2-tab-design')) }) }
function seed(selected: string | null, layers: ImportedGeometry['layers2d']) {
  act(() => { useCamStore.setState(s => ({ project: { ...s.project, geometry: [dxfGeo('gA', 'bracket.dxf', layers)] },
    viewer: { ...s.viewer, selectedGeometryId: selected } })) })
}
describe('New UI Design selected drawing entry', () => {
  it('a selected single layer drawing opens its own part without a chooser', async () => {
    seed('gA', [{ id: 'L1', name: 'outline', color: '#fff', visible: true }]); await enter()
    expect(st().workspace).toBe('part')
    expect(st().project.geometry[0].id).toBe('gA')
    expect(st().project.geometry[0].partItemId).toBe(st().activeModelItemId)
    expect(st().project.geometry[0].layers2d!.map(l => l.id)).toEqual(['L1'])
    expect(screen.queryByTestId('sketch-entry-pick-existing')).toBeNull()
  })
  it('a selected multilayer drawing opens one part preserving all its layers', async () => {
    seed('gA', [{ id: 'L1', name: 'outline', color: '#fff', visible: true }, { id: 'L2', name: 'holes', color: '#fff', visible: true }]); await enter()
    expect(st().workspace).toBe('part')
    expect(st().project.modelItems).toHaveLength(1)
    expect(st().project.geometry[0].layers2d!.map(l => l.id)).toEqual(['L1', 'L2'])
    expect(screen.queryByTestId('sketch-entry-pick-existing')).toBeNull()
  })
  it('no selection shows Design home without guessing or creating a part', async () => {
    seed(null, [{ id: 'L1', name: 'outline', color: '#fff', visible: true }]); await enter()
    expect(st().activeModelItemId).toBeNull()
    expect(st().project.modelItems ?? []).toEqual([])
    expect(screen.getByTestId('design-home')).toBeTruthy()
  })
  it('a selected drawing keeps a locked layer locked in the part editor', async () => {
    seed('gA', [{ id: 'L1', name: 'locked outline', color: '#fff', visible: true, locked: true }]); await enter()
    expect(st().workspace).toBe('part')
    expect(st().project.geometry[0].layers2d![0].locked).toBe(true)
    expect(st().project.geometry[0].id).toBe('gA')
  })
})
