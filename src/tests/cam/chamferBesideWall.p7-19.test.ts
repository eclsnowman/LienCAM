// P7-19 (outside audit 11-25): a Chamfer run along a step right beside a boss
// 10 mm taller. Proves, through the REAL toolpath worker (its build, fit and
// tool-reach trim), that with the default stack the V-bit and its shank never
// enter the boss wall, and says how much of the chamfer the trim left uncut.
//
// The route under test is the one a picked model edge chain takes (WO-1941):
// the store hands the worker no part mesh (the body holds the very corner the
// chamfer removes), so the boss is known to the trim only as standing stock -
// what the earlier operations left. The remaining stock here is that: the step
// at Z 10 and the boss up to Z 20, everything around the part cut away.
//
// Default stack: the starter 6 mm 90 deg V-bit (src/ui2/operation-card/starterTools.ts:
// 3 mm flute, 6 mm shank, 38 mm long, no holder), the same shape at 60 deg, the
// default Chamfer settings (1 mm wide, Shank clearance 0.25 mm) with Tip offset
// 0 and 0.5 mm.
import { describe, expect, it } from 'vitest'
import type { ChamferWorkerPayload, WorkerRequestMsg, WorkerResponseMsg } from '../../lib/cam/types'
import type { Tool, ToolpathMove } from '../../types'
import { defaultChamferParams, defaultHeights, defaultLinking, defaultPasses } from '../../kernel/parameterDefaults'
import { DEFAULT_CLEARANCE_ALLOWANCE_MM } from '../../lib/cam/holderClearanceGate'
import { createStockState } from '../../lib/cam/stockState'

const responses: WorkerResponseMsg[] = []
const worker = {
  postMessage: (message: WorkerResponseMsg) => { responses.push(message) },
  onmessage: null as null | ((event: { data: WorkerRequestMsg }) => Promise<void>),
}
;(globalThis as { self?: unknown }).self = worker
await import('../../lib/cam/toolpathWorker')

interface Box { min: [number, number, number]; max: [number, number, number] }
const STEP_TOP = 10
const GAP = 1 // boss wall stands 1 mm in from the chamfered edge (Y 0)
const base: Box = { min: [0, 0, 0], max: [60, 40, STEP_TOP] }
const boss: Box = { min: [20, GAP, STEP_TOP], max: [40, GAP + 20, STEP_TOP + 10] }
const inside = (b: Box, x: number, y: number) => x >= b.min[0] && x <= b.max[0] && y >= b.min[1] && y <= b.max[1]

/** What earlier operations left. `withBoss` false: the step alone. `leftOver`: that much
 *  stock still over the whole step top. `slivers`: the corners a 1.5 mm flat leaves in the
 *  step's four corners (radius 0.75 mm), standing 2 mm above the face. `floorFront`: a lower
 *  floor (its top Z) in front of the step, outside the chamfered edge, instead of air. */
interface Leftovers { withBoss?: boolean; leftOver?: number; slivers?: boolean; floorFront?: number; wall?: Box }
function remainingStock({ withBoss = true, leftOver = 0, slivers = false, floorFront, wall }: Leftovers = {}) {
  const stock = createStockState({ minX: -5, minY: -5, minZ: 0, maxX: 65, maxY: 45, maxZ: 20 }, 0.1)
  const r = 0.75
  const inSliver = (x: number, y: number) => [[0, 0], [60, 0], [60, 40], [0, 40]].some(([cx, cy]) => {
    const ux = Math.abs(x - cx), uy = Math.abs(y - cy)
    return ux < r && uy < r && Math.hypot(r - ux, r - uy) > r
  })
  for (let j = 0; j < stock.ny; j++) for (let i = 0; i < stock.nx; i++) {
    const x = stock.bounds.minX + (i + 0.5) * stock.resolutionMm
    const y = stock.bounds.minY + (j + 0.5) * stock.resolutionMm
    stock.topZ[j * stock.nx + i] = wall && inside(wall, x, y) ? wall.max[2]
      : withBoss && inside(boss, x, y) ? boss.max[2]
      : !inside(base, x, y) ? (floorFront !== undefined && y < 0 && x > -5 && x < 65 ? floorFront : 0)
      : slivers && inSliver(x, y) ? STEP_TOP + 2
      : STEP_TOP + leftOver
  }
  return stock
}

