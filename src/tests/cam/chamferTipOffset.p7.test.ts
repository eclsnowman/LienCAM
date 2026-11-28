// P7 (the owner 11-25): a Chamfer picks its own tip offset. Proved through the REAL toolpath
// worker (build, reach trim, the P1-126 wall and floor checks) on a 60 x 40 mm step, 10 mm tall,
// chamfered round its top edge with the starter 6 mm V-bit:
//   - nothing in the way: the speed target (contact >= 30 % of the radius: 0.9 mm at 90 deg);
//   - a lower floor or a wall in front of the edge: the largest offset that cuts the whole edge;
//   - the stock bottom close under the edge: the tip keeps the Shank clearance off it;
//   - a stop the tip offset cannot help (a boss behind the edge): the target is kept;
//   - a typed value is used as typed; when it stops the cut where a smaller one would not,
//     the report names what is in the way and the largest clear value;
//   - a chamfer saved before (no Auto flag) generates exactly as it did.
import { describe, expect, it } from 'vitest'
import type { ChamferWorkerPayload, WorkerRequestMsg, WorkerResponseMsg } from '../../lib/cam/types'
import type { Tool, ToolpathMove } from '../../types'
import { defaultChamferParams, defaultHeights, defaultLinking, defaultPasses, newChamferParams } from '../../kernel/parameterDefaults'
import { DEFAULT_CLEARANCE_ALLOWANCE_MM } from '../../lib/cam/holderClearanceGate'
import { createStockState } from '../../lib/cam/stockState'
import { buildChamferToolpath } from '../../lib/cam/chamfer2d'
import { chamferTipOffsetTarget, resolveChamferTipOffset, type ChamferTipOffsetReport } from '../../lib/cam/chamferTipOffset'
import { CHAMFER_SCHEMA } from '../../lib/opschema/schemas/2d/chamfer'
import { applyEdit, readValues } from '../../lib/opschema'
import { chamferTipWarning } from '../../ui2/operation-card/chamferTipHint'
import type { Operation } from '../../types'

const responses: WorkerResponseMsg[] = []
const worker = {
  postMessage: (message: WorkerResponseMsg) => { responses.push(message) },
  onmessage: null as null | ((event: { data: WorkerRequestMsg }) => Promise<void>),
}
;(globalThis as { self?: unknown }).self = worker
await import('../../lib/cam/toolpathWorker')

const TOP = 10
const inPart = (x: number, y: number) => x >= 0 && x <= 60 && y >= 0 && y <= 40

/** What earlier operations left: the step to TOP, air (Z 0) round it, or in front of the front
 *  edge (Y < 0) a lower floor at `floor`, and/or a wall up to Z 20 from Y -5 to -`wall`; and a
 *  boss behind the front edge (X 20..40, Y 1..21, up to Z 20) when `boss`. */
interface Scene { floor?: number; wall?: number; boss?: boolean; top?: number; bottom?: number }
function stockFor({ floor, wall, boss, top = TOP, bottom = 0 }: Scene) {
  const stock = createStockState({ minX: -5, minY: -5, minZ: bottom, maxX: 65, maxY: 45, maxZ: 20 }, 0.1)
  for (let j = 0; j < stock.ny; j++) for (let i = 0; i < stock.nx; i++) {
    const x = stock.bounds.minX + (i + 0.5) * stock.resolutionMm
    const y = stock.bounds.minY + (j + 0.5) * stock.resolutionMm
    stock.topZ[j * stock.nx + i] = boss && x >= 20 && x <= 40 && y >= 1 && y <= 21 ? 20
      : inPart(x, y) ? top
      : wall !== undefined && y < -wall ? 20
      : floor !== undefined && y < 0 ? floor
      : bottom
  }
  return stock
}

function starterVBit(halfAngleDeg = 45): Tool {
  return {
    id: `vbit-${halfAngleDeg}`, name: `6 mm ${2 * halfAngleDeg} deg V-bit`, type: 'v_bit',
    diameter: 6, shankDiameter: 6, fluteLength: 3, overallLength: 38, numberOfFlutes: 1,
    cornerRadius: 0, angleFromAxisDeg: halfAngleDeg, material: 'carbide', coating: 'none', notes: '',
    cutHand: 'right',
    feedsAndSpeeds: { default: { rpm: 18000, feedRate: 1000, plungeRate: 300, depthOfCut: 1, stepover: 1 } },
  }
}

interface Result { moves: ToolpathMove[]; notices: string[]; uncutMm?: number; tip?: ChamferTipOffsetReport }

