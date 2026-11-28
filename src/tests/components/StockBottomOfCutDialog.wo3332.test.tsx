// @vitest-environment jsdom
// WO-3332: the New Operation dialog's Stock boundary carries a Bottom of cut -
// Smart (the part's base) until the operator types a Z - and a Stock-boundary
// refusal reads as its own two short lines, with no code and no generic
// "Repair" line under it.

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Operation, PhysicalStock, Setup, Tool } from '../../types'
import { smartHeightPlanFixture } from '../helpers/smartHeightPlanFixture'

const memory = new Map<string, string>()
const storage: Storage = {
  get length() { return memory.size },
  clear: () => memory.clear(),
  getItem: key => memory.get(key) ?? null,
  key: index => Array.from(memory.keys())[index] ?? null,
  removeItem: key => { memory.delete(key) },
  setItem: (key, value) => { memory.set(key, String(value)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })

const { NewOperationModal } = await import('../../components/modals/NewOperationModal')
const { useCamStore } = await import('../../store')

const stock = {
  id: 'stock-1', name: 'Stock 1', mode: 'explicit',
  bounds: {
    min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 20 },
    size: { x: 100, y: 80, z: 20 }, center: { x: 50, y: 40, z: 10 },
  },
  position: { x: 0, y: 0, z: 0 },
} as PhysicalStock

const tool = {
  id: 'tool-1', name: 'Flat 6mm', type: 'flat_end_mill', diameter: 6,
  fluteLength: 20, numberOfFlutes: 2,
} as unknown as Tool

function snapshot(bottom: number) {
  const plane = (offset: number) => ({ reference: 'wcs_plane' as const, offset, provenance: 'inferred' as const })
  return {
    version: 1 as const,
    wcs: { clearance: 30, retract: 25, feed: 20.5, top: 20, bottom },
    machine: { clearance: 30, retract: 25, feed: 20.5, top: 20, bottom },
    intent: {
      version: 1 as const,
      clearance: plane(30), retract: plane(25), feed: plane(20.5), top: plane(20), bottom: plane(bottom),
    },
    dependencyIds: [stock.id, 'part-step'],
  }
}

function seed(preview: (setupId: string, operation: Operation) => Promise<unknown>): void {
  const setup = {
    id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    wcs: {
      id: 'wcs-1', label: 'G54', fixtureOffset: 54,
      origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
      stockId: stock.id,
      originBinding: { kind: 'stock_corner', stockId: stock.id, cornerIndex: 0 },
    },
    stock: null,
  } as unknown as Setup
  const state = useCamStore.getState()
  useCamStore.setState({
    toolLibrary: [tool],
    computeOperationToolpath: vi.fn(),
    previewOperationSmartHeightPlan: vi.fn(preview),
    project: {
      ...state.project,
      setups: [setup],
      activeSetupId: setup.id,
      stocks: [stock],
      geometry: [{
        id: 'part-step', name: 'Part.step', type: 'brep', format: 'step', loaded: true,
        assignedStockId: stock.id,
        position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
        boundingBox: { min: { x: 10, y: 10, z: 0 }, max: { x: 90, y: 70, z: 12 } },
        loops: [], layers2d: [],
      }],
    },
  } as never)
}

function openStock(typeLabel: '2D Pocket' | '2D Adaptive Clearing'): void {
  render(<NewOperationModal />)
  act(() => useCamStore.getState().openModal('new-operation'))
  fireEvent.click(screen.getByText(typeLabel))
  fireEvent.click(screen.getByText('Tool'))
  fireEvent.click(screen.getByText(tool.name))
  fireEvent.click(screen.getByText('Geometry'))
  fireEvent.click(screen.getByTestId(typeLabel === '2D Pocket'
    ? 'pocket-stock-smart-height'
    : 'adaptive-stock-smart-height'))
}