/** The starter V-bit's shape (toolOf in starterTools.ts) at the given half angle. */
function starterVBit(halfAngleDeg: number): Tool {
  return {
    id: `vbit-${halfAngleDeg}`, name: `6 mm ${2 * halfAngleDeg} deg V-bit`, type: 'v_bit',
    diameter: 6, shankDiameter: 6, fluteLength: 3, overallLength: 38, numberOfFlutes: 1,
    cornerRadius: 0, angleFromAxisDeg: halfAngleDeg, material: 'carbide', coating: 'none', notes: '',
    cutHand: 'right',
    feedsAndSpeeds: { default: { rpm: 18000, feedRate: 1000, plungeRate: 300, depthOfCut: 1, stepover: 1 } },
  }
}

interface Result { moves: ToolpathMove[]; notices: string[]; uncutMm?: number; blocker?: string }

async function chamfer(tool: Tool, tipOffset: number, leftovers: Leftovers = {}): Promise<Result> {
  const payload = {
    opId: 'op', setupId: 'setup', tool,
    params: { ...defaultChamferParams, geometryId: 'g', loopIds: ['step'], loopSides: { step: 'outer' }, tipOffset },
    heights: { ...defaultHeights, topHeight: STEP_TOP, topHeightMode: 'absolute', clearanceHeight: 30, retractHeight: 25, feedHeight: 15 },
    passes: defaultPasses,
    linking: defaultLinking,
    loops: [{ id: 'step', closed: true, type: 'contour', points: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }] }],
    wcsOrigin: { x: 0, y: 0, z: 0 },
    stockBlock: { min: { x: -5, y: -5, z: 0 }, max: { x: 65, y: 45, z: 20 } },
    remainingStock: remainingStock(leftovers),
    clearanceAllowanceMm: DEFAULT_CLEARANCE_ALLOWANCE_MM,
    entryEvidence: {
      frame: 'world', stockSource: 'loaded-stock-envelope', dispatch: { opId: 'op', setupId: 'setup' },
      workholding: { complete: true, omissions: [] },
    },
  } as unknown as ChamferWorkerPayload
  responses.length = 0
  await worker.onmessage!({ data: { type: 'COMPUTE_CHAMFER', payload } as unknown as WorkerRequestMsg })
  const done = responses.find(r => r.type === 'TOOLPATH_COMPLETE') as unknown as
    { moves: ToolpathMove[]; notices?: string[]; reachShortfall?: { uncutMm: number; blocker?: string } } | undefined
  if (!done) throw new Error(`no toolpath: ${JSON.stringify(responses.find(r => r.type === 'TOOLPATH_ERROR'))}`)
  return { moves: done.moves, notices: done.notices ?? [], uncutMm: done.reachShortfall?.uncutMm, blocker: done.reachShortfall?.blocker }
}

/**
 * Deepest the tool reaches into the boss over the whole program, measured on its
 * own (not with the trim's grid): the cone (radius = height x tan, at most the
 * diameter) up to the flute length, the shank above it. Every move, rapids
 * included, sampled every 0.1 mm. Negative = the gap left to the wall.
 */
function deepestIntoBoss(moves: readonly ToolpathMove[], tool: Tool, wall: Box = boss): number {
  const tan = Math.tan(tool.angleFromAxisDeg! * Math.PI / 180)
  let worst = Number.NEGATIVE_INFINITY
  const at = (x: number, y: number, z: number) => {
    const dx = Math.max(wall.min[0] - x, 0, x - wall.max[0])
    const dy = Math.max(wall.min[1] - y, 0, y - wall.max[1])
    const toWall = Math.hypot(dx, dy)
    for (let h = Math.max(0, wall.min[2] - z); z + h <= wall.max[2]; h += 0.05) {
      const radius = h < tool.fluteLength ? Math.min(tool.diameter / 2, h * tan) : tool.shankDiameter! / 2
      worst = Math.max(worst, radius - toWall)
    }
  }
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / 0.1))
    for (let k = 0; k <= n; k++) at(a.x + (b.x - a.x) * k / n, a.y + (b.y - a.y) * k / n, a.z + (b.z - a.z) * k / n)
  }
  return worst
}

