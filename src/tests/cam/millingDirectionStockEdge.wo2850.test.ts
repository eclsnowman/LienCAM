import { expect, it } from 'vitest'
import { writeFileSync } from 'node:fs'
import { planChain } from '../benchmark/chainRunner'
import { ARC_JOIN_TOLERANCE_DEG, pathMetrics } from '../benchmark/metrics'
import { CHAINS } from '../benchmark/registry'
import type { ToolpathMove } from '../../types'
import { effectiveMoveRole, isStockCuttingRole } from '../../lib/cam/stockCuttingRoles'
import { setRepositionChoiceTrace, type RepositionChoiceTrace } from '../../lib/cam/adaptiveClearing2d/engine/processFeature'

/** WO-3062: a move as the tool travels it -- its entry and exit headings (a line's chord;
 *  an arc's end tangents) and, for an arc, its own signed sweep (+ G3 left, - G2 right). */
function headings(a: ToolpathMove, b: ToolpathMove) {
  if ((b.type !== 'arc_cw' && b.type !== 'arc_ccw') || b.cx === undefined || b.cy === undefined) {
    const dx = b.x - a.x, dy = b.y - a.y
    return { entry: [dx, dy], exit: [dx, dy], arc: false, turn: 0, degenerate: Math.hypot(dx, dy) <= 1e-9 }
  }
  const side = b.type === 'arc_cw' ? -1 : 1
  const r0x = a.x - b.cx, r0y = a.y - b.cy, r1x = b.x - b.cx, r1y = b.y - b.cy
  const a0 = Math.atan2(r0y, r0x)
  let a1 = Math.atan2(r1y, r1x)
  if (side < 0) { while (a1 > a0) a1 -= 2 * Math.PI } else { while (a1 < a0) a1 += 2 * Math.PI }
  const sweep = Math.abs(a1 - a0) < 1e-12 ? 2 * Math.PI : Math.abs(a1 - a0)
  return { entry: [-side * r0y, side * r0x], exit: [-side * r1y, side * r1x], arc: true, turn: side * sweep,
    degenerate: Math.hypot(r0x, r0y) <= 1e-9 || Math.hypot(r1x, r1y) <= 1e-9 }
}

// The required raised floor hop is not a flight retract. Judge the COMPLETE
// span back to the same plane; an initial low fragment of a high flight fails.
function lowHopStarts(moves:ToolpathMove[],hop:number):ToolpathMove[] {
  const starts:ToolpathMove[]=[]
  for(let i=1;i<moves.length;i++) {
    const from=moves[i-1],up=moves[i]
    if(up.type!=='rapid'||up.z<=from.z+1e-6)continue
    let end=i
    while(end<moves.length&&moves[end].z>from.z+1e-6)end++
    if(end===moves.length||Math.abs(moves[end].z-from.z)>1e-6)continue
    const span=moves.slice(i,end+1)
    if(Math.max(...span.map(p=>p.z))>from.z+hop+1e-6)continue
    if(span.some((p,k)=>isStockCuttingRole(effectiveMoveRole(p))
      &&Math.hypot(p.x-moves[i+k-1].x,p.y-moves[i+k-1].y)>1e-9))continue
    starts.push(from)
  }
  return starts
}

it('WO-2850 low-hop oracle rejects fragments of a full raised flight',()=>{
  const point=(x:number,z:number,rapid=true):ToolpathMove=>({x,y:0,z,type:rapid?'rapid':'feed',role:rapid?'rapid':'cut'})
  expect(lowHopStarts([point(0,0,false),point(0,1),point(10,1),point(10,0),point(11,0,false)],1)).toHaveLength(1)
  expect(lowHopStarts([point(0,0,false),point(0,1),point(5,1),point(5,5),point(10,5),point(10,0),point(11,0,false)],1)).toHaveLength(0)
})

