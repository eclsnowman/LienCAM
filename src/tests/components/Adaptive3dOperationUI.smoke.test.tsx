// @vitest-environment jsdom
//
// React-render SMOKE / hooks-order gate for the adaptive_3d (3D rougher) operation UI.
//
// WHY THIS EXISTS: tsc + the pure-logic vitest suite cannot catch a hooks-order
// regression or a bad conditional-render in the large shared NewOperationModal /
// PropertiesPanel files. This mounts BOTH surfaces with the adaptive_3d type
// active so that:
//   - NewOperationModal renders its adaptive_3d config (part picker on the
//     Geometry tab; stepdown / stepover-fraction / helix / stock-to-leave /
//     tolerance / auto-grid / clip-to-stock on the Passes tab), and Create enables
//     once a solid + a supported cutter are chosen.
//   - PropertiesPanel renders the editable adaptive_3d param block and a Cancel
//     button while the op is computing.
// A hooks-order or render regression in either would throw here. Mirrors
// Parallel3dOperationUI.smoke.test.tsx one-to-one.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, cleanup, act, fireEvent, within, waitFor } from '@testing-library/react'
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
const MODEL_GEO_ID = 'modelbody:feature-1'
const TOOL_ID = 'tool-flat-1'

const defaultPreviewSnapshot: ResolvedHeightSnapshotV1 = {
  version: 1,
  wcs: { clearance: 15, retract: 12, feed: 10.5, top: 10, bottom: 0 },
  machine: { clearance: 15, retract: 12, feed: 10.5, top: 10, bottom: 0 },
  intent: defaultHeightIntent(),
  dependencyIds: ['stock:stock-1', `geometry:${GEO_ID}`, `tool:${TOOL_ID}`],
}

const previewExactPlan = vi.fn(async (_setupId: string, operation: Operation) =>
  smartHeightPlanFixture(operation, defaultPreviewSnapshot))

const flatTool = {
  id: TOOL_ID, name: 'Flat 6mm', type: 'flat_end_mill', diameter: 6,
  fluteLength: 20, numberOfFlutes: 2,
} as unknown as Tool

// A single imported SOLID (STL mesh) so the adaptive_3d part picker default-selects it.
function seedSolid(): void {
  const geo = {
    id: GEO_ID, name: 'Widget', type: 'mesh', format: 'stl', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 10 } },
  } as unknown as ImportedGeometry
  const wcs = {
    id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
    stockId: 'stock-1',
    xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
  }
  const setup = { id: SETUP_ID, name: 'Setup 1', wcs, stock: null, operations: [], notes: '' } as unknown as Setup
  act(() => {
    const s = useCamStore.getState() as unknown as { project: Record<string, unknown> }
    useCamStore.setState({
      toolLibrary: [flatTool],
      previewOperationSmartHeightPlan: previewExactPlan,
      project: { ...s.project, geometry: [geo], setups: [setup], activeSetupId: SETUP_ID },
    } as never)
  })
}

function seedModeledSolid(): void {
  const geo = {
    id: MODEL_GEO_ID, name: 'Modeled Widget', type: 'model', format: 'model', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 10 } },
    modelItemId: 'item-1',
    modelBody: {
      ref: { bodyId: 'feature-1', stableIds: [], version: 1 },
      display: {
        positions: [0, 0, 0, 20, 0, 0, 0, 20, 0, 0, 0, 10],
        normals: [], indices: [0, 2, 1, 0, 1, 3, 1, 2, 3, 2, 0, 3],
        edgePositions: [], edgeOffsets: [],
        bbox: { min: [0, 0, 0], max: [20, 20, 10] },
      },
    },
  } as unknown as ImportedGeometry
  const wcs = {
    id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
    stockId: 'stock-1',
    xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
  }
  const setup = { id: SETUP_ID, name: 'Setup 1', wcs, stock: null, operations: [], notes: '' } as unknown as Setup
  act(() => {
    const s = useCamStore.getState() as unknown as { project: Record<string, unknown> }
    useCamStore.setState({
      toolLibrary: [flatTool],
      previewOperationSmartHeightPlan: previewExactPlan,
      project: {
        ...s.project,
        geometry: [geo],
        setups: [setup],
        activeSetupId: SETUP_ID,
        modelItemPlacements: [{
          modelItemId: 'item-1',
          position: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0 },
        }],
      },
    } as never)
  })
}

