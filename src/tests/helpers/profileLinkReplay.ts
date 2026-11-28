import {createHash} from 'node:crypto'
import {expect} from 'vitest'
import {ZDexelField} from '../../cam3d/stock'
import {sampleArcMovesForLinearConsumers} from '../../lib/cam/toolpathArcSampling'
import {effectiveMoveRole,isStockCuttingRole,motionRoleClass} from '../../lib/heights/moveRoles'
import type {ToolpathMove} from '../../types'
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const canonical=(v:unknown):unknown=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>[k,canonical(v)])):v
export const isProfileTravel=isProfileTravelMove
export function profileCutRecords(moves:ToolpathMove[]) {
  return moves.slice(1).flatMap((move,i)=>isProfileTravel(move)?[]:[{from:{x:moves[i].x,y:moves[i].y,z:moves[i].z},move}])
}
/** P1-T2: profileCutDigest with load-feed splits folded and the feed left out (see feedBlindCuts). */
export function profileFeedBlindDigest(moves:ToolpathMove[]) {
  const blind=feedBlindCuts(profileCutRecords(moves))
  return {cuts:{cutSha256:digest(canonical(blind.records)),cutRecords:blind.records.length},feeds:blind.feeds}
}
export function profileCutDigest(moves:ToolpathMove[]) {
  const cuts=profileCutRecords(moves)
  return {cutSha256:digest(canonical(cuts)),cutRecords:cuts.length}
}
import {cutterForReplay, replayIntrusion, replayRemove, isProfileTravelMove} from '../../lib/analysis/toolpathReplay'
import type {CutterSpec} from '../../cam3d/kernel/types'
export function replayProfileTravel(moves:ToolpathMove[],bounds:import('../../kernel/linking/runtime').StockBox,tool:import('../../types').Tool,cell:number,initialField?:ZDexelField) {
  const field=initialField??ZDexelField.fromBox(bounds,cell,8_000_000)
  expect(field.cell).toBe(cell)
  const cutter=cutterForReplay(tool)
  const expanded=(r:number):CutterSpec=>cutter.kind==='vbit'?{...cutter,diameter:cutter.diameter+2*r,tipDiameter:Math.max(0,(cutter.tipDiameter??0)+2*r)}:{...cutter,diameter:cutter.diameter+2*r}
  const query=(s:import('../../cam3d/stock').LinearMove,c:CutterSpec)=>({intrusionMm:replayIntrusion(field,s,c)})
  const sampled=sampleArcMovesForLinearConsumers(moves,{maxChordMm:0.1,maxAngleDeg:1,maxSegmentsPerArc:65536})
  let lastLowTravel=0
  for(let i=1;i<sampled.length;i++) {
    const a=sampled[i-1],b=sampled[i]
    if(isProfileTravel(b)&&b.z<bounds.maxZ&&(a.x!==b.x||a.y!==b.y||b.z<a.z))lastLowTravel=i
  }
  let links=0,contacting=0,gapViolations=0,retracts=0
  const witnesses:unknown[]=[]
  for(let i=1;i<sampled.length;i++) {
    const a=sampled[i-1],b=sampled[i],seg={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
    const lateral=a.x!==b.x||a.y!==b.y,lift=!lateral&&b.z>=a.z
    if(isProfileTravel(b)) {
      links++
      if(!lift&&query(seg,expanded(-cell*Math.SQRT1_2)).intrusionMm>0.05){contacting++;if(witnesses.length<8)witnesses.push({kind:'contact',i,a,b})}
      if(lateral&&query(seg,expanded(1-cell*Math.SQRT1_2)).intrusionMm>0.05){gapViolations++;if(witnesses.length<8)witnesses.push({kind:'gap',i,a,b})}
    } else if(i<lastLowTravel&&isStockCuttingRole(motionRoleClass(effectiveMoveRole(b),b.motionRole))) {
      replayRemove(field,seg,cutter)
    }
    if(b.type==='rapid'&&!lateral&&b.z>a.z+0.5)retracts++
  }
  return {cell,links,contacting,gapViolations,retracts,...profileCutDigest(moves),witnesses}
}

type CutRecord={from:{x:number;y:number;z:number};move:ToolpathMove}
/** Architect 11-12 (P1-T2): cut records with the feed left out. Consecutive straight records that
 *  continue on one line, same direction, and differ in nothing but feed are one record again (a
 *  load-feed split). Both sides are folded the same way, whatever their feeds, so a split landing
 *  on an existing collinear vertex folds identically on main and on the branch. Every other field
 *  and every remaining XYZ hashes exactly. `feeds` keeps each record's posted feeds. */
export function feedBlindCuts(records:readonly CutRecord[]) {
  const out:{from:CutRecord['from'];move:Omit<ToolpathMove,'feed'>;feeds:(number|undefined)[]}[]=[]
  const same=(a:Omit<ToolpathMove,'feed'>,b:Omit<ToolpathMove,'feed'>)=>{
    const ka=Object.keys(a).filter(k=>!['x','y','z'].includes(k)).sort(),kb=Object.keys(b).filter(k=>!['x','y','z'].includes(k)).sort()
    return ka.length===kb.length&&ka.every((k,i)=>k===kb[i]&&JSON.stringify((a as Record<string,unknown>)[k])===JSON.stringify((b as Record<string,unknown>)[k]))
  }
  for(const record of records) {
    const {feed,...move}=record.move
    const prev=out.at(-1)
    const contiguous=prev&&same(prev.move,move)&&record.from.x===prev.move.x&&record.from.y===prev.move.y&&record.from.z===prev.move.z
    // F2-2D: the load-feed pass splits a fitted arc into arcs on the same centre; they fold like a split line.
    if(contiguous&&(move.type==='arc_cw'||move.type==='arc_ccw')){prev.move=move;prev.feeds.push(feed);continue}
    if(contiguous&&move.type==='feed'&&prev.move.type==='feed') {
      const u=[prev.move.x-prev.from.x,prev.move.y-prev.from.y,prev.move.z-prev.from.z],v=[move.x-record.from.x,move.y-record.from.y,move.z-record.from.z]
      const cross=Math.hypot(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0])
      if(cross<=1e-9*Math.max(1,Math.hypot(...u)*Math.hypot(...v))&&u[0]*v[0]+u[1]*v[1]+u[2]*v[2]>0) {
        prev.move=move;prev.feeds.push(feed);continue
      }
    }
    out.push({from:record.from,move,feeds:[feed]})
  }
  return {records:out.map(({from,move})=>({from,move})),feeds:out.map(r=>r.feeds)}
}

