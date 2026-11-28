import { ConeGeometry } from 'three'
import { expect, it } from 'vitest'
import { stockClearRuns } from '../../lib/cam/smartHeights/planarRoughStockOutline'

it('clears a sloped blank only within the material present at each roughing depth', () => {
  const cone = new ConeGeometry(10, 10, 96)
  cone.rotateX(Math.PI / 2); cone.translate(10, 10, 5)
  const volume = {
    min: { x: 0, y: 0, z: 0 }, max: { x: 20, y: 20, z: 10 },
    shape: { kind: 'mesh' as const, positions: Array.from(cone.attributes.position.array),
      indices: Array.from(cone.index!.array), sourceName: 'Conical blank' },
  }
  const cleared = stockClearRuns({ volume, stock: { minX: 0, minY: 0, maxX: 20, maxY: 20 },
    meshes: [], topZ: 10, bottomZ: 0, stepdownMm: 2, cellMm: 0.25 })
  // At Z8 the cone is 4 mm wide; clearing its 20 mm base there is an air pass.
  expect(cleared.runs.map(run => run.bottomZ)).toEqual([8, 6, 4, 2, 0])
  for (const run of cleared.runs) {
    const radius = 10 - run.bottomZ
    const points = run.loops.filter(loop => loop.kind === 'outer').flatMap(loop => loop.points)
    expect(points.length).toBeGreaterThan(0)
    expect(Math.max(...points.map(p => Math.hypot(p.x - 10, p.y - 10)))).toBeLessThanOrEqual(radius + Math.SQRT2 * 0.25 + 1e-6)
    expect(run.topZ - run.bottomZ).toBeLessThanOrEqual(2)
  }
})
