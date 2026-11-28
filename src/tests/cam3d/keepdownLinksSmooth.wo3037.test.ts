// WO-3037: adaptive keep-down links are smooth and short, and never ride through standing stock,
// behind one switch that ships OFF (src/kernel/ops/adaptive/policy.ts
// ADAPTIVE_MOTION_SWITCHES.keepDownLinksSmooth).
//
// Owner 2026-10-21 16:52 UTC on the form torus: "there would be no reason a part of this smooth
// geometry would have spikes in the toolpath that look like this." The spikes were keep-down links:
// a short hop between two points on the curved wall whose straight chord sags ~0.05 mm past the
// wall, so the router fed 2.5 mm out into cleared space and turned back (a V), and longer routed
// rides that meet the passes at sharp corners.
//
// Every number below is read off the production route (planChain = the store's
// computeOperationToolpath; scoreChain = the measuring stick), switch OFF against switch ON in the
// same run:
// 1. Ships OFF.
// 2. Form torus (3D adaptive, first tool): ON, no link ride turns back on itself in mid-air (no V
//    apex: every sharp link corner is where the ride leaves or rejoins a pass), the sharp link
//    corners and lifts do not increase, timing is decided per complete connection (L1),
//    and M-SAFE-2 / M-PART-4 stay PASS.
// 3. 2D H-pocket, with the WO-3042 steering switch OFF and ON (the order's 10-22 addition): ON, no
//    link meets stock standing taller than the level above the one it travels on -- a column no
//    pass has cut down yet (main OFF: a router ride grazes the island wall 4-5 mm deep at the lower
//    levels), judged by a stock replay at 0.1 mm cells; no rapid meets stock at all (WO-3023's rule);
//    M-SAFE-2 no worse than OFF.
// The whole-stick before/after (main vs OFF identity, OFF vs ON on every adaptive row) is
// src/tests/evidence/WO-3037/.
// 4. WO-3068 (owner 2026-10-22 on the WO-3037 card: "Seems like a larger radius but have a shorter
//    path"): ON, each bowed hop is the flattest proven arc, not the first of six coarse steps. Form
//    torus: no kept-down link ride bows more than 33% longer than its chord (WO-3037 ON: the 40%
//    step, 1.38x, on ten 11-15 mm hops across the levels), and the extra link feed and the total link length drop
//    below WO-3037's ON numbers. Its before/after is src/tests/evidence/WO-3068/.
import { describe, expect, it, vi } from 'vitest'
import { writeFileSync } from 'node:fs'
import type { LinkMotionFacts } from '../../lib/cam/operationManifest'
import type { ReturnProofBounds } from '../../cam3d/rough/returnLink'
import { typedMock } from '../support/typedMock'
import type { ToolpathMove } from '../../types'
import { chainScene, planChain, scoreChain } from '../benchmark/chainRunner'
import { alpha3Chains, toolById, type BenchmarkChain } from '../benchmark/registry'
import { inventoryTools } from '../benchmark/alpha3Registry'
import { toIrMoves } from '../benchmark/metrics'
import { alpha3HardVerdicts } from '../benchmark/metrics.alpha3'
import { toolToCutterSpec } from '../../cam3d/integration/cutterSpec'
import { ZDexelField, removeSweep } from '../../cam3d/stock'
import { maxTraverseIntrusion } from '../../cam3d/stock/traverseClearance'
import { forEachLinearSweep, replaySagittaFor } from '../../cam3d/rough/replayStock'
import { effectiveMoveMotion, effectiveMoveRole, isStockCuttingRole } from '../../lib/cam/stockCuttingRoles'
import { auditConnections } from './stayDownOutcome.r3'
import { setPublishedStockObserver } from '../../cam3d/strategies/adaptiveRough'
import { transitionLength } from '../../kernel/linking/linkPhase'
import { reportMovedRedHold } from '../helpers/movedRedHolds'

