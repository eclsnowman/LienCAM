// @vitest-environment jsdom
//
// WO-3254: the three authoring surfaces of Parallel Finish's Path choice.
//   New Operation -> Passes: Path = Parallel / Surface spiral; the section names
//     the spiral, the raster-only pass angle hides, and Create saves the key
//     ONLY for a spiral (a raster saves exactly the params it always did).
//   Edit (the same modal on a saved spiral) keeps the spiral.
//   Properties: the Path select is one undo entry that invalidates the path.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react'
import type { ImportedGeometry, Operation, ResolvedHeightSnapshotV1, Setup, Tool } from '../../types'
import { smartHeightPlanFixture } from '../helpers/smartHeightPlanFixture'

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

const { NewOperationModal } = await import('../../components/modals/NewOperationModal')

const { useCamStore } = await import('../../store')
const { buildParallel3dSmartIntent } = await import('../../lib/cam/smartHeights')
const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')

const SETUP_ID = 'setup-1'
const GEO_ID = 'geo-solid-1'
const TOOL_ID = 'tool-ball-1'

const ballTool = {
  id: TOOL_ID, name: 'Ball 6mm', type: 'ball_end_mill', diameter: 6,
  fluteLength: 20, numberOfFlutes: 2,
} as unknown as Tool

const snapshot: ResolvedHeightSnapshotV1 = {
  version: 1,
  wcs: { clearance: 15, retract: 12, feed: 10.5, top: 10, bottom: 2 },
  machine: { clearance: 15, retract: 12, feed: 10.5, top: 10, bottom: 2 },
  intent: defaultHeightIntent(),
  dependencyIds: [GEO_ID],
}

const geo = {
  id: GEO_ID, name: 'Dome', type: 'mesh', format: 'stl', loaded: true,
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 10 } },
} as unknown as ImportedGeometry

function seed(operations: Operation[] = []): void {
  const wcs = {
    id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
    xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
  }
  const setup = { id: SETUP_ID, name: 'Setup 1', wcs, stock: null, operations, notes: '' } as unknown as Setup
  act(() => {
    useCamStore.setState((s) => ({
      toolLibrary: [ballTool],
      previewOperationSmartHeightPlan: vi.fn(async (_setupId: string, operation: Operation) =>
        smartHeightPlanFixture(operation, snapshot)),
      project: {
        ...s.project, geometry: [geo], setups: [setup], activeSetupId: SETUP_ID,
        ...(operations[0] ? { activeOperationId: operations[0].id } : {}),
      },
      viewer: { ...s.viewer, selectedGeometryId: null, selectedStockId: null, selectedNestId: null },
    } as never))
  })
}

function savedOp(params: Record<string, unknown>): Operation {
  const heightIntent = defaultHeightIntent()
  return {
    id: 'op-p3d-1', name: 'Dome finish', type: 'parallel_3d', toolId: TOOL_ID,
    enabled: true, status: 'ready', geometrySelections: [GEO_ID],
    toolpathMoves: [{ type: 'rapid', x: 0, y: 0, z: 15 }, { type: 'feed', x: 1, y: 0, z: 5, role: 'cut' }],
    passes: { stepdown: 2, stepover: 3, stockToLeave: 0, finishPasses: 1, springPasses: 0 },
    linking: {},
    heights: {
      clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 2,
      feedHeight: 0.5, topHeight: 0, topHeightMode: 'stock_top',
      bottomHeight: -5, bottomHeightMode: 'absolute', heightIntent,
    },
    params,
    smartHeight: {
      kind: 'smart_v2',
      intent: buildParallel3dSmartIntent({ setupId: SETUP_ID, geometryIds: [GEO_ID], safetyIntent: heightIntent }),
    },
  } as unknown as Operation
}

const RASTER = { stepover: 1, angleDeg: 30, tolerance: 0.05, useStockBoundary: false }

async function createFromModal(choose?: 'spiral' | 'parallel-after-spiral'): Promise<Operation> {
  seed()
  render(<NewOperationModal />)
  act(() => { useCamStore.getState().openModal('new-operation') })
  fireEvent.click(screen.getByText('Parallel Finish (3D)'))
  fireEvent.click(screen.getByText('Passes'))
  const path = screen.getByTestId('op-parallel3d-path') as HTMLSelectElement
  expect(path.value).toBe('parallel')
  if (choose !== undefined) fireEvent.change(path, { target: { value: 'spiral' } })
  if (choose === 'parallel-after-spiral') fireEvent.change(path, { target: { value: 'parallel' } })
  fireEvent.click(screen.getByText('Tool'))
  fireEvent.click(screen.getByText('Ball 6mm'))
  await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByTestId('op-create'))
  return useCamStore.getState().project.setups[0].operations[0]
}

