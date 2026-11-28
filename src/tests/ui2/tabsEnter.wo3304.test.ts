// @vitest-environment jsdom
//
// WO-3304 (lane B5): what a tab opens on. Design opens Model when the project has a model item and
// Sketch when it has none; entering Model never asks for a new one while one exists.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useCamStore } from '../../store'
import { enterWorkspace, workspaceForTab } from '../../ui2/shell/workspaces'

afterEach(() => { useCamStore.setState({ activeModal: null, activeModelItemId: null }) })

describe('WO-3304 tab entry', () => {
  it('Design opens Sketch when the project has no model item, Model when it has one', () => {
    useCamStore.setState({ activeModelItemId: null, project: { ...useCamStore.getState().project, modelItems: [] } })
    expect(workspaceForTab('design')).toBe('sketch')
    useCamStore.setState({ activeModelItemId: 'item-1' })
    expect(workspaceForTab('design')).toBe('model')
    expect(workspaceForTab('toolpath')).toBe('toolpath')
  })

  it('Design shows its empty view, the Design home (no New Model dialog, M3-D2; step 3: with no part open, even with parts made in Design)', () => {
    useCamStore.setState({ activeModelItemId: null, project: { ...useCamStore.getState().project, modelItems: [] } })
    enterWorkspace('model')
    expect(useCamStore.getState().activeModal).toBeNull()
    expect(useCamStore.getState().viewer.mode).toBe('sketch')
    // Design redo step 3: with no part open, Design opens on the Design home (the empty view) even
    // with a part made in Design; a part already showing in the model view stays
    useCamStore.setState({ workspace: 'cam', activeModal: null, activeModelItemId: 'item-1', project: { ...useCamStore.getState().project, modelItems: [{ id: 'item-1', name: 'Bracket' }] as never } })
    enterWorkspace('model')
    expect(useCamStore.getState().workspace).toBe('cam')
    expect(useCamStore.getState().viewer.mode).toBe('sketch')
    const setWorkspace = vi.fn()
    useCamStore.setState({ workspace: 'part', setWorkspace })
    enterWorkspace('model')
    expect(setWorkspace).not.toHaveBeenCalled()
    expect(useCamStore.getState().activeModal).toBeNull()
  })
})