type PolicyModule = typeof import('../../kernel/ops/adaptive/policy')
const switches = vi.hoisted(() => ({ smooth: false, steering: false }))
const returnProbe=vi.hoisted(()=>({auditing:false,calls:0,mismatches:0,samples:[] as unknown[],machine:undefined as LinkMotionFacts|undefined,coverage:undefined as ReturnProofBounds|undefined}))
vi.mock('../../cam3d/rough/returnLink',async(importOriginal)=>{
  const actual=await importOriginal<typeof import('../../cam3d/rough/returnLink')>()
  return typedMock<typeof import('../../cam3d/rough/returnLink')>({...actual,planFrontierReturn:(...args:Parameters<typeof actual.planFrontierReturn>)=>{
    if(!returnProbe.auditing){returnProbe.machine=args[0].machine;returnProbe.coverage=args[0].coverage}
    const result=actual.planFrontierReturn(...args)
    if(process.env.X64_R2_TORUS_CAPTURE && !returnProbe.auditing){
      returnProbe.calls++
      if(args[0].smooth!==switches.smooth){returnProbe.mismatches++;if(returnProbe.samples.length<4)returnProbe.samples.push({requested:switches.smooth,actual:args[0].smooth})}
    }
    return result
  }})
})
vi.mock('../../kernel/ops/adaptive/policy', async (importOriginal) => {
  const real = await importOriginal<PolicyModule>()
  return typedMock<PolicyModule>({
    ...real,
    ADAPTIVE_MOTION_SWITCHES: {
      ...real.ADAPTIVE_MOTION_SWITCHES,
      get keepDownLinksSmooth() { return switches.smooth },
      get steeringSmoothing() { return switches.steering },
    },
  })
})

// WO-3323: the H-pocket negative control's seam. Since WO-3204 the 2D emitter lifts every link the
// stock does not prove clear (emit.ts liftLinksOverUnclearedStock), so the production OFF program no
// longer rides the island and the control read 0 hits. The control is rebuilt the WO-2835 round-2
// way: one seam suppressed on a canned run. With `lifter.suppressed`, only that lifter's stock query
// answers "clear" (every other caller, and this file's own replay, reads the real field), so the
// router's own rides stay in the program and the replay must see them.
type StockModule = typeof import('../../cam3d/stock')
const lifter = vi.hoisted(() => ({ suppressed: false }))
vi.mock('../../cam3d/stock', async (importOriginal) => {
  const real = await importOriginal<StockModule>()
  return typedMock<StockModule>({
    ...real,
    maxTraverseIntrusion: (...args: Parameters<StockModule['maxTraverseIntrusion']>) =>
      lifter.suppressed && (new Error().stack ?? '').includes('liftLinksOverUnclearedStock')
        ? { intrusionMm: Number.NEGATIVE_INFINITY, x: NaN, y: NaN, materialTopZ: NaN, contactTipZ: NaN, tipZ: NaN, columnsTested: 0 }
        : real.maxTraverseIntrusion(...args),
  })
})

type Row ={ stepId: string; partId: string; status: string; metrics: Record<string, unknown> }
const metric = (row: Row, key: string): number => {
  const m = row.metrics[key] as { value?: number } | number
  return typeof m === 'number' ? m : m.value as number
}

/** The chain cut down to its first (roughing) step: the rows this order is about. */
const firstStep = (id: string): BenchmarkChain => {
  const chain = alpha3Chains().find(c => c.id === id)!
  return { ...chain, steps: chain.steps.slice(0, 1) }
}

