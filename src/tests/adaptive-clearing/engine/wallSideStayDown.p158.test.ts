// P1-58: since the #1466 port, 2D Adaptive links are planned while the pass is planned, and the
// planner's own routes start and end against the wall, so they meet standing stock at both ends.
// On the 60 x 40 rectangle (6 mm flat, 3 levels) that turned 9 wall-side returns and 2 level
// changes into lifts (12 lifts, 86.7 mm of Z) where the release stayed down (1 lift). The
// emitter's stock guard now asks the shared linker's detached stay-down at each such lift: step
// off the wall, fly with the full side gap, step back on, every edge proved against the live
// stock and the walls. Floor hops over cleared floor stay (operation setting, spec L4).
import { beforeAll, describe, expect, it } from 'vitest'
import type { Project, ToolpathMove } from '../../../types'
import { defaultACParams, defaultHeights, defaultPasses, defaultLinking } from '../../../kernel/parameterDefaults'
import { smartHeightAuthorityFixture } from '../../helpers/smartHeightAuthorityFixture'
import { alpha3Chains } from '../../benchmark/alpha3Registry'
import { chainScene, planChain } from '../../benchmark/chainRunner'
import { polygonArea } from '../../benchmark/adaptiveQualityOracle.wo3226'
import { cutterRouteCutsWall } from '../../../lib/cam/adaptiveClearing2d/engine/cutterRouteCutsWall'
import { ZDexelField, maxTraverseIntrusion, removeSweep } from '../../../cam3d/stock'
import { moveSweeps } from '../../../kernel/material/replay'
import { effectiveMoveRole, isStockCuttingRole } from '../../../lib/cam/stockCuttingRoles'

const box = (x: number, y: number, w: number, h: number) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]
const outer = box(0, 0, 60, 40)
let moves: ToolpathMove[] = []

beforeAll(async () => {
  const base = alpha3Chains().find(c => c.id === 'engagement-pocket-adaptive_clearing_2d-default')!
  const scene = await chainScene({ ...base, steps: base.steps.slice(0, 1) })
  const setup = scene.setups[0]
  const loops = [{ id: `${scene.geometryId}~0`, type: 'contour' as const, closed: true, points: outer, area: polygonArea(outer), layerId: 'benchmark' }]
  const geometry = { ...scene.geometry, loops, boundingBox: { min: { x: 0, y: 0, z: -6 }, max: { x: 60, y: 40, z: 0 }, size: { x: 60, y: 40, z: 6 }, center: { x: 30, y: 20, z: -3 } } }
  const stock = { ...scene.physicalStock, position: { x: 0, y: 0, z: -6 }, bounds: geometry.boundingBox }
  const params = { ...defaultACParams, geometryId: geometry.id, loopIds: loops.map(l => l.id), planeOffset: -6 }
  const heights = { ...defaultHeights, topHeight: 0, bottomHeight: -6 }
  const op = { ...setup.operations[0], params, heights, passes: { ...defaultPasses }, linking: { ...defaultLinking }, geometrySelections: loops.map(l => l.id),
    smartHeight: smartHeightAuthorityFixture('adaptive_clearing_2d', { setupId: setup.id, heights, params, geometryIds: [geometry.id], explicitDepthMm: 6 }) }
  setup.operations = [op]
  const project = { geometry: [geometry], stocks: [stock], setups: [setup], toolLibrary: [scene.tools[0]],
    sceneStock: { ...scene.sceneStock, fixedWidth: 60, fixedHeight: 40, fixedDepth: 6, fixedStocks: [{ ...scene.stock, width: 60, height: 40, depth: 6, position: stock.position }] } } as Project
  const planned = await planChain({ ...base, alpha3: { material: 'aluminum', project }, steps: [{
    ...base.steps[0], authoredSetupId: setup.id, setupLabel: 'setup1-declared', parameterMode: 'declared', authoredOperation: op, params,
  }] })
  expect(planned.steps[0].status).toBe('ready')
  moves = planned.steps[0].moves
}, 240_000)

describe('P1-58 wall-side returns and level changes stay down on the rectangle', () => {
  it('lifts above the floor hop: only the end of the operation (main: 12)', () => {
    const tall = moves.flatMap((m, i) => i && m.z > moves[i - 1].z + 0.31 ? [m.liftReason ?? 'none'] : [])
    expect(tall).toEqual(['end-of-op'])
  })

  it('keeps the operation floor hop over cleared floor (spec L4)', () => {
    const hops = moves.filter((m, i) => i && m.z > moves[i - 1].z + 1e-6 && m.z <= moves[i - 1].z + 0.31)
    expect(hops.length).toBeGreaterThan(0)
    expect(hops.every(m => m.liftReason === 'operator-setting')).toBe(true)
  })

  // A fed loop_back is the floor hop's bounded terminal approach (WO-2835), fed into the frontier
  // by design; every TRAVEL move (rapid, fast traverse, link) must touch nothing.
  it('every travel move stays inside the wall and touches no standing stock', () => {
    const field = ZDexelField.fromBox({ minX: -4, minY: -4, minZ: -7, maxX: 64, maxY: 44, maxZ: 0 }, 0.05)
    const cutter = { kind: 'flat' as const, diameter: 6 }
    let worst = 0, wallHits = 0, checked = 0
    for (let i = 1; i < moves.length; i++) {
      const p = moves[i - 1], m = moves[i]
      const sweeps: { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number }[] = []
      moveSweeps(p, m, 0.005, s => sweeps.push(s))
      if (isStockCuttingRole(effectiveMoveRole(m))) { for (const s of sweeps) removeSweep(field, s, cutter); continue }
      if (Math.hypot(m.x - p.x, m.y - p.y) < 1e-9 || !(m.type === 'rapid' || m.role === 'fast_traverse' || m.role === 'link')) continue
      checked++
      if (Math.min(p.z, m.z) < 0 && cutterRouteCutsWall([p, m], [outer], 3)) wallHits++
      for (const s of sweeps) worst = Math.max(worst, maxTraverseIntrusion(field, s, cutter).intrusionMm)
    }
    expect(checked).toBeGreaterThan(50)
    expect(moves.filter(m => m.role === 'link').length, 'the stay-downs this fix writes').toBeGreaterThan(0)
    expect(wallHits).toBe(0)
    expect(worst).toBeLessThanOrEqual(0.05)
  })
})
