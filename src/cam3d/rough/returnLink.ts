// Adaptive frontier endpoints can touch the stock. Feed only through already
// cleared air to a full-gap portal; the shared contract owns the raised rapid
// between portals. No endpoint or destination cut grants removal credit.
import { emittedLinkTimeMs, planNonCuttingLink, smoothReturnPath, type LinkMotionFacts } from '../../lib/cam/operationManifest'
import { splitReturnGap } from '../../lib/cam/adaptiveClearing2d/engine/boundaryReturn'
import { maxTraverseIntrusion, type ZDexelField } from '../stock'
import type { CutterSpec } from '../kernel/types'
import type { IrMove } from '../ir/types'
import { LOW_TRAVEL_HEADROOM_MM, TRAVERSE_INTRUSION_TOLERANCE_MM } from './traverseSafety'

type Point = { x: number; y: number; z: number }
export type ReturnProofBounds = { minX: number; minY: number; maxX: number; maxY: number; materialTopZ: number }
export function returnEdgeIsCovered(a: Point,b: Point,radius: number,bounds?: ReturnProofBounds): boolean {
  if(!bounds||Math.min(a.z,b.z)>=bounds.materialTopZ+LOW_TRAVEL_HEADROOM_MM)return true
  return [a,b].every(p=>p.x-radius>=bounds.minX&&p.x+radius<=bounds.maxX
    &&p.y-radius>=bounds.minY&&p.y+radius<=bounds.maxY)
}
const rapid = (p: Point): IrMove => ({ ...p, t: 'rapid', role: 'rapid' })