const run = async (chain: BenchmarkChain, smooth: boolean, steering = false, withoutLifter = false) => {
  switches.smooth = smooth
  switches.steering = steering
  returnProbe.calls=0;returnProbe.mismatches=0;returnProbe.samples=[]
  try {
    lifter.suppressed = withoutLifter
    let outcomes: ReturnType<typeof auditConnections> | undefined
    const scene=smooth && chain.id==='form-torus-default'?await chainScene(chain):undefined
    if(smooth && chain.id === 'form-torus-default') setPublishedStockObserver((_stock,cutter,moves)=>{
      if(!returnProbe.machine) throw new Error('Missing actual return machine facts')
      returnProbe.auditing=true
      // The 0.5 mm planning grid cannot audit a 1 mm flight gap proved on the
      // final linker's 0.05 mm grid. Replay this first operation's original box
      // at that resolution; retain the physical cutter and full 1 mm gap.
      try { outcomes=auditConnections(ZDexelField.fromBox(scene!.box,.05),cutter,moves,returnProbe.machine,returnProbe.coverage,scene?.mesh) }
      finally { returnProbe.auditing=false }
    })
    const planned = await planChain(chain).finally(() => { lifter.suppressed = false; setPublishedStockObserver(null) })
    const step = planned.steps[0]
    expect(step.status).toBe('ready')
    const row = ((await scoreChain(chain, planned)).rows as Row[]).find(r => r.stepId === step.stepId)!
    if (process.env.X64_R2_TORUS_CAPTURE) writeFileSync(`${process.env.X64_R2_TORUS_CAPTURE}-${row.partId}-${smooth ? 'on' : 'off'}.json`, JSON.stringify({moves:step.moves,row,linking:step.settings?.linking,returnProbe,outcomes}))
    return { moves: step.moves as ToolpathMove[], row, outcomes, hop:step.settings?.linking.floorHopMm ?? 0.3 }
  } finally {
    switches.smooth = false
    switches.steering = false
  }
}

const isPass = (m: ToolpathMove): boolean => effectiveMoveMotion(m) === 'pass'

/** Heading the tool starts and leaves a move on (an arc's tangents, a line's chord). */
function headings(from: ToolpathMove, m: ToolpathMove): { entry: [number, number]; exit: [number, number] } | null {
  if ((m.type === 'arc_cw' || m.type === 'arc_ccw') && typeof m.cx === 'number' && typeof m.cy === 'number') {
    const side = m.type === 'arc_cw' ? -1 : 1
    const r0 = [from.x - m.cx, from.y - m.cy], r1 = [m.x - m.cx, m.y - m.cy]
    if (Math.hypot(r0[0], r0[1]) < 1e-9 || Math.hypot(r1[0], r1[1]) < 1e-9) return null
    return { entry: [-side * r0[1], side * r0[0]], exit: [-side * r1[1], side * r1[0]] }
  }
  const d: [number, number] = [m.x - from.x, m.y - from.y]
  return Math.hypot(d[0], d[1]) < 1e-9 ? null : { entry: d, exit: d }
}
const turnDeg = (a: [number, number], b: [number, number]): number =>
  Math.abs(Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1])) * 180 / Math.PI

/** Sharp corners (> 90 deg, linkTurnMetrics' own bound) INSIDE a kept-down link ride: between two
 *  of its own moves, never where it leaves or rejoins a pass. A V detour's apex is one. */
