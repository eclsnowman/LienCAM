// SPDX-License-Identifier: LGPL-2.1-or-later
// FreeCAD Adaptive2d module; Copyright (c) 2018 Kresimir Tusek.
// WO-3471: visibility routing on the rounded, cutter-offset remaining-stock boundary.
import { boundaryBatch } from '../../../native/boundaryQuery'
import { resolveFloorHopMm } from '../../moves'
import { standoffMm } from '../../../../kernel/linking/standoffs'
import { cleanPath } from './geom'
import { boundedCleanPath } from './boundedCleanPath'
import { difference, intersection, offsetClosed, offsetClosedTree, type Loops, type Pt } from './clipperEngine'

/** The existing floor-hop setting also owns the lateral return gap. An operation that names
 *  its own gap (2D Adaptive: the shared linker's Adaptive settings) is given that one. */
export const returnSideGapMm = (linking?: {floorHopMm?: number; returnSideGapMm?: number}): number =>
  linking?.returnSideGapMm ?? Math.max(standoffMm('standing_stock'), resolveFloorHopMm(linking))

/** Feed the frontier connectors; only the proved interior may become a rapid.
 * A narrow corridor with no full-gap interior is never squeezed through. */
export function splitReturnGap(route: readonly Pt[], gap: number, proves: (points: Pt[]) => boolean): {prefix: Pt[]; rapid: Pt[]; suffix: Pt[]} | null {
  const distances = [0]
  for(let i=1;i<route.length;i++) distances.push(distances[i-1]+Math.hypot(route[i].x-route[i-1].x,route[i].y-route[i-1].y))
  const length = distances.at(-1) ?? 0
  const between = (from: number,to: number): Pt[] => {
    const out: Pt[]=[]
    for(let i=1;i<route.length;i++) {
      const a=route[i-1],b=route[i],start=distances[i-1],end=distances[i]
      if(end<=from || start>=to || end<=start) continue
      const point=(s:number)=>({x:a.x+(b.x-a.x)*(s-start)/(end-start),y:a.y+(b.y-a.y)*(s-start)/(end-start)})
      if(!out.length)out.push(point(Math.max(from,start)))
      out.push(point(Math.min(to,end)))
    }
    return out
  }
  for(const trim of [0,gap,gap*2,gap*3,length*0.1,length*0.25,length*0.4]) {
    if(length<=2*trim+1e-6)continue
    const rapid=between(trim,length-trim)
    if(proves(rapid))return {prefix:between(0,trim),rapid,suffix:between(length-trim,length)}
  }
  return null
}

const distance = (a: Pt, b: Pt): number => Math.hypot(b.x - a.x, b.y - a.y)

export { smoothReturnPath } from '../../operationManifest'
import { smoothReturnPath } from '../../operationManifest'

function inside(p: Pt, loops: Loops): boolean {
  let yes = false
  for (const loop of loops) {
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const a = loop[i], b = loop[j]
      if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x) yes = !yes
    }
  }
  return yes
}

/** Walk grid cells crossed by a segment. Neighbor queries include grid-line and
 * vertex contacts, so an intersection cannot fall between two visited cells. */
function walkCells(a: Pt, b: Pt, cell: number, visit: (x:number,y:number)=>boolean): boolean {
  let x=Math.floor(a.x/cell),y=Math.floor(a.y/cell)
  const endX=Math.floor(b.x/cell),endY=Math.floor(b.y/cell)
  const dx=b.x-a.x,dy=b.y-a.y,sx=Math.sign(dx),sy=Math.sign(dy)
  let tx=dx ? ((x+(sx>0?1:0))*cell-a.x)/dx : Infinity
  let ty=dy ? ((y+(sy>0?1:0))*cell-a.y)/dy : Infinity
  const stepX=dx ? cell/Math.abs(dx) : Infinity,stepY=dy ? cell/Math.abs(dy) : Infinity
  for(;;) {
    if(!visit(x,y)) return false
    if(x===endX && y===endY) return true
    const nextX=x===endX?Infinity:tx,nextY=y===endY?Infinity:ty
    if(nextX<=nextY) {x+=sx;tx+=stepX}
    if(nextY<=nextX) {y+=sy;ty+=stepY}
  }
}

// A grid cell as one number (no string per probe). Cells of any return search are far inside +-2^20 on both axes.
const cellKey=(x:number,y:number):number=>(x+1048576)*2097152+(y+1048576)

/** Static polygon-edge index for one return search. Visibility must not rescan
 * the whole remaining-stock boundary at every interval of every candidate edge. */