const cuts = (moves: readonly ToolpathMove[]) => moves.filter(m => m.type !== 'rapid' && m.role === 'cut')

describe('P7-19: Chamfer along a step beside a boss 10 mm taller (default stack)', () => {
  for (const half of [45, 30]) for (const tipOffset of [0, 0.5]) {
    it(`${2 * half} deg V-bit, tip offset ${tipOffset} mm: no cutter or shank contact, uncut stretch stated`, async () => {
      const tool = starterVBit(half)
      const result = await chamfer(tool, tipOffset)
      const reach = deepestIntoBoss(result.moves, tool)
      const zCut = STEP_TOP - defaultChamferParams.chamferWidth - tipOffset
      const shift = tipOffset * Math.tan(half * Math.PI / 180)
      console.log(`P7-19 ${2 * half} deg tip ${tipOffset}: closest approach to the boss ${(-reach).toFixed(3)} mm; ` +
        `uncut ${result.uncutMm?.toFixed(1)} mm (${result.blocker})`)

      // Nothing of the tool comes within the Shank clearance of the wall
      // (2 x the 0.1 mm stock grid of slack).
      expect(reach).toBeLessThanOrEqual(-(DEFAULT_CLEARANCE_ALLOWANCE_MM - 0.02))

      // The trim stopped the cut on the stretch beside the boss and said so:
      // the boss is 20 mm long; the shank keeps its clearance a little past each end.
      expect(result.blocker).toBe('reach')
      expect(result.uncutMm!).toBeGreaterThan(20)
      expect(result.uncutMm!).toBeLessThan(30)
      expect(result.notices.some(n => /left uncut/.test(n))).toBe(true)

      // Only that stretch: the bevel elsewhere is cut at full depth, on the
      // same path as without the boss.
      const atDepth = cuts(result.moves).filter(m => Math.abs(m.z - zCut) < 1e-6)
      for (const corner of [[60 + shift, -shift], [60 + shift, 40 + shift], [-shift, 40 + shift], [-shift, -shift]]) {
        expect(atDepth.some(m => Math.hypot(m.x - corner[0], m.y - corner[1]) < 1e-3), `corner ${corner}`).toBe(true)
      }
      // No cutting move runs along the edge past the boss.
      const besideBoss = result.moves.filter((m, i) => {
        const from = result.moves[i - 1]
        if (!from || m.type === 'rapid' || m.role !== 'cut' || Math.max(m.y, from.y) > 0.5) return false
        return Math.min(m.x, from.x) < 40 && Math.max(m.x, from.x) > 20
      })
      expect(besideBoss).toEqual([])
    })
  }
})

// P1-126: a V-bit WIDER than its shank (12.7 mm cone on a 6.35 mm shank, the
// cone running all the way up its flute). On main the trim kept only the shank
// off the boss, so the cone cut ~2.9 mm into the wall at both ends of the
// stopped stretch. The cone is now kept the Shank clearance off whatever stands
// above the chamfer's top face in the remaining stock; only that stretch stops.
function wideVBit(halfAngleDeg: number): Tool {
  const radius = 12.7 / 2
  return {
    ...starterVBit(halfAngleDeg), id: `wide-${halfAngleDeg}`, name: `12.7 mm ${2 * halfAngleDeg} deg V-bit`,
    diameter: 12.7, shankDiameter: 6.35, fluteLength: radius / Math.tan(halfAngleDeg * Math.PI / 180), overallLength: 50,
  }
}