// WO-3471: "links rapid raised off floor". Measure a complete low return,
// including G0, once. Splitting at every rapid hid the V and counted tiny fed
// endpoints of lifted transfers as kept-down coverage. Every original numeric
// cap below is retained; transfers above the existing 1 mm envelope never count.
function lowReturns(moves: ToolpathMove[], hop: number) {
  const rides: {length:number;chord:number;at:[number,number,number];sharp:number;internal:{at:[number,number,number];deg:number}[]}[]=[]
  let start=-1
  for(let i=1;i<=moves.length;i++) {
    if(moves[i]&&!isPass(moves[i])) {if(start<0)start=i-1;continue}
    if(start>=0 && moves[i] && isPass(moves[start])) {
      const a=moves[start],b=moves[i-1],points=moves.slice(start,i)
      if(Math.abs(a.z-b.z)<1e-6 && Math.max(...points.map(p=>p.z))-a.z<=Math.max(1,hop)+1e-6) {
        let length=0,sharp=0
        const internal: {at:[number,number,number];deg:number}[]=[]
        let h=start>0?headings(moves[start-1],a)?.exit:undefined
        let riding=false
        for(let k=start+1;k<i;k++) {
          length+=moveLength(moves[k-1],moves[k])
          const next=headings(moves[k-1],moves[k])
          if(!next)continue
          if(h && turnDeg(h,next.entry)>90+1e-9) {
            sharp++
            if(riding)internal.push({at:[moves[k-1].x,moves[k-1].y,moves[k-1].z],deg:turnDeg(h,next.entry)})
          }
          h=next.exit;riding=true
        }
        const next=headings(b,moves[i])
        if(h&&next&&turnDeg(h,next.entry)>90+1e-9)sharp++
        if(length>1e-9)rides.push({length,chord:Math.hypot(b.x-a.x,b.y-a.y),at:[a.x,a.y,a.z],sharp,internal})
      }
    }
    start=-1
  }
  return rides
}
function lowReturnMetrics(moves: ToolpathMove[],hop:number) {
  const rides=lowReturns(moves,hop),spikes=rides.filter(r=>r.sharp>0)
  return {linkSharpTurns:rides.reduce((sum,r)=>sum+r.sharp,0),linkSpikeRides:spikes.length,
    linkSpikeExtraMm:spikes.reduce((sum,r)=>sum+r.length-r.chord,0)}
}

describe('WO-3037 keep-down link switch', () => {
  it('ships OFF', async () => {
    const real = await vi.importActual<PolicyModule>('../../kernel/ops/adaptive/policy')
    expect(real.ADAPTIVE_MOTION_SWITCHES.keepDownLinksSmooth).toBe(false)
    expect(Object.isFrozen(real.ADAPTIVE_MOTION_SWITCHES)).toBe(true)
  })
})

describe('WO-3037 form torus: keep-down links are smooth (production route, OFF vs ON)', () => {
  it('ON: no V apex in any link ride, no more sharp corners or lifts, M-SAFE-2 / M-PART-4 PASS', async () => {
    const chain = firstStep('form-torus-default')
    const off = await run(chain, false)
    const on = await run(chain, true)
    const linksOff = lowReturnMetrics(off.moves,off.hop), linksOn = lowReturnMetrics(on.moves,on.hop)
    const report = JSON.stringify({ off: linksOff, on: linksOn })

    // Owner 2026-11-07: \"OFF itself improved (42.68 mm) from the shared link work; the premise is stale.\"
    // Owner 11-04 / 11-07 / C10a 11-08: the shared final proof also
    // repairs OFF. It need not retain spikes or different motion as a control.

    // ON: no ride turns back on itself in mid-air.
    expect(reportMovedRedHold('torus-internal-turns', lowReturns(on.moves,on.hop)
      .flatMap(r=>r.internal).map(turn=>[...turn.at,turn.deg])), report).toEqual([])
    // L7 / A2: OFF uses the same final linker. Requiring half its excess
    // would require deliberately retaining poor OFF links as a control.
    expect(linksOn.linkSharpTurns, report).toBeLessThanOrEqual(linksOff.linkSharpTurns)
    expect(linksOn.linkSpikeRides, report).toBeLessThanOrEqual(linksOff.linkSpikeRides)
    // Smooth links keep the tool down more, never less. L1's complete-return
    // timing oracle below replaces whole-program ON <= OFF: the legacy
    // switches also produce different cuts (13,977 vs 13,986 in this fixture),
    // so a 24.793 ms total-cycle difference is not a link-only comparison.
    expect(metric(on.row, 'liftedLinks')).toBeLessThanOrEqual(metric(off.row, 'liftedLinks'))
    // Safety and the part: unchanged verdicts.
    const verdictOn = alpha3HardVerdicts(on.row.metrics as Parameters<typeof alpha3HardVerdicts>[0])
    expect(verdictOn['M-SAFE-2']).toBe('PASS')
    expect(verdictOn['M-PART-4']).toBe('PASS')
    expect(metric(on.row, 'M-SAFE-2')).toBeLessThanOrEqual(metric(off.row, 'M-SAFE-2'))
  }, 900_000)
})