function payloadFor(params: Record<string, unknown>, scene: Scene, tool = starterVBit()): ChamferWorkerPayload {
  const top = scene.top ?? TOP
  return {
    opId: 'op', setupId: 'setup', tool,
    params: { geometryId: 'g', loopIds: ['step'], loopSides: { step: 'outer' }, ...params },
    heights: { ...defaultHeights, topHeight: top, topHeightMode: 'absolute', clearanceHeight: 30, retractHeight: 25, feedHeight: 15 },
    passes: defaultPasses,
    linking: defaultLinking,
    loops: [{ id: 'step', closed: true, type: 'contour', points: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }] }],
    wcsOrigin: { x: 0, y: 0, z: 0 },
    stockBlock: { min: { x: -5, y: -5, z: scene.bottom ?? 0 }, max: { x: 65, y: 45, z: 20 } },
    remainingStock: stockFor(scene),
    clearanceAllowanceMm: DEFAULT_CLEARANCE_ALLOWANCE_MM,
    entryEvidence: {
      frame: 'world', stockSource: 'loaded-stock-envelope', dispatch: { opId: 'op', setupId: 'setup' },
      workholding: { complete: true, omissions: [] },
    },
  } as unknown as ChamferWorkerPayload
}

async function generate(params: Record<string, unknown>, scene: Scene = {}, tool?: Tool): Promise<Result> {
  responses.length = 0
  await worker.onmessage!({ data: { type: 'COMPUTE_CHAMFER', payload: payloadFor(params, scene, tool) } as unknown as WorkerRequestMsg })
  const done = responses.find(r => r.type === 'TOOLPATH_COMPLETE') as unknown as
    { moves: ToolpathMove[]; notices?: string[]; reachShortfall?: { uncutMm: number }; chamferTipOffset?: ChamferTipOffsetReport } | undefined
  if (!done) throw new Error(`no toolpath: ${JSON.stringify(responses.find(r => r.type === 'TOOLPATH_ERROR'))}`)
  return { moves: done.moves, notices: done.notices ?? [], uncutMm: done.reachShortfall?.uncutMm, tip: done.chamferTipOffset }
}

const auto = { ...newChamferParams }
const typed = (tipOffset: number) => ({ ...defaultChamferParams, tipOffset })
const cutDepths = (moves: readonly ToolpathMove[]) =>
  [...new Set(moves.filter(m => m.type !== 'rapid' && m.role === 'cut').map(m => Math.round(m.z * 1000) / 1000))]
/** Feed length cut at the chamfer's depth. */
const cutLength = (moves: readonly ToolpathMove[], z: number) => moves.reduce((sum, m, i) => {
  const a = moves[i - 1]
  return a && m.type !== 'rapid' && m.role === 'cut' && Math.abs(m.z - z) < 1e-6 && Math.abs(a.z - z) < 1e-6
    ? sum + Math.hypot(m.x - a.x, m.y - a.y) : sum
}, 0)

describe('P7: the automatic tip offset target', () => {
  it('puts the bottom of the engaged band at 30 % of the radius', () => {
    expect(chamferTipOffsetTarget(starterVBit(45), 1)).toBeCloseTo(0.9, 6)
    expect(chamferTipOffsetTarget({ ...starterVBit(45), diameter: 12.7 }, 1)).toBeCloseTo(1.9, 6)
    // 60 deg included: 0.9 / tan 30 = 1.56, on the 0.05 grid
    expect(chamferTipOffsetTarget(starterVBit(30), 1)).toBeCloseTo(1.55, 6)
  })
  it('keeps the band on the cone, and a flat tip already wide enough needs none', () => {
    // 6 mm 90 deg: the cone is 3 mm tall; a 2.5 mm chamfer leaves 0.5 mm
    expect(chamferTipOffsetTarget(starterVBit(45), 2.5)).toBeCloseTo(0.5, 6)
    expect(chamferTipOffsetTarget({ ...starterVBit(45), tipDiameter: 2 }, 1)).toBe(0)
    expect(chamferTipOffsetTarget({ ...starterVBit(45), angleFromAxisDeg: undefined }, 1)).toBeNull()
  })
})

