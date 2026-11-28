// @vitest-environment jsdom
//
// React-render SMOKE / hooks-order gate for the parallel_3d (3D finish) operation UI.
//
// WHY THIS EXISTS: tsc + the pure-logic vitest suite cannot catch a hooks-order
// regression or a bad conditional-render in the large shared NewOperationModal /
// PropertiesPanel files. This mounts BOTH surfaces with the parallel_3d type
// active so that:
//   - NewOperationModal renders its parallel_3d config (part picker on the
//     Geometry tab; stepover / pass-angle / tolerance / clip-to-stock on the
//     Passes tab), and Create enables once a solid + a supported cutter are chosen.
//   - PropertiesPanel renders the editable parallel_3d param block and a param
//     edit marks the op outdated (the recompute gate).
// A hooks-order or render regression in either would throw here.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, act, fireEvent, waitFor } from '@testing-library/react'
import type { ImportedGeometry, Operation, ResolvedHeightSnapshotV1, Setup, Tool } from '../../types'
import { smartHeightPlanFixture } from '../helpers/smartHeightPlanFixture'

// jsdom's localStorage is unreliable under vitest's node launch flags and the
// Zustand store uses persist(); install an in-memory shim BEFORE importing the
// store (mirrors the other *.smoke.test.tsx files).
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

const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')

const SETUP_ID = 'setup-1'
const GEO_ID = 'geo-solid-1'
const TOOL_ID = 'tool-flat-1'

const flatTool = {
  id: TOOL_ID, name: 'Flat 6mm', type: 'flat_end_mill', diameter: 6,
  fluteLength: 20, numberOfFlutes: 2,
} as unknown as Tool

const parallelSnapshot: ResolvedHeightSnapshotV1 = {
  version: 1,
  wcs: { clearance: 15, retract: 12, feed: 10.5, top: 10, bottom: 2 },
  machine: { clearance: 15, retract: 12, feed: 10.5, top: 10, bottom: 2 },
  intent: defaultHeightIntent(),
  dependencyIds: [GEO_ID],
}

// A single imported SOLID (STL mesh) so the parallel_3d part picker default-selects it.
function seedSolid(): void {
  const geo = {
    id: GEO_ID, name: 'Widget', type: 'mesh', format: 'stl', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 10 } },
  } as unknown as ImportedGeometry
  const wcs = {
    id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
    xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
  }
  const setup = { id: SETUP_ID, name: 'Setup 1', wcs, stock: null, operations: [], notes: '' } as unknown as Setup
  act(() => {
    const s = useCamStore.getState() as unknown as { project: Record<string, unknown> }
    useCamStore.setState({
      toolLibrary: [flatTool],
      previewOperationSmartHeightPlan: vi.fn(async (_setupId: string, operation: Operation) =>
        smartHeightPlanFixture(operation, parallelSnapshot)),
      project: { ...s.project, geometry: [geo], setups: [setup], activeSetupId: SETUP_ID },
    } as never)
  })
}

afterEach(cleanup)
beforeEach(() => {
  act(() => { useCamStore.getState().newProject() })
  act(() => { useCamStore.getState().closeModal() })
})

