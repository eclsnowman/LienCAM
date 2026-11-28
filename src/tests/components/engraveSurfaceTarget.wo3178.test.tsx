// @vitest-environment jsdom
//
// WO-3252 (WO-3178 P1): Heights / Follow the surface gains Target - "Scene top
// (current)" or one named solid - in New Operation, Edit and Properties. The
// choice is the optional EngraveParams.surfaceTargetGeometryId; unset keeps
// the scene top, a flat-depth Engrave never carries it, and a gone solid is
// shown by its id, never reset to the scene top.

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EngraveParams } from '../../lib/cam/types'
import type { ImportedGeometry, Operation, ResolvedHeightSnapshotV1, Setup, Tool } from '../../types'
import { smartHeightPlanFixture } from '../helpers/smartHeightPlanFixture'

const memory = new Map<string, string>()
const storage: Storage = {
  get length() { return memory.size }, clear: () => memory.clear(),
  getItem: key => memory.get(key) ?? null, key: index => Array.from(memory.keys())[index] ?? null,
  removeItem: key => { memory.delete(key) },
  setItem: (key, value) => { memory.set(key, String(value)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })

const { NewOperationModal } = await import('../../components/modals/NewOperationModal')

const { useCamStore } = await import('../../store')
const { buildEngraveSmartHeightIntent } = await import('../../lib/cam/smartHeights')
const { defaultHeightIntent } = await import('../../lib/cam/heightIntent')
const {
  defaultEngraveParams, defaultHeights, defaultLinking, defaultPasses,
} = await import('../../components/modals/newOperationModalDefaults')

const tool = {
  id: 'engrave-tool-1', name: '90 degree engraving bit', type: 'chamfer_mill', diameter: 6,
  tipDiameter: 0.5, fluteLength: 10, shankDiameter: 6, overallLength: 50,
  numberOfFlutes: 2, angleFromAxisDeg: 45,
} as unknown as Tool

const snapshot: ResolvedHeightSnapshotV1 = {
  version: 1,
  wcs: { clearance: 15, retract: 5, feed: 2, top: 10, bottom: 9 },
  machine: { clearance: 15, retract: 5, feed: 2, top: 10, bottom: 9 },
  intent: {
    version: 1,
    clearance: { reference: 'wcs_plane', offset: 15, provenance: 'inferred' },
    retract: { reference: 'wcs_plane', offset: 5, provenance: 'inferred' },
    feed: { reference: 'wcs_plane', offset: 2, provenance: 'inferred' },
    top: { reference: 'wcs_plane', offset: 10, provenance: 'inferred' },
    bottom: { reference: 'wcs_plane', offset: 9, provenance: 'inferred' },
  },
  dependencyIds: ['art-1', tool.id],
}

const box = {
  min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 5 },
  size: { x: 20, y: 20, z: 5 }, center: { x: 10, y: 10, z: 2.5 },
}

function artwork(): ImportedGeometry {
  return {
    id: 'art-1', name: 'Artwork.dxf', filename: 'Artwork.dxf',
    type: 'curves_2d', format: 'dxf', loaded: true, loopsVersion: 4,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: box,
    loops: [{
      id: 'open-path', layerId: 'art-layer', closed: false, type: 'contour', area: 0,
      points: [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 0 }],
    }],
    layers2d: [{ id: 'art-layer', name: 'Artwork', color: '#fff', visible: true }],
  } as unknown as ImportedGeometry
}

function solid(id: string, name: string, extra: Partial<ImportedGeometry> = {}): ImportedGeometry {
  return {
    id, name, filename: `${name}.stl`, type: 'mesh', format: 'stl', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, boundingBox: box,
    ...extra,
  } as unknown as ImportedGeometry
}

function scene(): ImportedGeometry[] {
  return [artwork(), solid('lid', 'Lid'), solid('base', 'Base'), solid('vise', 'Vise', { workholding: true })]
}

function setup(operations: Operation[] = []): Setup {
  return {
    id: 'setup-1', name: 'Setup 1', notes: '', operations,
    wcs: {
      id: 'wcs-1', label: 'G54', fixtureOffset: 54,
      origin: { x: 0, y: 0, z: 0 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 },
    },
    stock: null,
  } as unknown as Setup
}

