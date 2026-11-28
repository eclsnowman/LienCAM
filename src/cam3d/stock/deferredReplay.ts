import type { CutterSpec } from '../kernel/types'
import type { ZDexelField } from './zdexel'
import { removeSweep,type LinearMove } from './removeSweep'
import { sweepProfile } from './cutterProfile'
import {horizontalSweepCoversRectangle} from './horizontalCoverage'
import {TraverseTopTiles} from './traverseTopTiles'
import {capsuleRowBounds} from './capsuleRows'
import {ballSweepRows} from './ballSweepBound'

/** The same fine field, evaluated only where a query can observe it.
 * Only emitted cutting sweeps enter history. Every query flushes its footprint;
 * a snapshot flushes the whole field. Small query tiles and coarse history
 * buckets avoid evaluating distant cuts. Literal window maxima let lower
 * sweeps dominate older cuts without rereading every column at every level.
 * Tiles have disjoint integer cell windows,
 * so each column receives the same emitted sweep set. Column-top minima commute;
 * newest sweeps run first so deeper cuts cheaply dominate old high passes.
 */
export class DeferredStockReplay {
  readonly topTiles:TraverseTopTiles
  private readonly pitch=16
  private readonly historyPitch=64
  private readonly historyTilesX:number
  private readonly buckets:Array<number[]|undefined>
  private readonly tilesX:number
  private readonly tilesY:number
  private readonly through:Uint32Array
  private readonly staleIndex:Uint8Array
  private readonly cutters=new WeakMap<object,CutterSpec>()
  private readonly history:Array<{move:LinearMove;cutter:CutterSpec;minX:number;maxX:number;minY:number;maxY:number;minimum:number;prefixMinimum:number}>=[]
  private flatOnly=true
  private inherited?:{replay:DeferredStockReplay;end:number}
  private readonly field:ZDexelField
  private readonly rowMaxima=new Float64Array(16)
  /** WO-3: the ramp model the eager path uses for this field. 'sampled'
   * replays exactly what removeSweep's default does, with no flat-coverage or
   * cleared-endpoint shortcuts, so deferring changes only when columns are
   * written, never what they hold. */
  private readonly rampMode:'sampled'|'analytic'
  constructor(field:ZDexelField,rampMode:'sampled'|'analytic'='analytic') {
    this.field=field
    this.rampMode=rampMode
    this.topTiles=new TraverseTopTiles(field)
    this.tilesX=Math.ceil(field.nx/this.pitch);this.tilesY=Math.ceil(field.ny/this.pitch)
    this.through=new Uint32Array(this.tilesX*this.tilesY)
    this.staleIndex=new Uint8Array(this.through.length)
    this.historyTilesX=Math.ceil(field.nx/this.historyPitch)
    this.buckets=new Array(this.historyTilesX*Math.ceil(field.ny/this.historyPitch))
  }
  /** A branch keeps both materialized tiles and the unevaluated cut history. */
  fork(field:ZDexelField,reuseFrozenPrefix=false):DeferredStockReplay {
    const copy=new DeferredStockReplay(field,this.rampMode)
    copy.through.set(this.through)
    copy.staleIndex.set(this.staleIndex)
    copy.topTiles.maxima.set(this.topTiles.maxima)
    // History records are immutable after remove(); branch arrays stay private.
    for(const record of this.history)copy.history.push(record)
    for(let i=0;i<this.buckets.length;i++)copy.buckets[i]=this.buckets[i]?.slice()
    copy.flatOnly=this.flatOnly
    // Speculative suffixes may share the immutable prefix's evaluated tiles.
    // Advancing a checkpoint uses an ordinary detached copy, avoiding ancestry
    // retention across the operation's successive depth levels.
    if(reuseFrozenPrefix&&this.rampMode==='analytic'&&this.flatOnly&&this.history.length)
      copy.inherited={replay:this,end:this.history.length}
    return copy
  }
  remove(move:LinearMove,cutter:CutterSpec):void {
    for(const v of [move.x0,move.y0,move.z0,move.x1,move.y1,move.z1])if(!Number.isFinite(v))throw new Error('stock replay requires finite sweep coordinates')
    if(cutter.kind!=='flat')this.flatOnly=false
    let copy=this.cutters.get(cutter)
    if(!copy || copy.kind!==cutter.kind || copy.diameter!==cutter.diameter || (copy.kind==='bull' && cutter.kind==='bull' && copy.cornerRadius!==cutter.cornerRadius)) {sweepProfile(cutter);copy={...cutter};this.cutters.set(cutter,copy)}
    const r=cutter.diameter/2,eps=8*Number.EPSILON*(Math.abs(move.x0)+Math.abs(move.x1)+Math.abs(move.y0)+Math.abs(move.y1)+r+1)
    const tip=Math.min(move.z0,move.z1),minimum=tip-(cutter.kind==='ball'?4*Number.EPSILON*(Math.abs(tip)+r):0)
    // Flat minima may use f32 monotonicity: repeated writes at the same
    // rounded level cannot change stored bytes. A negative underflow to -0
    // must retain its raw bound, since +0 -> -0 is an observable byte change.
    const rounded=Math.fround(minimum),storedMinimum=cutter.kind==='flat' && (move.z0===move.z1 || move.x0===move.x1 && move.y0===move.y1) && !(rounded===0 && minimum<0) ? rounded : minimum
    const prefixMinimum=Math.min(storedMinimum,this.history[this.history.length-1]?.prefixMinimum ?? Infinity)
    this.history.push({minimum:storedMinimum,prefixMinimum,move:{...move},cutter:copy,minX:Math.min(move.x0,move.x1)-r-eps,maxX:Math.max(move.x0,move.x1)+r+eps,minY:Math.min(move.y0,move.y1)-r-eps,maxY:Math.max(move.y0,move.y1)+r+eps})
    const h=this.history[this.history.length-1],f=this.field,p=this.historyPitch
    // A coarse spatial bucket contains indices only, never an alternative stock
    // model. Include every cell centre in the conservative sweep bounding box.
    const x0=Math.max(0,Math.floor((Math.floor((h.minX-f.originX)/f.cell-.5)-1)/p))
    const x1=Math.min(this.historyTilesX-1,Math.floor((Math.ceil((h.maxX-f.originX)/f.cell-.5)+1)/p))
    const y0=Math.max(0,Math.floor((Math.floor((h.minY-f.originY)/f.cell-.5)-1)/p))
    const y1=Math.min(Math.ceil(f.ny/p)-1,Math.floor((Math.ceil((h.maxY-f.originY)/f.cell-.5)+1)/p))
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++) {
      const key=y*this.historyTilesX+x
      ;(this.buckets[key] ??= []).push(this.history.length-1)
    }
  }
  query(move:LinearMove,cutter:CutterSpec):void {
    const f=this.field,r=cutter.diameter/2
    const i0=Math.max(0,Math.floor((Math.min(move.x0,move.x1)-r-f.originX)/f.cell-0.5)-1)
    const i1=Math.min(f.nx-1,Math.ceil((Math.max(move.x0,move.x1)+r-f.originX)/f.cell-0.5)+1)
    const j0=Math.max(0,Math.floor((Math.min(move.y0,move.y1)-r-f.originY)/f.cell-0.5)-1)
    const j1=Math.min(f.ny-1,Math.ceil((Math.max(move.y0,move.y1)+r-f.originY)/f.cell-0.5)+1)
    if(i0>i1 || j0>j1)return
    const tx0=Math.floor(i0/this.pitch),tx1=Math.floor(i1/this.pitch)
    const ty0=Math.floor(j0/this.pitch),ty1=Math.floor(j1/this.pitch)
    for(let y=ty0;y<=ty1;y++) {
      let first=tx0,last=tx1
      if(tx1-tx0>1&&ty1-ty0>1) {
        // A long diagonal observes a capsule, not the empty corners of its
        // bounding box. Enclose every row centre in this tile band, with a
        // cell of padding; the clearance query still tests the exact sweep.
        const ja=Math.max(j0,y*this.pitch),jb=Math.min(j1,(y+1)*this.pitch-1)
        const midY=f.originY+(ja+jb+1)*f.cell/2
        const [lo,hi]=capsuleRowBounds(move.x0,move.y0,move.x1,move.y1,r+(jb-ja)*f.cell/2+f.cell,midY)
        first=Math.max(first,Math.floor((Math.floor((lo-f.originX)/f.cell-.5)-1)/this.pitch))
        last=Math.min(last,Math.floor((Math.ceil((hi-f.originX)/f.cell-.5)+1)/this.pitch))
      }
      for(let x=first;x<=last;x++)this.tile(x,y)
    }
  }
  /** Materialize a rectangular bulk read, including columns away from its diagonal. */
  queryRectangle(minX:number,minY:number,maxX:number,maxY:number):void {
    const f=this.field,p=this.pitch
    const i0=Math.max(0,Math.floor((minX-f.originX)/f.cell-.5)-1)
    const i1=Math.min(f.nx-1,Math.ceil((maxX-f.originX)/f.cell-.5)+1)
    const j0=Math.max(0,Math.floor((minY-f.originY)/f.cell-.5)-1)
    const j1=Math.min(f.ny-1,Math.ceil((maxY-f.originY)/f.cell-.5)+1)
    if(i0>i1||j0>j1)return
    for(let y=Math.floor(j0/p);y<=Math.floor(j1/p);y++)
      for(let x=Math.floor(i0/p);x<=Math.floor(i1/p);x++)this.tile(x,y)
  }
  flush():void {
    for(let y=0;y<this.tilesY;y++)for(let x=0;x<this.tilesX;x++)this.tile(x,y,false)
  }
  private tile(x:number,y:number,index=true):void {
    const key=y*this.tilesX+x,end=this.history.length
    let start=this.through[key]
    if(start===end&&(!index||!this.staleIndex[key]))return
    const f=this.field,i0=x*this.pitch,i1=Math.min(f.nx-1,i0+this.pitch-1),j0=y*this.pitch,j1=Math.min(f.ny-1,j0+this.pitch-1)
    if(start===end) {
      if(index&&this.staleIndex[key]){this.topTiles.update(i0,i1,j0,j1);this.staleIndex[key]=0}
      return
    }
    const inherited=this.inherited
    if(inherited&&this.flatOnly&&start<inherited.end&&inherited.replay.history.length===inherited.end) {
      const last=this.history[inherited.end-1],next=this.history[inherited.end]
      // A joined horizontal endpoint may be omitted by the existing reverse
      // replay. Splitting that pair could change its floating-point footprint,
      // so keep the ordinary replay whenever the pair crosses this boundary.
      const joined=next&&last.move.z0===last.move.z1&&next.move.z0===next.move.z1&&
        last.move.x1===next.move.x0&&last.move.y1===next.move.y0&&last.move.z1===next.move.z0&&
        last.cutter.diameter===next.cutter.diameter
      // Do not warm cold prefix columns which a newer suffix sweep can cheaply
      // dominate. Unchanged tiles can be shared without that redundant work;
      // already-warm prefix tiles remain useful underneath private cuts too.
      let privateOverlap=false
      const parentReady=inherited.replay.through[key]===inherited.end
      if(end>inherited.end) {
        const minX=f.originX+(i0+.5)*f.cell,maxX=f.originX+(i1+.5)*f.cell
        const minY=f.originY+(j0+.5)*f.cell,maxY=f.originY+(j1+.5)*f.cell
        const bucket=this.buckets[Math.floor(j0/this.historyPitch)*this.historyTilesX+Math.floor(i0/this.historyPitch)]
        for(let k=(bucket?.length??0)-1;k>=0;k--) {
          const h=this.history[bucket![k]]
          if(bucket![k]<inherited.end)break
          if(h.maxX>=minX&&h.minX<=maxX&&h.maxY>=minY&&h.minY<=maxY){privateOverlap=true;break}
        }
      }
      if(!joined&&(parentReady||!privateOverlap)) {
        inherited.replay.tile(x,y)
        const source=inherited.replay.field.top
        for(let j=j0;j<=j1;j++) {
          const offset=j*f.nx+i0
          f.top.set(source.subarray(offset,offset+i1-i0+1),offset)
        }
        start=privateOverlap?inherited.end:end
        if(index) {
          const sourceTiles=inherited.replay.topTiles,target=this.topTiles,p=target.pitch
          for(let ty=Math.floor(j0/p);ty<=Math.floor(j1/p);ty++)for(let tx=Math.floor(i0/p);tx<=Math.floor(i1/p);tx++)
            target.maxima[ty*target.nx+tx]=sourceTiles.maxima[ty*sourceTiles.nx+tx]
        }
      }
    }
    if(start<end)this.materialize(i0,i1,j0,j1,start,end,index)
    this.through[key]=end
    // A snapshot may skip index work. Refresh it before a later query or a
    // child copies its literal maxima, even when the tops are already current.
    this.staleIndex[key]=index?0:1
  }
  private materialize(i0:number,i1:number,j0:number,j1:number,start:number,end:number,index:boolean):void {
    const f=this.field
    const minX=f.originX+(i0+0.5)*f.cell,maxX=f.originX+(i1+0.5)*f.cell,minY=f.originY+(j0+0.5)*f.cell,maxY=f.originY+(j1+0.5)*f.cell
    const bucket=this.buckets[Math.floor(j0/this.historyPitch)*this.historyTilesX+Math.floor(i0/this.historyPitch)]
    if(!bucket) {if(index)this.topTiles.update(i0,i1,j0,j1);return}
    // Literal row maxima bound every column before replay. Every sweep keeps
    // them EXACT (a sweep that lowers a row rereads it) and skips rows it
    // cannot lower; their maximum lets older cuts above every top in the
    // window be dismissed without a rescan.
    const rowMaxima=this.rowMaxima,top=f.top,nx=f.nx,bottom=f.bottom
    let upper=-Infinity
    for(let j=j0;j<=j1;j++) {
      let m=-Infinity
      for(let c=j*nx+i0,last=j*nx+i1;c<=last;c++) {const t=top[c];if(t>m)m=t}
      rowMaxima[j-j0]=m;if(m>upper)upper=m
    }
    const window={i0,i1,j0,j1,rowMaxima:j1-j0+1===rowMaxima.length?rowMaxima:rowMaxima.subarray(0,j1-j0+1)}
    for(let cursor=bucket.length-1;cursor>=0;cursor--) {
      const i=bucket[cursor]
      if(i<start)break
      const h=this.history[i]
      // This upper bound comes from literal stored tops after a complete lower
      // sweep. Removal cannot raise it. Older cuts' existing minimum-top
      // shortcut therefore applies to the ENTIRE window, without rereads.
      if(upper<=h.prefixMinimum)break
      if(upper<=h.minimum)continue
      if(h.maxX<minX || h.minX>maxX || h.maxY<minY || h.minY>maxY)continue
      const sampled=this.rampMode==='sampled'
      // Coverage changes only the flat shortcut and the ball row narrowing below.
      const covered=(h.cutter.kind==='ball' || !sampled && h.cutter.kind==='flat') &&
        h.move.z0===h.move.z1 && horizontalSweepCoversRectangle(h.move,h.cutter.diameter/2,minX,maxX,minY,maxY)
      if(!sampled && h.cutter.kind==='flat' && covered) {
        upper=-Infinity
        const z=h.move.x0===h.move.x1 && h.move.y0===h.move.y1 ? Math.min(h.move.z0,h.move.z1) : h.move.z0
        for(let j=j0;j<=j1;j++) {
          let m=-Infinity
          for(let c=j*nx+i0,last=j*nx+i1;c<=last;c++) {
            const cur=top[c],bot=bottom[c],nt=z<bot?bot:z
            if(nt<cur)top[c]=nt
            m=Math.max(m,top[c])
          }
          rowMaxima[j-j0]=m;upper=Math.max(upper,m)
        }
        continue
      }
      const next=i+1<end ? this.history[i+1] : undefined
      const endpointCleared=!sampled && !!next && h.move.z0===h.move.z1 && next.move.z0===next.move.z1 &&
        h.move.x1===next.move.x0 && h.move.y1===next.move.y0 && h.move.z1===next.move.z0 &&
        h.cutter.kind===next.cutter.kind && h.cutter.diameter===next.cutter.diameter &&
        (h.cutter.kind!=='bull' || next.cutter.kind==='bull' && h.cutter.cornerRadius===next.cutter.cornerRadius)
      // S8: a ball sweep replays only over the rows it might lower (none: skipped). The rows
      // left out keep their tops and bounds exactly; the narrowed window shares rowMaxima.
      let sweepWindow:typeof window=window
      if(!covered && h.cutter.kind==='ball') {
        const rows=ballSweepRows(f,h.move,h.cutter.diameter/2,i0,i1,j0,window.rowMaxima)
        if(!rows)continue
        if(rows[0]>0 || rows[1]<window.rowMaxima.length-1)
          sweepWindow={i0,i1,j0:j0+rows[0],j1:j0+rows[1],rowMaxima:window.rowMaxima.subarray(rows[0],rows[1]+1)}
      }
      removeSweep(f,h.move,h.cutter,this.rampMode,false,sweepWindow,endpointCleared,true)
      // The exact row bounds give the ACTUAL stored maximum after replay,
      // including skipped endpoints, rounding and bottom clamps.
      let bound=-Infinity
      for(let k=0;k<window.rowMaxima.length;k++)if(window.rowMaxima[k]>bound)bound=window.rowMaxima[k]
      if(bound<upper)upper=bound
    }
    // Old maxima remain upper bounds after removal; a snapshot needs no new index.
    if(index)this.topTiles.update(i0,i1,j0,j1)
  }
}