describe('P1-126: a V-bit wider than its shank keeps its cone off the boss', () => {
  for (const half of [45, 30]) for (const tipOffset of [0, 0.5]) {
    it(`12.7 mm ${2 * half} deg V-bit on a 6.35 mm shank, tip offset ${tipOffset} mm`, async () => {
      const tool = wideVBit(half)
      const result = await chamfer(tool, tipOffset)
      const reach = deepestIntoBoss(result.moves, tool)
      const zCut = STEP_TOP - defaultChamferParams.chamferWidth - tipOffset
      const shift = tipOffset * Math.tan(half * Math.PI / 180)
      console.log(`P1-126 wide ${2 * half} deg tip ${tipOffset}: closest approach to the boss ${(-reach).toFixed(3)} mm; ` +
        `uncut ${result.uncutMm?.toFixed(1)} mm (${result.blocker}); ${result.notices.join(' | ')}`)

      expect(reach).toBeLessThanOrEqual(-(DEFAULT_CLEARANCE_ALLOWANCE_MM - 0.02))
      // The cone, not the shank, is what stops it: the console names the cutter.
      expect(result.blocker).toBe('fit')
      expect(result.notices.some(n => /left uncut/.test(n))).toBe(true)
      // The boss is 20 mm long; the cone (6.35 mm radius) keeps its clearance past each end.
      expect(result.uncutMm!).toBeGreaterThan(20 + 2 * 6)
      expect(result.uncutMm!).toBeLessThan(20 + 2 * 9)
      // The rest of the loop is cut at full depth, unshifted.
      const atDepth = cuts(result.moves).filter(m => Math.abs(m.z - zCut) < 1e-6)
      for (const corner of [[60 + shift, -shift], [60 + shift, 40 + shift], [-shift, 40 + shift], [-shift, -shift]]) {
        expect(atDepth.some(m => Math.hypot(m.x - corner[0], m.y - corner[1]) < 1e-3), `corner ${corner}`).toBe(true)
      }
    })
  }
})

// P1-126 review (Fable 11-25): stock lying over the chamfered edge is the Chamfer's to
// cut - a top not yet down to the face, stock left to leave, a pocket's corners. Only a
// wall rising beside the cut stops it. With no boss, each leftover cuts exactly what
// the exact top cuts, and says nothing was left uncut.
const cutLength = (moves: readonly ToolpathMove[]) => moves.reduce((sum, m, i) =>
  i > 0 && m.type !== 'rapid' && m.role === 'cut' ? sum + Math.hypot(m.x - moves[i - 1].x, m.y - moves[i - 1].y) : sum, 0)