function followingEngrave(target?: string): Operation {
  return {
    id: 'follow-engrave', name: 'Engrave 1', type: 'engrave',
    enabled: true, status: 'ready', toolId: tool.id,
    geometrySelections: ['open-path'],
    heights: { ...defaultHeights, topHeight: 10, bottomHeight: 8 },
    passes: { ...defaultPasses }, linking: { ...defaultLinking },
    params: {
      ...defaultEngraveParams, geometryId: 'art-1', loopIds: ['open-path'],
      ...(target !== undefined ? { surfaceTargetGeometryId: target } : {}),
    },
    smartHeight: {
      kind: 'smart_v2',
      intent: buildEngraveSmartHeightIntent({
        setupId: 'setup-1', safetyIntent: defaultHeightIntent(),
        datumReference: 'wcs_plane', datumOffsetMm: 0, axialOffsetMm: 0,
        depth: { kind: 'explicit', depthMm: 0.4 }, followSurface: true,
        scope: { geometryIds: ['art-1'], loopIds: ['open-path'], includeOpen: true, includeClosed: true },
      }),
    },
    resolvedHeights: snapshot,
  } as unknown as Operation
}

function seed(operations: Operation[] = [], geometry = scene()) {
  const activeSetup = setup(operations)
  const preview = vi.fn(async (_setupId: string, operation: Operation) => smartHeightPlanFixture(operation, snapshot))
  const state = useCamStore.getState()
  useCamStore.setState({
    toolLibrary: [tool], computeOperationToolpath: vi.fn(),
    previewOperationSmartHeightPlan: preview,
    previewEngraveSmartHeights: vi.fn(() => snapshot),
    project: {
      ...state.project, setups: [activeSetup], activeSetupId: activeSetup.id,
      activeOperationId: activeSetup.operations[0]?.id, geometry, stocks: [],
    },
    viewer: { ...state.viewer, selectedGeometryId: null, selectedStockId: null, selectedNestId: null },
  } as never)
  return preview
}

async function authorNewEngrave(): Promise<void> {
  fireEvent.click(screen.getByText('Engrave / Trace'))
  fireEvent.click(screen.getByText('Tool'))
  fireEvent.click(screen.getByText(tool.name))
  fireEvent.click(screen.getByText('Geometry'))
  fireEvent.change(screen.getByTestId('op-geometry-select'), { target: { value: 'art-1' } })
  fireEvent.click(screen.getByRole('button', { name: /All loops/ }))
  fireEvent.click(screen.getByText('Heights'))
  await waitFor(() => expect(screen.getByTestId('engrave-height-policy')).not.toBeNull())
}

const optionTexts = (select: HTMLElement) => Array.from((select as HTMLSelectElement).options).map(option => option.textContent)
const savedParams = (id: string) =>
  useCamStore.getState().project.setups[0].operations.find(candidate => candidate.id === id)!.params as unknown as EngraveParams

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  act(() => useCamStore.getState().closeModal())
})
afterEach(cleanup)

