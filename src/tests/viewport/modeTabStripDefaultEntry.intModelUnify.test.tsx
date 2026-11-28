import { editModelPart } from '../support/newUiModel'
// @vitest-environment jsdom
//
// INT-MODEL-UNIFY: real click-through proof (real App, real ModeTabStrip,
// real store) that the plain Model tab entry (no selection) now resolves
// through enterModelWorkspace instead of a bare setWorkspace('part'). The
// store-level resolution matrix itself is proven directly in
// enterModelWorkspace.intModelUnify.test.ts; this file proves the WIRING --
// that the real tab click reaches it -- mirroring
// tabStripModelDefault.ui77.test.tsx's own mock harness.
// WO-2707: since WO-2700 (154b13a79) the tab reaches the New Model dialog
// instead; see the repin note above the first describe.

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

const { closeOpenPart } = await import('../../ui2/model/openPart')
const st = () => useCamStore.getState()

beforeEach(() => {
  closeOpenPart()
  window.history.pushState(null, '', '/')
  act(() => {
    st().newProject()
    useCamStore.setState({ workspace: 'cam', activeModal: null })
  })
})

afterEach(() => {
  cleanup()
  window.history.pushState(null, '', '/')
})

// Owner 2026-10-28 F6 / WO-3463: port item identity and no-implicit-creation facts to Design home.
function home() {
  render(<App />)
  const start = screen.queryByTestId('ui2-start-window')
  if (start) fireEvent.click(start.querySelector('[aria-label="Close"]')!)
  fireEvent.click(screen.getByTestId('ui2-tab-design'))
}
function seed() {
  act(() => { useCamStore.setState(s => ({ project: { ...s.project, modelItems: [
    { id: 'item-a', name: 'Item A', documentState: 'empty' },
    { id: 'item-b', name: 'Item B', documentState: 'empty' },
  ] } })) })
}
describe('New UI Design entry preserves model item identity', () => {
  it('New part makes a real visible item; entering Design alone creates none', () => {
    home()
    expect(st().activeModal).toBeNull()
    expect(st().project.modelItems ?? []).toEqual([])
    fireEvent.click(screen.getByTestId('design-home-new-part'))
    expect(st().workspace).toBe('part')
    expect(st().project.modelItems).toHaveLength(1)
    expect(st().project.modelItems![0]).toMatchObject({ id: st().activeModelItemId, documentState: 'empty' })
    expect(st().project.modelItems![0].name).toBeTruthy()
  })
  it('Edit part after leaving Design reopens the same item', async () => {
    home()
    fireEvent.click(screen.getByTestId('design-home-new-part'))
    const id = st().activeModelItemId
    fireEvent.click(screen.getByTestId('ui2-tab-setup'))
    await editModelPart(id!)
    expect(st().activeModelItemId).toBe(id)
    expect(st().workspace).toBe('part')
    expect(st().project.modelItems).toHaveLength(1)
  })
  it('with two items Design offers both and opens the chosen item', async () => {
    seed(); home()
    expect(st().activeModal).toBeNull()
    expect(st().activeModelItemId).toBeNull()
    expect(screen.getByTestId(/design-home-part-.*-item-a$/)).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByTestId(/design-home-part-.*-item-b$/)) })
    expect(st().activeModelItemId).toBe('item-b')
    expect(st().workspace).toBe('part')
  })
  it('New part creates and opens a fresh third item', () => {
    seed(); home()
    fireEvent.click(screen.getByTestId('design-home-new-part'))
    expect(st().project.modelItems).toHaveLength(3)
    expect(st().activeModelItemId).toBe(st().project.modelItems![2].id)
    expect(st().activeModal).toBeNull()
  })
  it('leaving Design home without a choice changes no item', () => {
    seed(); home()
    fireEvent.click(screen.getByTestId('ui2-tab-setup'))
    expect(st().workspace).toBe('cam')
    expect(st().activeModelItemId).toBeNull()
    expect(st().project.modelItems!.map(m => m.id)).toEqual(['item-a', 'item-b'])
  })
})
