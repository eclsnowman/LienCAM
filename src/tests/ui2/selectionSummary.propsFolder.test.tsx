// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ImportedGeometry, Project } from '../../types'
import { useCamStore } from '../../store'
import { folderSummary, operationFolderSummary, summaryParts, unownedStockSummary } from '../../ui2/setup/selectionSummary'
import { SummaryCard } from '../../ui2/setup/SummaryCard'
import { propertiesCards } from '../../ui2/setup/cards'
import { registration as toolpath } from '../../ui2/toolpath/registration'
import { registration as operation } from '../../ui2/operation-card/registration'
import { objectPick } from '../../ui2/setup/objectPick'
import { useClampUi } from '../../components/workholding/ClampEditor'

const setupSeed = (JSON.parse(readFileSync('examples/03-soft-jaws/soft-jaws.camproject', 'utf8')) as Project).setups[0]
const state = () => useCamStore.getState()
const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 20, z: 10 }, size: { x: 40, y: 20, z: 10 }, center: { x: 20, y: 10, z: 5 } }
function geo(id: string, extra: Partial<ImportedGeometry> = {}): ImportedGeometry {
  return { id, name: id, filename: `${id}.svg`, type: 'curves_2d', format: 'svg', loaded: true,
    boundingBox: box, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, ...extra }
}
function setProject(extra: Partial<Project>) { useCamStore.setState({ project: { ...state().project, ...extra } }) }
function chosen(cards = propertiesCards) { return [...cards].sort((a, b) => a.order - b.order).find(c => c.matches(state())) }
beforeEach(() => {
  state().newProject(); state().closeModal(); objectPick.pickBed(null); useClampUi.getState().selectClamp(null)
  state().setSelectedGeometry(null); state().setSelectedFolder(null); state().setSelectedLayer(null); state().setSelectedStock(null)
  setProject({ activeSetupId: null, activeOperationId: null, geometry: [], geometryFolders: [], stocks: [], modelItems: [] })
})
afterEach(cleanup)

describe('parts folders', () => {
  it('counts nested contents, empty models and multi-body parts once, without sibling or nest seeds', () => {
    setProject({ geometryFolders: [{ id: 'root', name: '2D' }, { id: 'child', name: 'Child', parentId: 'root' }],
      modelItems: [{ id: 'model', name: 'Assembly', folderId: 'root' }, { id: 'empty', name: 'Empty', folderId: 'child' }],
      geometry: [geo('flat', { folderId: 'child', loops: [{ id: 'loop' }] as ImportedGeometry['loops'], layers2d: [{ id: 'layer' }] as ImportedGeometry['layers2d'] }),
        geo('body1', { folderId: 'root', type: 'brep', format: 'model', solidCount: 2, modelItemId: 'model' }),
        geo('body2', { folderId: 'root', type: 'model', format: 'model', modelItemId: 'model' }),
        geo('outside'), geo('seed', { folderId: 'root', ownerNestId: 'nest' })] })
    const summary = folderSummary(state().project, 'root')!
    expect(summary.parts.map(p => p.name)).toEqual(['flat', 'Assembly', 'Empty'])
    expect(summary.parts.map(p => p.bodies)).toEqual([0, 3, 0])
    expect(summary.parts[0]).toMatchObject({ loops: 1, layers: 1, box })
    expect(summary.parts[2].box).toBeUndefined()
  })
  it('renders zero counts for an empty folder and survives a parent cycle', () => {
    setProject({ geometryFolders: [{ id: 'a', name: 'A', parentId: 'b' }, { id: 'b', name: 'B', parentId: 'a' }] })
    state().setSelectedFolder('a', 'geometry'); render(<SummaryCard />)
    expect(screen.getAllByText('0')).toHaveLength(4)
    // Owner 2026-11-11: the same compact count group serves populated and empty folders.
    const counts = screen.getByTestId('summary-counts')
    expect([...counts.children].map(row => row.textContent)).toEqual(['Parts0', 'Bodies0', 'Loops0', 'Layers0'])
    expect(screen.getByTestId('selection-summary-card').classList.contains('ui2-selection-summary')).toBe(true)
    expect(folderSummary(state().project, 'missing')).toBeNull()
  })
  it('renames with the existing action and selects a listed part through the application selection action', () => {
    setProject({ geometryFolders: [{ id: 'folder', name: '2D' }], geometry: [geo('plate', { folderId: 'folder' })] })
    state().setSelectedFolder('folder', 'geometry'); expect(chosen()?.id).toBe('setup-summary')
    render(<SummaryCard />)
    const field = within(screen.getByTestId('summary-folder-name')).getByRole('textbox')
    fireEvent.change(field, { target: { value: 'Profiles' } }); fireEvent.blur(field)
    expect(state().project.geometryFolders?.[0].name).toBe('Profiles')
    expect(screen.getByText('40 x 20 x 10 mm')).toBeTruthy()
    fireEvent.click(screen.getByTestId('summary-part-plate'))
    expect(state().viewer.selectedGeometryId).toBe('plate')
    expect(state().viewer.selectedFolderId).toBeNull()
  })
  it('resolves linked model usage and stock membership without unrelated setups', () => {
    const setup = setupSeed
    setProject({ geometry: [geo('body', { type: 'model', format: 'model', modelItemId: 'model', stockId: 'stock' })],
      stocks: [{ id: 'stock', name: 'Blank', mode: 'explicit', bounds: box, position: { x: 0, y: 0, z: 0 } }],
      modelItems: [{ id: 'model', name: 'Plate' }],
      setups: [{ ...setup, id: 'cut', name: 'Top', operations: [], partLinks: [{ id: 'link', partId: 'model', partKind: 'model-item' }], wcs: { ...setup.wcs, stockId: 'stock' } },
        { ...setup, id: 'other', name: 'Other', operations: [], partLinks: [], wcs: { ...setup.wcs, stockId: undefined, originBinding: undefined } }] as unknown as Project['setups'] })
    expect(summaryParts(state().project, state().project.geometry)[0]).toMatchObject({ setups: ['Top'], stocks: ['Blank'] })
  })
})