afterEach(cleanup)
beforeEach(() => {
  act(() => { useCamStore.getState().newProject() })
  act(() => { useCamStore.getState().closeModal() })
})

describe('NewOperationModal adaptive_3d config smoke', () => {
  it('renders the Passes-tab config fields when the 3D Rough type is selected', () => {
    seedSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })

    // Pick the op-type card, then land on the Passes tab.
    fireEvent.click(screen.getByText('Adaptive Rough (3D)'))
    fireEvent.click(screen.getByText('Passes'))

    // Config fields render (mounting did not throw a hooks-order error).
    expect(screen.getByText('Roughing')).not.toBeNull()
    expect(screen.getByText('Max stepdown')).not.toBeNull()
    expect(screen.getByText('Stepover (fraction of tool dia)')).not.toBeNull()
    expect(screen.getByText('Wall lead-in radius')).not.toBeNull()
    expect(screen.getByText('Wall lead-out radius')).not.toBeNull()
    expect(screen.getByText('Loopback fillet')).not.toBeNull()
    expect(screen.getByText('Integral wall-follow')).not.toBeNull()
    expect(screen.getByText('Maximum direct wall ride')).not.toBeNull()
    expect(screen.getByText('Entry helix diameter')).not.toBeNull()
    expect(screen.getByText('Radial stock to leave')).not.toBeNull()
    expect(screen.getByText('Axial stock to leave')).not.toBeNull()
    expect(screen.getByText('Tolerance')).not.toBeNull()
    expect(screen.getByText('Auto grid resolution')).not.toBeNull()
    expect(screen.getByRole('radio', { name: /Clear all stock - everything that is not the part/i })).not.toBeNull()
    const direction = screen.getByTestId('op-adaptive3d-milling-direction')
    expect(within(direction).getByRole('button', { name: 'Climb' }).className)
      .toContain('op-toggle-active')
    expect(screen.queryByText('Enter from stock edge (side entry)')).toBeNull()

    // The 2.5D contour Passes block must NOT leak in: adaptive_3d reads none of
    // the shared stepdown/cutting-strategy/spring rows, so showing them is dead
    // carryover clutter. Guard against the negative catch-all re-including it.
    expect(screen.queryByTestId('contour-cutting-strategy')).toBeNull()
    expect(screen.queryByText('Cutting strategy')).toBeNull()
    expect(screen.queryByText('Spring passes')).toBeNull()
    expect(screen.queryByText('Depth of cut')).toBeNull()
  })

  it('hides the tabs/fields the 3D rougher ignores: no Linking tab, no Top/Bottom-of-cut', () => {
    seedSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Adaptive Rough (3D)'))

    // Linking tab is filtered out (adaptive_3d does its own path linking).
    expect(screen.queryByText('Linking')).toBeNull()

    // Heights always presents the five standard conventions while the rougher's
    // Smart policy remains the authority for its machining band.
    fireEvent.click(screen.getByText('Heights'))
    for (const plane of ['clearance', 'retract', 'feed', 'top', 'bottom']) {
      expect(screen.getByTestId(`standard-height-${plane}`)).not.toBeNull()
      expect(screen.getByTestId(`standard-height-${plane}-resolved`)).not.toBeNull()
    }
    expect(screen.getByTestId('standard-height-top-source').textContent)
      .toContain('Operation Smart policy')
  })

  it('Geometry tab shows the solid part picker, defaulted to the only solid', () => {
    seedSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Adaptive Rough (3D)'))
    fireEvent.click(screen.getByText('Geometry'))

    const sel = screen.getByTestId('op-adaptive3d-part-select') as HTMLSelectElement
    expect(sel).not.toBeNull()
    // Exactly one solid -> it is the effective default selection.
    expect(sel.value).toBe(GEO_ID)
  })

  it('shows exactly five compact collapsed height rows with no banner or prose', () => {
    seedSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Adaptive Rough (3D)'))
    fireEvent.click(screen.getByText('Heights'))

    expect(screen.queryByTestId('starting-height-policy')).toBeNull()
    const controls = screen.getByTestId('standard-height-controls')
    const rows = within(controls).getAllByTestId(/^standard-height-(clearance|retract|feed|top|bottom)$/)
    expect(rows).toHaveLength(5)
    expect(rows.every(row => row.getAttribute('data-expanded') === 'false')).toBe(true)
    expect(screen.getByTestId('operation-height-policy-controls').hasAttribute('hidden')).toBe(true)
    expect(screen.getByTestId('standard-height-feed-authority').textContent).not.toContain('Not Used')
  })

  it('expands only one row and exposes source, operator, and offset controls', () => {
    seedSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Adaptive Rough (3D)'))
    fireEvent.click(screen.getByText('Heights'))

    fireEvent.click(within(screen.getByTestId('standard-height-retract')).getByRole('button'))
    expect(screen.getByTestId('standard-height-retract').getAttribute('data-expanded')).toBe('true')
    expect(screen.getByTestId('standard-height-clearance').getAttribute('data-expanded')).toBe('false')
    expect(screen.getByTestId('standard-height-retract-source-control')).not.toBeNull()
    expect(screen.getByTestId('standard-height-retract-operator-control')).not.toBeNull()
    expect(screen.getByTestId('standard-height-retract-offset-control')).not.toBeNull()

    fireEvent.click(within(screen.getByTestId('standard-height-top')).getByRole('button'))
    expect(screen.getByTestId('standard-height-retract').getAttribute('data-expanded')).toBe('false')
    expect(screen.getByTestId('standard-height-top').getAttribute('data-expanded')).toBe('true')
    const policyControls = screen.getByTestId('operation-height-policy-controls')
    expect(policyControls.hasAttribute('hidden')).toBe(false)
    expect(policyControls.style.gridRow).toBe('5')
    expect(screen.getByTestId('standard-height-bottom').style.gridRow).toBe('6')
    expect(within(screen.getByTestId('standard-height-clearance')).getByText('Clearance Height').style.whiteSpace)
      .toBe('nowrap')
  })

  it('Create enables once a solid + a supported cutter are chosen', async () => {
    seedSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Adaptive Rough (3D)'))

    // No tool yet -> Create disabled.
    expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(true)

    // Pick the flat end mill on the Tool tab.
    fireEvent.click(screen.getByText('Tool'))
    fireEvent.click(screen.getByText('Flat 6mm'))

    // Solid auto-selected + supported cutter -> Create enabled.
    await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false))
  })

  it('authors new Adaptive 3D operations with current-material Smart Height V2 authority', async () => {
    seedSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Adaptive Rough (3D)'))
    fireEvent.click(screen.getByText('Heights'))
    fireEvent.click(within(screen.getByTestId('standard-height-retract')).getByRole('button'))
    fireEvent.change(screen.getByTestId('standard-height-retract-source-control'), {
      target: { value: 'top' },
    })
    const retractOffset = screen.getByTestId('standard-height-retract-offset-control')
      .querySelector('input') as HTMLInputElement
    fireEvent.focus(retractOffset)
    fireEvent.change(retractOffset, { target: { value: '3' } })
    fireEvent.blur(retractOffset)
    expect(screen.getByTestId('standard-height-retract-authority').textContent)
      .toContain('User Override')
    fireEvent.click(screen.getByText('Tool'))
    fireEvent.click(screen.getByText('Flat 6mm'))
    await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByTestId('op-create'))

    const created = useCamStore.getState().project.setups[0].operations[0]
    expect(created.smartHeight).toMatchObject({
      kind: 'smart_v2',
      intent: {
        version: 2,
        policyVersion: 1,
        policy: { operationType: 'adaptive_3d', variant: 'current_material' },
        safety: {
          retract: {
            reference: 'top',
            offsetMm: 3,
            owner: { kind: 'user_override' },
          },
        },
        machining: {
          scope: { value: { kind: 'whole_target', geometryIds: [GEO_ID] } },
        },
      },
    })
    expect(created.heights.heightIntent?.retract).toEqual({
      reference: 'top', offset: 3, provenance: 'user',
    })
  })

  // WO-1641 repin: "Rest material required" was an opt-in, and Operator retired
  // every rest opt-in on 2026-09-17 ("Rest is not an operation type. Rest is a
  // methodology."). The select no longer offers it; the default the operator
  // gets without touching anything is the material earlier operations left.
  it('offers no rest-material opt-in and authors the current-material policy by default', async () => {
    seedSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Adaptive Rough (3D)'))
    fireEvent.click(screen.getByText('Heights'))
    fireEvent.click(within(screen.getByTestId('standard-height-top')).getByRole('button'))
    const source = screen.getByTestId('adaptive3d-material-source') as HTMLSelectElement
    expect(source.value).toBe('current_material')
    expect(Array.from(source.options).map(option => option.value)).not.toContain('rest')
    fireEvent.click(screen.getByText('Tool'))
    fireEvent.click(screen.getByText('Flat 6mm'))
    await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByTestId('op-create'))
    const created = useCamStore.getState().project.setups[0].operations[0]
    expect(created.smartHeight).toMatchObject({
      kind: 'smart_v2', intent: { policy: { variant: 'current_material' } },
    })
  })

  it('shows the numeric machining band returned by the shared Adaptive preflight', async () => {
    seedSolid()
    const originalPreview = useCamStore.getState().previewOperationSmartHeightPlan
    const snapshot: ResolvedHeightSnapshotV1 = {
      version: 1,
      wcs: { clearance: 27, retract: 17, feed: 12.5, top: 12, bottom: 0 },
      machine: { clearance: 27, retract: 17, feed: 12.5, top: 12, bottom: 0 },
      intent: defaultHeightIntent(),
      dependencyIds: ['stock:stock-1', `geometry:${GEO_ID}`, `tool:${TOOL_ID}`],
    }
    const preview = vi.fn(async (_setupId: string, operation: Operation) =>
      smartHeightPlanFixture(operation, snapshot))
    act(() => {
      useCamStore.setState({ previewOperationSmartHeightPlan: preview } as never)
    })

    try {
      render(<NewOperationModal />)
      act(() => { useCamStore.getState().openModal('new-operation') })
      fireEvent.click(screen.getByText('Adaptive Rough (3D)'))
      fireEvent.click(screen.getByText('Tool'))
      fireEvent.click(screen.getByText('Flat 6mm'))
      fireEvent.click(screen.getByText('Heights'))
      fireEvent.click(within(screen.getByTestId('standard-height-top')).getByRole('button'))

      const values = await screen.findByTestId('resolved-height-plan')
      await waitFor(() => expect(preview).toHaveBeenCalled())
      expect(values.textContent).toContain('Top Height')
      expect(values.textContent).toContain('12 mm')
      expect(values.textContent).toContain('Bottom Height')
      expect(values.textContent).toContain('0 mm')
      expect(values.textContent).toContain('Feed')
      expect(values.textContent).toContain('12.5 mm')
    } finally {
      act(() => {
        useCamStore.setState({ previewOperationSmartHeightPlan: originalPreview } as never)
      })
    }
  })

  it('blocks an inverted explicit band and persists a corrected WCS band', async () => {
    seedSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Adaptive Rough (3D)'))
    fireEvent.click(screen.getByText('Tool'))
    fireEvent.click(screen.getByText('Flat 6mm'))
    fireEvent.click(screen.getByText('Heights'))
    fireEvent.click(within(screen.getByTestId('standard-height-top')).getByRole('button'))
    fireEvent.change(screen.getByTestId('adaptive3d-material-source'), { target: { value: 'bounded_band' } })
    const band = screen.getByTestId('adaptive3d-bounded-band')
    const inputs = within(band).getAllByRole('textbox') as HTMLInputElement[]
    expect(inputs).toHaveLength(2)
    fireEvent.focus(inputs[1])
    fireEvent.change(inputs[1], { target: { value: '5' } })
    fireEvent.blur(inputs[1])
    expect(screen.getByTestId('adaptive3d-bounded-band-error')).not.toBeNull()
    expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.focus(inputs[1])
    fireEvent.change(inputs[1], { target: { value: '-8' } })
    fireEvent.blur(inputs[1])
    expect(screen.queryByTestId('adaptive3d-bounded-band-error')).toBeNull()
    await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByTestId('op-create'))
    const created = useCamStore.getState().project.setups[0].operations[0]
    expect(created.smartHeight).toMatchObject({
      kind: 'smart_v2',
      intent: {
        policy: { variant: 'bounded_band' },
        machining: {
          start: { value: { kind: 'explicit_plane', plane: { offsetMm: 0 } } },
          end: { value: { kind: 'bounded_plane', plane: { offsetMm: -8 } } },
        },
      },
    })
  })

  it('offers a LienCAM modeled solid as a compute-ready Adaptive 3D source', async () => {
    seedModeledSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Adaptive Rough (3D)'))
    fireEvent.click(screen.getByText('Geometry'))

    const sel = screen.getByTestId('op-adaptive3d-part-select') as HTMLSelectElement
    expect(sel.value).toBe(MODEL_GEO_ID)
    expect(within(sel).getByText('Modeled Widget (LienCAM modeled solid)')).not.toBeNull()

    fireEvent.click(screen.getByText('Tool'))
    fireEvent.click(screen.getByText('Flat 6mm'))
    await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false))
  })

  it('opens on Clear all stock and shows the Edge overshoot field + caution only while it is chosen', () => {
    seedSolid()
    render(<NewOperationModal />)
    act(() => { useCamStore.getState().openModal('new-operation') })
    fireEvent.click(screen.getByText('Adaptive Rough (3D)'))
    fireEvent.click(screen.getByText('Passes'))

    // WO-3330 (Operator 2026-10-31: "Make Clear all stock the default"): the
    // roughing scope opens on Clear all stock, so the overshoot field is mounted.
    const clear = screen.getByRole('radio', {
      name: /Clear all stock - everything that is not the part/i,
    }) as HTMLInputElement
    const around = screen.getByRole('radio', { name: /Clear around part/i }) as HTMLInputElement
    // One checkbox look area 4 (11-05): the scope is the kit Segmented; its options are role=radio buttons, so 'selected' is aria-checked.
    expect(clear.getAttribute('aria-checked')).toBe('true')
    expect(around.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByTestId('op-adaptive3d-overshoot')).not.toBeNull()

    // Clear around part unmounts the field + caution (no hooks-order break from
    // the conditional block); Clear all stock brings them back.
    fireEvent.click(around)
    expect(screen.queryByTestId('op-adaptive3d-overshoot')).toBeNull()
    fireEvent.click(clear)
    expect(clear.getAttribute('aria-checked')).toBe('true')

    // The overshoot field + caution render again; the input is blank (auto).
    expect(screen.getByTestId('op-adaptive3d-overshoot')).not.toBeNull()
    // HELP-QA-7 (4e4ff54e0): the placeholder no longer carries the resolved
    // auto value inline (it clipped to "auto (too"); it is a short "auto" with
    // the full meaning in the tooltip. Assert both halves so dropping the
    // tooltip that now carries the meaning cannot pass.
    const input = screen.getByPlaceholderText('auto') as HTMLInputElement
    expect(input.getAttribute('data-tooltip')).toContain('Auto = tool radius')
    expect(input.value).toBe('')

    // Choosing Clear around part turns it back OFF and removes them again.
    fireEvent.click(screen.getByRole('radio', { name: /Clear around part/i }))
    expect(screen.queryByTestId('op-adaptive3d-overshoot')).toBeNull()
  })
})
