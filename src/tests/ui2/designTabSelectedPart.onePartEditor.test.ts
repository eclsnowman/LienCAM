// @vitest-environment jsdom
//
// ONE-PART-EDITOR 11-03 (Architect, for the Design tab card): pressing the Design tab with a part
// selected opens THAT part in the part editor, exactly as Edit part does, even while another part
// is still open. With nothing selected the tab goes on as before (the part still open, else the
// Design home).

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size }, clear: () => mem.clear(), getItem: (k: string) => mem.get(k) ?? null,
    key: (i: number) => Array.from(mem.keys())[i] ?? null, removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
})

const { useCamStore } = await import('../../store')
const partEntry = await import('../../ui2/context-menu/editPart')
const { design } = partEntry
const partMenu = await import('../../ui2/model/newPart')
const { ModelTitle } = await import('../../ui2/model/ModelSwitcher')
const { enterTab } = await import('../../ui2/shell/workspaces')

const inSetup = (selectedGeometryId: string | null) => useCamStore.setState(s => ({
  workspace: 'cam', activeModelItemId: null, viewer: { ...s.viewer, mode: 'setup', selectedGeometryId },
}) as never)

afterEach(() => { cleanup(); vi.restoreAllMocks() })

describe('the Design tab with a part selected', () => {
  it('opens the selected part in the part editor (the same route as Edit part)', () => {
    const edit = vi.spyOn(design, 'editPart').mockImplementation(() => {})
    vi.spyOn(design, 'canEditPart').mockReturnValue(true)
    inSetup('geo-bracket')
    enterTab('design')
    expect(edit).toHaveBeenCalledWith({ partId: 'geo-bracket', partKind: 'geometry' })
  })

  it('a selection that is not a part Design can open falls back to the usual Design entry', () => {
    const edit = vi.spyOn(design, 'editPart').mockImplementation(() => {})
    vi.spyOn(design, 'canEditPart').mockReturnValue(false)
    inSetup('stock-1')
    enterTab('design')
    expect(edit).not.toHaveBeenCalled()
    expect(useCamStore.getState().viewer.mode).toBe('sketch')
  })

  it('nothing selected: no part is opened, Design shows (the Design home with no part open)', () => {
    const edit = vi.spyOn(design, 'editPart').mockImplementation(() => {})
    inSetup(null)
    enterTab('design')
    expect(edit).not.toHaveBeenCalled()
    expect(useCamStore.getState().viewer.mode).toBe('sketch')
    expect(useCamStore.getState().workspace).toBe('cam')
  })

  it('resumes the remembered flat part when Toolpath cleared the geometry selection', () => {
    const open = vi.spyOn(partEntry, 'openPart').mockImplementation(() => {})
    useCamStore.setState(s => ({
      project: { ...s.project, modelItems: [{ id: 'flat-part', name: 'Part 1', documentState: 'authored' }] },
      workspace: 'part', activeModelItemId: 'flat-part',
    }))
    inSetup(null)
    // The intermediate CAM sketch view can become Design's remembered workspace.
    enterTab('design')
    expect(open).toHaveBeenCalledWith('flat-part')
  })

  it('pressing Design while already in Design does nothing', () => {
    const edit = vi.spyOn(design, 'editPart').mockImplementation(() => {})
    vi.spyOn(design, 'canEditPart').mockReturnValue(true)
    useCamStore.setState(s => ({ workspace: 'cam', viewer: { ...s.viewer, mode: 'sketch', selectedGeometryId: 'geo-bracket' } }) as never)
    enterTab('design')
    expect(edit).not.toHaveBeenCalled()
  })
  it('reselecting the remembered part restores it when Design is showing no editor', () => {
    const open = vi.spyOn(partMenu, 'openPart').mockImplementation(() => {})
    useCamStore.setState(s => ({ project: { ...s.project,
      modelItems: [{ id: 'flat-part', name: 'Part 1', documentState: 'authored' }],
    }, workspace: 'part', activeModelItemId: 'flat-part' }))
    useCamStore.setState(s => ({ workspace: 'cam', activeSketch: null,
      viewer: { ...s.viewer, mode: 'sketch', selectedGeometryId: null },
    }))
    render(createElement<{ tree?: boolean }>(ModelTitle, { tree: true }))
    fireEvent.click(screen.getByTestId('model-switcher-title'))
    fireEvent.click(screen.getByTestId('model-switcher-switch-open-flat-part'))
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: 'flat-part' }))
  })

})