class BoundaryIndex {
  private readonly loops: Loops
  private readonly cell: number
  private readonly edges: {a:Pt;b:Pt}[]=[]
  private readonly grid=new Map<number,number[]>()
  private readonly rows=new Map<number,Set<number>>()
  private readonly gridProof: boolean
  constructor(loops: Loops, cell: number, gridProof = false) {
    this.gridProof = gridProof
    this.loops=loops
    this.cell=cell
    for(const loop of loops) for(let i=0;i<loop.length;i++) {
      const edge={a:loop[i],b:loop[(i+1)%loop.length]},id=this.edges.length
      this.edges.push(edge)
      walkCells(edge.a,edge.b,cell,(x,y)=>{
        const key=cellKey(x,y),bucket=this.grid.get(key)??[]
        bucket.push(id);this.grid.set(key,bucket)
        const row=this.rows.get(y)??new Set<number>()
        row.add(id);this.rows.set(y,row)
        return true
      })
    }
  }
  contains(p: Pt): boolean {
    let yes=false
    for(const id of this.rows.get(Math.floor(p.y/this.cell))??[]) {
      const {a,b}=this.edges[id]
      if((a.y>p.y)!==(b.y>p.y) && p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x) yes=!yes
    }
    return yes
  }
  // Edges already offered in the current nearSegment call carry its stamp (a Set per call cost a fifth of a tray level).
  private seenStamp: Int32Array | null = null
  private stamp = 0
  nearSegment(a: Pt,b: Pt,visit:(a:Pt,b:Pt)=>boolean): boolean {
    const seen=this.seenStamp ??= new Int32Array(this.edges.length)
    const stamp=++this.stamp
    let previousX=NaN,previousY=NaN
    return walkCells(a,b,this.cell,(x,y)=>{
      for(let ix=x-1;ix<=x+1;ix++) for(let iy=y-1;iy<=y+1;iy++) {
        // The DDA walk is monotone on both axes. A neighbor bucket in the
        // preceding 3x3 window has already been scanned completely; a bucket
        // outside that window cannot have occurred in an earlier one. Skip
        // only those repeated reads, retaining first-edge visit order.
        if(Math.abs(ix-previousX)<=1 && Math.abs(iy-previousY)<=1)continue
        const bucket=this.grid.get(cellKey(ix,iy))
        if(bucket===undefined) continue
        for(const id of bucket) {
          if(seen[id]===stamp) continue
          seen[id]=stamp
          const edge=this.edges[id]
          if(!visit(edge.a,edge.b)) return false
        }
      }
      previousX=x;previousY=y
      return true
    })
  }
  /**
   * "Within 1e-5 mm of the boundary" (squared 1e-10, the native exact query's verdict), answered from the edge grid
   * where the answer is clear. Every edge that close to p crosses p's cell or a neighbour (cells are >= 0.1 mm), so
   * the 3 x 3 buckets hold every candidate. A squared distance within a factor of two of the threshold is ambiguous
   * to rounding and goes to the native query, so the verdict is always the native one. (The native call checks every
   * vertex of the domain to reuse its upload: a tenth of the heaviest tray level.)
   */
  private touchesByGrid(p: Pt): boolean | undefined {
    const x=Math.floor(p.x/this.cell),y=Math.floor(p.y/this.cell)
    let best=Infinity
    for(let ix=x-1;ix<=x+1;ix++) for(let iy=y-1;iy<=y+1;iy++) {
      const bucket=this.grid.get(cellKey(ix,iy))
      if(bucket===undefined) continue
      for(const id of bucket) {
        const {a,b}=this.edges[id]
        const ex=b.x-a.x,ey=b.y-a.y,len2=ex*ex+ey*ey
        let t=len2>0 ? ((p.x-a.x)*ex+(p.y-a.y)*ey)/len2 : 0
        t=t<0?0:t>1?1:t
        const dx=p.x-(a.x+ex*t),dy=p.y-(a.y+ey*t),d2=dx*dx+dy*dy
        if(d2<best) best=d2
      }
    }
    if(best<0.5e-10) return true
    if(best>2e-10) return false
    return undefined
  }
  onBoundary(p: Pt): boolean {
    return (this.gridProof ? this.touchesByGrid(p) : undefined) ?? boundaryBatch(this.loops,[p]).values[3]<=1e-10
  }
  containsOrTouches(points: Pt[]): boolean[] {
    const contained: (boolean | undefined)[]=points.map(p=>this.contains(p) || (this.gridProof ? this.touchesByGrid(p) : undefined))
    const missing=points.filter((_,i)=>contained[i]===undefined)
    if(!missing.length)return contained as boolean[]
    const batch=boundaryBatch(this.loops,missing)
    let row=0
    return contained.map(yes=>yes ?? batch.values[(row++)*4+3]<=1e-10)
  }
}

