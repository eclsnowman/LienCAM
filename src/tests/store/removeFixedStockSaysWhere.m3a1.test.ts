// UI M3 (A1): removing a fixed stock re-sorts its parts into another stock (WO-1423 sends them to
// the catch-all Auto Stock). That move used to be silent, so a stock removed by accident made
// parts show up in Auto Stock with nothing saying why. The console now names the parts, where
// they went, and that Undo puts them back.
import { beforeEach, describe, expect, it } from 'vitest'
import { useCamStore } from '../../store'
import { DERIVED_STOCK_ID } from '../../store/migrateHierarchy'
import type { BoundingBox, ImportedGeometry, PhysicalStock, Project, SceneStock, Vec3 } from '../../types'

const box = (min: Vec3, max: Vec3): BoundingBox => ({
  min, max,
  size: { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z },
  center: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 },
})
const part = (id: string, name: string, stockId: string): ImportedGeometry => ({
  id, name, filename: `${id}.stl`, type: 'mesh', format: 'stl', loaded: true,
  boundingBox: box({ x: 0, y: 0, z: 0 }, { x: 20, y: 20, z: 5 }),
  position: { x: 10, y: 10, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
  stockId, stockIdLocked: true,
} as unknown as ImportedGeometry)
const fixed = (id: string, name: string, x: number): PhysicalStock => ({
  id, name, mode: 'explicit', bounds: box({ x: 0, y: 0, z: 0 }, { x: 60, y: 60, z: 10 }), position: { x, y: 0, z: 0 },
})
const autoStock: PhysicalStock = {
  id: DERIVED_STOCK_ID, name: 'Auto Stock 1', mode: 'derived',
  bounds: box({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }), position: { x: 0, y: 0, z: 0 },
}
const scene = {
  mode: 'auto', autoOffsetXY: 5, autoOffsetZTop: 1, fixedWidth: 100, fixedHeight: 100, fixedDepth: 10,
  fixedStocks: [
    { id: 'fs-1', name: 'Stock 1', width: 60, height: 60, depth: 10, position: { x: 0, y: 0, z: 0 } },
    { id: 'fs-2', name: 'Stock 2', width: 60, height: 60, depth: 10, position: { x: 200, y: 0, z: 0 } },
  ],
  autoStocks: [{ id: DERIVED_STOCK_ID, name: 'Auto Stock 1', autoOffsetXY: 5, autoOffsetZTop: 1, autoOffsetZBottom: 0 }],
} as unknown as SceneStock

function install(): void {
  useCamStore.setState(s => ({
    project: {
      ...s.project,
      geometry: [part('p1', 'Part 1', 'fs-1'), part('p2', 'Bracket', 'fs-1'), part('p3', 'Other', 'fs-2')],
      stocks: [fixed('fs-1', 'Stock 1', 0), fixed('fs-2', 'Stock 2', 200), autoStock],
      setups: [],
      sceneStock: scene,
    } as Project,
    consoleEvents: [],
  }))
}
const lines = () => useCamStore.getState().consoleEvents.map(e => e.message)

beforeEach(() => { useCamStore.getState().newProject(); install() })

describe('removing a fixed stock says where its parts went (UI M3 A1)', () => {
  it('names the parts and the Auto Stock they moved to, with Undo as the way back', () => {
    useCamStore.getState().removeFixedStock('fs-1')
    expect(useCamStore.getState().project.geometry.filter(g => g.stockId === DERIVED_STOCK_ID).map(g => g.name)).toEqual(['Part 1', 'Bracket'])
    expect(lines()).toContain('Removed Stock 1: Part 1, Bracket moved to Auto Stock 1. Undo puts them back.')
    useCamStore.getState().undo()
    expect(useCamStore.getState().project.geometry.map(g => [g.name, g.stockId, g.stockIdLocked])).toEqual([
      ['Part 1', 'fs-1', true], ['Bracket', 'fs-1', true], ['Other', 'fs-2', true],
    ])
  })

  it('says nothing when the removed stock held no parts', () => {
    useCamStore.setState(s => ({ project: { ...s.project, geometry: s.project.geometry.filter(g => g.stockId !== 'fs-1') } }))
    useCamStore.getState().removeFixedStock('fs-1')
    expect(lines().filter(l => l.startsWith('Removed '))).toEqual([])
  })
})