describe('P1-126: stock over the chamfered edge is cut through, as before', () => {
  // each case runs the worker five times

  for (const [label, make] of [['default 6 mm', starterVBit], ['wide 12.7 mm', wideVBit]] as const) {
    it(`${label} V-bit: 0.02, 0.05, 0.2 and 0.5 mm over the whole top cut what the exact top cuts`, async () => {
      const tool = make(45)
      const control = await chamfer(tool, 0.5, { withBoss: false })
      expect(control.uncutMm).toBeUndefined()
      for (const leftOver of [0.02, 0.05, 0.2, 0.5]) {
        const result = await chamfer(tool, 0.5, { withBoss: false, leftOver })
        console.log(`P1-126 ${label} leftover ${leftOver}: cut ${cutLength(result.moves).toFixed(1)} mm (exact top ${cutLength(control.moves).toFixed(1)} mm)`)
        expect(result.uncutMm, `leftover ${leftOver}`).toBeUndefined()
        expect(result.notices.some(n => /left uncut/.test(n)), `leftover ${leftOver}`).toBe(false)
        // The same lap at the same depth. The entry ramp starts its descent over the
        // leftover instead of over the face, so the lap starts a little further on
        // (the strategy's entry, as on main); the trim stops nothing.
        expect(cutLength(result.moves), `leftover ${leftOver}`).toBeCloseTo(cutLength(control.moves), 6)
        expect(new Set(cuts(result.moves).map(m => m.z))).toEqual(new Set(cuts(control.moves).map(m => m.z)))
      }
    })
  }

  // Review boundary (Codex, da14ab8e): a corner residue standing 2 mm over the face cannot
  // be told from a 2 mm wall without the part model, so the cut stops short of it; the
  // straight runs between the corners are still cut at full depth.
  it('wide 12.7 mm V-bit: corner residue 2 mm over the face is treated as a wall, the runs between are cut', async () => {
    const tool = wideVBit(45)
    const result = await chamfer(tool, 0.5, { withBoss: false, slivers: true })
    console.log(`P1-126 wide corner slivers: cut ${cutLength(result.moves).toFixed(1)} mm, uncut ${result.uncutMm?.toFixed(1)} mm (${result.blocker})`)
    expect(result.blocker).toBe('fit')
    expect(result.uncutMm!).toBeLessThan(60)
    const zCut = STEP_TOP - defaultChamferParams.chamferWidth - 0.5
    // Each side's midpoint lies on a cut segment at full depth.
    const passes = (x: number, y: number) => result.moves.some((b, k) => {
      const a = result.moves[k - 1]
      if (!a || b.type === 'rapid' || Math.abs(a.z - zCut) > 1e-6 || Math.abs(b.z - zCut) > 1e-6) return false
      const len = Math.hypot(b.x - a.x, b.y - a.y)
      return Math.abs(Math.hypot(x - a.x, y - a.y) + Math.hypot(x - b.x, y - b.y) - len) < 1e-3
    })
    for (const [x, y] of [[30, -0.5], [60.5, 20], [30, 40.5], [-0.5, 20]]) expect(passes(x, y), `run through ${x},${y}`).toBe(true)
  })
})

describe('P1-126: a leftover over the top does not hide the wall', () => {
  it('wide 12.7 mm 90 deg V-bit, 0.05 mm over the step: still stays off the boss', async () => {
    const tool = wideVBit(45)
    const result = await chamfer(tool, 0.5, { leftOver: 0.05 })
    const reach = deepestIntoBoss(result.moves, tool)
    console.log(`P1-126 wide leftover 0.05 + boss: closest approach ${(-reach).toFixed(3)} mm; uncut ${result.uncutMm?.toFixed(1)} mm (${result.blocker})`)
    expect(reach).toBeLessThanOrEqual(-(DEFAULT_CLEARANCE_ALLOWANCE_MM - 0.02))
    expect(result.blocker).toBe('fit')
  })
})

// P1-126 (the owner 11-25: "it can hit a wall next to it or it can hit the floor below it"):
// the step stands only 0.75 mm above a lower floor in front of it, less than the
// chamfer's 1 mm width, so the V's tip (and with a tip offset, more of the cone)
// reaches below that floor. The cut stops on the front stretch and says so; the
// other three sides are cut as before. A floor 2 mm down is clear and changes nothing.
const FLOOR = { min: [-5, -5], max: [65, 0] } as const
/** How far the tool reaches into the lower floor in front of the step (negative = the
 *  gap left to it), over every move, cone and shank, 0.1 mm samples. */
function deepestIntoFloor(moves: readonly ToolpathMove[], tool: Tool, floorTop: number): number {
  const tan = Math.tan(tool.angleFromAxisDeg! * Math.PI / 180)
  let worst = Number.NEGATIVE_INFINITY
  const at = (x: number, y: number, z: number) => {
    const dx = Math.max(FLOOR.min[0] - x, 0, x - FLOOR.max[0])
    const dy = Math.max(FLOOR.min[1] - y, 0, y - FLOOR.max[1])
    const toFloor = Math.hypot(dx, dy)
    if (z >= floorTop) { worst = Math.max(worst, -Math.hypot(toFloor, z - floorTop)); return }
    for (let h = 0; z + h <= floorTop; h += 0.02) {
      const radius = h < tool.fluteLength ? Math.min(tool.diameter / 2, h * tan) : tool.shankDiameter! / 2
      worst = Math.max(worst, toFloor === 0 ? floorTop - z : radius - toFloor)
    }
  }
  for (let i = 1; i < moves.length; i++) {
    const a = moves[i - 1], b = moves[i]
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / 0.1))
    for (let k = 0; k <= n; k++) at(a.x + (b.x - a.x) * k / n, a.y + (b.y - a.y) * k / n, a.z + (b.z - a.z) * k / n)
  }
  return worst
}

