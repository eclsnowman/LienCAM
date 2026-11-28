// Architect 11-13 (spec T1/T3, lock blocker): a Pocket never cuts below the part surface anywhere
// inside its region. While its bottom is the default, a Pocket (or 2D Adaptive) picked on a part's
// opening stops on the first part floor under that opening, not at the default depth below it,
// which cut through the ledge of a stepped pocket (Full Suite Part 1, NEMA17 plate). A depth the
// person set still wins (rule 11).
import { describe, expect, it } from 'vitest'
import type { ImportedGeometry, Layer2D, Loop2D, PhysicalStock, Setup } from '../../types'

const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k), clear: () => memory.clear(),
} })

const { useCamStore } = await import('../../store')
const card = await import('../../ui2/operation-card/createTarget')
const { HEIGHT_PLAN } = await import('../../lib/opschema/schemas/2d/heightPlan')

const square = (c: number, s: number) => [{ x: c - s, y: c - s }, { x: c + s, y: c - s }, { x: c + s, y: c + s }, { x: c - s, y: c + s }]
const level = (id: string, z: number) => ({ id, name: id, color: '#888', visible: true, derived: true, frame: 'geometry_local',
  projectionPlane: { origin: { x: 0, y: 0, z }, xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, normal: { x: 0, y: 0, z: 1 } } }) as unknown as Layer2D
const loop = (id: string, type: 'hole' | 'contour', layerId: string, pts: { x: number; y: number }[]) =>
  ({ id, closed: true, type, layerId, points: pts }) as unknown as Loop2D

// A 20 mm part: a 40 mm opening in its top, a ledge 6 mm down, a 16 mm pocket to 2 mm above the base.
const stock = { id: 'stock-1', name: 'Stock', mode: 'explicit', position: { x: 0, y: 0, z: 0 },
  bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 100, y: 100, z: 20 }, size: { x: 100, y: 100, z: 20 }, center: { x: 50, y: 50, z: 10 } } } as PhysicalStock
const part = { id: 'part', name: 'Stepped', filename: 'stepped.step', loaded: true, type: 'brep', format: 'step', stockId: stock.id,
  boundingBox: stock.bounds, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  layers2d: [level('top', 20), level('ledge', 14), level('floor', 2)],
  loops: [loop('opening', 'hole', 'top', square(50, 20)), loop('ledge', 'contour', 'ledge', square(50, 20)),
    loop('deep', 'hole', 'ledge', square(50, 8)), loop('deep-floor', 'contour', 'floor', square(50, 8))] } as unknown as ImportedGeometry

function seed() {
  const setup = { id: 'setup-1', name: 'Setup 1', notes: '', operations: [],
    stock: { type: 'rectangular', offsetX: 0, offsetY: 0, offsetZTop: 0, offsetZBottom: 0, material: '' },
    wcs: { id: 'wcs-1', label: 'G54', fixtureOffset: 54, stockId: stock.id, origin: { x: 0, y: 0, z: 20 },
      xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } } } as unknown as Setup
  useCamStore.setState({ project: { ...useCamStore.getState().project, setups: [setup], activeSetupId: setup.id, stocks: [stock], geometry: [part] } })
}

const planOf = () => card.useOperationCreateTarget.getState()?.draft[HEIGHT_PLAN] as { mode?: string; explicitTargetWcsMm?: number } | undefined

describe('T3 a default Pocket stops on the first part floor under its opening', () => {
  it('picks the ledge, not the deeper pocket or the default depth, and keeps a typed depth', () => {
    for (const type of ['pocket_2d', 'adaptive_clearing_2d']) {
      seed()
      card.requestOperationCreate(type)
      card.editLiveDraft('params.geometryId', 'part')
      card.selectLiveDraftLoops(['opening'])
      // ledge at part z 14, work zero on the top at 20: -6 mm
      expect(planOf(), type).toMatchObject({ mode: 'explicit_depth', explicitTargetWcsMm: -6 })
      // picking the deep pocket's opening on the ledge goes to its own floor
      card.selectLiveDraftLoops(['deep'])
      expect(planOf()?.explicitTargetWcsMm, type).toBe(-18)
      // a depth the person typed is kept when the pick changes
      card.editLiveDraft(`${HEIGHT_PLAN}.explicitTargetWcsMm`, -10)
      card.selectLiveDraftLoops(['opening'])
      expect(planOf()?.explicitTargetWcsMm, type).toBe(-10)
      card.cancelOperationCreate()
    }
  })
})
