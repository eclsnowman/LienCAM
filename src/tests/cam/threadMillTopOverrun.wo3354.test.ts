import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// WO-3354: the thread-mill helix runs a little past the thread top. The owner (2026-11-01, new
// UI test drive, example 01 Fixture plate, Thread Mill 3): "Thread mill helix stops at the
// exact top, but I feel the helix should continue some degree past to ensure the thread fully
// forms without a burr and to account for any machine error in Z." The top overrun defaults to
// max(1 x pitch, 0.5 mm) - one extra turn on M6x1 - capped at Feed and Retract; 0 is WO-3080's
// exact top, move for move. The bottom never overruns.
// 1. Production route: planChain (the store's computeOperationToolpath) on the declared fixture
//    plate; Thread Mill 3 (saved without the field) gets the automatic overrun.
// 2. Unit rows: buildThreadMillToolpath directly, internal/external x bottom-up/top-down.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { Tool, HeightParams, PassParams, LinkingParams, ToolpathMove } from '../../types'
import type { ThreadMillParams, ThreadMillWorkerPayload, LoopData } from '../../lib/cam/types'
import {buildBoreToolpath} from '../../lib/cam/bore2d'
import {buildPocketToolpath} from '../../lib/cam/pocket2d'
import {ensureClipperReady} from '../../lib/cam/face2d/clipperOffset'
import {remainingStockBefore} from '../../store/toolReachInputs'
import {makeTool} from '../post/helpers'
import type {BoreWorkerPayload,PocketWorkerPayload} from '../../lib/cam/types'
import { buildThreadMillToolpath } from '../../lib/cam/threadmill2d'
import { planChain } from '../benchmark/chainRunner'
import { alpha3Chains } from '../benchmark/registry'

const EPS = 1e-6
const HERE = dirname(fileURLToPath(import.meta.url))
// The four direction x kind variants as main (749e20b00e, before WO-3354) built them. Re-captured 11-17
// when each arc lead became ONE true arc move (spec F4, AR5; was 16 chords): helix and heights unchanged.
const MAIN_MOVES = join(HERE, '../fixtures/WO-3354/main-moves-exact-top.json')

// One block per pass: each block starts at a rapid that follows a non-rapid move.
function passBlocks(moves: ToolpathMove[]): ToolpathMove[][] {
  const blocks: ToolpathMove[][] = []
  let cur: ToolpathMove[] = []
  for (const m of moves) {
    if (m.type === 'rapid' && cur.length > 0 && cur[cur.length - 1].type !== 'rapid') {
      blocks.push(cur)
      cur = []
    }
    cur.push(m)
  }
  if (cur.length > 0) blocks.push(cur)
  return blocks.filter(b => b.some(m => m.role === 'helix'))
}

const tool = {
  id: 't1', name: 'O6 thread mill', type: 'thread_mill',
  diameter: 6, fluteLength: 30, shankDiameter: 6, overallLength: 60,
  numberOfFlutes: 3, material: 'carbide', coating: 'none', notes: '',
  feedsAndSpeeds: { default: { rpm: 6000, feedRate: 400, plungeRate: 120, depthOfCut: 5, stepover: 1 } },
} as Tool
const passes: PassParams = { stepdown: 5, stepover: 1, stockToLeave: 0, finishPasses: 0, springPasses: 0 }
const linking: LinkingParams = {
  entryType: 'plunge', rampAngle: 3, rampLength: 0, leadInRadius: 0, leadOutRadius: 0,

}
const circle = (r: number) => Array.from({ length: 64 }, (_, i) => ({ x: r * Math.cos(i / 32 * Math.PI), y: r * Math.sin(i / 32 * Math.PI) }))

type Kind = 'internal' | 'external'
type Axial = 'bottom-up' | 'top-down'
function payload(kind: Kind, axialDirection: Axial, extra: Partial<ThreadMillParams> = {}, h: Partial<HeightParams> = {}): ThreadMillWorkerPayload {
  const heights: HeightParams = {
    clearanceHeight: 10, clearanceHeightMode: 'absolute',
    retractHeight: 5, feedHeight: 5,
    topHeight: 0, topHeightMode: 'absolute',
    bottomHeight: -9, bottomHeightMode: 'absolute',
    ...h,
  }
  const loops: LoopData[] = [{ id: 'h1', closed: true, type: 'contour', points: circle(kind === 'internal' ? 4.25 : 5) }]
  const params: ThreadMillParams = {
    geometryId: 'g1', loopIds: [], threadKind: kind, majorDiameter: 10, pitch: 1.5,
    handedness: 'right', cutDirection: 'climb', axialDirection, roughingPasses: 1, springPasses: 0,
    leadInOut: 'arc', compensation: 'computer', ...extra,
  }
  return { opId: 'op', setupId: 'su', params, heights, passes, linking, tool, loops, wcsOrigin: { x: 0, y: 0, z: 0 } }
}