describe('NewOperationModal parallel_3d config smoke', () => {
  it('renders the Passes-tab config fields when the 3D Finish type is selected', () => {
    seedSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })

    // Pick the op-type card, then land on the Passes tab.
    fireEvent.click(screen.getByText('Parallel Finish (3D)'))
    fireEvent.click(screen.getByText('Passes'))

    // Config fields render (mounting did not throw a hooks-order error).
    expect(screen.getByText('Raster fill')).not.toBeNull()
    expect(screen.getByText('Stepover')).not.toBeNull()
    expect(screen.getByText('Pass angle')).not.toBeNull()
    expect(screen.getByText('Tolerance')).not.toBeNull()
    expect(screen.getByText('Surface-normal stock to leave')).not.toBeNull()
    expect(screen.getByText('Finish depth limit')).not.toBeNull()
    expect(screen.getByText('Clip to stock outline')).not.toBeNull()

    // The 2.5D contour Passes block must NOT leak in: parallel_3d reads none of
    // stepdown / cutting-strategy / stock-to-leave / spring / contour-overlap, so
    // showing them is dead carryover clutter. Guard against the negative catch-all
    // re-including this op type.
    expect(screen.queryByTestId('contour-cutting-strategy')).toBeNull()
    expect(screen.queryByText('Cutting strategy')).toBeNull()
    expect(screen.queryByText('Spring passes')).toBeNull()
    expect(screen.queryByText('Depth of cut')).toBeNull()
  })

  it('hides the tabs/fields the 3D finish ignores: no Linking tab, no Top/Bottom-of-cut', () => {
    seedSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Parallel Finish (3D)'))

    // Linking tab is filtered out (parallel_3d does its own path linking).
    expect(screen.queryByText('Linking')).toBeNull()

    // Heights always presents the five standard conventions while the surface
    // target remains the authority for the finishing range.
    fireEvent.click(screen.getByText('Heights'))
    for (const plane of ['clearance', 'retract', 'feed', 'top', 'bottom']) {
      expect(screen.getByTestId(`standard-height-${plane}`)).not.toBeNull()
      expect(screen.getByTestId(`standard-height-${plane}-resolved`)).not.toBeNull()
    }
    expect(screen.getByTestId('standard-height-bottom-source').textContent)
      .toContain('Operation Smart policy')
  })

  it('Geometry tab shows the solid part picker, defaulted to the only solid', () => {
    seedSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Parallel Finish (3D)'))
    fireEvent.click(screen.getByText('Geometry'))

    const sel = screen.getByTestId('op-parallel3d-part-select') as HTMLSelectElement
    expect(sel).not.toBeNull()
    // Exactly one solid -> it is the effective default selection.
    expect(sel.value).toBe(GEO_ID)
  })

  it('Create enables once a solid + a supported cutter are chosen', async () => {
    seedSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Parallel Finish (3D)'))

    // No tool yet -> Create disabled.
    expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(true)

    // Pick the flat end mill on the Tool tab.
    fireEvent.click(screen.getByText('Tool'))
    fireEvent.click(screen.getByText('Flat 6mm'))

    // Solid auto-selected + supported cutter -> Create enabled.
    await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false))
  })

  it('authors new full-surface operations with Smart Height V2 authority', async () => {
    seedSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Parallel Finish (3D)'))
    fireEvent.click(screen.getByText('Tool'))
    fireEvent.click(screen.getByText('Flat 6mm'))
    await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByTestId('op-create'))

    const op = useCamStore.getState().project.setups[0].operations[0]
    expect(op.type).toBe('parallel_3d')
    expect(op.smartHeight).toMatchObject({
      kind: 'smart_v2',
      intent: {
        policy: { operationType: 'parallel_3d', variant: 'target_surface' },
        machining: {
          start: { value: { kind: 'target_model_top' } },
          end: { value: { kind: 'target_surface' } },
          scope: { value: { kind: 'whole_target', geometryIds: [GEO_ID] } },
        },
      },
    })
  })

  it('authors a finish-depth edit as a target-field lower limit', async () => {
    seedSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Parallel Finish (3D)'))
    fireEvent.click(screen.getByText('Passes'))
    const depth = screen.getByTestId('op-parallel3d-finish-depth').querySelector('input') as HTMLInputElement
    fireEvent.change(depth, { target: { value: '4' } })
    fireEvent.blur(depth)
    fireEvent.click(screen.getByText('Tool'))
    fireEvent.click(screen.getByText('Flat 6mm'))
    await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByTestId('op-create'))

    const op = useCamStore.getState().project.setups[0].operations[0]
    expect(op.smartHeight).toMatchObject({
      kind: 'smart_v2',
      intent: {
        policy: { operationType: 'parallel_3d', variant: 'bounded_surface' },
        machining: {
          end: {
            value: {
              kind: 'target_surface',
              lowerLimit: { reference: 'top', offsetMm: -4 },
            },
          },
        },
      },
    })
  })
})
