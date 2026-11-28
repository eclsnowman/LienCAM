import { linkPocketMoves, type RasterLinkContext } from './operationManifest'
import type { PocketWorkerPayload, ToolpathMove } from './types'
import { resolveFeedrates } from './feedrates'
import { minimumTravelZInFrame } from './minimumTravelZ'
import { sampleArcMovesForLinearConsumers } from './toolpathArcSampling'
import { effectiveMoveRole, isStockCuttingRole, motionRoleClass } from '../heights/moveRoles'
import { helixDescent } from './moves'
import { linkWorkholdingProof, type ToolReachInputs } from './holderClearanceGate'
import { pointInPolygon, polyBBox } from './geometry'
import { CORNER_FIDELITY_MM } from './face2d/clipperOffset'

type XY = { x: number; y: number }
type Arc = { cx: number; cy: number; cw: boolean }

function pointSegmentDistanceSq(p: XY, a: XY, b: XY): number {
  const dx = b.x - a.x, dy = b.y - a.y
  const lengthSq = dx * dx + dy * dy
  const t = lengthSq ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq)) : 0
  return (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2
}

function segmentDistanceSq(a: XY, b: XY, c: XY, d: XY): number {
  const ux = b.x - a.x, uy = b.y - a.y, vx = d.x - c.x, vy = d.y - c.y
  const cross = ux * vy - uy * vx
  if (cross !== 0) {
    const wx = c.x - a.x, wy = c.y - a.y
    const t = (wx * vy - wy * vx) / cross, s = (wx * uy - wy * ux) / cross
    if (t >= 0 && t <= 1 && s >= 0 && s <= 1) return 0
  }
  return Math.min(pointSegmentDistanceSq(a, c, d), pointSegmentDistanceSq(b, c, d),
    pointSegmentDistanceSq(c, a, b), pointSegmentDistanceSq(d, a, b))
}

/** Exact finite line/XY-arc distance to each polygon edge; no sampling cutoff. */
export function protectIslandAllowance(islands: XY[][], radiusWithAllowance: number) {
  if (!islands.length) return undefined
  const minimum = radiusWithAllowance - CORNER_FIDELITY_MM
  // Roundoff only (mm), far below the offset fidelity budget.
  const limitSq = Math.max(0, minimum - 1e-10) ** 2
  const polygons = islands.map(points => ({ points, box: polyBBox(points), edges: points.map((a, i) => {
    const b = points[(i + 1) % points.length]
    return { a, b, box: polyBBox([a, b]) }
  }) }))
  return (a: XY, b: XY, arc?: Arc): boolean => {
    if (![a.x, a.y, b.x, b.y, ...(arc ? [arc.cx, arc.cy] : [])].every(Number.isFinite)) return false
    let arcEdgeDistanceSq: ((c: XY, d: XY) => number) | undefined
    const bounds = [a, b]
    if (arc) {
      const { cx, cy, cw } = arc
      const radius = Math.hypot(a.x - cx, a.y - cy)
      if (!(radius > 0)) return false
      const start = Math.atan2(a.y - cy, a.x - cx)
      const tau = 2 * Math.PI
      const turn = (angle: number) => ((cw ? start - angle : angle - start) % tau + tau) % tau
      const sweep = turn(Math.atan2(b.y - cy, b.x - cx)) || tau
      const onArc = (x: number, y: number) => turn(Math.atan2(y - cy, x - cx)) <= sweep + 1e-12
      for (const angle of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
        const p = { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) }
        if (onArc(p.x, p.y)) bounds.push(p)
      }
      arcEdgeDistanceSq = (c, d) => {
        let best = Math.min(pointSegmentDistanceSq(a, c, d), pointSegmentDistanceSq(b, c, d))
        // Edge endpoints: their radial projection is the closest circle point.
        for (const p of [c, d]) {
          const r = Math.hypot(p.x - cx, p.y - cy)
          if (r === 0 || onArc(p.x, p.y)) best = Math.min(best, (r - radius) ** 2)
        }
        const dx = d.x - c.x, dy = d.y - c.y, lengthSq = dx * dx + dy * dy
        if (!lengthSq) return best
        const projection = ((cx - c.x) * dx + (cy - c.y) * dy) / lengthSq
        const qx = c.x + projection * dx, qy = c.y + projection * dy
        // Intersections with the supporting circle, restricted to both finite domains.
        const deltaSq = radius * radius - (qx - cx) ** 2 - (qy - cy) ** 2
        if (deltaSq >= 0) {
          const dt = Math.sqrt(deltaSq / lengthSq)
          for (const t of [projection - dt, projection + dt]) {
            if (t >= 0 && t <= 1 && onArc(c.x + t * dx, c.y + t * dy)) return 0
          }
        }
        // Interior stationary pairs have the circle radius normal to the edge.
        if (projection >= 0 && projection <= 1) {
          const scale = radius / Math.sqrt(lengthSq)
          for (const sign of [-1, 1]) {
            const x = cx - sign * dy * scale, y = cy + sign * dx * scale
            if (onArc(x, y)) best = Math.min(best, (x - qx) ** 2 + (y - qy) ** 2)
          }
        }
        return best
      }
    }
    const box = polyBBox(bounds)
    const nearby = (other: ReturnType<typeof polyBBox>) =>
      Math.max(0, other.minX - box.maxX, box.minX - other.maxX) ** 2 +
      Math.max(0, other.minY - box.maxY, box.minY - other.maxY) ** 2 < limitSq
    for (const island of polygons) {
      if (!nearby(island.box)) continue
      // Boundary distance alone cannot reject a path wholly inside an island.
      if (pointInPolygon(a, island.points) || pointInPolygon(b, island.points)) return false
      for (const edge of island.edges) {
        if (!nearby(edge.box)) continue
        const distanceSq = arcEdgeDistanceSq ? arcEdgeDistanceSq(edge.a, edge.b) : segmentDistanceSq(a, b, edge.a, edge.b)
        if (!(distanceSq >= limitSq)) return false
      }
    }
    return true
  }
}

