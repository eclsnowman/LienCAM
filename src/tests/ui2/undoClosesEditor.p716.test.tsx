// @vitest-environment jsdom
//
// P7-16 (WO-3523, the owner 11-13: "Undo with an editor open cancels the editor first, with nothing
// stuck"). Before: Ctrl+Z with the new operation card open undid the project change behind it and
// left the card up; in Design, Undo removed features under a running feature card. Now Undo with an
// editor open closes that editor (as Esc does) and changes nothing else; the next Undo undoes the
// last change. Key route as shipped: the real Ui2Shell and a real keydown on the document.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { typedMock } from '../support/typedMock'

vi.mock('../../ui2/shell/hosts', async () => {
  const { createElement: el } = await import('react')
  const { typedMock: tm } = await import('../support/typedMock')
  const stand = (id: string) => () => el('div', { 'data-testid': id })
  return tm<typeof import('../../ui2/shell/hosts')>({
    MachineStatusHost: () => el('span', { 'data-testid': 'host-machine-status' }),
    ViewportHost: stand('host-viewport'),
    ModelWorkspaceHost: stand('host-model'),
    ControlWorkspaceHost: stand('host-control'),
    WindowHosts: () => el('div', { 'data-testid': 'host-windows' }),
    useAppWiring: () => {},
  })
})
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async () => {}),
  loadCachedSTL: vi.fn(async () => null),
  removeCachedSTL: vi.fn(async () => {}),
}))
vi.mock('../../lib/stepCache', () => typedMock<typeof import('../../lib/stepCache')>({
  cacheStep: vi.fn(async () => {}),
  loadCachedStep: vi.fn(async () => null),
  removeCachedStep: vi.fn(async () => {}),
}))

// jsdom's localStorage is broken under vitest's node launch flags (same shim as the D3 test).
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

const { useCamStore } = await import('../../store')
const { resetDocumentHolder, setDocumentStorage } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')
const { WorkspaceRegistryProvider, createDefaultRegistry } = await import('../../ui2/registry')
const { Ui2Shell } = await import('../../ui2/shell')
const { requestOperationCreate, cancelOperationCreate, useOperationCreateTarget } = await import('../../ui2/operation-card/createTarget')
const { stepActiveHistory } = await import('../../ui2/home/commands')
const { editorTakesUndo } = await import('../../ui2/shell/editorFirst')
const { closeModelEditor } = await import('../../ui2/model/editorFirst')
const { setModelPort, EMPTY_SNAPSHOT } = await import('../../ui2/model/modelPort')
const { sketchUndoFloor } = await import('../../components/model3d/runtime/useHistoryAndTree')

import type { ImportedGeometry, Setup } from '../../types'
import type { ModelPort, ModelSnapshot, RunningFeature } from '../../ui2/model/modelPort'

const state = () => useCamStore.getState()
const zero = { x: 0, y: 0, z: 0 }

function plainSetup(id: string): Setup {
  return {
    id, name: id,
    wcs: {
      id: `wcs-${id}`, label: 'G54', fixtureOffset: 54, fixtureOffsetOwner: 'setup',
      origin: { x: 0, y: 0, z: 18 }, stockId: 'plate',
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
    },
    stock: { type: 'rectangular', width: 125, height: 90, depth: 8, offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' },
    operations: [], notes: '',
  } as unknown as Setup
}

const plate = { id: 'fixture-plate', name: 'fixture-plate', format: 'stl', stockId: 'plate', position: { x: 0, y: 0, z: -8 }, rotation: zero,
  boundingBox: { min: zero, max: { x: 121, y: 86, z: 8 }, center: { x: 60.5, y: 43, z: 4 }, size: { x: 121, y: 86, z: 8 } } } as unknown as ImportedGeometry

function seed(): void {
  useCamStore.setState(st => ({ project: { ...st.project, geometry: [...st.project.geometry, plate] } }))
  state().addSetup(plainSetup('setup-1'))
  useCamStore.setState(st => ({ project: { ...st.project, activeSetupId: 'setup-1' }, workspace: 'cam' }))
  state().setViewerMode('toolpath')
}

const geo = () => state().project.geometry.find(g => g.id === 'fixture-plate')!
/** One project change to undo: a part move, as the Move gizmo's release writes it. */
const moveTo = (z: number) => act(() => { state().updateGeometryTransform('fixture-plate', { ...geo().position, z }, { ...geo().rotation }) })
const ctrlZ = () => act(() => { fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true }) })
const projectNow = () => JSON.stringify(state().project)

function mountShell() {
  return render(
    <WorkspaceRegistryProvider registry={createDefaultRegistry({ modules: {} })}>
      <Ui2Shell />
    </WorkspaceRegistryProvider>,
  )
}

