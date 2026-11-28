// Shop QA 11-27, finding 2: Adaptive with "Section at Z" on Step Test With Holes.step cleared the
// plate's whole outline down to the section and kept the pocket as an island: the part was cut
// away. A section is the part's SOLID cross-section, so Pocket and Adaptive must clear only its
// openings. This runs the real part's exact section through the real Adaptive engine, the way a
// machinist roughs that pocket after facing.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadOcctModel, _resetOcctModelForTest } from '../../lib/cam/geometry/occt/model/loader'
import { readStepShape } from '../../lib/cam/geometry/occt/model/core'
import { sectionAtZ } from '../../lib/cam/geometry/occt/model/derive'
import type { TopoDS_Shape } from '../../lib/cam/geometry/occt/model/vendor/occt-model.js'
import { buildAdaptiveClearingToolpath } from '../../lib/cam/adaptiveClearing2d/engine'
import { sectionLoopsForClearing } from '../../lib/cam/sectionClearing'
import type { ACParams, ACWorkerPayload, LoopData, ToolpathMove } from '../../lib/cam/types'
import type { HeightParams, PassParams, Tool } from '../../types'

const here = dirname(fileURLToPath(import.meta.url))
/* eslint-disable @typescript-eslint/no-explicit-any */
;(globalThis as any).require ??= createRequire(import.meta.url)
;(globalThis as any).__dirname ??= here
;(globalThis as any).__filename ??= fileURLToPath(import.meta.url)
/* eslint-enable @typescript-eslint/no-explicit-any */

let shape: TopoDS_Shape
let section: LoopData[]

beforeAll(async () => {
  _resetOcctModelForTest()
  const oc = await loadOcctModel({ wasmBinary: readFileSync(join(here, '../../lib/cam/geometry/occt/model/vendor/occt-model.wasm')) })
  shape = readStepShape(oc, readFileSync(join(here, '../../../Sample Parts/Step Test With Holes.step')), 'Step Test With Holes.step').shape
  // The card's default Section at Z: the middle of the 14 mm plate, through the 10 mm deep pocket.
  section = sectionAtZ(oc, shape, -7).loops.map((l, i) => ({ id: `s${i}`, points: l.points.map(p => ({ x: p.x, y: p.y })), closed: l.closed, type: l.type }))
}, 120_000)

afterAll(() => { shape?.delete() })

const TOOL = {
  id: 't6', name: '6 mm flat end mill', type: 'flat_end_mill', diameter: 6, fluteLength: 20, shankDiameter: 6, overallLength: 50,
  numberOfFlutes: 2, material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 18000, feedRate: 1500, plungeRate: 500, depthOfCut: 2, stepover: 1.5 } },
} as Tool
// One 2 mm level just under a faced top: enough to show where the cutter goes.
const HEIGHTS: HeightParams = {
  clearanceHeight: 10, clearanceHeightMode: 'absolute', retractHeight: 5, feedHeight: 1,
  topHeight: 0, topHeightMode: 'absolute', bottomHeight: -2, bottomHeightMode: 'absolute',
}
const PASSES: PassParams = { stepdown: 2, stepover: 2.4, stockToLeave: 0.3, finishPasses: 0, springPasses: 0 }

function adaptive(loops: LoopData[], loopIds: string[]): Promise<ToolpathMove[]> {
  const payload: ACWorkerPayload = {
    opId: 'op', setupId: 's',
    params: { geometryId: 'plate', loopIds, stepDistance: 1, thetaMax: Math.PI / 3, climb: true, rampAngle: 3,
      completionTolerance: 1, helixDiameter: 75, tolerance: 0.05 } as ACParams,
    heights: HEIGHTS, passes: PASSES,
    linking: { entryType: 'ramp_helical', rampAngle: 3, rampLength: 10, leadInRadius: 1, leadOutRadius: 1 } as ACWorkerPayload['linking'],
    tool: TOOL, loops, wcsOrigin: { x: 0, y: 0, z: 0 },
  }
  return buildAdaptiveClearingToolpath(payload)
}

function inside(p: { x: number; y: number }, poly: ReadonlyArray<{ x: number; y: number }>): boolean {
  let hit = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j]
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) hit = !hit
  }
  return hit
}

/** Cutting moves below the top whose cutter centre is outside every opening: the cutter is in the part. */
const inPart = (moves: ToolpathMove[], openings: LoopData[]) =>
  moves.filter(m => m.type !== 'rapid' && m.z < -1e-6 && !openings.some(o => inside(m, o.points)))

const area = (l: LoopData) => Math.abs(l.points.reduce((a, p, i) => { const q = l.points[(i + 1) % l.points.length]; return a + p.x * q.y - q.x * p.y }, 0) / 2)

describe('Section at Z on a pocketed plate clears the pocket, never the part (shop QA 11-27)', () => {
  it('the section is the plate outline with the pocket and twelve holes as openings', () => {
    expect(section.filter(l => l.type === 'contour')).toHaveLength(1)
    expect(section.filter(l => l.type === 'hole')).toHaveLength(13)
  })

  // Without the recast the engine clears the plate's outline (the pocket and holes become its
  // islands) and the first check below fails with thousands of cuts in the part.
  it('recast for clearing, every cut stays inside the pocket and the pocket is cut', async () => {
    const recast = sectionLoopsForClearing(section, () => true, section.map(l => l.id))
    expect(recast.openings).toBe(13)
    const moves = await adaptive(recast.loops, section.map(l => l.id))
    const pocket = section.filter(l => l.type === 'hole').sort((a, b) => area(b) - area(a))[0]
    expect(inPart(moves, section.filter(l => l.type === 'hole'))).toEqual([])
    const cutsInPocket = moves.filter(m => m.type !== 'rapid' && m.z < -1e-6 && inside(m, pocket.points))
    expect(cutsInPocket.length).toBeGreaterThan(50)
    // the plate's outline is gone; the openings are the regions now
    expect(recast.loops.some(l => l.id === section.find(s => s.type === 'contour')!.id)).toBe(false)
  }, 120_000)
})

describe('sectionLoopsForClearing', () => {
  const square = (id: string, type: string, c: number, h: number): LoopData => ({
    id, type, closed: true, points: [{ x: c - h, y: c - h }, { x: c + h, y: c - h }, { x: c + h, y: c + h }, { x: c - h, y: c + h }],
  })

  it('keeps material standing in the pocket as an island of it', () => {
    const loops = [square('plate', 'contour', 0, 40), square('pocket', 'hole', 0, 20), square('boss', 'contour', 0, 5)]
    const r = sectionLoopsForClearing(loops, () => true, [])
    expect(r.loops.map(l => `${l.id}:${l.type}`)).toEqual(['pocket:contour', 'boss:hole'])
    expect(r.openings).toBe(1)
  })

  it('a section with no opening has nothing to clear', () => {
    const r = sectionLoopsForClearing([square('plate', 'contour', 0, 40)], () => true, ['plate'])
    expect(r).toMatchObject({ loops: [], openings: 0, picked: 1 })
  })

  it('leaves loops that are not on a section as they are', () => {
    const sketch = square('sketch', 'contour', 100, 10)
    const r = sectionLoopsForClearing([sketch, square('plate', 'contour', 0, 40)], l => l.id === 'plate', ['sketch'])
    expect(r.loops).toEqual([sketch])
    expect(r.picked).toBe(0)
  })
})
