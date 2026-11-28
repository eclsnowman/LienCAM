// Authored chamfer intent, independent of emitted motion. Only the selected
// edge's material side and specified bevel are removed from the protected model.
import type { OperationHeightIntentV2 } from '../cam/smartHeights/types'
import type { Operation } from '../../types'
import type { Loop2D } from '../../types'
import type { ZDexelField } from '../../cam3d/stock'
import type { SecondSideTurn } from '../cam/flipSetup'
import { partWorldTransformAsSetupHoldsIt, type PartWorldTransform } from '../../store/partTransform'
import { rotationMatrixXYZ } from '../geometry/rotationMatrixXYZ'

/** Local viewport triangles placed through the same saved-pose resolver as CAM
 * and the viewport. Independent of which setup happens to be active on screen. */
export function setupQualityPart(positions: Float32Array, placement: PartWorldTransform, turn: SecondSideTurn | null): Float32Array {
  const pose = partWorldTransformAsSetupHoldsIt(placement, turn)
  const { col1:a, col2:b, col3:c } = rotationMatrixXYZ(pose.rotation)
  const result = new Float32Array(positions.length)
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2]
    result[i] = pose.position.x + a.x*x + b.x*y + c.x*z
    result[i + 1] = pose.position.y + a.y*x + b.y*y + c.y*z
    result[i + 2] = pose.position.z + a.z*x + b.z*y + c.z*z
  }
  return result
}
export function chamferQualityTarget(model: ZDexelField, loops: readonly Loop2D[],
  topZ: number, depthMm: number, angleFromAxisDeg: number, sides: Record<string,'inner'|'outer'>) {
  if(!loops.length||!Number.isFinite(topZ)||!(depthMm>0)||!(angleFromAxisDeg>0&&angleFromAxisDeg<90))throw new Error('Chamfer target requires selected edges, reference face and bevel dimensions')
  const target=model.clone(),tan=Math.tan(angleFromAxisDeg*Math.PI/180)
  // P1 D11 follow-up (Architect 11-12): a column whose centre lies just past the
  // selected edge, within half a cell diagonal, still holds that edge (a wall
  // on the edge fills the whole column). It takes the edge bevel height, so a
  // cutter flank exactly on the authored bevel is not read as part contact.
  const edgeReach=model.cell*Math.SQRT1_2
  for(let j=0;j<model.ny;j++)for(let i=0;i<model.nx;i++) {
    const c=j*model.nx+i
    if(model.top[c]<=model.bottom[c])continue
    const x=model.centerX(i),y=model.centerY(j)
    for(const loop of loops) {
      let inside=false,distance=Infinity
      for(let k=0,n=loop.points.length;k<n;k++) {
        const a=loop.points[k],b=loop.points[(k+1)%n]
        if((a.y>y)!==(b.y>y)&&x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x)inside=!inside
        const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy||1)))
        distance=Math.min(distance,Math.hypot(x-a.x-t*dx,y-a.y-t*dy))
      }
      const side=sides[loop.id]??(loop.type==='hole'?'inner':'outer')
      if((distance<1e-7||inside===(side==='outer'))&&distance<depthMm*tan)target.top[c]=Math.max(model.bottom[c],Math.min(target.top[c],topZ-depthMm+distance/tan))
      else if(distance<=edgeReach)target.top[c]=Math.max(model.bottom[c],Math.min(target.top[c],topZ-depthMm))
    }
  }
  return target
}

/** Authored V-carve intent (spec T1, T4): inside the selected outlines (even-odd, so
 * letter counters stay), the finished surface sits at the depth a V-bit centred at
 * distance r from the outline reaches, (r - allowance - tip radius) / tan(half angle),
 * capped at the carve's maximum depth. The mask owes removal everywhere inside unless
 * flat clearing is off, where only the V walls (r up to the flat radius) are owed. */
export function vcarveQualityTarget(model: ZDexelField, loops: readonly Loop2D[], topZ: number, maxDepthMm: number,
  tanHalf: number, tipRadiusMm: number, allowanceMm: number, clearsFlats: boolean) {
  if(!loops.length||!Number.isFinite(topZ)||!(maxDepthMm>0)||!(tanHalf>0))throw new Error('V-carve target requires selected outlines, a top and a V-bit angle')
  const target=model.clone(),mask=new Uint8Array(model.top.length)
  const flatRadius=tipRadiusMm+maxDepthMm*tanHalf
  for(let j=0;j<model.ny;j++)for(let i=0;i<model.nx;i++) {
    const c=j*model.nx+i
    if(model.top[c]<=model.bottom[c])continue
    const x=model.centerX(i),y=model.centerY(j)
    let inside=false
    for(const loop of loops)for(let k=0,n=loop.points.length;k<n;k++) {
      const a=loop.points[k],b=loop.points[(k+1)%n]
      if((a.y>y)!==(b.y>y)&&x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x)inside=!inside
    }
    if(!inside)continue
    const r=boundaryDistance(loops,x,y)-allowanceMm
    const depth=Math.max(0,Math.min(maxDepthMm,(r-tipRadiusMm)/tanHalf))
    target.top[c]=Math.max(model.bottom[c],Math.min(model.top[c],topZ-depth))
    mask[c]=Number(depth>0&&(clearsFlats||r<=flatRadius))
  }
  return {target,mask}
}