/** Build the full-gap corridor once per connection. Repeated candidate queries
 * use indexed visibility rather than repeated polygon offsets and Booleans. */
export function makeReturnGapProof(cleared: Loops,radius: number,gap: number,arcTol: number, gridProof = false): (route: Pt[]) => boolean {
  const reach=radius+gap+arcTol*2,pitch=Math.max(reach*4,1)
  const indexes=new Map<string,BoundaryIndex>()
  return route => {
    if(route.length<2)return false
    const minX=Math.floor(Math.min(...route.map(p=>p.x))/pitch)*pitch-reach*2
    const minY=Math.floor(Math.min(...route.map(p=>p.y))/pitch)*pitch-reach*2
    const maxX=Math.ceil(Math.max(...route.map(p=>p.x))/pitch)*pitch+reach*2
    const maxY=Math.ceil(Math.max(...route.map(p=>p.y))/pitch)*pitch+reach*2
    const key=`${minX}:${minY}:${maxX}:${maxY}`
    let index=indexes.get(key)
    if(!index) {
      // Erosion depends only on ground within `reach` of the query. Clip
      // first, with TWO reaches of padding, so artificial window edges cannot
      // change its answer. The same offset, sagitta and clearance still apply.
      const local=intersection(cleared,[[{x:minX,y:minY},{x:maxX,y:minY},{x:maxX,y:maxY},{x:minX,y:maxY}]])
      index=new BoundaryIndex(offsetClosed(local,-reach,arcTol/2),Math.max(radius,gap,0.1),gridProof)
      if(indexes.size>=16)indexes.delete(indexes.keys().next().value!)
      indexes.set(key,index)
    }
    const contained=index.containsOrTouches(route)
    return route.every((p,i)=>contained[i] && (i===0||visible(route[i-1],p,index!)))
  }
}

/** Reject boundary crossings, then classify one interior interval. Vertex touches
 * conservatively split a visibility edge at that vertex; A* can use the vertex
 * itself. Collinear boundary rides remain legal and retain the full-width proof. */
function visible(a: Pt,b: Pt,index: BoundaryIndex,startBand=0,endBand=0): boolean {
  const dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy)
  if(length<1e-9) return true
  const lo=startBand/length,hi=1-endBand/length
  if(lo>=hi) return true // endpoint connector still needs the full-width physical proof
  const noCrossing=index.nearSegment(a,b,(p,q)=>{
    if(Math.max(p.x,q.x)<Math.min(a.x,b.x)-1e-8 || Math.min(p.x,q.x)>Math.max(a.x,b.x)+1e-8
      || Math.max(p.y,q.y)<Math.min(a.y,b.y)-1e-8 || Math.min(p.y,q.y)>Math.max(a.y,b.y)+1e-8) return true
    const ex=q.x-p.x,ey=q.y-p.y,det=dx*ey-dy*ex
    if(Math.abs(det)<1e-12) return true
    const t=((p.x-a.x)*ey-(p.y-a.y)*ex)/det,u=((p.x-a.x)*dy-(p.y-a.y)*dx)/det
    return !(t>Math.max(lo,1e-8) && t<Math.min(hi,1-1e-8) && u>=-1e-8 && u<=1+1e-8)
  })
  if(!noCrossing) return false
  const t=(lo+hi)/2,p={x:a.x+dx*t,y:a.y+dy*t}
  return index.contains(p)||index.onBoundary(p)
}

/** Shortest polygonal visibility route within the supplied length bound. All endpoint
 * connections and the final route also pass the caller's independent full-width proof.
 * The extra arcTol is geometric clearance, never an uncut-material allowance. */