interface StockHit { index: number; role: string; type: string; from: number[]; to: number[]; materialTopZ: number; levelAboveZ: number }

/** Replay a step's moves into a 0.1 mm stock field (the stick's own field, sweep and intrusion
 *  functions, a finer cell). Returns every LINK move (non-cutting, at depth) that meets a column
 *  standing taller than the level above the one it travels on -- stock no pass has cut down to
 *  that level yet -- and every RAPID that meets stock at all. */
async function standingStockHits(chain: BenchmarkChain, moves: ToolpathMove[]): Promise<{ links: StockHit[]; rapids: StockHit[] }> {
  const { box } = await chainScene(chain)
  const cutter = toolToCutterSpec(inventoryTools([toolById(chain.steps[0].toolId).libraryTool!])[0])
  const field = ZDexelField.fromBox(box, 0.1)
  const levels = [...new Set(moves.filter(m => effectiveMoveRole(m) === 'cut').map(m => m.z))].sort((a, b) => b - a)
  const stockTop = box.maxZ
  const levelAbove = (z: number): number => {
    const above = levels.filter(l => l > z + 1e-6)
    return above.length > 0 ? above[above.length - 1] : stockTop
  }
  const ir = toIrMoves(moves)
  const links: StockHit[] = [], rapids: StockHit[] = []
  for (let i = 1; i < moves.length; i++) {
    const m = moves[i], from = moves[i - 1]
    const role = effectiveMoveRole(m)
    const cuts = isStockCuttingRole(role)
    let worst = { intrusionMm: -Infinity, materialTopZ: NaN }
    forEachLinearSweep(from, ir[i], replaySagittaFor(field), sweep => {
      const hit = maxTraverseIntrusion(field, sweep, cutter)
      if (hit.intrusionMm > worst.intrusionMm) worst = hit
      if (cuts) removeSweep(field, sweep, cutter)
    })
    if (cuts || !(worst.intrusionMm > 1e-3)) continue
    const hit = { index: i, role, type: m.type, from: [from.x, from.y, from.z], to: [m.x, m.y, m.z], materialTopZ: worst.materialTopZ, levelAboveZ: levelAbove(Math.min(from.z, m.z)) }
    if (m.type === 'rapid') rapids.push(hit)
    else if (worst.materialTopZ > hit.levelAboveZ + 1e-3) links.push(hit)
  }
  return { links, rapids }
}

