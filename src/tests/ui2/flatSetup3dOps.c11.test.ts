// Workflow review C-11: in a DXF or SVG setup every 3D operation card said "Pick the part to
// machine under Geometry" while the list held nothing to pick. The 3D types are now unavailable
// while the setup has no part with a 3D body, with "needs a 3D part" as the reason.
import { beforeEach, describe, expect, it } from 'vitest'
import type { ImportedGeometry, PhysicalStock, Setup } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const { OPERATION_CARD_COMMANDS, createCommandId } = await import('../../ui2/operation-card/commands')

const box = { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 80, z: 5 }, size: { x: 100, y: 80, z: 5 }, center: { x: 50, y: 40, z: 2.5 } }
const stock = { id: 'stock-1', name: 'Stock 1', mode: 'explicit', bounds: box, position: { x: 0, y: 0, z: 0 } } as PhysicalStock
const row = (id: string, type: string, format: string) => ({ id, name: id, filename: `${id}.${format}`, loaded: true, type, format, stockId: stock.id,
  boundingBox: box, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, loops: [] }) as unknown as ImportedGeometry
const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
  stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
  wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 5 },
    xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } } } as unknown as Setup

const availability = (opType: string) => OPERATION_CARD_COMMANDS.find(c => c.id === createCommandId(opType))!.availability!({} as never)
const withParts = (...geometry: ImportedGeometry[]) => useCamStore.setState({
  project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry } })

beforeEach(() => useCamStore.getState().newProject())

describe('C-11 3D operations on a flat setup', () => {
  it('a DXF-only setup greys every 3D type, with "needs a 3D part" as the reason', () => {
    withParts(row('plate', 'curves_2d', 'dxf'))
    for (const t of ['parallel_3d', 'waterline_3d', 'adaptive_3d', 'scallop_3d', 'steep_shallow_3d', 'pencil_3d']) {
      const a = availability(t)
      expect(a.ready, t).toBe(false)
      expect(!a.ready && a.reason).toBe(`ui2-operation-card.wo3295:flat.needsBody.${t}`)
    }
    expect(availability('contour_2d').ready, '2D types stay available').toBe(true)
  })

  it('a STEP part in the setup makes them available', () => {
    withParts(row('plate', 'curves_2d', 'dxf'), row('block', 'brep', 'step'))
    expect(availability('parallel_3d').ready).toBe(true)
    expect(availability('adaptive_3d').ready).toBe(true)
  })

  it('with no setup, the reason is still that a setup is needed', () => {
    const a = availability('parallel_3d')
    expect(a.ready).toBe(false)
    expect(!a.ready && a.reason).toBe('ui2-operation-card.wo3295:card.needsSetup')
  })
})