export function planFrontierReturn(input: {
  from: Point; to: Point; stock: ZDexelField; cutter: CutterSpec;
  coverage?: ReturnProofBounds;
  optimizeTime?: boolean;
  hop: number; gap: number; clearanceZ: number; retractZ: number; machine: LinkMotionFacts; smooth: boolean;
}): IrMove[] | undefined {
  const { from, to, stock, cutter, hop, gap, clearanceZ, machine } = input
  // These spokes remove no stock. Use the operation's existing clear-travel
  // feed, not its cutting feed; only the full-gap, raised interior is G0.
  const feed = (p: Point): IrMove => ({ ...p, t:'feed', role:'link', f:machine.feeds?.fastTraverseRate??machine.rapidRate })
  const actual={...cutter,diameter:cutter.diameter+2*stock.cell*Math.SQRT1_2}
  const clear = (a: Point, b: Point, envelope = cutter): boolean => {
    // An upward shaft is a subset of the already occupied departure pose.
    // Every rapid landing uses the contract cell margin; fed frontier spokes
    // retain their independently proved full-tool sweep.
    if(a.x===b.x&&a.y===b.y&&b.z>a.z)return true
    return returnEdgeIsCovered(a,b,envelope.diameter/2,input.coverage) && maxTraverseIntrusion(stock,
      { x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z }, envelope).intrusionMm <= TRAVERSE_INTRUSION_TOLERANCE_MM
  }
  const lateral: CutterSpec = { kind:'flat', diameter:cutter.diameter+2*(gap+stock.cell*Math.SQRT1_2) }
  const lowZ = Math.max(from.z,to.z)+hop
  if (lowZ >= clearanceZ) return undefined
  // The landing shaft is already clear: price the fastest legal flight with
  // a rapid descent, rather than granting a low route a fictitious slow plunge.
  const fallback = [rapid({...from,z:input.retractZ}),rapid({...to,z:input.retractZ}),rapid(to)]
  const limit = emittedLinkTimeMs(from,fallback,machine)*1.1
  const portals = (point: Point): Point[] => {
    const candidates = [point]
    for (const radius of [gap, gap*2, cutter.diameter/2, cutter.diameter]) {
      // Refine opportunity only; every admitted edge keeps the same proof.
      for (let k=0;k<(input.optimizeTime?32:16);k++) {
        const angle=input.optimizeTime?k*Math.PI/16:k*Math.PI/8
        candidates.push({x:point.x+radius*Math.cos(angle),y:point.y+radius*Math.sin(angle),z:point.z})
      }
    }
    candidates.sort((a,b)=>Math.hypot(a.x-point.x,a.y-point.y)-Math.hypot(b.x-point.x,b.y-point.y))
    const accepted: Point[]=[]
    for(const p of candidates) {
      if(clear({...point,z:lowZ},{...p,z:lowZ}) && clear({...p,z:lowZ},{...p,z:lowZ},lateral)) {
        let portal=p
        if(input.smooth && p!==point) {
          let lo=0,hi=1
          for(let n=0;n<12;n++) {
            const t=(lo+hi)/2,q={x:point.x+(p.x-point.x)*t,y:point.y+(p.y-point.y)*t,z:point.z}
            if(clear({...q,z:lowZ},{...q,z:lowZ},lateral)){hi=t;portal=q}else lo=t
          }
        }
        if(!accepted.some(a=>Math.hypot(a.x-portal.x,a.y-portal.y)<stock.cell*0.02))accepted.push(portal)
      }
      if(accepted.length===(input.optimizeTime?8:4))break
    }
    return accepted
  }
  const departures=portals(from),arrivals=portals(to)
  const pairs = departures.flatMap(a=>arrivals.map(b=>({a,b,
    length:Math.hypot(a.x-from.x,a.y-from.y)+Math.hypot(a.x-b.x,a.y-b.y)+Math.hypot(b.x-to.x,b.y-to.y),
  }))).sort((a,b)=>a.length-b.length)
  let best: { moves: IrMove[]; ms: number } | undefined
  for (const {a,b} of pairs.slice(0,input.optimizeTime?32:8)) {
    const first={...a,z:lowZ}, last={...b,z:lowZ}
    const hit=maxTraverseIntrusion(stock,{x0:a.x,y0:a.y,z0:lowZ,x1:b.x,y1:b.y,z1:lowZ},lateral)
    const roof=Math.min(clearanceZ,Math.max(lowZ,Number.isFinite(hit.contactTipZ)?hit.contactTipZ+hop:lowZ))
    const middle = planNonCuttingLink({
      from:first,to:last,cutter,stock,clearanceZ,machine:{...machine,floorHopMm:0},
      minimumTravelZ:lowZ,maximumTimeMs:limit,
      ...(input.smooth?{searchPitchMm:Math.max(stock.cell*2,Math.min(gap,cutter.diameter/2)),roundingToleranceMm:0.002}:{}),
      retract:[rapid({...first,z:roof}),rapid({...last,z:roof}),rapid(last)],retractTravelCount:3,
    })
    if (middle.moves.some(m=>m.z>lowZ+1e-9)) continue
    let across = [first,...middle.moves]
    if (input.smooth) {
      across = smoothReturnPath(across,0.002,route=>route.every((p,i)=>i===0 || clear(
        {...route[i-1],z:lowZ},{...p,z:lowZ},lateral))).map(p=>({...p,z:lowZ}))
    }
    if (!across.every((p,i)=>i===0 || clear(across[i-1],p,lateral))) continue
    let candidate = [rapid({...from,z:lowZ}),feed(first),...across.slice(1).map(rapid),feed({...to,z:lowZ}),rapid(to)]
      .filter((p,i,all)=>{const previous=i?all[i-1]:from;return Math.hypot(p.x-previous.x,p.y-previous.y,p.z-previous.z)>1e-9})
    if (input.smooth) {
      const xy=[from,a,...across.slice(1),b,to].filter((p,i,all)=>i===0||Math.hypot(p.x-all[i-1].x,p.y-all[i-1].y)>1e-8)
      const rounded=smoothReturnPath(xy,0.002,route=>route.every((p,i)=>i===0||clear(
        {...route[i-1],z:lowZ},{...p,z:lowZ})))
      const split=splitReturnGap(rounded,gap,route=>route.every((p,i)=>i===0||clear(
        {...route[i-1],z:lowZ},{...p,z:lowZ},lateral)))
      if(!split)continue
      candidate=[rapid({...from,z:lowZ}),...split.prefix.slice(1).map(p=>feed({...p,z:lowZ})),
        rapid({...split.rapid[0],z:lowZ}),...split.rapid.slice(1).map(p=>rapid({...p,z:lowZ})),
        ...split.suffix.slice(1).map(p=>feed({...p,z:lowZ})),rapid(to)]
    }
    candidate=candidate.filter((p,i,all)=>{const previous=i?all[i-1]:from;return Math.hypot(p.x-previous.x,p.y-previous.y,p.z-previous.z)>1e-9})
    // Frontier spokes share the raised plane. A floor-level shortcut can bow
    // into a curved retained surface even when its sampled endpoints are clear.
    // Check the complete emitted sequence, including both portal connectors and
    // every fillet chord, before pricing it. Returns never remove material.
    if (!candidate.every((p,i)=>{
      const a=i?candidate[i-1]:from
      return clear(a,p,a.x===p.x&&a.y===p.y&&p.z<a.z?actual:cutter)
    })) continue
    if (input.smooth) {
      // WO-3068's existing smooth-return bound applies to the whole return,
      // including the clear-air portal connectors, rather than just its bow.
      const chord=Math.hypot(to.x-from.x,to.y-from.y)
      const length=candidate.reduce((sum,p,i)=>{const a=i?candidate[i-1]:from;return sum+Math.hypot(p.x-a.x,p.y-a.y)},0)
      if(chord>3 && length>1.33*chord)continue
      const xy = [from,...candidate].filter((p,i,all)=>i===0||Math.hypot(p.x-all[i-1].x,p.y-all[i-1].y)>1e-8)
      if (xy.some((p,i)=>{
        if(!i||i===xy.length-1)return false
        const a=xy[i-1],b=xy[i+1],ux=p.x-a.x,uy=p.y-a.y,vx=b.x-p.x,vy=b.y-p.y
        return (ux*vx+uy*vy)/(Math.hypot(ux,uy)*Math.hypot(vx,vy)) < -1e-9
      })) continue
    }
    const ms=emittedLinkTimeMs(from,candidate,machine)
    if(ms<limit || (input.optimizeTime && ms===limit)) {
      if(!input.optimizeTime)return candidate
      if(!best || ms<best.ms)best={moves:candidate,ms}
    }
  }
  return best?.moves
}