/** Feed length of one move: an arc's own sweep, a line's chord. */
function moveLength(from: ToolpathMove, m: ToolpathMove): number {
  if ((m.type === 'arc_cw' || m.type === 'arc_ccw') && typeof m.cx === 'number' && typeof m.cy === 'number') {
    const r = Math.hypot(from.x - m.cx, from.y - m.cy)
    const t0 = Math.atan2(from.y - m.cy, from.x - m.cx), t1 = Math.atan2(m.y - m.cy, m.x - m.cx)
    const sweep = m.type === 'arc_ccw' ? t1 - t0 : t0 - t1
    return r * (((sweep % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI))
  }
  return Math.hypot(m.x - from.x, m.y - from.y)
}

/** Every kept-down link ride (the run of moves between two passes that is neither pass nor air):
 *  its feed length and the straight distance between its ends, for rides on one level. */

describe('WO-3068 form torus: smooth keep-down links take the shortest proven arc (production route, ON)', () => {
  it('ON: no avoidable lift, no unsafe link and no flight over 3 mm bows past 1.33x a proved shorter chord', async () => {
    const on = await run(firstStep('form-torus-default'), true)
    const links = lowReturnMetrics(on.moves,on.hop)
    const rides = lowReturns(on.moves,on.hop)
    const loops = rides.filter(r => r.chord > 3 && r.length > 1.33 * r.chord)
    const total = rides.reduce((sum, r) => sum + r.length, 0)
    const report = JSON.stringify({ links, total, loops })
    // WO-3037 ON took the 40% bow (1.38x its chord) on ten 11-15 mm hops; the flattest proven arc
    // is 1.27x or less on every one (measured 2026-10-22, linux-x64). The bounds sit midway between
    // the two sides' numbers so another host's float noise does not decide them.
    // Owner 2026-11-07: "stay down if faster or similar (within 10%),
    // links rapid raised off the floor"; "a link never cuts stock".
    // This outcome replaces the old >50 mechanism count, not the geometry caps.
    expect(on.outcomes).toBeDefined()
    console.info('Torus ON connection outcomes', on.outcomes!.counts)
    expect(on.outcomes!.rows.length).toBeGreaterThan(0)
    expect(on.outcomes!.counts['avoidable-lift'], JSON.stringify(on.outcomes)).toBe(0)
    for(const outcome of on.outcomes!.rows) {
      if(outcome.kind==='stock-or-gap') expect(outcome.alternatives!.every(a=>!a.proof.legal)).toBe(true)
      if(outcome.kind==='slower') expect(outcome.alternatives!.filter(a=>a.proof.legal).every(a=>a.ms>1.1*outcome.raisedMs)).toBe(true)
    }
    expect(on.outcomes!.rows.filter(r=>!r.actualProof.legal), 'every actual link is stock-clear with the rapid side gap').toEqual([])
    // STALE under L1/L2/L7: WO-2/#864 restored low returns that the old
    // 60 mm excess / 540 mm total / 46 turns census excluded as raised air.
    // Current full-gap flight chords alone exceed 800 mm. Capping their sum
    // at 540 would force gratuitous lifts. Keep the original 3 mm / 1.33x
    // geometric bound, applied to the same flight's proved chord, not a
    // historical population. Every actual connection still passes stock proof.
    expect(reportMovedRedHold('torus-detours', on.outcomes!.rows.filter(r=>r.avoidableDetour).map(row=>{
      const end=row.moves.at(-1)!
      const length=row.moves.reduce((sum,move,k)=>sum+transitionLength(row.moves[k-1]??row.from,move),0)
      return [row.from.x,row.from.y,row.from.z,end.x,end.y,end.z,length,row.raisedMs]
    })),report).toEqual([])
    expect(reportMovedRedHold('torus-internal-turns', rides.flatMap(r=>r.internal)
      .map(turn=>[...turn.at,turn.deg])),report).toEqual([])
    const verdict = alpha3HardVerdicts(on.row.metrics as Parameters<typeof alpha3HardVerdicts>[0])
    expect(verdict['M-SAFE-2']).toBe('PASS')
    expect(verdict['M-PART-4']).toBe('PASS')
  }, 900_000)
})

describe('WO-3037 2D H-pocket: no keep-down link rides through standing stock (production route)', () => {
  const chain = firstStep('engagement-pocket-adaptive_clearing_2d-default')
  it('detects unsafe links and rapids in a labelled replay control, and clears the same swept corridor', async () => {
    // Synthetic detector sensitivity only; application truth is the real runs
    // below. Production OFF must not remain unsafe to serve as this control.
    const { box } = await chainScene(chain)
    const radius = toolById(chain.steps[0].toolId).libraryTool!.diameter / 2
    expect(box.maxX - box.minX).toBeGreaterThan(4 * radius + 4)
    expect(box.maxY - box.minY).toBeGreaterThan(4 * radius + 4)
    expect(box.maxZ - box.minZ).toBeGreaterThan(3)
    const left = box.minX + radius + 1, right = box.maxX - radius - 1
    const near = box.minY + radius + 1, far = box.maxY - radius - 1
    const upper = box.maxZ - 1, lower = box.maxZ - 2
    const prefix: ToolpathMove[] = [
      { type: 'feed', x: left, y: near, z: upper, role: 'cut' },
      { type: 'feed', x: right, y: near, z: upper, role: 'cut' },
      { type: 'feed', x: left, y: far, z: lower, role: 'cut' },
    ]
    const unsafeLink = await standingStockHits(chain, [...prefix,
      { type: 'feed', x: right, y: far, z: lower, role: 'loop_back' }])
    const unsafeRapid = await standingStockHits(chain, [...prefix,
      { type: 'rapid', x: right, y: far, z: lower, role: 'rapid' }])
    expect(unsafeLink.links.length).toBeGreaterThan(0)
    expect(unsafeRapid.rapids.length).toBeGreaterThan(0)
    const cleared: ToolpathMove[] = [...prefix, { type: 'feed', x: right, y: far, z: lower, role: 'cut' }]
    const safeLink = await standingStockHits(chain, [...cleared,
      { type: 'feed', x: left, y: far, z: lower, role: 'loop_back' }])
    const safeRapid = await standingStockHits(chain, [...cleared,
      { type: 'rapid', x: left, y: far, z: lower, role: 'rapid' }])
    expect(safeLink.links).toEqual([])
    expect(safeRapid.rapids).toEqual([])
  })
  for (const steering of [false, true]) {
    it(`ON, WO-3042 steering ${steering ? 'ON' : 'OFF'}: no link meets a column taller than the level above, no rapid meets stock, M-SAFE-2 no worse`, async () => {
      const off = await run(chain, false, steering)
      const on = await run(chain, true, steering)
      console.info('WO-3037 H-pocket published link roles', { steering,
        stepovers: on.moves.filter(m => effectiveMoveRole(m) === 'stepover').length })
      const hitsOn = await standingStockHits(chain, on.moves)
      expect(on.moves.length).toBeGreaterThan(1000)
      // WO-3471 ruling: "loopback and reposition moves can be rapid".
      // With the legacy stock guard deliberately lied to, the OFF control's
      // contacts now appear as G0 rather than fed links. Count BOTH classes;
      // this mutant is a detector control, never application truth.
      const hitsOffBare = await standingStockHits(chain, (await run(chain, false, steering, true)).moves)
      // The shared final proof remains active when this legacy seam is
      // suppressed. The labelled synthetic test above owns detector sensitivity.
      expect(hitsOffBare.links, 'shared final proof protects legacy guard OFF').toEqual([])
      expect(hitsOffBare.rapids, 'shared final proof protects legacy guard OFF').toEqual([])
      // ON also keeps its links out of stock before the lifter can intervene.
      const hitsOnBare = await standingStockHits(chain, (await run(chain, true, steering, true)).moves)
      expect(hitsOnBare.links, JSON.stringify(hitsOnBare.links.slice(0, 5))).toEqual([])
      expect(hitsOnBare.rapids, JSON.stringify(hitsOnBare.rapids.slice(0, 5))).toEqual([])
      // The production program (lifter in place) holds the same.
      expect(hitsOn.links, JSON.stringify(hitsOn.links.slice(0, 5))).toEqual([])
      expect(hitsOn.rapids, JSON.stringify(hitsOn.rapids.slice(0, 5))).toEqual([])
      const hitsOff = await standingStockHits(chain, off.moves)
      expect(hitsOff.links, JSON.stringify(hitsOff.links.slice(0, 5))).toEqual([])
      expect(hitsOff.rapids, JSON.stringify(hitsOff.rapids.slice(0, 5))).toEqual([])
      expect(metric(on.row, 'M-SAFE-2')).toBeLessThanOrEqual(metric(off.row, 'M-SAFE-2'))
    }, 900_000)
  }
})