describe('other previously empty selections', () => {
  it.each([['sketch', false], ['stl', true]] as const)('summarizes %s geometry (workholding %s)', (format, workholding) => {
    setProject({ geometry: [geo('item', { format, workholding, type: format === 'stl' ? 'mesh' : 'curves_2d' })] })
    state().setSelectedGeometry('item'); expect(chosen()?.id).toBe('setup-summary')
    render(<SummaryCard />)
    expect(screen.getByText('40 x 20 x 10 mm')).toBeTruthy()
    expect(screen.getByText(workholding ? 'Workholding' : 'Sketch')).toBeTruthy()
    expect(screen.getAllByText('None')).toHaveLength(2)
  })
  it('shows an unowned fixed stock size and its part list', () => {
    setProject({ stocks: [{ id: 'stock', name: 'Blank', mode: 'explicit', bounds: box, position: { x: 0, y: 0, z: 0 } }], geometry: [geo('plate', { stockId: 'stock' })] })
    state().setSelectedStock('stock'); expect(chosen()?.id).toBe('setup-summary')
    render(<SummaryCard />)
    expect(screen.getAllByText('Blank')).toHaveLength(2); expect(screen.getByTestId('summary-part-plate')).toBeTruthy()
    expect(screen.getAllByText('40 x 20 x 10 mm')).toHaveLength(2)
  })
  it('shows no geometry for a derived stock with no contributing parts', () => {
    setProject({ stocks: [{ id: 'stock', name: 'Auto', mode: 'derived', bounds: box, position: { x: 0, y: 0, z: 0 } }] })
    state().setSelectedStock('stock'); render(<SummaryCard />)
    expect(screen.getByText('No geometry')).toBeTruthy()
  })
  it('leaves an owned stock on the existing full card', () => {
    const setup = setupSeed
    setProject({ stocks: [{ id: 'stock', name: 'Blank', mode: 'explicit', bounds: box, position: { x: 0, y: 0, z: 0 } }],
      setups: [{ ...setup, wcs: { ...setup.wcs, stockId: 'stock' } }] })
    state().setSelectedStock('stock')
    expect(unownedStockSummary(state().project, 'stock')).toBeNull()
    expect(chosen()?.id).toBe('setup-stock')
  })
  it('summarizes nested operation folders, scoped to their setup, ahead of a previously active operation', () => {
    const setup = setupSeed
    setProject({ setups: [{ ...setup, id: 'setup', name: 'Top', operationFolders: [{ id: 'root', name: 'Finishing' }, { id: 'child', name: 'Child', parentId: 'root' }],
      operations: [{ id: 'op', name: 'Contour', folderId: 'child', enabled: true }, { id: 'outside', enabled: true }] } as unknown as unknown as Project['setups'][number]], activeSetupId: 'setup', activeOperationId: 'op' })
    state().setSelectedFolder('root', 'operation', 'setup')
    expect(operationFolderSummary(state().project, 'setup', 'root')?.operations.map(o => o.id)).toEqual(['op'])
    expect(operationFolderSummary(state().project, 'wrong', 'root')).toBeNull()
    expect(chosen([...(toolpath.propertiesCards ?? []), ...(operation.propertiesCards ?? [])])?.id).toBe('toolpath-folder-summary')
    render(<SummaryCard />)
    expect(screen.getByText('Finishing')).toBeTruthy(); expect(screen.getAllByText('1')).toHaveLength(2)
  })
  it('reuses full part cards in Toolpath and leaves operation cards ahead of fallback summaries', () => {
    setProject({ geometry: [geo('plate')] }); state().setSelectedGeometry('plate')
    expect(chosen(toolpath.propertiesCards)?.Component).toBe(propertiesCards.find(c => c.id === 'setup-part')?.Component)
    const setup = setupSeed
    setProject({ setups: [{ ...setup, operations: [{ id: 'op', type: 'contour', name: 'Contour' }] } as unknown as unknown as Project['setups'][number]], activeOperationId: 'op' })
    expect(chosen([...(toolpath.propertiesCards ?? []), ...(operation.propertiesCards ?? [])])?.id).toBe('operation-card.operation')
  })
  it('releases a bed card when its folder is picked, and clears the folder when the bed is picked again', () => {
    setProject({ geometryFolders: [{ id: 'folder', name: '2D' }] })
    objectPick.pickBed('bed-1'); state().setSelectedFolder('folder', 'geometry')
    expect(objectPick.bed()).toBeNull(); expect(chosen()?.id).toBe('setup-summary')
    act(() => objectPick.pickBed('bed-1'))
    expect(state().viewer.selectedFolderId).toBeNull()
  })
})
