// @vitest-environment jsdom
// P7-24: the full New Operation editor's Tip offset field reads Auto as the operation card does,
// prints the tip depth the cut uses, and clearing a typed value returns it to Auto.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportedGeometry, Operation, Setup, Tool } from '../../types'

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
const { newChamferParams, defaultHeights, defaultLinking, defaultPasses } = await import('../../components/modals/newOperationModalDefaults')
const { chamferTipOffsetEffective, chamferTipOffsetFieldValue, chamferTipOffsetEdit } = await import('../../components/modals/chamferTipOffsetField')

// 6 mm 90 deg bit: the Auto target is 0.3 x 3 mm = 0.9 mm (P7-21).
const tool = {
  id: 'vbit-6', name: '6 mm 90 degree V-bit', type: 'chamfer_mill', diameter: 6,
  fluteLength: 10, shankDiameter: 6, overallLength: 50, numberOfFlutes: 2, angleFromAxisDeg: 45,
} as unknown as Tool

function geometry(): ImportedGeometry {
  return {
    id: 'part-1', name: 'Plate.dxf', filename: 'Plate.dxf', type: 'curves_2d', format: 'dxf', loaded: true, loopsVersion: 4,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
    boundingBox: { min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 0 }, size: { x: 20, y: 20, z: 0 }, center: { x: 10, y: 10, z: 0 } },
    loops: [{ id: 'loop-1', closed: true, type: 'contour', area: 400, points: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] }],
  } as unknown as ImportedGeometry
}

function chamferOp(params: Record<string, unknown>, report?: Operation['chamferTipOffset']): Operation {
  return {
    id: 'ch-1', name: 'Chamfer', type: 'chamfer', enabled: true, status: 'ready', toolId: tool.id,
    geometrySelections: ['loop-1'], heights: { ...defaultHeights }, passes: { ...defaultPasses }, linking: { ...defaultLinking },
    params: { ...newChamferParams, geometryId: 'part-1', loopIds: ['loop-1'], chamferWidth: 0.5, ...params },
    ...(report ? { chamferTipOffset: report } : {}),
  } as unknown as Operation
}

function seed(operations: Operation[]) {
  const s = { id: 'setup-1', name: 'Setup 1', notes: '', operations, stock: null,
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
  } as unknown as Setup
  const state = useCamStore.getState()
  useCamStore.setState({
    toolLibrary: [tool], computeOperationToolpath: vi.fn(),
    project: { ...state.project, setups: [s], activeSetupId: s.id, activeOperationId: operations[0]?.id, geometry: [geometry()] },
  } as never)
}

const field = () => screen.getByTestId('op-chamfer-tip-offset').querySelector('input') as HTMLInputElement
const summary = () => document.querySelector('.op-pass-summary')?.textContent ?? ''

function openEditor(op: Operation) {
  seed([op])
  render(<NewOperationModal />)
  act(() => useCamStore.getState().openEditOperation('setup-1', op.id))
  const passesTab = screen.queryAllByText('Passes')[0]
  if (passesTab) fireEvent.click(passesTab)
}

beforeEach(() => {
  act(() => useCamStore.getState().newProject())
  act(() => useCamStore.getState().closeModal())
})
afterEach(cleanup)

describe('P7-24 full editor Tip offset', () => {
  it('an Auto chamfer not yet generated reads Auto and prints the Auto depth, not 0.5', async () => {
    openEditor(chamferOp({ tipOffsetAuto: true, tipOffset: 0.5 }))
    await waitFor(() => expect(screen.getByTestId('op-chamfer-tip-offset')).not.toBeNull())
    expect(field().value).toBe('')
    expect(field().placeholder).toBe('Auto')
    // before P7-24: "total Z drop 1 mm" (0.5 width + the stored 0.5)
    expect(summary()).toContain('total Z drop 1.4')
    expect(summary()).toContain('+ 0.9')
  })

  it('an Auto chamfer shows the value its last generate used', async () => {
    openEditor(chamferOp({ tipOffsetAuto: true, tipOffset: 0.5 }, { usedMm: 0.6, auto: true, targetMm: 0.9, limitedBy: ['wall'] }))
    await waitFor(() => expect(screen.getByTestId('op-chamfer-tip-offset')).not.toBeNull())
    expect(Number(field().value)).toBeCloseTo(0.6, 6)
    expect(summary()).toContain('total Z drop 1.1')
    expect(screen.getByTestId('op-chamfer-tip-offset-warning')).not.toBeNull()
  })

  it('typing a value makes it typed; clearing the field returns it to Auto and saves that', async () => {
    openEditor(chamferOp({ tipOffsetAuto: true, tipOffset: 0.5 }))
    await waitFor(() => expect(screen.getByTestId('op-chamfer-tip-offset')).not.toBeNull())
    fireEvent.focus(field())
    fireEvent.change(field(), { target: { value: '0.3' } })
    fireEvent.blur(field())
    expect(summary()).toContain('total Z drop 0.8')
    fireEvent.focus(field())
    fireEvent.change(field(), { target: { value: '' } })
    fireEvent.blur(field())
    expect(field().value).toBe('')
    expect(summary()).toContain('total Z drop 1.4')
    fireEvent.click(screen.getByTestId('op-create'))
    const saved = useCamStore.getState().project.setups[0].operations[0]
    expect(saved.params).toMatchObject({ tipOffsetAuto: true })
  })

  it('a typed chamfer reads its typed value', async () => {
    openEditor(chamferOp({ tipOffsetAuto: false, tipOffset: 0.25 }))
    await waitFor(() => expect(screen.getByTestId('op-chamfer-tip-offset')).not.toBeNull())
    expect(Number(field().value)).toBeCloseTo(0.25, 6)
    expect(summary()).toContain('total Z drop 0.75')
  })
})

describe('P7-24 field helpers', () => {
  const p = { chamferWidth: 0.5, tipOffset: 0.5, tipOffsetAuto: true }
  it('a stale report (the width changed since) does not speak', () => {
    const report = { usedMm: 0.6, auto: true, targetMm: 0.9 }
    expect(chamferTipOffsetFieldValue(p, tool, report)).toBeCloseTo(0.6)
    expect(chamferTipOffsetFieldValue({ ...p, chamferWidth: 5 }, tool, report)).toBeUndefined()
    expect(chamferTipOffsetEffective(p, undefined, undefined)).toBe(0.5)
  })
  it('edits', () => {
    expect(chamferTipOffsetEdit(p, 0.2)).toMatchObject({ tipOffset: 0.2, tipOffsetAuto: false })
    expect(chamferTipOffsetEdit({ ...p, tipOffsetAuto: false }, undefined)).toMatchObject({ tipOffset: 0.5, tipOffsetAuto: true })
  })
})
