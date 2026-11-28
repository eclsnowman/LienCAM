// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { smartHeightAuthorityFixture } from '../helpers/smartHeightAuthorityFixture'
import { setupStock } from '../../lib/workholding/stockSeat'
import { stockBounds } from '../../kernel/world/stock'
import { stockWorldBounds } from '../../store/stockAssignment'
import { setupStockFacts } from '../../ui2/setup/setupStock'
import { operationGenerationIsCurrent } from '../../lib/cam/generationFingerprint'
import { buildSetupBrowserModel } from '../../store/slices/setup'
import type { ImportedGeometry, Operation, Setup, Tool } from '../../types'

// Run the production worker behind an in-process transport.
const workerScope = { onmessage: null as ((e: MessageEvent) => unknown) | null,
  postMessage: (data: unknown) => activeWorker?.onmessage?.({ data } as MessageEvent), location: window.location }
let activeWorker: { onmessage: ((e: MessageEvent) => void) | null } | undefined
vi.stubGlobal('self', workerScope)
await import('../../lib/cam/toolpathWorker')
vi.stubGlobal('Worker', class {
  onmessage: ((e: MessageEvent) => void) | null = null
  postMessage(data: unknown) { activeWorker = this; void workerScope.onmessage?.({ data } as MessageEvent) }
  terminate() { activeWorker = undefined }
})
const { useCamStore, setupProvenStockId } = await import('../../store')
await import('../../ui2/registry')
const { registration } = await import('../../ui2/setup/registration')
const state = () => useCamStore.getState()
const current = () => state().project.setups[0]

function SetupScreen() {
  const Host = registration.windows!.find(w => w.replaces === 'setup')!.Component
  const Browser = registration.browserSections!.find(s => s.id === 'setup-setups')!.Component
  const card = useCamStore(s => registration.propertiesCards!.slice().sort((a, b) => a.order - b.order).find(c => c.matches(s)))
  const Card = card?.Component
  return <><Host /><Browser />{Card && <Card />}</>
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete (window as unknown as { __cncViewport?: unknown }).__cncViewport })

