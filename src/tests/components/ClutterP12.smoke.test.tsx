// @vitest-environment jsdom
// Owner 2026-10-31 / ADR-0040: retained single-source fields and live Help/Post
// actions, exercised on the New UI instead of deleted Classic tabs and footers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { makeTool, makeWcs } from '../post/helpers'
import { ToolLibraryWindow } from '../../ui2/tool-library/ToolLibraryWindow'
import { HelpMenu } from '../../ui2/home/HelpMenu'
import { HomeMenu } from '../../ui2/home/HomeMenu'
import { HelpWindow } from '../../ui2/help/HelpWindow'
import { PostProcessModal } from '../support/newUiSurfaces'
import { useCamStore } from '../../store'

afterEach(() => { cleanup(); vi.restoreAllMocks() })
beforeEach(() => { act(() => { useCamStore.getState().newProject(); useCamStore.getState().closeModal() }) })

describe('P12 retained New UI controls', () => {
  it('has one editable Length below holder field and saves its draft exactly once', () => {
    act(() => {
      const state = useCamStore.getState()
      state.addTool(makeTool({ id: 'p12-tool', name: 'P12 Smoke Tool', libraryId: state.toolLibraries[0]?.id }))
      state.openModal('tool-library')
    })
    render(<ToolLibraryWindow />)
    fireEvent.click(screen.getByText('P12 Smoke Tool'))
    const more = screen.getByTestId('tl-section-cutter-more')
    if (more.getAttribute('data-open') !== 'true') fireEvent.click(more.querySelector('button')!)
    expect(screen.getAllByTestId('tl-f-lbh')).toHaveLength(1)
    const input = screen.getByTestId('tl-f-lbh').querySelector('input')!
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '42' } })
    fireEvent.blur(input)
    expect(Number(input.value)).toBe(42)
    fireEvent.click(screen.getByRole('button', { name: 'Save tool' }))
    expect(useCamStore.getState().toolLibrary.find(t => t.id === 'p12-tool')?.lengthBelowHolder).toBe(42)
  })
  it('Help center is a live app-bar menu action', () => {
    render(<><HelpMenu /><HelpWindow onAbout={() => {}} /></>)
    fireEvent.click(screen.getByTestId('ui2-help-menu'))
    fireEvent.click(screen.getByTestId('ui2-help-center'))
    expect(useCamStore.getState().activeModal).toBe('help')
    expect(screen.getByTestId('help-center')).toBeTruthy()
  })
  it('File > Import post activates the real Post file picker', () => {
    act(() => {
      useCamStore.setState(s => ({ project: { ...s.project, setups: [{ id: 'setup-1', name: 'Setup 1', wcs: makeWcs(), stock: null, operations: [], notes: '' }] } as never }))
      useCamStore.getState().openModal('post-process')
    })
    render(<><HomeMenu /><PostProcessModal /></>)
    const click = vi.spyOn(screen.getByTestId('post-import-input'), 'click').mockImplementation(() => {})
    fireEvent.click(screen.getByTestId('ui2-home'))
    fireEvent.click(screen.getByTestId('ui2-home-import-post'))
    expect(click).toHaveBeenCalledOnce()
  })
})