/** Internal thread intent: the selected hole owes material out to the authored
 * major diameter, from the top down to the thread's cutter end. The tooth's
 * groove past the drilled bore is the thread, not a gouge; anything past the
 * major diameter or below the end still is. Each hole's axis is its loop's
 * area centroid (a round hole), independent of the emitted helix. */
export function threadQualityTarget(model: ZDexelField, loops: readonly Loop2D[], majorRadiusMm: number, endZ: number) {
  if(!loops.length||!(majorRadiusMm>0)||!Number.isFinite(endZ))throw new Error('Thread target requires selected holes, a major diameter and a thread end')
  const target=model.clone()
  for(const loop of loops) {
    let area=0,cx=0,cy=0
    for(let k=0,n=loop.points.length;k<n;k++) {
      const a=loop.points[k],b=loop.points[(k+1)%n],w=a.x*b.y-b.x*a.y
      area+=w;cx+=(a.x+b.x)*w;cy+=(a.y+b.y)*w
    }
    if(!(Math.abs(area)>1e-12))throw new Error('Thread target hole has no area')
    cx/=3*area;cy/=3*area
    for(let j=0;j<model.ny;j++)for(let i=0;i<model.nx;i++) {
      const c=j*model.nx+i
      if(target.top[c]>target.bottom[c]&&Math.hypot(model.centerX(i)-cx,model.centerY(j)-cy)<=majorRadiusMm)
        target.top[c]=Math.max(target.bottom[c],Math.min(target.top[c],endZ))
    }
  }
  return target
}

/** Through-profile intent: the retained material is the union of the selected
 * outer islands, or the material outside the union of selected inner holes.
 * Only use for an independently authored through-depth end (stock bottom).
 * In particular an outer outline plus outer-selected holes does NOT authorize
 * cutting those holes' surrounding plate: the outside outline still retains it.
 */
export function throughContourQualityTarget(model: ZDexelField, loops: readonly Loop2D[], side:'inner'|'outer') {
  if(!loops.length||loops.some(l=>!l.closed))throw new Error('Through-contour target requires closed selected profiles')
  const target=model.clone()
  for(let j=0;j<model.ny;j++)for(let i=0;i<model.nx;i++) {
    const x=model.centerX(i),y=model.centerY(j),c=j*model.nx+i
    const within=loops.some(loop=>{
      let inside=false
      for(let k=0,n=loop.points.length;k<n;k++) {
        const a=loop.points[k],b=loop.points[(k+1)%n],dx=b.x-a.x,dy=b.y-a.y
        const cross=dx*(y-a.y)-dy*(x-a.x)
        if(Math.abs(cross)<1e-7&&x>=Math.min(a.x,b.x)-1e-7&&x<=Math.max(a.x,b.x)+1e-7&&y>=Math.min(a.y,b.y)-1e-7&&y<=Math.max(a.y,b.y)+1e-7)return true
        if((a.y>y)!==(b.y>y)&&x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x)inside=!inside
      }
      return inside
    })
    if(within!==(side==='outer'))target.top[c]=target.bottom[c]
  }
  return target
}

/** A partial-depth or allowance-bearing profile needs its own retained floor. */
export function isThroughContourQualityEnd(smartHeight: Operation['smartHeight']): boolean {
  const intent=(smartHeight?.kind==='smart_v2'?smartHeight.intent:undefined) as OperationHeightIntentV2 | undefined
  const end=intent?.machining?.end?.value
  return end?.kind==='stock_bottom'&&end.allowanceMm===0
}

/** Closed profile membership in the moves' world frame. Nested profiles use
 * parity for pocket islands; separate selected holes use union membership. */
export function qualityProfileContains(loop: Loop2D, x: number, y: number): boolean {
  let inside=false
  for(let k=0,n=loop.points.length;k<n;k++) {
    const a=loop.points[k],b=loop.points[(k+1)%n],dx=b.x-a.x,dy=b.y-a.y
    if(Math.abs(dx*(y-a.y)-dy*(x-a.x))<1e-7&&x>=Math.min(a.x,b.x)-1e-7&&x<=Math.max(a.x,b.x)+1e-7&&y>=Math.min(a.y,b.y)-1e-7&&y<=Math.max(a.y,b.y)+1e-7)return true
    if((a.y>y)!==(b.y>y)&&x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x)inside=!inside
  }
  return inside
}

/** Authored removal intent, never inferred from the generated moves. Outside
 * the selection stock is retained; a partial-depth operation retains its floor. */