const helixZ = (moves: ToolpathMove[]) => moves.filter(m => m.role === 'helix').map(m => m.z)
// Total helix sweep in turns about the hole centre. The helix is half-turn arcs, so each arc's
// sweep follows its own sense (arc_ccw positive) rather than the nearest angle.
function helixTurns(moves: ToolpathMove[]): number {
  const helix = moves.filter(m => m.role === 'helix')
  const arc = helix.find(m => m.cx !== undefined && m.cy !== undefined)!
  const at = (m: ToolpathMove) => Math.atan2(m.y - arc.cy!, m.x - arc.cx!)
  const TAU = 2 * Math.PI
  let sweep = 0
  for (let i = 1; i < helix.length; i++) {
    const d = at(helix[i]) - at(helix[i - 1])
    if (helix[i].type === 'arc_ccw') sweep += ((d % TAU) + TAU) % TAU
    else if (helix[i].type === 'arc_cw') sweep += ((-d % TAU) + TAU) % TAU
    else sweep += Math.abs(Math.atan2(Math.sin(d), Math.cos(d)))
  }
  return sweep / TAU
}

const VARIANTS: Array<[Kind, Axial]> = [
  ['internal', 'bottom-up'], ['internal', 'top-down'], ['external', 'bottom-up'], ['external', 'top-down'],
]