describe('P7: picking the value (search)', () => {
  // uncut grows past 0.6 mm: the trial says what it met
  const trial = (t: number) => ({ uncutMm: t > 0.6 ? 10 : 0, met: new Set(t > 0.6 ? ['wall' as const] : []), result: t })
  it('auto: one trial when nothing is in the way', async () => {
    let calls = 0
    const r = await resolveChamferTipOffset({ mode: 'auto', typedMm: 0.5, targetMm: 0.5, ceilingMm: Infinity, trial: t => { calls++; return trial(t) } })
    expect(r.report).toEqual({ usedMm: 0.5, auto: true, targetMm: 0.5 })
    expect(calls).toBe(1)
  })
  it('auto: the largest value on the grid that stops nothing more than zero', async () => {
    const r = await resolveChamferTipOffset({ mode: 'auto', typedMm: 0.5, targetMm: 1.9, ceilingMm: Infinity, trial })
    expect(r.report).toEqual({ usedMm: 0.6, auto: true, targetMm: 1.9, limitedBy: ['wall'] })
    expect(r.trial.result).toBeCloseTo(0.6, 9)
  })
  it('typed: used as typed; the report gives the clear value', async () => {
    const r = await resolveChamferTipOffset({ mode: 'typed', typedMm: 1.5, targetMm: 0.9, ceilingMm: Infinity, trial })
    expect(r.report).toEqual({ usedMm: 1.5, auto: false, limitedBy: ['wall'], clearMm: 0.6 })
    expect(r.trial.result).toBe(1.5)
  })
  it('auto: the stock bottom caps it before any trial', async () => {
    const r = await resolveChamferTipOffset({ mode: 'auto', typedMm: 0.5, targetMm: 0.9, ceilingMm: 0.27, trial })
    expect(r.report).toEqual({ usedMm: 0.25, auto: true, targetMm: 0.9, limitedBy: ['floor'] })
  })
})

describe('P7: Chamfer through the real worker', () => {
  it('nothing in the way: the speed target, all round', async () => {
    const r = await generate(auto)
    expect(r.tip).toEqual({ usedMm: 0.9, auto: true, targetMm: 0.9 })
    expect(cutDepths(r.moves)).toEqual([TOP - 1 - 0.9])
    expect(r.uncutMm).toBeUndefined()
  })

  it('a lower floor in front of the edge: the largest offset that cuts the whole edge', async () => {
    const floor = TOP - 1.6 // 8.4: the tip at 0.9 would come 0.2 mm off it
    const zero = await generate(typed(0), { floor })
    const r = await generate(auto, { floor })
    console.log(`P7 floor at ${floor}: tip offset ${r.tip?.usedMm} (${r.tip?.limitedBy}); uncut ${r.uncutMm ?? 0} mm (zero: ${zero.uncutMm ?? 0})`)
    expect(zero.uncutMm).toBeUndefined()
    expect(r.uncutMm).toBeUndefined()
    expect(r.tip?.limitedBy).toEqual(['floor'])
    expect(r.tip!.usedMm).toBeGreaterThan(0)
    expect(r.tip!.usedMm).toBeLessThan(0.9)
    // The tip keeps the Shank clearance off the floor (and one grid step more cuts short).
    const zCut = TOP - 1 - r.tip!.usedMm
    expect(zCut - floor).toBeGreaterThanOrEqual(DEFAULT_CLEARANCE_ALLOWANCE_MM - 0.1)
    const deeper = await generate(typed(r.tip!.usedMm + 0.05), { floor })
    expect(deeper.uncutMm ?? 0).toBeGreaterThan(0)
    // The whole loop is cut at that one depth.
    expect(cutDepths(r.moves)).toEqual([Math.round(zCut * 1000) / 1000])
    expect(cutLength(r.moves, zCut)).toBeGreaterThanOrEqual(2 * (60 + 40))
  })

  it('a wall in front of the edge: the cone stays its clearance off it, nothing skipped', async () => {
    const wall = 4 // the wall's face 4 mm in front of the edge
    const zero = await generate(typed(0), { wall })
    const r = await generate(auto, { wall })
    console.log(`P7 wall at ${wall} mm: tip offset ${r.tip?.usedMm} (${r.tip?.limitedBy}); uncut ${r.uncutMm ?? 0} mm`)
    expect(zero.uncutMm).toBeUndefined()
    expect(r.uncutMm).toBeUndefined()
    expect(r.tip?.limitedBy).toEqual(['wall'])
    expect(r.tip!.usedMm).toBeGreaterThan(0)
    expect(r.tip!.usedMm).toBeLessThan(0.9)
    // The cone at full radius (3 mm) beside the wall: centre at Y -t keeps the clearance.
    expect(wall - r.tip!.usedMm - 3).toBeGreaterThanOrEqual(DEFAULT_CLEARANCE_ALLOWANCE_MM - 0.15)
  })

  it('the stock bottom close under the edge: the tip keeps the clearance off it', async () => {
    // A chamfer on a 1.5 mm plate: the tip may go to 1.5 - 1 - 0.25 = 0.25 mm below the chamfer
    const r = await generate(auto, { top: 1.5 }, undefined)
    expect(r.tip).toEqual({ usedMm: 0.25, auto: true, targetMm: 0.9, limitedBy: ['floor'] })
    expect(cutDepths(r.moves)).toEqual([0.25])
  })

  it('a stop the tip offset cannot help (a boss behind the edge): the target is kept', async () => {
    const r = await generate(auto, { boss: true })
    const zero = await generate(typed(0), { boss: true })
    console.log(`P7 boss: tip offset ${r.tip?.usedMm}; uncut ${r.uncutMm} mm (zero ${zero.uncutMm} mm)`)
    expect(r.tip?.usedMm).toBe(0.9)
    expect(r.tip?.limitedBy).toBeUndefined()
    expect(r.uncutMm!).toBeLessThanOrEqual(zero.uncutMm! + 0.25)
  })

  it('a typed value that would hit: used as typed, stopped short, the clear value reported', async () => {
    const floor = TOP - 1.6
    const clear = await generate(auto, { floor })
    const r = await generate(typed(0.9), { floor })
    expect(r.tip).toEqual({ usedMm: 0.9, auto: false, limitedBy: ['floor'], clearMm: clear.tip!.usedMm })
    expect(r.uncutMm!).toBeGreaterThan(0)
    expect(cutDepths(r.moves)).toContain(TOP - 1 - 0.9)
  })

  it('a chamfer saved before Auto existed generates exactly as it did', async () => {
    const r = await generate(typed(0.5))
    expect(r.tip).toEqual({ usedMm: 0.5, auto: false })
    // The worker's build is today's chamfer2d at the stored value: same cutting moves.
    const own = buildChamferToolpath(payloadFor(typed(0.5), {}), undefined, undefined, undefined, true)
    const cut = (moves: readonly ToolpathMove[]) => moves.filter(m => m.role === 'cut').map(m => [m.x, m.y, m.z].map(v => v.toFixed(6)).join(','))
    expect(cut(r.moves)).toEqual(cut(own))
  })
})