export interface PocketHelixEntry {
  centre:{x:number;y:number}
  radius:number
  tanAngle:number
  feed:number
}

/** Production entry to the registry-owned link contract (WO-2904). */
export function provePocketLinks(moves: ToolpathMove[], payload: PocketWorkerPayload,
  heights: {clearanceZ:number;retractZ:number;topZ:number},entries?:WeakMap<ToolpathMove,PocketHelixEntry>,linkEntries?:WeakMap<ToolpathMove,number>,cuttingAdvances?:WeakSet<ToolpathMove>,onEntryNotice?:(message:string)=>void, islands: XY[][] = []): ToolpathMove[] {
  const block=payload.stockBlock, remaining=(payload as ToolReachInputs).remainingStock
  const feeds=resolveFeedrates(payload.tool,payload.feedrateOverride,payload.machineRapidRate)
  const selected=payload.params.loopIds.length?payload.loops.filter(l=>payload.params.loopIds.includes(l.id)):payload.loops
  const authoredBox=selected.flatMap(l=>l.points).reduce((b,p)=>({
    minX:Math.min(b.minX,p.x),minY:Math.min(b.minY,p.y),maxX:Math.max(b.maxX,p.x),maxY:Math.max(b.maxY,p.y),
  }),{minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity})
  const bounds=block ? {minX:block.min.x,minY:block.min.y,minZ:block.min.z,maxX:block.max.x,maxY:block.max.y,maxZ:block.max.z} : {
    // Historical direct-engine callers author Top as their material ceiling.
    // Replay only certifies vertical returns into this operation's own cuts;
    // without a physical stock record all XY travel stays above authored Top.
    minX:authoredBox.minX-payload.tool.diameter*2,
    minY:authoredBox.minY-payload.tool.diameter*2,
    maxX:authoredBox.maxX+payload.tool.diameter*2,
    maxY:authoredBox.maxY+payload.tool.diameter*2,
    minZ:moves.reduce((z,m)=>Math.min(z,m.z),Infinity)-1,maxZ:heights.topZ,
  }
  // Retain the final full turn of a helix for conservative replay. Older turns
  // are optional removal evidence, never permission for a later link; omitting
  // them avoids replaying hundreds of overlapping air/upper-turn sweeps.
  const poseOnly=new Set<number>()
  for(let start=1;start<moves.length;start++){
    if(moves[start].role!=='helix')continue
    let end=start
    while(end+1<moves.length&&moves[end+1].role==='helix')end++
    const entry=entries?.get(moves[start-1])
    if(entry){
      let length=0,first=end
      while(first>start&&length<2*Math.PI*entry.radius){
        length+=Math.hypot(moves[first].x-moves[first-1].x,moves[first].y-moves[first-1].y);first--
      }
      for(let i=start;i<first;i++)poseOnly.add(i)
    }
    start=end
  }
  const cutSweeps = (index:number) => {
    const from=moves[index-1],move=moves[index]
    if(move.role!=='cut'&&move.role!=='stepover'&&move.role!=='helix'&&
      !isStockCuttingRole(motionRoleClass(effectiveMoveRole(move),move.motionRole)))return []
    if(move.type!=='arc_cw'&&move.type!=='arc_ccw')return [{x0:from.x,y0:from.y,z0:from.z,x1:move.x,y1:move.y,z1:move.z,proofOnly:poseOnly.has(index)}]
    const points=sampleArcMovesForLinearConsumers([from,move],{maxChordMm:0.1,maxAngleDeg:1,maxSegmentsPerArc:65536})
    return points.slice(1).map((b,i)=>{const a=points[i];return {x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}})
  }
  // Spec S1: the setup's modelled workholding joins every link proof (the whole-assembly
  // check the profile links use).
  const reach=payload as PocketWorkerPayload & ToolReachInputs
  const workholding=linkWorkholdingProof({...reach,operation:'Pocket link',moves,plungeRate:feeds.plungeRate})
  const preservesAllowance = protectIslandAllowance(islands, payload.tool.diameter / 2 + Math.max(0, payload.passes.stockToLeave ?? 0))
  const plan=(context:RasterLinkContext)=>linkPocketMoves(moves,{...heights,materialTopZ:Math.max(bounds.maxZ,remaining?.bounds.maxZ??-Infinity),
    // A flat envelope contains the whole bull nose. Its inscribed ball credits
    // less removal than the real tool, matching the production stock convention.
    cutter:{kind:payload.tool.type==='ball_end_mill'?'ball':'flat',diameter:payload.tool.diameter},
    removalCutter:['flat_end_mill','face_mill'].includes(payload.tool.type)?{kind:'flat',diameter:payload.tool.diameter}
      : ['ball_end_mill','bull_nose'].includes(payload.tool.type)?{kind:'ball',diameter:payload.tool.diameter}:null,
    ringStepPreservesAllowance: preservesAllowance && ((from, pieces) => pieces.every((piece, index) => {
      const start = pieces[index - 1] ?? from
      const arc = piece.t === 'arc'
        ? { cx: start.x + piece.i!, cy: start.y + piece.j!, cw: !!piece.cw }
        : undefined
      return preservesAllowance(start, piece, arc)
    })),
    workholding,cutSweeps,context,ringStepLeads:(payload.params.stepoverLeadIn??'none')!=='none',entryRampTan:Math.tan(Math.max(.5,Math.min(payload.linking.rampAngle??3,30))*Math.PI/180),onEntryNotice,
    isCuttingAdvance:move=>cuttingAdvances?.has(move)??false,entryContinuation:(arrival,safeZ)=>{
      const entry=entries?.get(arrival)
      if(!entry){
        const feed=linkEntries?.get(arrival)
        return feed===undefined?undefined:[{type:'feed',role:'plunge',x:arrival.x,y:arrival.y,z:arrival.z,feed}]
      }
      const drop=safeZ-arrival.z
      if(!(drop>0))return undefined
      const turns=Math.max(1,Math.ceil(drop/(2*Math.PI*entry.radius*entry.tanAngle)))
      const continuation:ToolpathMove[]=[]
      helixDescent(continuation,{...entry,fromZ:safeZ,toZ:arrival.z,
        tanAngle:drop/(turns*2*Math.PI*entry.radius)})
      // Finish at the exact original start, preserving every original entry/cut.
      const last=continuation[continuation.length-1]
      continuation[continuation.length-1]={...last,x:arrival.x,y:arrival.y,z:arrival.z}
      return continuation
    }})
  const context:RasterLinkContext={remaining,stockBounds:bounds,operatorPlunge:payload.linking.entryType==='plunge',
      minimumTravelZ:!block&&!remaining ? Math.max(heights.retractZ,heights.topZ+1) : minimumTravelZInFrame(payload.heights,payload.wcsOrigin.z,0,heights.retractZ),
      motion:{rapidRate:payload.machineRapidRate??feeds.fastTraverseRate,feedRate:feeds.feedRate,plungeRate:feeds.plungeRate,
        feeds,motion:payload.machineMotion,maxVelocityMmMin:payload.machineMaxVelocityMmMin,floorHopMm:payload.linking.floorHopMm}}
  return plan(context)
}
