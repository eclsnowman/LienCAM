// @vitest-environment jsdom
// C-22 (workflow review rank 4): a part modelled in Design used to drop into an existing setup by
// itself. That setup saved no part list, so it read "every part in my stock", and the catch-all
// auto stock folded the new body in: the stock grew to 57 x 61 x 56 and the old Contour asked for a
// 56.6 mm cut. Now a setup saves its part list when it is made, and the catch-all wraps only the
// model parts a setup links. The new part goes nowhere until it is added (Add to Setup), and then
// the stock grows to hold it.
import { readFileSync } from 'node:fs'
import { describe, expect, it, beforeEach } from 'vitest'
import type { ImportedGeometry, Project } from '../../types'

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  get length() { return mem.size }, clear: () => mem.clear(),
  getItem: (k: string) => mem.get(k) ?? null, key: (i: number) => [...mem.keys()][i] ?? null,
  removeItem: (k: string) => { mem.delete(k) }, setItem: (k: string, v: string) => { mem.set(k, String(v)) },
} })

const { useCamStore, smartHeightStockBounds, smartHeightModelTop } = await import('../../store')
const { createSetup } = await import('../../components/modals/useSetupForm')
const { linkPartToSetup } = await import('../../store/slices/setup')
const { partLinksOf } = await import('../../lib/project/beds')
const { deriveStockBounds, linkedPartIds } = await import('../../store/stockAssignment')
const { migrateProjectData } = await import('../../store/migrations/projectMigrations')

const st = () => useCamStore.getState()
const box = (x1: number, y1: number, z1: number) => ({
  min: { x: 0, y: 0, z: 0 }, max: { x: x1, y: y1, z: z1 }, size: { x: x1, y: y1, z: z1 }, center: { x: x1 / 2, y: y1 / 2, z: z1 / 2 },
})

/** A 2D part drawn in Design: a 40 x 30 rectangle on its own sketch row. */
function sketchPart(): string {
  const id = st().addModelItem()
  st().addGeometry({
    id: 'sketch-1', name: 'Part 1', filename: '', type: 'curves_2d', format: 'sketch', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, boundingBox: box(40, 30, 0), partItemId: id,
    loops: [{ id: 'outline', closed: true, points: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 30 }, { x: 0, y: 30 }] }],
  } as ImportedGeometry)
  return id
}

/** A part modelled in Design: Extrude gives it a 57 x 61 x 56 body row. */
function modelledPart(): string {
  const id = st().addModelItem()
  useCamStore.setState(s => ({ project: { ...s.project, modelItemPlacements: [...(s.project.modelItemPlacements ?? []),
    { modelItemId: id, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }] } }))
  st().addGeometry({
    id: 'body-2', name: 'Part 2 - Extrude F1', filename: '', type: 'model', format: 'model', loaded: true,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, boundingBox: box(57, 61, 56), loops: [], modelItemId: id,
    modelBody: { ref: { bodyId: 'B1' }, display: { bbox: { min: [0, 0, 0], max: [57, 61, 56] }, positions: [], indices: [] } },
  } as unknown as ImportedGeometry)
  return id
}

const stockOf = (p: Project) => (p.stocks ?? []).find(s => s.id === p.setups[0].wcs.stockId)!

beforeEach(() => { st().newProject() })

describe('C-22: a part modelled in Design stays out of a setup until it is added', () => {
  it('a new setup saves the parts it holds when it is made', () => {
    sketchPart()
    const setupId = createSetup({})
    const setup = st().project.setups.find(s => s.id === setupId)!
    expect(Array.isArray(setup.partLinks)).toBe(true)
    expect(setup.partLinks!.map(l => l.partId)).toEqual(['sketch-1'])
  })

  it('modelling a part leaves the setup, its stock, work origin and depths as they were', () => {
    sketchPart()
    const setupId = createSetup({})
    const before = st().project
    const stockBefore = structuredClone(stockOf(before).bounds)
    const smartBefore = smartHeightStockBounds(before, stockOf(before).id)
    const originBefore = { ...before.setups[0].wcs.origin }
    modelledPart()
    const after = st().project
    const setup = after.setups.find(s => s.id === setupId)!
    // before the fix: links sketch-1 and body-2, the stock grew to 62 x 66 x 61
    expect(partLinksOf(after, setup).map(l => l.partId)).toEqual(['sketch-1'])
    expect(stockOf(after).bounds).toEqual(stockBefore)
    expect(smartHeightStockBounds(after, stockOf(after).id)).toEqual(smartBefore)
    expect(smartHeightModelTop(after, stockOf(after).id)).toBeNull()
    expect(setup.wcs.origin).toEqual(originBefore)
  })

  it('Add to Setup puts the part in, and the stock grows to hold it', () => {
    sketchPart()
    const setupId = createSetup({})
    const partId = modelledPart()
    linkPartToSetup(setupId, { partId, partKind: 'model-item' })
    const p = st().project
    expect(partLinksOf(p, p.setups[0]).map(l => l.partId)).toEqual(['sketch-1', partId])
    expect(stockOf(p).bounds.max.z).toBeGreaterThanOrEqual(56)
    expect(smartHeightModelTop(p, stockOf(p).id)?.modelTopMachineMm).toBe(56)
  })

  it('reads every part as linked with no setups, or with a setup that lists none', () => {
    expect(linkedPartIds(undefined)).toBeUndefined()
    expect(linkedPartIds([])).toBeUndefined()
    expect(linkedPartIds([{ partLinks: undefined }])).toBeUndefined()
    const ids = linkedPartIds([{ partLinks: [{ id: 'l', partId: 'a', partKind: 'geometry', pose: { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }, turn: 'none' }] },
      { flipOf: { setupId: 's', axis: 'x' } }])
    expect([...ids!]).toEqual(['a'])
  })
})

describe('C-22: a setup whose parts are all linked keeps its stock exactly', () => {
  for (const file of ['examples/01-fixture-plate/fixture-plate.camproject', 'Example Projects/Full Suite.camproject']) {
    it(file, () => {
      const project = migrateProjectData(JSON.parse(readFileSync(file, 'utf8')))
      // what the setups hold today, saved as each setup's list (what a new setup now saves)
      const saved: Project = { ...project, setups: project.setups.map(s => s.flipOf ? s : { ...s, partLinks: partLinksOf(project, s) }) }
      const linked = linkedPartIds(saved.setups)
      expect(linked).toBeDefined()
      const stocks = project.stocks ?? []
      for (const stock of stocks) {
        const offsets = project.sceneStock.autoStocks?.find(a => a.id === stock.id) ?? project.sceneStock
        const placements = project.modelItemPlacements ?? []
        expect(deriveStockBounds(stock, project.geometry, offsets, placements, stocks, linked))
          .toEqual(deriveStockBounds(stock, project.geometry, offsets, placements, stocks))
        expect(smartHeightStockBounds(saved, stock.id)).toEqual(smartHeightStockBounds(project, stock.id))
        expect(smartHeightModelTop(saved, stock.id)).toEqual(smartHeightModelTop(project, stock.id))
      }
    })
  }
})
