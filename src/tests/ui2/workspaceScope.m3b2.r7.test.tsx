// @vitest-environment jsdom
//
// M3-B2 round 7 (new-user audit items 3, 5, 6, 7): a selection made in one workspace does not
// follow into the next, and Escape clears picked faces; the Show choices made in Simulate stay in
// Simulate; the view toolbar and the selection bar draw on the view itself, never inside the Show
// card's corner; the Show card is closed when Toolpath opens, and Escape closes it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useCamStore } from '../../store'
import { Ui2Shell } from '../../ui2/shell'
import { workspaceRegistry } from '../../ui2/registry'
import { enterWorkspace } from '../../ui2/shell/workspaces'
import { useProjectPicker } from '../../lib/projectOpen/picker'

vi.mock('../../ui2/shell/hosts', async () => {
  const { createElement: h } = await import('react')
  const { typedMock } = await import('../support/typedMock')
  const stand = (id: string) => () => h('div', { 'data-testid': id })
  return typedMock<typeof import('../../ui2/shell/hosts')>({
    MachineStatusHost: () => h('span', { 'data-testid': 'host-machine-status' }),
    ViewportHost: () => h('div', { 'data-testid': 'host-viewport' }),
    ModelWorkspaceHost: stand('host-model'),
    ControlWorkspaceHost: stand('host-control'),
    WindowHosts: stand('host-windows'),
    useAppWiring: () => {},
  })
})

type ScopeModule = { resetWorkspaceScope(): void }
// the module the change adds is loaded here, so a run before the change fails at an assertion, not at an import
const later = <T,>(path: string): Promise<T | null> => import(/* @vite-ignore */ path).then(m => m as T, () => null)
const scope = () => later<ScopeModule>('../../ui2/shell/workspaceScope')

const base = useCamStore.getState()
const viewer = () => useCamStore.getState().viewer
const setViewer = (patch: Partial<typeof base.viewer>) => useCamStore.setState(s => ({ viewer: { ...s.viewer, ...patch } }))
/** The shell, with the Start window shut (it holds Escape while it is open). */
const open = () => { render(<Ui2Shell />); act(() => useProjectPicker.getState().close()) }
const escape = () => act(() => { fireEvent.keyDown(document.body, { key: 'Escape' }) })

beforeEach(async () => {
  (await scope())?.resetWorkspaceScope()
  localStorage.clear()
  window.history.replaceState(null, '', '/?newui=1')
  useCamStore.setState({ workspace: 'cam', project: base.project, viewer: { ...base.viewer, mode: 'setup' } })
})
afterEach(() => cleanup())

describe('M3-B2 r7 a selection stays in its workspace', () => {
  it('picked faces and the part end on the way into Toolpath, so no move handle shows there', () => {
    open()
    act(() => setViewer({ selectedFaceIds: ['f1'], selectedGeometryId: 'part-1' }))
    act(() => enterWorkspace('toolpath'))
    expect(viewer().mode).toBe('toolpath')
    expect(viewer().selectedFaceIds).toEqual([])
    expect(viewer().selectedGeometryId).toBeNull()
  })

  it('Design keeps the selected part (it picks the sketch that opens) but not the picked faces', () => {
    open()
    act(() => setViewer({ selectedFaceIds: ['f1'], selectedGeometryId: 'part-1' }))
    act(() => enterWorkspace('sketch'))
    expect(viewer().selectedFaceIds).toEqual([])
    expect(viewer().selectedGeometryId).toBe('part-1')
  })

  it('Escape clears picked faces, and the selection bar goes with them', () => {
    open()
    act(() => setViewer({ selectedFaceIds: ['f1', 'f2'] }))
    expect(screen.getByTestId('ui2-view-prompt')).toBeTruthy()
    escape()
    expect(viewer().selectedFaceIds).toEqual([])
    expect(screen.queryByTestId('ui2-view-prompt')).toBeNull()
  })
})

describe('M3-B2 r7 Simulate keeps its Show choices', () => {
  it('turning the model and the toolpath off in Simulate leaves them on in Setup and Toolpath, and Simulate gets them back', () => {
    open()
    act(() => enterWorkspace('simulate'))
    act(() => { useCamStore.getState().toggleViewerFlag('showWorkpiece'); useCamStore.getState().toggleViewerFlag('showToolpath') })
    act(() => useCamStore.getState().toggleToolpathRole('rapid'))
    act(() => enterWorkspace('setup'))
    expect([viewer().showWorkpiece, viewer().showToolpath, viewer().hiddenToolpathRoles]).toEqual([true, true, []])
    act(() => enterWorkspace('toolpath'))
    expect([viewer().showWorkpiece, viewer().showToolpath]).toEqual([true, true])
    // a choice made outside Simulate stays outside it too
    act(() => useCamStore.getState().toggleViewerFlag('showWorkpiece'))
    act(() => enterWorkspace('simulate'))
    expect([viewer().showWorkpiece, viewer().showToolpath, viewer().hiddenToolpathRoles]).toEqual([false, false, ['rapid']])
    act(() => useCamStore.getState().toggleViewerFlag('showWorkpiece'))
    act(() => enterWorkspace('toolpath'))
    expect(viewer().showWorkpiece).toBe(false)
  })
})

describe('M3-B2 r7 the Show card in its corner', () => {
  it('is closed when Toolpath opens, opens from its header, and Escape closes it', () => {
    setViewer({ mode: 'toolpath' })
    open()
    const card = screen.getByTestId('ui2-showcard')
    expect(card.getAttribute('data-open')).toBe('false')
    fireEvent.click(card.querySelector('.kit-showcard-header')!)
    expect(card.getAttribute('data-open')).toBe('true')
    escape()
    expect(card.getAttribute('data-open')).toBe('false')
  })

  it('the view toolbar and the selection bar draw on the view, never inside the Show card corner', () => {
    setViewer({ selectedFaceIds: ['f1'] })
    open()
    // they are not drawn in the Show card's corner and portaled out later (a first draw, before the
    // view's overlay layer existed, left them in that corner on top of the card)
    const registry = workspaceRegistry
    for (const w of ['setup', 'sketch', 'toolpath', 'simulate'] as const) {
      const ids = (place: 'right' | 'view') => registry.viewOverlays(w, place).map(o => o.id)
      expect(ids('right'), w).not.toEqual(expect.arrayContaining(['view-toolbar']))
      expect(ids('right'), w).not.toEqual(expect.arrayContaining(['view-prompt']))
      // Design redo step 3: Design's view also carries the Design home (drawn only with no part open);
      // WO-3378 (2ade2af8a8): Toolpath's view also carries the corner-gap readout;
      // G1 (c30b1d0113): and the depth arrow, drawn on the part in the view
      const ownOverlays = new Set(['design-home', 'toolpath-corner-gap', 'toolpath-depth-arrow'])
      expect(ids('view').filter(id => !ownOverlays.has(id)), w).toEqual(['view-toolbar', 'view-prompt'])
    }
    for (const id of ['ui2-viewtoolbar', 'ui2-view-prompt']) {
      const el = screen.getByTestId(id)
      expect(el.closest('.ui2-overlay-right'), id).toBeNull()
      expect(el.closest('.ui2-overlay'), id).toBeNull()
      expect(el.closest('.ui2-overlays'), id).not.toBeNull()
    }
  })
})