/** A part editor port: a running feature card (or a pick) and the calls Esc would make. */
function fakeModelPort(open: { running?: boolean; pick?: boolean }) {
  const calls = { cancel: 0, cancelAction: 0, undo: 0 }
  const running = { kind: 'extrude', mode: 'create', titleKey: 'x' } as unknown as RunningFeature
  const port: ModelPort = {
    snapshot: () => ({ ...EMPTY_SNAPSHOT, running: open.running === true ? running : null }) as ModelSnapshot,
    subscribe: () => () => {},
    actions: {
      cancelAction: () => { calls.cancelAction++; if (open.pick === true) { open.pick = false; return true } return false },
      cancel: () => { calls.cancel++; open.running = false },
      undo: () => { calls.undo++ },
    },
  }
  return { port, calls, open }
}

beforeEach(() => {
  window.history.replaceState(null, '', '/?newui=1')
  setDocumentStorage(new InMemoryDocumentStorage())
  resetDocumentHolder()
  state().newProject()
  cancelOperationCreate()
  seed()
})
afterEach(() => { cleanup(); cancelOperationCreate() })

describe('P7-16: Undo with an editor open closes the editor first', () => {
  it('Toolpath: Ctrl+Z with the new operation card open closes the card and changes nothing else; the next Ctrl+Z undoes', () => {
    mountShell()
    moveTo(30.53)
    act(() => requestOperationCreate('contour_2d'))
    expect(useOperationCreateTarget.getState()).not.toBeNull()
    const before = projectNow()
    ctrlZ()
    expect(useOperationCreateTarget.getState()).toBeNull()
    expect(projectNow()).toBe(before)
    expect(geo().position.z).toBeCloseTo(30.53)
    // nothing stuck: the next press is the project's undo
    ctrlZ()
    expect(geo().position.z).toBeCloseTo(-8)
  })

  it('the app bar Undo and the Undo command take the same route', () => {
    moveTo(12)
    act(() => requestOperationCreate('pocket_2d'))
    const before = projectNow()
    act(() => stepActiveHistory('undo'))
    expect(useOperationCreateTarget.getState()).toBeNull()
    expect(projectNow()).toBe(before)
    act(() => stepActiveHistory('undo'))
    expect(geo().position.z).toBeCloseTo(-8)
  })

  it('a dialog open over the project: Ctrl+Z undoes nothing behind it', () => {
    mountShell()
    moveTo(30.53)
    act(() => state().openModal('settings'))
    const before = projectNow()
    ctrlZ()
    expect(projectNow()).toBe(before)
    expect(state().activeModal).toBe('settings')
    act(() => state().closeModal())
    ctrlZ()
    expect(geo().position.z).toBeCloseTo(-8)
  })

  it('no editor open: Ctrl+Z undoes as before', () => {
    mountShell()
    moveTo(5)
    expect(editorTakesUndo()).toBe(false)
    ctrlZ()
    expect(geo().position.z).toBeCloseTo(-8)
  })

  it('Design: a running feature card is cancelled, not undone under; a pick is left first; nothing open is not taken', () => {
    const card = fakeModelPort({ running: true })
    expect(closeModelEditor(card.port)).toBe(true)
    expect(card.calls.cancel).toBe(1)
    expect(card.calls.undo).toBe(0)
    expect(closeModelEditor(card.port)).toBe(false)
    const pick = fakeModelPort({ pick: true })
    expect(closeModelEditor(pick.port)).toBe(true)
    expect(pick.calls.cancel).toBe(0)
    expect(closeModelEditor(pick.port)).toBe(false)
  })

  it('Design through the app bar: Undo with a feature card open cancels it and does not step the part history', () => {
    const card = fakeModelPort({ running: true })
    const restore = setModelPort(card.port)
    try {
      act(() => { useCamStore.setState({ workspace: 'part' }) })
      act(() => stepActiveHistory('undo'))
      expect(card.calls.cancel).toBe(1)
      expect(card.open.running).toBe(false)
      expect(geo().position.z).toBeCloseTo(-8)
    } finally { restore() }
  })

  it('a sketch on a model plane undoes its own lines and stops at its start', () => {
    // a new sketch: the step that made it is part of the floor (removing it would leave the editor on nothing)
    expect(sketchUndoFloor({ created: true, history: { past: new Array(4).fill(null), future: [] } as never })).toBe(5)
    // a reopened sketch: the history as it opened
    expect(sketchUndoFloor({ created: false, history: { past: new Array(4).fill(null), future: [] } as never })).toBe(4)
  })
})