export function planBoundaryReturn(
  a: Pt, b: Pt, cleared: Loops, domain: Loops, radius: number, arcTol: number,
  maxLength: number, proves: (route: Pt[]) => boolean, sideGap = 0, gridProof = false,
): {points: Pt[]; length: number} | null {
  // A real side gap also supplies a conservative routing resolution. Keeping
  // sub-hundredth stock facets in a millimetre-offset visibility graph makes
  // untimed returns quadratic in irrelevant contour noise. Reserve twice the
  // routing sagitta in the offset; the independent full-gap proof stays exact.
  const routingTol = Math.max(arcTol / 2, sideGap / 20)
  const clearance = Math.max(arcTol * 2, 0.01, sideGap + routingTol * 2)
  // Every point on an a->b route of length <= maxLength lies within
  // maxLength/2 of their midpoint (triangle inequality). Keep every such point
  // plus the full offset/closing influence. Remote stock cannot affect this
  // bounded search; its independent final stock proof still uses the full field.
  let localDomain=domain,localCleared=cleared
  if(Number.isFinite(maxLength)) {
    const half=maxLength/2+radius*2+clearance*4+routingTol*2
    const x=(a.x+b.x)/2,y=(a.y+b.y)/2
    const window=[[{x:x-half,y:y-half},{x:x+half,y:y-half},{x:x+half,y:y+half},{x:x-half,y:y+half}]]
    localDomain=intersection(domain,window)
    localCleared=intersection(cleared,window)
  }
  const remaining = difference(offsetClosed(localDomain, radius, arcTol), localCleared)
  // WO-4: offsetting the raw stock boundary by a full cutter radius cost ~140 ms a call
  // on the plate (1,500 sub-0.1 mm facets whose round offsets all overlap). Simplify each
  // loop first: every dropped vertex lies within routingTol of the kept chord, so the
  // simplified stock grown by routingTol covers the original, and one more routingTol
  // covers the chord sagitta of the round joins. The keep-out can only grow (by at most
  // 2 x routingTol), never shrink, and every route still passes the caller's exact proof.
  // A loop too small to keep three vertices is kept whole, so no stock is ever dropped.
  const coarse = remaining.map(loop => {
    const simple = boundedCleanPath([...loop, loop[0]], routingTol).slice(0, -1)
    return simple.length >= 3 ? simple : loop
  })
  const keepOut = offsetClosed(coarse, radius + clearance + routingTol * 2, routingTol)
  // A morphological closing fills narrow notches conservatively; it cannot open a
  // shortcut through remaining stock. Round offsets remove spikes and sliver gaps.
  const smooth = offsetClosed(offsetClosed(keepOut, clearance, routingTol), -clearance, routingTol)
  const available = difference(localDomain,smooth)
  // The two endpoint queries are independent; scan every loop natively once
  // per component rather than crossing WASM once per polygon edge.
  const components = offsetClosedTree(available,0,arcTol).filter(node => !node.isHole)
    .map(node => [node.contour,...node.children.map(child=>child.contour)])
    .filter(loops => {
      const batch=boundaryBatch(loops,[a,b])
      return (inside(a,loops)||batch.values[0]<=clearance*4)
        && (inside(b,loops)||batch.values[4]<=clearance*4)
    })
  if(!components.length) return null
  const searchDomain = components.flat()
  const index=new BoundaryIndex(searchDomain,Math.max(radius,arcTol*8,0.1),gridProof)
  const provesFillet=makeReturnGapProof(cleared,radius,sideGap,arcTol,gridProof)
  const nodes: Pt[] = [a,b]
  for(const loop of searchDomain) for(const p of cleanPath(loop,routingTol)) {
    if(distance(a,p)+distance(p,b) <= maxLength) nodes.push(p)
  }
  const costs = new Float64Array(nodes.length).fill(Infinity)
  const previous = new Int32Array(nodes.length).fill(-1)
  const closed = new Uint8Array(nodes.length)
  costs[0]=0
  for(;;) {
    let best=-1, score=Infinity
    for(let i=0;i<nodes.length;i++) {
      const f=costs[i]+distance(nodes[i],b)
      if(!closed[i] && f<score) {score=f; best=i}
    }
    if(best<0 || score>maxLength) return null
    if(best===1) {
      const points: Pt[]=[]
      for(let i=1;i>=0;i=previous[i]) points.push(nodes[i])
      points.reverse()
      if(!proves(points)) return null
      const rounded=smoothReturnPath(points,arcTol,provesFillet)
      const final=proves(rounded)?rounded:points
      return {points:final,length:final.slice(1).reduce((sum,p,i)=>sum+distance(final[i],p),0)}
    }
    closed[best]=1
    for(let j=1;j<nodes.length;j++) {
      if(closed[j]) continue
      const next=costs[best]+distance(nodes[best],nodes[j])
      if(next>=costs[j] || next+distance(nodes[j],b)>maxLength) continue
      // A cut endpoint can be exactly on the frontier and therefore inside the
      // extra clearance band. Only its independently proved connector may cross it.
      const legal = best===0 || j===1
        ? visible(nodes[best],nodes[j],index,best===0 ? clearance*4 : 0,j===1 ? clearance*4 : 0) && proves([nodes[best],nodes[j]])
        : visible(nodes[best],nodes[j],index)
      if(legal) {costs[j]=next;previous[j]=best}
    }
  }
}