it('typed-origin save and reopen retain the chosen stock, tree, simulation bounds and unchanged regenerated moves; corner origins still follow stock', async () => {
  state().newProject()
  state().closeModal()
  state().setWorkspace('cam')
  const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 40, y: 30, z: 10 },
    size: { x: 40, y: 30, z: 10 }, center: { x: 20, y: 15, z: 5 } }
  const geometry: ImportedGeometry = {
    id: 'part', name: 'Part', filename: 'part.dxf', type: 'curves_2d', format: 'dxf', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, boundingBox: box,
    stockId: 'stock', stockIdLocked: true,
    loops: [{ id: 'outline', closed: true, type: 'contour', layerId: 'layer', area: 400,
      points: [{ x: 5, y: 5 }, { x: 25, y: 5 }, { x: 25, y: 25 }, { x: 5, y: 25 }] }],
    layers2d: [{ id: 'layer', name: 'Outline', color: '#ffffff', visible: true }],
  }
  const heights: Operation['heights'] = { clearanceHeight: 20, clearanceHeightMode: 'absolute',
    retractHeight: 15, feedHeight: 12, topHeight: 0, topHeightMode: 'absolute', bottomHeight: -2, bottomHeightMode: 'absolute' }
  const op: Operation = { id: 'cut', name: 'Contour', type: 'contour_2d', enabled: true, status: 'pending', toolId: 'mill',
    geometrySelections: ['outline'], heights,
    passes: { stepdown: 1, stepover: 1, stockToLeave: 0, finishPasses: 1, springPasses: 0 },
    linking: { entryType: 'plunge', rampAngle: 3, rampLength: 5, leadInRadius: 0, leadOutRadius: 0 },
    params: { geometryId: 'part', loopIds: ['outline'], side: 'outside', direction: 'climb' },
    smartHeight: smartHeightAuthorityFixture('contour_2d', { setupId: 'setup', heights, geometryIds: ['part'] }),
  }
  const setup: Setup = { id: 'setup', name: 'Setup', notes: '', operations: [op],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 10 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      stockId: 'stock', cornerRow: 2, cornerCol: 0, cornerFace: 'top',
      originBinding: { kind: 'stock_corner', stockId: 'stock', cornerRow: 2, cornerCol: 0, cornerFace: 'top' } },
  }
  const tool = { id: 'mill', name: '4 mm mill', type: 'flat_end_mill', diameter: 4,
    fluteLength: 25, shankDiameter: 4, overallLength: 50, numberOfFlutes: 2 } as Tool
  useCamStore.setState(s => ({ project: { ...s.project, geometry: [geometry], setups: [setup], activeSetupId: setup.id,
    stocks: [{ id: 'stock', name: 'Test stock', mode: 'explicit', position: box.min, bounds: box },
      { id: 'other', name: 'Other stock', mode: 'explicit', position: { x: 100, y: 0, z: 0 }, bounds: box }],
    sceneStock: { ...s.project.sceneStock, mode: 'fixed', fixedStocks: [
      { id: 'stock', name: 'Test stock', position: box.min, width: 40, height: 30, depth: 10 },
      { id: 'other', name: 'Other stock', position: { x: 100, y: 0, z: 0 }, width: 40, height: 30, depth: 10 }] },
    toolLibrary: [tool] }, toolLibrary: [tool], toolpathBatch: null }))
  Object.defineProperty(window, '__cncViewport', { configurable: true, value: {
    getStockBounds: () => stockWorldBounds(state().project.stocks!.find(s => s.id === 'stock')!),
  } })
  await state().computeOperationToolpath(setup.id, op.id)
  expect(current().operations[0].status, current().operations[0].errorMessage).toBe('ready')
  const moves = structuredClone(current().operations[0].toolpathMoves)
  expect(moves!.length).toBeGreaterThan(2)
  const placement = structuredClone(state().project.geometry[0])
  const stocks = structuredClone(state().project.stocks)
  const beforeFingerprint = current().operations[0].generationFingerprint
  render(<SetupScreen />)
  act(() => { state().openEditSetup(setup.id) })
  fireEvent.click(screen.getByTestId('setup-origin-mode-manual'))
  const z = within(screen.getByTestId('setup-origin-z')).getByRole('textbox')
  fireEvent.change(z, { target: { value: '10' } }); fireEvent.blur(z)
  fireEvent.click(screen.getByRole('button', { name: /^ok$/i }))

  const readings = () => ({ stockId: current().wcs.stockId ?? null,
    tree: buildSetupBrowserModel(state().project).setups[0].children.find(r => r.kind === 'setup-stock')?.name,
    card: setupStockFacts(state().project, current()).name ?? null,
    simulation: stockBounds(state().project, current()),
    seat: setupStock(state().project, setup.id)?.id ?? null,
    generation: setupProvenStockId(current(), state().project) ?? null })
  console.log('P7-25 typed save', JSON.stringify(readings()))
  expect.soft(current().wcs.stockId).toBe('stock')
  expect.soft(readings().tree).toBe('Test stock')
  expect.soft(readings().card).toBe('Test stock')
  expect.soft(readings().simulation).toMatchObject({ stockId: 'stock', bounds: { min: box.min, max: box.max } })
  expect.soft(readings().seat).toBe('stock')
  expect.soft(screen.queryAllByText('Test stock').length).toBeGreaterThan(0)
  expect.soft(screen.queryAllByText('No stock')).toHaveLength(0)
  expect(current().wcs.originBinding).toEqual({ kind: 'manual' })
  expect(state().project.geometry[0]).toEqual(placement)
  expect(state().project.stocks).toEqual(stocks)
  await act(async () => { await state().computeOperationToolpath(setup.id, op.id) })
  expect(current().operations[0].status, current().operations[0].errorMessage).toBe('ready')
  expect(current().operations[0].toolpathMoves).toEqual(moves)
  expect(current().operations[0].generationFingerprint).not.toBe(beforeFingerprint)
  expect(operationGenerationIsCurrent(state().project, current(), current().operations[0])).toBe(true)
  console.log('P7-25 regenerated moves', moves!.length, current().operations[0].toolpathMoves!.length)
  act(() => { state().openEditSetup(setup.id) })
  fireEvent.click(screen.getByRole('button', { name: /^ok$/i }))
  expect.soft(current().wcs.stockId).toBe('stock')
  act(() => { state().updateFixedStock('stock', { position: { x: 5, y: 0, z: 0 } }) })
  expect(current().wcs.origin).toEqual({ x: 0, y: 0, z: 10 })
  act(() => { state().openEditSetup(setup.id) })
  fireEvent.click(screen.getByTestId('setup-origin-mode-corner'))
  fireEvent.click(screen.getByTestId('setup-corner-2-0'))
  fireEvent.click(screen.getByRole('button', { name: /^ok$/i }))
  const corner = { ...current().wcs.origin }
  act(() => { state().updateFixedStock('stock', { position: { x: 12, y: 0, z: 0 } }) })
  expect(current().wcs.origin).toEqual({ ...corner, x: corner.x + 7 })
})