describe('P1-126: the cutter keeps off a lower floor below the chamfer', () => {
  for (const [label, make] of [['default 6 mm', starterVBit], ['wide 12.7 mm', wideVBit]] as const)
    for (const half of [45, 30]) for (const tipOffset of [0, 0.5]) {
      it(`${label} ${2 * half} deg V-bit, tip offset ${tipOffset} mm, floor 0.75 mm below the face`, async () => {
        const tool = make(half)
        const floorTop = STEP_TOP - 0.75
        const result = await chamfer(tool, tipOffset, { withBoss: false, floorFront: floorTop })
        const reach = deepestIntoFloor(result.moves, tool, floorTop)
        const shift = tipOffset * Math.tan(half * Math.PI / 180)
        const zCut = STEP_TOP - defaultChamferParams.chamferWidth - tipOffset
        console.log(`P1-126 floor ${label} ${2 * half} deg tip ${tipOffset}: closest approach to the floor ${(-reach).toFixed(3)} mm; ` +
          `uncut ${result.uncutMm?.toFixed(1)} mm (${result.blocker})`)
        expect(reach).toBeLessThanOrEqual(-(DEFAULT_CLEARANCE_ALLOWANCE_MM - 0.02))
        expect(result.notices.some(n => /left uncut/.test(n))).toBe(true)
        expect(result.uncutMm!).toBeGreaterThan(60)
        // The back corners, away from the lower floor, are cut at full depth.
        const atDepth = cuts(result.moves).filter(m => Math.abs(m.z - zCut) < 1e-6)
        for (const corner of [[60 + shift, 40 + shift], [-shift, 40 + shift]]) {
          expect(atDepth.some(m => Math.hypot(m.x - corner[0], m.y - corner[1]) < 1e-3), `corner ${corner}`).toBe(true)
        }
      })
    }

  for (const [label, make] of [['default 6 mm', starterVBit], ['wide 12.7 mm', wideVBit]] as const) {
    it(`${label} V-bit: a floor 2 mm below the face is clear and changes nothing`, async () => {
      const tool = make(45)
      const control = await chamfer(tool, 0.5, { withBoss: false })
      const result = await chamfer(tool, 0.5, { withBoss: false, floorFront: STEP_TOP - 2 })
      console.log(`P1-126 floor 2 mm ${label}: closest approach ${(-deepestIntoFloor(result.moves, tool, STEP_TOP - 2)).toFixed(3)} mm; cut ${cutLength(result.moves).toFixed(1)} mm`)
      expect(result.uncutMm).toBeUndefined()
      expect(cutLength(result.moves)).toBeCloseTo(cutLength(control.moves), 6)
    })
  }
})

