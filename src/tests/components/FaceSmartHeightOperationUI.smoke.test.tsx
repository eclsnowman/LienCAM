// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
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
  id: 'tool-1', name: 'Face mill 12mm', type: 'flat_end_mill', diameter: 12,
  fluteLength: 25, numberOfFlutes: 3,
} as unknown as Tool

const faceSnapshot = {
  version: 1 as const,
  wcs: { clearance: 30, retract: 25, feed: 20.5, top: 20, bottom: 10 },
  machine: { clearance: 30, retract: 25, feed: 20.5, top: 20, bottom: 10 },
  intent: {
    version: 1 as const,
    clearance: { reference: 'wcs_plane' as const, offset: 30, provenance: 'inferred' as const },
    retract: { reference: 'wcs_plane' as const, offset: 25, provenance: 'inferred' as const },
    feed: { reference: 'wcs_plane' as const, offset: 20.5, provenance: 'inferred' as const },
    top: { reference: 'wcs_plane' as const, offset: 20, provenance: 'inferred' as const },
    bottom: { reference: 'wcs_plane' as const, offset: 10, provenance: 'inferred' as const },
  },
  dependencyIds: [stock.id],
}

function seed(): void {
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
    previewOperationSmartHeightPlan: vi.fn(async (_setupId: string, operation: Operation) =>
      smartHeightPlanFixture(operation, faceSnapshot)),
    previewFaceSmartHeights: vi.fn(() => faceSnapshot),
    project: {
      ...state.project,
      setups: [setup], activeSetupId: setup.id,
      stocks: [stock], geometry: [],
    },
  } as never)
}

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  act(() => useCamStore.getState().closeModal())
  seed()
})
afterEach(cleanup)

describe('Face Smart Height authoring UI', () => {
  it('chooses the starting physical end condition and persists the WCS policy', async () => {
    render(<NewOperationModal />)
    act(() => useCamStore.getState().openModal('new-operation'))
    fireEvent.click(screen.getByText('2D Face'))
    fireEvent.click(screen.getByText('Tool'))
    fireEvent.click(screen.getByText('Face mill 12mm'))
    fireEvent.click(screen.getByText('Heights'))

    const create = screen.getByTestId('op-create') as HTMLButtonElement
    const mode = screen.getByTestId('face-height-mode') as HTMLSelectElement
    expect(mode.value).toBe('explicit_depth')
    expect(screen.queryByTestId('face-height-unconfirmed')).toBeNull()
    expect(await screen.findByTestId('resolved-height-plan')).not.toBeNull()
    expect(create.disabled).toBe(false)

    fireEvent.click(create)
    const created = useCamStore.getState().project.setups[0].operations[0]
    expect(created.smartHeight).toMatchObject({
      kind: 'smart_v2',
      intent: {
        policy: { operationType: 'face', variant: 'explicit_depth' },
        machining: {
          // repinned back to main's -5 (11-04, rule 7): WO-3380 narrowed the C-02 skim to a stock holding a
          // flat drawing; this stock holds no part, so a new Face keeps the setup's default end.
          end: { value: { kind: 'bounded_plane', plane: { reference: 'wcs_plane', offsetMm: -5 } } },
          scope: { value: { kind: 'stock_footprint', stockId: stock.id } },
        },
      },
    })
  })

  it('offers the durable workspace face picker for the model-target policy', () => {
    render(<NewOperationModal />)
    act(() => useCamStore.getState().openModal('new-operation'))
    fireEvent.click(screen.getByText('2D Face'))
    fireEvent.click(screen.getByText('Heights'))
    fireEvent.change(screen.getByTestId('face-height-mode'), { target: { value: 'target_face' } })
    expect(screen.getByTestId('pick-face-target')).not.toBeNull()
    expect(screen.getByTestId('face-target-readout').textContent).toContain('No target face selected')
    expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(true)
  })

})