/** P1-T2: a whole program with load-feed splits folded (see feedBlindCuts) and the feed left
 *  out of every move, for "same toolpath" checks that predate the load-feed pass. */
export function feedBlindMoves(moves:readonly ToolpathMove[]) {
  if(!moves.length)return []
  const {feed:_feed,...first}=moves[0]
  const blind=feedBlindCuts(moves.slice(1).map((move,i)=>({from:{x:moves[i].x,y:moves[i].y,z:moves[i].z},move})))
  return [first as Omit<ToolpathMove,'feed'>,...blind.records.map(r=>r.move)]
}

/** P1-T2 replaces what the hash covered for feed: each record's feeds are at most what the
 *  reference posted there and at least the T2 floor (half the cutting feed) or the reference
 *  feed if that is already lower. Records must already match feed-blind. */
export function expectT2Feeds(after:(number|undefined)[][],reference:(number|undefined)[][],cuttingFeed:number) {
  expect(after.length).toBe(reference.length)
  for(let i=0;i<after.length;i++) {
    // A record that keeps the reference's moves one for one is judged move by move: a straight fitted
    // line can fold a full-feed move and a slowed one (load feed) into one record (F2-2D).
    const paired=after[i].length===reference[i].length
    for(const [j,f] of after[i].entries()) {
      const ref=paired?reference[i][j]??Infinity:Math.max(...reference[i].map(f=>f??Infinity))
      if(f===undefined||!Number.isFinite(ref)){expect(f,`record ${i}`).toBe(reference[i][paired?j:0]);continue}
      expect(f,`record ${i} feed`).toBeLessThanOrEqual(ref+1e-9)
      expect(f,`record ${i} feed`).toBeGreaterThanOrEqual(Math.min(ref,0.5*cuttingFeed)-1e-9)
    }
  }
}

/** G22 (P4-3, LK9): a Pocket ring step that bites only near its ends flies its proved open-air
 *  middle as fast_traverse between its stepover pieces. That middle is part of the step, not of a
 *  ring, so a ring pin leaves it out with the stepover pieces. With Minimize Z travel off the fixed
 *  heights lift that middle like any link: a rapid up at the piece's end, the fast_traverse middle at
 *  the retract height, a rapid back down where the next piece starts. The rapids are travel already;
 *  the middle between them is still the step's. Returns those middle moves. */
export function ringStepAirMoves(program:readonly ToolpathMove[]) {
  const air=new Set<ToolpathMove>()
  const vertical=(a:ToolpathMove|undefined,b:ToolpathMove|undefined)=>!!a&&!!b&&b.type==='rapid'&&a.x===b.x&&a.y===b.y
  for(let i=0;i<program.length;i++){
    if(program[i].role!=='fast_traverse')continue
    let a=i,b=i
    while(a>0&&program[a-1].role==='fast_traverse')a--
    while(b+1<program.length&&program[b+1].role==='fast_traverse')b++
    let before=a-1,after=b+1
    // The lifted form: one rapid straight up before the middle, one straight down after it.
    if(vertical(program[before-1],program[before])&&vertical(program[b],program[after])){before--;after++}
    if(program[before]?.role==='stepover'&&program[after]?.role==='stepover')for(let k=a;k<=b;k++)air.add(program[k])
    i=b
  }
  return air
}