// P1-126 review boundaries (Codex, da14ab8e). A wall standing inside the Chamfer's own
// band - here 0.3 mm thick, 0.5 mm in from the edge, 10 mm tall - is still a wall: the
// cut stops beside it. Material a hair below the face is a finished floor, not the
// face: no margin waives it. Controls on the other side of each boundary: a leftover
// level over the whole top, and a floor exactly at the face (it is the face), change nothing.
describe('P1-126: walls inside the band and floors just below the face still count', () => {
  const thinWall: Box = { min: [20, 0.5, STEP_TOP], max: [40, 0.8, STEP_TOP + 10] }
  for (const leftOver of [0, 0.05]) {
    it(`wide 12.7 mm 90 deg V-bit, tip 0.5: a 0.3 mm wall 0.5 mm in from the edge (leftover ${leftOver}) is not cut`, async () => {
      const tool = wideVBit(45)
      const result = await chamfer(tool, 0.5, { withBoss: false, wall: thinWall, leftOver })
      const reach = deepestIntoBoss(result.moves, tool, thinWall)
      console.log(`P1-126 thin wall in band (leftover ${leftOver}): closest approach ${(-reach).toFixed(3)} mm; uncut ${result.uncutMm?.toFixed(1)} mm (${result.blocker})`)
      expect(reach).toBeLessThanOrEqual(-(DEFAULT_CLEARANCE_ALLOWANCE_MM - 0.02))
      expect(result.blocker).toBe('fit')
      expect(result.notices.some(n => /left uncut/.test(n))).toBe(true)
    })
  }

  // An uncleared strip between the edge and a wall stands exactly as high as the wall,
  // so it is no proof the wall is waste: stock over the face is cut through only when it
  // lies over the whole edge (a leftover layer). Low walls (Codex 911e1a7d: 0.5/1/1.4 mm
  // cut +0.5/+1.0/+1.4 mm) and taller ones, all below the flutes' top so the shank never
  // reaches them, stop the cut.
  for (const height of [0.5, 1, 1.4, 1.6, 2]) {
    it(`wide 12.7 mm 90 deg V-bit, tip 0.5: a strip flush in front of a ${height} mm boss stops the cut`, async () => {
      const tool = wideVBit(45)
      const lowBoss: Box = { min: [20, GAP, STEP_TOP], max: [40, GAP + 20, STEP_TOP + height] }
      const strip: Box = { min: [20, 0, STEP_TOP], max: [40, GAP + 20, STEP_TOP + height] }
      const result = await chamfer(tool, 0.5, { withBoss: false, wall: strip })
      const reach = deepestIntoBoss(result.moves, tool, lowBoss)
      console.log(`P1-126 strip flush with a ${height} mm boss: closest approach ${(-reach).toFixed(3)} mm; uncut ${result.uncutMm?.toFixed(1)} mm (${result.blocker})`)
      expect(reach).toBeLessThanOrEqual(-(DEFAULT_CLEARANCE_ALLOWANCE_MM - 0.02))
      expect(result.blocker).toBe('fit')
    })
  }

  for (const [leftOver, stops] of [[1.4, false], [1.6, true]] as const) {
    it(`wide 12.7 mm 90 deg V-bit, tip 0.5: ${leftOver} mm over the whole top ${stops ? 'stops the cut' : 'is cut through'}`, async () => {
      const tool = wideVBit(45)
      const result = await chamfer(tool, 0.5, { withBoss: false, leftOver })
      console.log(`P1-126 leftover ${leftOver}: cut ${cutLength(result.moves).toFixed(1)} mm, uncut ${result.uncutMm?.toFixed(1)} mm`)
      expect(result.uncutMm !== undefined).toBe(stops)
    })
  }

  it('wide 12.7 mm 90 deg V-bit, tip 0.5: a floor 0.005 mm below the face is not cut', async () => {
    const tool = wideVBit(45)
    const floorTop = STEP_TOP - 0.005
    const result = await chamfer(tool, 0.5, { withBoss: false, floorFront: floorTop })
    const reach = deepestIntoFloor(result.moves, tool, floorTop)
    console.log(`P1-126 floor 0.005 below: closest approach ${(-reach).toFixed(3)} mm; uncut ${result.uncutMm?.toFixed(1)} mm (${result.blocker})`)
    expect(reach).toBeLessThanOrEqual(-(DEFAULT_CLEARANCE_ALLOWANCE_MM - 0.02))
    expect(result.notices.some(n => /left uncut/.test(n))).toBe(true)
  })

  it('wide 12.7 mm 90 deg V-bit, tip 0.5: material exactly at the face in front is the face and changes nothing', async () => {
    const tool = wideVBit(45)
    const control = await chamfer(tool, 0.5, { withBoss: false })
    const result = await chamfer(tool, 0.5, { withBoss: false, floorFront: STEP_TOP })
    expect(result.uncutMm).toBeUndefined()
    expect(cutLength(result.moves)).toBeCloseTo(cutLength(control.moves), 6)
  })
})