describe('WO-3332: Stock boundary Bottom of cut in the New Operation dialog', () => {
  beforeEach(() => {
    useCamStore.getState().closeModal()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it.each([
    ['2D Adaptive Clearing', 'adaptive'],
    ['2D Pocket', 'pocket'],
  ] as const)('%s: Smart shows the part base; a typed Z is saved; Smart clears it', async (typeLabel, kind) => {
    const seen: Array<number | undefined> = []
    seed(async (_setupId, operation) => {
      const authored = (operation.params as { stockBottomOfCutWcsMm?: number }).stockBottomOfCutWcsMm
      seen.push(authored)
      return smartHeightPlanFixture(operation, snapshot(authored ?? 0))
    })
    openStock(typeLabel)
    const field = await screen.findByTestId(`${kind}-stock-bottom-of-cut`)
    expect(within(field).getByText('Bottom of cut')).toBeTruthy()
    expect(screen.getByTestId(`${kind}-stock-bottom-of-cut-smart`).className).toContain('op-toggle-active')
    expect(screen.getByTestId(`${kind}-stock-bottom-of-cut-hint`).textContent).toMatch(/^Smart: the part's base/)
    await waitFor(() => expect(screen.getByTestId('resolved-height-plan')).not.toBeNull())
    const input = within(field).getByRole('textbox') as HTMLInputElement
    await waitFor(() => expect(input.value).toBe('0'))

    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '5' } })
    fireEvent.blur(input)
    await waitFor(() => expect(seen.at(-1)).toBe(5))
    expect(screen.getByTestId(`${kind}-stock-bottom-of-cut-smart`).className).not.toContain('op-toggle-active')
    expect(screen.getByTestId(`${kind}-stock-bottom-of-cut-hint`).textContent).toMatch(/^Your Bottom of cut/)

    await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByTestId('op-create'))
    const created = useCamStore.getState().project.setups[0].operations.at(-1)!
    expect(created.params).toMatchObject({ boundarySource: 'stock', stockBottomOfCutWcsMm: 5 })
  })

  it('pressing Smart removes the typed Z', async () => {
    const seen: Array<number | undefined> = []
    seed(async (_setupId, operation) => {
      const authored = (operation.params as { stockBottomOfCutWcsMm?: number }).stockBottomOfCutWcsMm
      seen.push(authored)
      return smartHeightPlanFixture(operation, snapshot(authored ?? 0))
    })
    openStock('2D Adaptive Clearing')
    const field = await screen.findByTestId('adaptive-stock-bottom-of-cut')
    const input = within(field).getByRole('textbox') as HTMLInputElement
    fireEvent.focus(input)
    fireEvent.change(input, { target: { value: '4' } })
    fireEvent.blur(input)
    await waitFor(() => expect(seen.at(-1)).toBe(4))
    fireEvent.click(screen.getByTestId('adaptive-stock-bottom-of-cut-smart'))
    await waitFor(() => expect(seen.at(-1)).toBeUndefined())
    fireEvent.click(screen.getByTestId('op-create'))
    const created = useCamStore.getState().project.setups[0].operations.at(-1)!
    expect(created.params).not.toHaveProperty('stockBottomOfCutWcsMm')
  })

  it('a Stock refusal is two short lines with no code and no Repair line', async () => {
    const message = 'Nothing to clear: the part fills the stock down to Bottom of cut.\n' +
      'To cut into the part, set Boundary to Selected geometry and pick an outline.'
    seed(async () => { throw new Error(message) })
    openStock('2D Adaptive Clearing')
    const refusal = await screen.findByTestId('stock-boundary-refusal')
    const lines = [...refusal.children].map(child => child.textContent)
    expect(lines).toEqual(message.split('\n'))
    const preview = screen.getByTestId('adaptive-stock-smart-height-preview')
    expect(preview.textContent).not.toMatch(/resolution_refused|Repair|Smart Height V2/)
    expect(screen.queryByTestId('resolved-height-refusal')).toBeNull()
  })
})