describe('WO-3252: Follow the surface Target', () => {
  it('New Operation: Target lists Scene top and the solids (never workholding); Create saves the chosen id, Edit keeps it', async () => {
    const preview = seed()
    render(<NewOperationModal />)
    act(() => useCamStore.getState().openModal('new-operation'))
    await authorNewEngrave()

    expect(screen.queryByTestId('engrave-surface-target')).toBeNull()
    fireEvent.click(screen.getByTestId('engrave-follow-surface'))
    const select = screen.getByTestId('engrave-surface-target-select') as HTMLSelectElement
    expect(optionTexts(select)).toEqual(['Scene top (current)', 'Lid', 'Base'])
    expect(select.value).toBe('')
    fireEvent.change(select, { target: { value: 'base' } })
    expect(select.value).toBe('base')

    const depth = screen.getByText('Engraving depth').closest('.op-field-row')!.querySelector('input')!
    fireEvent.focus(depth)
    fireEvent.change(depth, { target: { value: '0.4' } })
    fireEvent.blur(depth)
    await waitFor(() => expect(screen.getByTestId('resolved-height-plan')).not.toBeNull())
    expect((preview.mock.calls.at(-1)![1].params as unknown as EngraveParams).surfaceTargetGeometryId).toBe('base')
    fireEvent.click(screen.getByTestId('op-create'))

    const created = useCamStore.getState().project.setups[0].operations.at(-1)!
    expect((created.params as unknown as EngraveParams).surfaceTargetGeometryId).toBe('base')
    // Path scope is the curves, never the target (geometrySelections[0] is not overloaded).
    expect(created.geometrySelections).toEqual(['open-path'])
    expect((created.params as unknown as EngraveParams).geometryId).toBe('art-1')

    act(() => useCamStore.getState().openEditOperation('setup-1', created.id))
    fireEvent.click(screen.getByText('Heights'))
    await waitFor(() => expect((screen.getByTestId('engrave-surface-target-select') as HTMLSelectElement).value).toBe('base'))
    fireEvent.change(screen.getByTestId('engrave-surface-target-select'), { target: { value: '' } })
    await waitFor(() => expect(screen.getByTestId('resolved-height-plan')).not.toBeNull())
    fireEvent.click(screen.getByTestId('op-create'))
    expect('surfaceTargetGeometryId' in savedParams(created.id)).toBe(false)
  })

  it('Edit: a flat-depth Engrave saves no target', async () => {
    seed([followingEngrave('lid')])
    render(<NewOperationModal />)
    act(() => useCamStore.getState().openEditOperation('setup-1', 'follow-engrave'))
    fireEvent.click(screen.getByText('Heights'))
    await waitFor(() => expect((screen.getByTestId('engrave-surface-target-select') as HTMLSelectElement).value).toBe('lid'))
    fireEvent.click(screen.getByTestId('engrave-flat-depth'))
    expect(screen.queryByTestId('engrave-surface-target')).toBeNull()
    await waitFor(() => expect(screen.getByTestId('resolved-height-plan')).not.toBeNull())
    fireEvent.click(screen.getByTestId('op-create'))
    expect('surfaceTargetGeometryId' in savedParams('follow-engrave')).toBe(false)
  })

  it('Edit: a deleted target shows as a missing solid by its id and a re-save keeps the id', async () => {
    seed([followingEngrave('gone-solid')])
    render(<NewOperationModal />)
    act(() => useCamStore.getState().openEditOperation('setup-1', 'follow-engrave'))
    fireEvent.click(screen.getByText('Heights'))
    const select = await screen.findByTestId('engrave-surface-target-select') as HTMLSelectElement
    expect(select.value).toBe('gone-solid')
    expect(optionTexts(select)).toEqual(['Scene top (current)', 'Lid', 'Base', 'Missing solid (gone-solid)'])
    await waitFor(() => expect(screen.getByTestId('resolved-height-plan')).not.toBeNull())
    fireEvent.click(screen.getByTestId('op-create'))
    expect(savedParams('follow-engrave').surfaceTargetGeometryId).toBe('gone-solid')
  })

  it('New UI full editor: Target shows the choice, a change outdates the op, and Undo restores it', async () => {
    seed([followingEngrave('lid')])
    render(<NewOperationModal />)
    act(() => useCamStore.getState().openEditOperation('setup-1', 'follow-engrave'))
    fireEvent.click(screen.getByText('Heights'))
    const select = screen.getByTestId('engrave-surface-target-select') as HTMLSelectElement
    expect(select.value).toBe('lid')
    expect(optionTexts(select)).toEqual(['Scene top (current)', 'Lid', 'Base'])
    act(() => { fireEvent.change(select, { target: { value: 'base' } }) })
    await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByTestId('op-create'))
    const changed = useCamStore.getState().project.setups[0].operations[0]
    expect((changed.params as unknown as EngraveParams).surfaceTargetGeometryId).toBe('base')
    expect(changed.status).toBe('pending')
    expect(changed.toolpathMoves).toBeUndefined()
    expect(changed.generationFingerprint).toBeUndefined()
    // The full editor also normalizes its explicit WCS mirror and the shank-clearance default.
    expect({ ...(changed.params as unknown as EngraveParams), surfaceTargetGeometryId: 'lid' })
      .toEqual({ ...followingEngrave('lid').params, heightReference: 'wcs_plane', clearanceAllowanceMm: 0.25 })

    act(() => useCamStore.getState().undo())
    expect(savedParams('follow-engrave').surfaceTargetGeometryId).toBe('lid')
    act(() => useCamStore.getState().redo())
    expect(savedParams('follow-engrave').surfaceTargetGeometryId).toBe('base')

    act(() => useCamStore.getState().openEditOperation('setup-1', 'follow-engrave'))
    fireEvent.click(screen.getByText('Heights'))
    fireEvent.change(screen.getByTestId('engrave-surface-target-select'), { target: { value: '' } })
    await waitFor(() => expect((screen.getByTestId('op-create') as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByTestId('op-create'))
    expect('surfaceTargetGeometryId' in savedParams('follow-engrave')).toBe(false)
  })

})