describe('WO-3354 thread mill helix runs past the thread top', () => {
  it('example 01 Thread Mill 3 (M6x1, saved without the field): every hole threads -8 -> +0.5, one extra turn', async () => {
    const plate = alpha3Chains().find(c => c.id === 'ex01-fixture-plate-declared')!
    const idx = plate.steps.findIndex(s => s.type === 'thread_mill')
    expect(idx, 'the fixture plate has a thread mill').toBeGreaterThanOrEqual(0)
    const planned = await planChain(plate)
    const step = planned.steps[idx]
    expect(step.status).toBe('ready')
    const blocks = passBlocks(step.moves)
    expect(blocks.length, 'one pass per hole').toBe(12)
    const topZ = -0.5
    const report = blocks.map(b => {
      const zs = helixZ(b)
      return {
        first: zs[0], max: Math.max(...zs), min: Math.min(...zs), turns: helixTurns(b),
        leadOutZ: b.filter(m => m.role === 'lead_out').map(m => m.z),
      }
    })
    console.log(`WO-3354 ex01 Thread Mill 3: blocks ${blocks.length}, helix top ${Math.max(...report.map(r => r.max))}, ` +
      `turns per hole ${report.map(r => r.turns.toFixed(3)).join(' ')}, moves ${step.moves.length}, cut time ms ${step.cutTimeMs}`)
    for (const r of report) {
      expect(r.first).toBeCloseTo(-8, 9)
      expect(r.min).toBeCloseTo(-8, 9)
      expect(r.max, 'helix ends one pitch past the thread top').toBeCloseTo(topZ + 1, 9)
      expect(r.turns, '7.5 thread turns + 1 overrun turn').toBeCloseTo(8.5, 6)
      expect(r.leadOutZ.length).toBeGreaterThan(0)
      for (const z of r.leadOutZ) expect(z).toBeCloseTo(topZ + 1, 9)
    }
  }, 600_000)

  it('bottom-up internal: the helix climbs the overrun past the top and leads out there', () => {
    const moves = buildThreadMillToolpath(payload('internal', 'bottom-up'))
    const zs = helixZ(moves)
    expect(zs[0]).toBe(-9)
    expect(Math.max(...zs)).toBeCloseTo(1.5, 9) // auto = 1 x 1.5 pitch
    expect(helixTurns(moves)).toBeCloseTo(7, 6) // 6 thread turns + 1
    for (const m of moves.filter(m => m.role === 'lead_out')) expect(m.z).toBeCloseTo(1.5, 9)
  })

  it('top-down (internal and external): the helix starts the overrun above the top, plunge and lead-in there', () => {
    for (const kind of ['internal', 'external'] as const) {
      const moves = buildThreadMillToolpath(payload(kind, 'top-down'))
      const zs = helixZ(moves)
      expect(zs[0], kind).toBeCloseTo(1.5, 9)
      expect(zs[zs.length - 1], kind).toBe(-9)
      expect(helixTurns(moves), kind).toBeCloseTo(7, 6)
      const plunge = moves.filter(m => m.role === 'plunge')
      expect(plunge.length, kind).toBe(1)
      expect(plunge[0].z, kind).toBeCloseTo(1.5, 9)
      for (const m of moves.filter(m => m.role === 'lead_in')) expect(m.z, kind).toBeCloseTo(1.5, 9)
      for (const m of moves.filter(m => m.role === 'lead_out')) expect(m.z, kind).toBeCloseTo(-9, 9)
    }
  })

  it('bottom-up external: past the boss top in air, lead-out at the helix top', () => {
    const moves = buildThreadMillToolpath(payload('external', 'bottom-up'))
    const zs = helixZ(moves)
    expect(zs[0]).toBe(-9)
    expect(Math.max(...zs)).toBeCloseTo(1.5, 9)
    for (const m of moves.filter(m => m.role === 'lead_out')) expect(m.z).toBeCloseTo(1.5, 9)
  })

  it('the default never drops under 0.5 mm, follows the operator value, and is capped at Feed and Retract', () => {
    const top = (extra: Partial<ThreadMillParams>, h: Partial<HeightParams> = {}) =>
      Math.max(...helixZ(buildThreadMillToolpath(payload('internal', 'bottom-up', extra, h))))
    expect(top({ pitch: 0.35 })).toBeCloseTo(0.5, 9)     // fine pitch: 0.5 mm floor
    expect(top({ pitch: 0, tpi: 20 })).toBeCloseTo(1.27, 9) // 20 TPI = 1.27 mm
    expect(top({ topOverrun: 0.3 })).toBeCloseTo(0.3, 9)
    expect(top({ topOverrun: -1 })).toBeCloseTo(1.5, 9)   // not a length: the automatic value
    expect(top({}, { feedHeight: 0.4 })).toBeCloseTo(0.4, 9)
    expect(top({}, { retractHeight: 0.7, feedHeight: 0.9 })).toBeCloseTo(0.7, 9)
    expect(top({ topOverrun: 20 })).toBeCloseTo(5, 9)     // never the old climb past Feed
  })

  it('the bottom never overruns: blind, and through (thread bottom at the stock bottom)', async () => {
    await ensureClipperReady()
    for (const [kind, axial] of VARIANTS) {
      const blind = helixZ(buildThreadMillToolpath(payload(kind, axial)))
      expect(Math.min(...blind), `${kind} ${axial} blind`).toBe(-9)
      const through = { ...payload(kind, axial), stockBlock: { min: { x: -20, y: -20, z: -9 }, max: { x: 20, y: 20, z: 0 } } }
      // A through thread needs the same pre-drilled hole / exposed boss as
      // the blind geometry control. Replay real preparation instead of granting
      // the selected target circle credit for removing a whole raw block.
      const prepTool=makeTool({id:'pilot-preparation',diameter:2,fluteLength:30})
      const prepBase={...through,tool:prepTool,passes:{...passes,stepdown:9,stepover:1},stockBlock:through.stockBlock}
      const prepMoves=kind==='internal'
        ?buildBoreToolpath({...prepBase,params:{geometryId:'g1',loopIds:[],targetDiameter:8.5,sortStrategy:'by_x',direction:'climb'}} as BoreWorkerPayload)
        :buildPocketToolpath({...prepBase,params:{geometryId:'g1',loopIds:[],fillStrategy:'outside_in',direction:'climb',finishContour:true,stayDown:false,orderStrategy:'by_region',floorStockToLeave:0,helixDiameter:90,overlapMm:0,stepoverLeadIn:'none',stayDownLift:1},loops:[
          {id:'outside',closed:true,type:'contour',points:[{x:-20,y:-20},{x:20,y:-20},{x:20,y:20},{x:-20,y:20}]},
          {id:'boss',closed:true,type:'hole',points:circle(5)},
        ]} as PocketWorkerPayload)
      const remainingStock=remainingStockBefore([{enabled:true,status:'ready',tool:prepTool,toolpathMoves:prepMoves}],through.stockBlock)!.stock
      const prepared={...through,remainingStock}
      const zs = helixZ(buildThreadMillToolpath(prepared as ThreadMillWorkerPayload))
      expect(Math.min(...zs), `${kind} ${axial} through`).toBe(-9)
      const moves = buildThreadMillToolpath(prepared as ThreadMillWorkerPayload)
      expect(Math.min(...moves.map(m => m.z)), `${kind} ${axial} nothing below the thread bottom`).toBeGreaterThanOrEqual(-9 - EPS)
    }
  })

  it('topOverrun 0 is main (exact top, WO-3080) move for move, all four variants', () => {
    const now = Object.fromEntries(VARIANTS.map(([k, a]) => [`${k} ${a}`, buildThreadMillToolpath(payload(k, a, { topOverrun: 0 }))]))
    if (process.env.WO3354_CAPTURE_MAIN === '1') {
      mkdirSync(dirname(MAIN_MOVES), { recursive: true })
      writeFileSync(MAIN_MOVES, JSON.stringify(now, null, 1) + '\n')
    }
    const main = JSON.parse(readFileSync(fixturePath(MAIN_MOVES), 'utf8'))
    // Spec L6: lift reason tags are not motion; compare the moves without them.
    const motion = JSON.parse(JSON.stringify(now, (k, v) => k === 'liftReason' || k === 'liftReasonDetail' ? undefined : v))
    expect(motion).toEqual(main)
  })
})
