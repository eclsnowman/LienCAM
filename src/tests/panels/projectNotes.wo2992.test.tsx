// @vitest-environment jsdom
//
// WO-2992: clicking the project row at the top of the design tree opens the
// project's notes in Properties; typing writes project.notes through the
// existing updateProjectMeta; any other selection takes Properties back.

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
})

const { PartsSection: DesignTree } = await import('../../ui2/setup/sections')
const { ProjectName } = await import('../../ui2/home/ProjectName')
const { ContextMenuHost } = await import('../../ui2/context-menu/ContextMenuHost')
const { projectRow } = await import('../../ui2/setup/projectRow')
const { PropertiesPanel } = await import('../support/newUiSurfaces')
const { useCamStore } = await import('../../store')

afterEach(cleanup)
beforeEach(() => {
  act(() => {
    projectRow.reset()
    useCamStore.getState().newProject()
    useCamStore.setState({ activeModal: null })
  })
})

function renderBoth() {
  render(<><ProjectName /><DesignTree /><PropertiesPanel /><ContextMenuHost /></>)
}

function openProjectInfo() {
  fireEvent.contextMenu(screen.getByTestId('ui2-doc-name-text'))
  fireEvent.click(screen.getByRole('menuitem', { name: /^Project info/ }))
}

describe('WO-2992 project notes in Properties', () => {
  it('shows nothing of the notes until the project row is clicked', () => {
    renderBoth()
    expect(screen.queryByTestId('project-notes')).toBeNull()
  })

  it('click the project row, type, and project.notes changes', () => {
    renderBoth()
    openProjectInfo()
    const box = screen.getByTestId('project-notes') as HTMLTextAreaElement
    expect(box.value).toBe(useCamStore.getState().project.notes ?? '')
    fireEvent.change(box, { target: { value: 'Use the 3/8 clamp\nFace first' } })
    expect(useCamStore.getState().project.notes).toBe('Use the 3/8 clamp\nFace first')
    expect((screen.getByTestId('project-notes') as HTMLTextAreaElement).value).toBe('Use the 3/8 clamp\nFace first')
  })

  it('shows the notes a project already carries', () => {
    act(() => { useCamStore.getState().updateProjectMeta({ notes: 'shipped note' }) })
    renderBoth()
    openProjectInfo()
    expect((screen.getByTestId('project-notes') as HTMLTextAreaElement).value).toBe('shipped note')
  })

  it('another selection takes Properties back (selection rules unchanged)', () => {
    renderBoth()
    openProjectInfo()
    expect(screen.getByTestId('project-notes')).toBeTruthy()
    act(() => { useCamStore.getState().setSelectedStock('no-such-stock') })
    expect(screen.queryByTestId('project-notes')).toBeNull()
  })

  it('re-clicking the row that was already selected takes Properties back to that row', () => {
    act(() => {
      useCamStore.getState().addGeometry({
        id: 'g1', name: 'Fixture Plate', filename: 'p.dxf', type: 'curves_2d', format: 'dxf',
        boundingBox: {
          min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 0 },
          size: { x: 10, y: 10, z: 0 }, center: { x: 5, y: 5, z: 0 },
        },
        position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loaded: true,
        layers2d: [], loops: [],
      })
    })
    renderBoth()
    const row = screen.getByTestId('browser-row-part:g1')
    fireEvent.click(row)
    expect(useCamStore.getState().viewer.selectedGeometryId).toBe('g1')
    expect(screen.getByTestId('part-name').querySelector('input')!.value).toBe('Fixture Plate')
    openProjectInfo()
    expect(screen.getByTestId('project-notes')).toBeTruthy()
    fireEvent.click(row)
    expect(screen.queryByTestId('project-notes')).toBeNull()
    expect(useCamStore.getState().viewer.selectedGeometryId).toBe('g1')
    expect(screen.getByTestId('part-name').querySelector('input')!.value).toBe('Fixture Plate')
  })

  it('deselecting afterwards does not bring the notes back', () => {
    renderBoth()
    openProjectInfo()
    act(() => { useCamStore.getState().setSelectedStock('s1') })
    act(() => { useCamStore.getState().setSelectedStock(null) })
    expect(screen.queryByTestId('project-notes')).toBeNull()
  })

  it('double-clicking the name renames the project and the notes view stays right', () => {
    renderBoth()
    openProjectInfo()
    fireEvent.doubleClick(screen.getByTestId('ui2-doc-name-text'))
    const input = screen.getByTestId('ui2-doc-name-edit').querySelector('input') as HTMLInputElement
    expect(input).toBeTruthy()
    fireEvent.change(input, { target: { value: 'Renamed Plate' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(useCamStore.getState().project.name).toBe('Renamed Plate')
    expect((screen.getByTestId('project-name').querySelector('input') as HTMLInputElement).value).toBe('Renamed Plate')
    expect(screen.getByTestId('project-notes')).toBeTruthy()
  })
})