afterEach(cleanup)
beforeEach(() => {
  act(() => { useCamStore.getState().newProject() })
  act(() => { useCamStore.getState().closeModal() })
})

describe('WO-3254 New Operation: Path = Parallel / Surface spiral', () => {
  it('the section names the spiral and hides the raster-only pass angle', () => {
    seed()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Parallel Finish (3D)'))
    fireEvent.click(screen.getByText('Passes'))
    expect(screen.getByTestId('op-parallel3d-section').textContent).toBe('Raster fill')
    expect(screen.getByText('Pass angle')).not.toBeNull()
    fireEvent.change(screen.getByTestId('op-parallel3d-path'), { target: { value: 'spiral' } })
    expect(screen.getByTestId('op-parallel3d-section').textContent).toBe('Surface spiral')
    expect(screen.queryByText('Pass angle')).toBeNull()
    // The Edge overrun blank means "none" for a spiral (strict boundary).
    const overrun = screen.getByTestId('op-parallel3d-overshoot').querySelector('input') as HTMLInputElement
    expect(overrun.placeholder).toBe('none')
    // The raster keeps every field it had.
    for (const label of ['Stepover', 'Tolerance', 'Surface-normal stock to leave', 'Finish depth limit']) {
      expect(screen.getByText(label)).not.toBeNull()
    }
  })

  it('Create saves pathPattern only for a spiral', async () => {
    const spiral = await createFromModal('spiral')
    expect(spiral.type).toBe('parallel_3d')
    expect(spiral.params.pathPattern).toBe('spiral')
    cleanup()
    act(() => { useCamStore.getState().newProject() })
    const raster = await createFromModal()
    expect('pathPattern' in raster.params).toBe(false)
    cleanup()
    act(() => { useCamStore.getState().newProject() })
    // Choosing Surface spiral and going back leaves no trace of it.
    const back = await createFromModal('parallel-after-spiral')
    expect(Object.keys(back.params).sort()).toEqual(Object.keys(raster.params).sort())
  })

  it('editing a saved spiral opens on Surface spiral', async () => {
    seed([savedOp({ ...RASTER, pathPattern: 'spiral' })])
    render(<NewOperationModal />)
    act(() => { useCamStore.setState({ activeModal: 'edit-operation', editingOpPayload: { setupId: SETUP_ID, opId: 'op-p3d-1' } } as never) })
    await waitFor(() => expect(screen.queryByText('Passes')).not.toBeNull())
    fireEvent.click(screen.getByText('Passes'))
    expect((screen.getByTestId('op-parallel3d-path') as HTMLSelectElement).value).toBe('spiral')
  })
})

describe('P2-7 Parallel Finish: cut direction on the operation card', () => {
  async function createWith(direction?: 'climb' | 'conventional' | 'zigzag'): Promise<Operation> {
    seed()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Parallel Finish (3D)'))
    fireEvent.click(screen.getByText('Passes'))
    const select = screen.getByTestId('op-parallel3d-direction') as HTMLSelectElement
    expect(select.value).toBe('zigzag')
    expect(Array.from(select.options).map(o => o.textContent)).toEqual(['Zigzag', 'Climb', 'Conventional'])
    if (direction !== undefined) fireEvent.change(select, { target: { value: direction } })
    fireEvent.click(screen.getByText('Tool'))
    fireEvent.click(screen.getByText('Ball 6mm'))
    await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByTestId('op-create'))
    return useCamStore.getState().project.setups[0].operations[0]
  }

  it('Create saves the chosen direction; the default stays zigzag', async () => {
    expect((await createWith()).params.direction).toBe('zigzag')
    for (const direction of ['climb', 'conventional'] as const) {
      cleanup()
      act(() => { useCamStore.getState().newProject() })
      expect((await createWith(direction)).params.direction).toBe(direction)
    }
  })

  it('a spiral hides the direction; editing a saved one-way pass opens on it', async () => {
    seed()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Parallel Finish (3D)'))
    fireEvent.click(screen.getByText('Passes'))
    fireEvent.change(screen.getByTestId('op-parallel3d-path'), { target: { value: 'spiral' } })
    expect(screen.queryByTestId('op-parallel3d-direction')).toBeNull()
    cleanup()
    act(() => { useCamStore.getState().newProject() })
    seed([savedOp({ ...RASTER, direction: 'conventional' })])
    render(<NewOperationModal />)
    act(() => { useCamStore.setState({ activeModal: 'edit-operation', editingOpPayload: { setupId: SETUP_ID, opId: 'op-p3d-1' } } as never) })
    await waitFor(() => expect(screen.queryByText('Passes')).not.toBeNull())
    fireEvent.click(screen.getByText('Passes'))
    expect((screen.getByTestId('op-parallel3d-direction') as HTMLSelectElement).value).toBe('conventional')
  })
})