export function profileQualityTarget(stock: ZDexelField, loops: readonly Loop2D[], floorMm: number,
  mode: 'pocket'|'inner'|'outer'='pocket', options: {radialLeaveMm?:number;bandWidthMm?:number;floorByLoop?:Record<string,number>;toolRadiusMm?:number;reachToleranceMm?:number}={}) {
  if(!loops.length||loops.some(l=>!l.closed)||!Number.isFinite(floorMm))throw new Error('Removal target requires closed selected profiles and a resolved floor')
  const target=stock.clone(),mask=new Uint8Array(stock.top.length)
  // Owner 11-15 / L3: requested wall skin is retained material, not unfinished
  // stock beside a return. Keep the nominal part/allowance target independent.
  const gapTarget=(options.radialLeaveMm??0)>0?stock.clone():undefined
  for(let j=0;j<stock.ny;j++)for(let i=0;i<stock.nx;i++) {
    const x=stock.centerX(i),y=stock.centerY(j),c=j*stock.nx+i
    const count=loops.reduce((n,l)=>n+Number(qualityProfileContains(l,x,y)),0)
    const remove=mode==='outer'?count===0:mode==='inner'?count>0:count%2===1
    if(remove) {
      let nearest=Infinity,localFloor=floorMm
      const containedFloors:number[]=[]
      for(const loop of loops) {
        let distance=Infinity
        for(let k=0;k<loop.points.length;k++) {
          const a=loop.points[k],b=loop.points[(k+1)%loop.points.length],dx=b.x-a.x,dy=b.y-a.y
          const t=Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy||1)))
          distance=Math.min(distance,Math.hypot(x-a.x-t*dx,y-a.y-t*dy))
        }
        if(distance<nearest) {nearest=distance;localFloor=options.floorByLoop?.[loop.id]??floorMm}
        if(qualityProfileContains(loop,x,y))containedFloors.push(options.floorByLoop?.[loop.id]??floorMm)
      }
      if(mode!=='outer'&&containedFloors.length)localFloor=Math.min(...containedFloors)
      // Keep the nominal protection target independent of roughing allowance;
      // only the residual scope excludes material deliberately left on walls.
      mask[c]=Number(nearest+1e-7>=(options.radialLeaveMm??0)&&nearest<=(options.bandWidthMm??Infinity)
        &&(options.toolRadiusMm===undefined||cutterReaches(loops,mode,x,y,nearest,options.toolRadiusMm,options.radialLeaveMm??0,options.reachToleranceMm??0)))
      target.top[c]=Math.max(stock.bottom[c],Math.min(stock.top[c],localFloor))
      if(gapTarget&&nearest>(options.radialLeaveMm??0))gapTarget.top[c]=target.top[c]
    }
  }
  return {target,mask,gapTarget}
}

function boundaryDistance(loops: readonly Loop2D[], x: number, y: number): number {
  let distance=Infinity
  for(const loop of loops)for(let k=0,n=loop.points.length;k<n;k++) {
    const a=loop.points[k],b=loop.points[(k+1)%n],dx=b.x-a.x,dy=b.y-a.y
    const t=Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy||1)))
    distance=Math.min(distance,Math.hypot(x-a.x-t*dx,y-a.y-t*dy))
  }
  return distance
}

/** T4 owes a cell only where a round cutter can physically reach it: some tool
 * centre that keeps the wall leave (distance >= radius + leave from every
 * boundary, inside the removal region) lies within radius - tolerance of the
 * cell. Sharp pocket corners and cells exactly on the boundary cannot be cut by
 * any round tool, so they are part of the finished shape, not missed stock. */
function cutterReaches(loops: readonly Loop2D[], mode: 'pocket'|'inner'|'outer', x: number, y: number,
  nearest: number, radius: number, leave: number, tolerance: number): boolean {
  const need=radius+leave-1e-9,reach=radius-Math.max(tolerance,1e-6)
  if(nearest>=need)return true
  if(reach<=0)return false
  const inRegion=(px:number,py:number)=>{
    const count=loops.reduce((n,l)=>n+Number(qualityProfileContains(l,px,py)),0)
    return mode==='outer'?count===0:mode==='inner'?count>0:count%2===1
  }
  const centreOk=(px:number,py:number)=>boundaryDistance(loops,px,py)>=need&&inRegion(px,py)
  // Along a straight wall the centre straight away from the nearest wall point reaches.
  let qx=x,qy=y,best=Infinity
  for(const loop of loops)for(let k=0,n=loop.points.length;k<n;k++) {
    const a=loop.points[k],b=loop.points[(k+1)%n],dx=b.x-a.x,dy=b.y-a.y
    const t=Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/(dx*dx+dy*dy||1))),d=Math.hypot(x-a.x-t*dx,y-a.y-t*dy)
    if(d<best) {best=d;qx=a.x+t*dx;qy=a.y+t*dy}
  }
  if(best>1e-9&&centreOk(x+reach*(x-qx)/best,y+reach*(y-qy)/best))return true
  for(let step=0;step<4;step++) {
    const s=reach*(1-step/4)
    for(let k=0;k<360;k++) {
      const angle=k*Math.PI/180
      if(centreOk(x+s*Math.cos(angle),y+s*Math.sin(angle)))return true
    }
  }
  return false
}