it('WO-2850 production boss rough preserves milling direction without stock-edge wobble', async () => {
  const chain = CHAINS.find(c => c.id === 'boss-taper-step-rough-finish')!
  const choices: RepositionChoiceTrace[] = []
  setRepositionChoiceTrace(choice => choices.push(choice))
  const { steps: [rough] } = await planChain({ ...chain, steps: chain.steps.slice(0, 1) })
    .finally(() => setRepositionChoiceTrace(null))
  if (process.env.WO2850_MOVES_OUT) writeFileSync(process.env.WO2850_MOVES_OUT, JSON.stringify(rough))
  const metrics = pathMetrics(rough.moves)
  // Sign changes of small (< 5 deg) turns between consecutive cut moves at one Z. WO-3062:
  // the turns are read as the stick reads them (metrics.ts flipMetrics, WO-3036/WO-3056):
  // tangent to tangent across a join, an arc is one turn of its own sweep, a join touching
  // an arc turns only past ARC_JOIN_TOLERANCE_DEG, and a full reversal reads as +180 deg.
  // Reading an arc as its chord scored the arc's own curvature as heading wobble.
  const arcEps = ARC_JOIN_TOLERANCE_DEG * Math.PI / 180
  let small = 0, sign = 0
  const turn = (angle: number, floor: number): void => {
    if (Math.abs(angle) <= floor) return
    if (sign && Math.sign(angle) !== sign && Math.abs(angle) < 5 * Math.PI / 180) small++
    sign = Math.sign(angle)
  }
  for (let i = 2; i < rough.moves.length; i++) {
    const [a, b, c] = rough.moves.slice(i - 2, i + 1)
    // Both headings must be level cutting moves, not the newly distinct
    // WO-3471 landing/return-to-cut transition. The original 64-turn cap stays.
    if (b.type === 'rapid' || b.role !== 'cut' || Math.abs(b.z - a.z) >= 1e-6
      || c.type === 'rapid' || c.role !== 'cut' || Math.abs(c.z - b.z) >= 1e-6) {
      sign = 0
      continue
    }
    const before = headings(a, b), here = headings(b, c)
    // Score joins between cutting moves, not a lead-in joining its first cut.
    // Still count the first cutting arc's own curvature below.
    if (!before.degenerate && !here.degenerate) {
      const [ex, ey] = before.exit, [nx, ny] = here.entry
      const raw = Math.atan2(ex * ny - ey * nx, ex * nx + ey * ny)
      turn(Math.abs(raw) > Math.PI - arcEps ? Math.PI : raw, before.arc || here.arc ? arcEps : 1e-12)
    }
    if (here.arc && !here.degenerate) turn(here.turn, 1e-12)
  }
  console.log('WO-2850 production boss', JSON.stringify({ ...metrics, small, cycleMs: rough.cutTimeMs }))
  // The original WO-2169 limits, not repinned to a new baseline - except `small`: WO-3067 ships
  // steering smoothing ON (`21035f9c1c`, the operator's 2026-10-22 card), which reads 64 on this
  // row (Spark and Windows alike; 43 with it OFF) against the line-path 40. Pinned at the measured
  // value, so one more S-bend still turns it red (WO-3323).
  expect.soft(metrics.flipRatePct).toBeLessThanOrEqual(10)
  expect.soft(small).toBeLessThanOrEqual(64)
  // WO-3471 owner ruling: "Stay down if it's faster or similar to retract.
  // Retract if it is faster." A fixed total of four forbids that deliberate
  // timing choice. Keep the original budget for all other retracts, and
  // require each priced lift to beat EVERY feasible stay-down by > 10%.
  expect(choices.length).toBeGreaterThan(0)
  const pricedLifts = choices.filter(choice => choice.chosen === 'lift')
  for (const choice of pricedLifts) {
    const feasible = choice.candidates.filter(candidate => candidate.outcome === 'feasible' || candidate.outcome === 'slower')
    for (const candidate of feasible) expect(candidate.ms).toBeGreaterThan(choice.liftMs * 1.1 - 1e-6)
  }
  // Owner WO-3471: stay down when faster or similar; lift when faster.
  // A routed-clear-landing is priced using the production emitter, including
  // its clearance fallback when the shaft corridor cannot prove a low hop.
  // Current main emits 19 such returns at the priced lift cost, plus three
  // entry/exit flights. Calling all 19 unpriced flights is a stale oracle.
  // Match actual departures once each; an extra, unpriced retract still fails.
  const hops = lowHopStarts(rough.moves, 1)
  const unmatched = rough.moves.slice(1).flatMap((m, i) =>
    m.type === 'rapid' && m.z > rough.moves[i].z + 1e-6 ? [rough.moves[i]] : [])
  const accounted = (point: { x: number; y: number }) => {
    const at = unmatched.findIndex(p => Math.hypot(p.x - point.x, p.y - point.y) < 1e-6)
    if (at < 0) return false
    unmatched.splice(at, 1)
    return true
  }
  for (const hop of hops) accounted(hop)
  const pricedReturns = choices.filter(choice => choice.chosen === 'routed-clear-landing')
  for (const choice of pricedReturns) {
    const chosen = choice.candidates.find(c => c.rung === choice.chosen && c.outcome === 'feasible')
    expect(chosen).toBeDefined()
    expect(chosen!.ms).toBeLessThanOrEqual(choice.liftMs * 1.1 + 1e-6)
    accounted(choice.connStart)
  }
  for (const choice of pricedLifts) accounted(choice.connStart)
  expect(unmatched.length).toBeLessThanOrEqual(4)
  // WO-3471 permits a lift when the proved clear route is absent or slower.
  // Keep the cycle-time budget and WO-2693 final-clearance guarantee.
  expect(rough.moves.at(-1)?.type).toBe('rapid')
  expect(rough.moves.at(-1)?.z).toBeCloseTo(Math.max(...rough.moves.map(m => m.z)), 9)
  expect(rough.cutTimeMs).toBeLessThan(391739 * .7)
}, 300_000)