describe('P7: the tip offset field', () => {
  const stored = (params: Record<string, unknown>, chamferTipOffset?: ChamferTipOffsetReport) =>
    ({ type: 'chamfer', params, ...(chamferTipOffset ? { chamferTipOffset } : {}) })

  it('Auto reads empty until a generate, then the value it used; a saved chamfer reads its value', () => {
    expect(readValues(CHAMFER_SCHEMA, stored({ ...newChamferParams }))['params.tipOffset']).toBeNull()
    expect(readValues(CHAMFER_SCHEMA, stored({ ...newChamferParams }, { usedMm: 0.9, auto: true, targetMm: 0.9 }))['params.tipOffset']).toBe(0.9)
    expect(readValues(CHAMFER_SCHEMA, stored({ ...defaultChamferParams, tipOffset: 0.7 }))['params.tipOffset']).toBe(0.7)
  })

  it('typing a value turns Auto off; clearing the field turns it back on', () => {
    const typedPatch = applyEdit(CHAMFER_SCHEMA, stored({ ...newChamferParams }), 'params.tipOffset', 0.4)
    expect(typedPatch.params).toMatchObject({ tipOffset: 0.4, tipOffsetAuto: false })
    const cleared = applyEdit(CHAMFER_SCHEMA, stored({ ...defaultChamferParams, tipOffset: 0.4 }), 'params.tipOffset', null)
    expect(cleared.params).toMatchObject({ tipOffset: 0.4, tipOffsetAuto: true })
  })

  it('warns only when its last generate was held back, and only for the value it shows', () => {
    const op = (params: Record<string, unknown>, report?: ChamferTipOffsetReport) => stored(params, report) as unknown as Operation
    const held: ChamferTipOffsetReport = { usedMm: 0.35, auto: true, targetMm: 0.9, limitedBy: ['floor'] }
    expect(chamferTipWarning(op({ ...newChamferParams }, held))).toMatch(/floor below this edge/)
    expect(chamferTipWarning(op({ ...newChamferParams }, { usedMm: 0.9, auto: true, targetMm: 0.9 }))).toBeNull()
    const hits: ChamferTipOffsetReport = { usedMm: 0.9, auto: false, limitedBy: ['wall'], clearMm: 0.6 }
    expect(chamferTipWarning(op({ ...defaultChamferParams, tipOffset: 0.9 }, hits))).toMatch(/wall beside this edge.*0\.6/)
    // edited since: silent until the next generate
    expect(chamferTipWarning(op({ ...defaultChamferParams, tipOffset: 0.5 }, hits))).toBeNull()
  })
})
