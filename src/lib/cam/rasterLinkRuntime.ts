// PR #612: bind existing engine services at the granted manifest/registry seam.
import { installLinkRuntime, isStockCuttingRole, type LinkMotionFacts } from './operationManifest'
import type { IrMove } from '../../cam3d/ir/types'
import { vbitSweep } from '../../cam3d/stock/vbitSweep'
import { coneColumnAllocator, nativeConeForFamily } from '../../cam3d/stock/coneWasm'
import { ZDexelField, removeSweep } from '../../cam3d/stock'
import { hasStandingTopAtOrAbove, isTraverseClear, maxTraverseIntrusionBelowCeiling, maxTraverseTopZ, traverseRoofExceeds } from '../../cam3d/stock/traverseClearance'
import { finishedMaterialFilter } from './finishedMaterial'
import { partTriangleIndex } from '../../cam3d/kernel/partTriangleIndex'
import { DeferredStockReplay } from '../../cam3d/stock/deferredReplay'
import { TraverseTopTiles } from '../../cam3d/stock/traverseTopTiles'
import { TRAVERSE_INTRUSION_TOLERANCE_MM } from '../../cam3d/rough/traverseSafety'
import { estimateRuntimeMs } from './runtime'
import { DEFAULT_AXIS_ACCELERATION_MM_S2 } from '../../types'
import { resolveFloorHopMm } from './moves'
import { irToToolpathMoves } from '../../cam3d/ir/toToolpathMoves'
// Removal only lowers tops. This construction-time upper bound remains a
// valid whole-stock proof, and avoids scanning thousands of columns for every
// already-raised candidate. Exact corridor roof queries still use intrusion.
const finishedFilters = new WeakMap<ZDexelField,ReturnType<typeof finishedMaterialFilter>>()
const maximumTops = new WeakMap<ZDexelField, number>()
const deferred = new WeakMap<ZDexelField,DeferredStockReplay>()
// Native fields have no deferred-replay index. Bound their exact top tiles to
// one read-only link decision; public-array changes between calls stay visible.
const proofScopes = new WeakMap<ZDexelField,TraverseTopTiles>()
const traverseTiles = (field:ZDexelField) => deferred.get(field)?.topTiles ?? proofScopes.get(field)
const rapid = (p: { x: number; y: number; z: number }): IrMove => ({...p,t:'rapid',role:'rapid'})
function price(from: { x: number; y: number; z: number }, moves: readonly IrMove[], machine: LinkMotionFacts): number {
  for (const rate of [machine.rapidRate, machine.feedRate, machine.plungeRate]) {
    if (!(rate > 0) || !Number.isFinite(rate)) throw new Error('link contract: finite positive machine rates are required')
  }
  const feeds=machine.feeds ?? {
    feedRate:machine.feedRate,plungeRate:machine.plungeRate,rampRate:machine.feedRate,
    leadInRate:machine.feedRate,leadOutRate:machine.feedRate,fastTraverseRate:machine.rapidRate,finishRate:machine.feedRate,
  }
  // Use the same role/feed conversion as actual emission, including authored
  // lead-in/ramp overrides. A link comparison must not price them at cut feed.
  const path=irToToolpathMoves({moves:[rapid(from),...moves],meta:{strategyId:'link-price',cutterId:'link-price'}},feeds)
  const caps = machine.maxVelocityMmMin ?? machine.motion?.maxVelocityMmMin
  const a = DEFAULT_AXIS_ACCELERATION_MM_S2
  const motion = machine.motion
    ? { ...machine.motion, axisAccelerations: { x: machine.motion.axisAccelerations.x ?? a, y: machine.motion.axisAccelerations.y ?? a, z: machine.motion.axisAccelerations.z ?? a }, maxVelocityMmMin: caps }
    : { axisAccelerations: { x: a, y: a, z: a }, maxVelocityMmMin: caps }
  return estimateRuntimeMs(path,machine.rapidRate,feeds.fastTraverseRate,feeds.finishRate,motion,caps)
}
const originalTops=new WeakMap<ZDexelField,number>()
/** Reuse an existing conservative top index only within a read-only decision.
 * Native callers own its lowering-only updates; the normal runtime port builds
 * a fresh index so public stock-array edits between decisions stay visible.
 * An optional ceiling must bound every current top; only its owner certifies it. */
export function withNativeStockProofScope<T>(field: ZDexelField, read: () => T, upperTops?: TraverseTopTiles,
  certifiedCeiling?: number): T {
  if (deferred.has(field) || proofScopes.has(field)) return read()
  const tiles = upperTops ?? new TraverseTopTiles(field)
  if (!tiles.belongsTo(field)) throw new Error('Stock proof tiles belong to another field')
  if (!upperTops) tiles.update(0, field.nx - 1, 0, field.ny - 1)
  // Every supplied tile maximum bounds all its columns, including stale
  // maxima after lowering-only cuts. Reuse that certified global ceiling in
  // the existing exact max oracle; unmeasured (+Infinity) tiles cannot cap it.
  let ceiling = certifiedCeiling ?? -Infinity
  if (upperTops && certifiedCeiling === undefined) {
    const maxima = upperTops.maxima
    for (let i = 0; i < maxima.length; i++) ceiling = Math.max(ceiling, maxima[i])
  }
  const addedCeiling = !!upperTops && !maximumTops.has(field) && Number.isFinite(ceiling)
  if (addedCeiling) maximumTops.set(field, ceiling)
  proofScopes.set(field, tiles)
  try { return read() } finally {
    proofScopes.delete(field)
    if (addedCeiling) maximumTops.delete(field)
  }
}
installLinkRuntime({
  withStockProofScope: (stock,read) => withNativeStockProofScope(stock as ZDexelField, read),
  stock: (context,cutter,family) => {
    const remaining = context.remaining
    const allocate = cutter?.kind === 'vbit' && nativeConeForFamily(family) ? coneColumnAllocator : undefined
    const field = remaining ? ZDexelField.fromColumnTops(
      {originX:remaining.bounds.minX,originY:remaining.bounds.minY,nx:remaining.nx,ny:remaining.ny,cell:remaining.resolutionMm},
      remaining.topZ,remaining.bottomZ,undefined,allocate,
    ) : context.stockBounds ? ZDexelField.fromBox(context.stockBounds,context.proofResolutionMm ?? 0.1,context.proofResolutionMm === undefined ? 4_000_000 : 32_000_000,allocate) : undefined
    if(field) {
      if(context.finishedPart) finishedFilters.set(field,finishedMaterialFilter(field,context.finishedPart))
      maximumTops.set(field, remaining ? Math.max(remaining.bounds.maxZ,field.coverageMaxTopZ??-Infinity) : context.stockBounds!.maxZ)
      // WO-3: every field defers its replay to the columns a proof reads.
      // Fine proof fields keep their analytic replay; the others replay the
      // eager path's sampled sweeps, so their stored tops are unchanged.
      deferred.set(field,new DeferredStockReplay(field,context.proofResolutionMm === 0.05 ? 'analytic' : 'sampled'))
    }
    if(field && context.stockBounds)originalTops.set(field,Math.fround(context.stockBounds.maxZ))
    return field
  },
  forkStock: (stock,reuseFrozenPrefix) => {
    const field=stock as ZDexelField,copy=field.clone()
    const filter=finishedFilters.get(field),upper=maximumTops.get(field),original=originalTops.get(field),lazy=deferred.get(field)
    // The filter reads immutable lattice/bottom geometry, shared by this branch.
    if(filter)finishedFilters.set(copy,filter)
    if(upper!==undefined)maximumTops.set(copy,upper)
    if(original!==undefined)originalTops.set(copy,original)
    if(lazy)deferred.set(copy,lazy.fork(copy,reuseFrozenPrefix))
    return copy
  },
  clear: (stock,move,cutter) => {
    const field=stock as ZDexelField, upper=maximumTops.get(field)
    if(upper!==undefined && Math.min(move.z0,move.z1)>=upper)return true
    deferred.get(field)?.query(move,cutter)
    if(cutter.kind==='vbit')return vbitSweep(field,move,cutter,false,upper).intrusionMm<=TRAVERSE_INTRUSION_TOLERANCE_MM
    return isTraverseClear(field,move,cutter,TRAVERSE_INTRUSION_TOLERANCE_MM,undefined,traverseTiles(field))
  },
  clearWithin: (stock,move,cutter,tolerance) => {
    const field = stock as ZDexelField, upper = maximumTops.get(field)
    // Negative tolerance needs the full headroom inequality, with the same
    // Float32 ceiling as the maximum oracle and stored stock columns.
    // V-bit retains its existing numeric sweep semantics.
    if (cutter.kind !== 'vbit' && upper !== undefined && Math.fround(upper) - Math.min(move.z0,move.z1) <= tolerance) return true
    deferred.get(field)?.query(move,cutter)
    if (cutter.kind === 'vbit') return vbitSweep(field,move,cutter,false,maximumTops.get(field)).intrusionMm <= tolerance
    return isTraverseClear(field,move,cutter,tolerance,undefined,traverseTiles(field))
  },
  clearGap: (stock,move,cutter) => {
    const field=stock as ZDexelField,upper=maximumTops.get(field)
    if(upper!==undefined && Math.min(move.z0,move.z1)>=upper)return true
    deferred.get(field)?.query(move,cutter)
    if(cutter.kind==='vbit')return vbitSweep(field,move,cutter,false,upper).intrusionMm<=TRAVERSE_INTRUSION_TOLERANCE_MM
    return isTraverseClear(field,move,cutter,TRAVERSE_INTRUSION_TOLERANCE_MM,finishedFilters.get(field),traverseTiles(field))
  },
  ballGapIntrusion: (stock,move,diameter,gap) => {
    const field=stock as ZDexelField,ball={kind:'ball' as const,diameter:diameter+2*gap},lowered={...move,z0:move.z0-gap,z1:move.z1-gap}
    const lazy=deferred.get(field),finished=finishedFilters.get(field)
    lazy?.query(lowered,ball)
    return maxTraverseIntrusionBelowCeiling(field,lowered,ball,maximumTops.get(field) ?? NaN,
      (x,y,top,tip)=>top<=tip+gap+1e-6||!!finished?.(x,y,top,tip),traverseTiles(field)).intrusionMm
  },
  gapIntrusion: (stock,move,cutter) => {const field=stock as ZDexelField;deferred.get(field)?.query(move,cutter);return cutter.kind==='vbit' ? vbitSweep(field,move,cutter,false,maximumTops.get(field)) : maxTraverseIntrusionBelowCeiling(field,move,cutter,maximumTops.get(field) ?? NaN,finishedFilters.get(field),traverseTiles(field))},
  snapshot: stock => {
    const field=stock as ZDexelField
    deferred.get(field)?.flush()
    const bottomZ=field.bottom[0]
    let maxZ=bottomZ
    for(const z of field.top) maxZ=Math.max(maxZ,z)
    return {bounds:{minX:field.originX,minY:field.originY,minZ:bottomZ,
      maxX:field.originX+field.nx*field.cell,maxY:field.originY+field.ny*field.cell,maxZ},
      nx:field.nx,ny:field.ny,resolutionMm:field.cell,topZ:field.top.slice(),bottomZ}
  },
  intrusion: (stock, move, cutter) => {const field=stock as ZDexelField;deferred.get(field)?.query(move,cutter);return cutter.kind==='vbit' ? vbitSweep(field,move,cutter,false,maximumTops.get(field)) : maxTraverseIntrusionBelowCeiling(field, move, cutter,maximumTops.get(field) ?? NaN,undefined,traverseTiles(field))},
  // Same deferred materialization as intrusion; the replay's top tiles prune the scan.
  roofExceeds: (stock, move, diameter, hop, z) => {const field=stock as ZDexelField,lazy=deferred.get(field);lazy?.query(move,{kind:'flat',diameter});return traverseRoofExceeds(field,move,diameter,hop,z,traverseTiles(field))},
  roofTopZ: (stock, move, diameter) => {const field=stock as ZDexelField,lazy=deferred.get(field);lazy?.query(move,{kind:'flat',diameter});return maxTraverseTopZ(field,move,diameter,traverseTiles(field))},
  // Architect 11-18: roofTopZ at every column centre of a window, read straight from the field
  // after one deferred query of the whole window (the cutting bridge's local stock copy).
  readTops: (stock, window, diameter, mask) => {
    const field=stock as ZDexelField,lazy=deferred.get(field),{minX,minY,nx,ny,cell}=window
    const out=new Float32Array(nx*ny).fill(NaN)
    if(!lazy) {
      for(let j=0;j<ny;j++)for(let i=0;i<nx;i++) if(!mask||mask[j*nx+i]) {
        const x=minX+(i+0.5)*cell,y=minY+(j+0.5)*cell
        out[j*nx+i]=maxTraverseTopZ(field,{x0:x,y0:y,z0:0,x1:x,y1:y,z1:0},diameter,traverseTiles(field))
      }
      return out
    }
    const radius=diameter/2
    lazy.queryRectangle(minX+0.5*cell-radius,minY+0.5*cell-radius,
      minX+(nx-0.5)*cell+radius,minY+(ny-0.5)*cell+radius)
    const R=diameter/2,r2=R*R,{top,bottom,originX,originY}=field,fc=field.cell
    for(let j=0;j<ny;j++)for(let i=0;i<nx;i++) {
      if(mask&&!mask[j*nx+i])continue
      const ax=minX+(i+0.5)*cell,ay=minY+(j+0.5)*cell
      // maxTraverseTopZ's own column range and centre test, for the point sweep at (ax, ay).
      const i0=Math.max(0,Math.floor((ax-R-originX)/fc-0.5)),i1=Math.min(field.nx-1,Math.ceil((ax+R-originX)/fc-0.5))
      const j0=Math.max(0,Math.floor((ay-R-originY)/fc-0.5)),j1=Math.min(field.ny-1,Math.ceil((ay+R-originY)/fc-0.5))
      // On the stock's own lattice the probe (half a cell wide) reaches one column centre at most:
      // every other centre lies at least a cell less this offset away, beyond the probe radius.
      // Read that column with the loop's own arithmetic; anywhere else, the loop below.
      const ki=Math.round((ax-originX)/fc-0.5),kj=Math.round((ay-originY)/fc-0.5)
      if(ki>=i0 && ki<=i1 && kj>=j0 && kj<=j1) {
        const wxOff=originX+(ki+0.5)*fc-ax,wyOff=originY+(kj+0.5)*fc-ay
        if(R+Math.abs(wxOff)<0.999*fc && R+Math.abs(wyOff)<0.999*fc) {
          const c=kj*field.nx+ki,t0=top[c]
          if(t0>bottom[c] && wxOff*wxOff+wyOff*wyOff<=r2)out[j*nx+i]=t0
          continue
        }
      }
      let best=Number.NEGATIVE_INFINITY
      for(let jj=j0;jj<=j1;jj++) {
        const wyOff=originY+(jj+0.5)*fc-ay,rowBase=jj*field.nx
        for(let ii=i0;ii<=i1;ii++) {
          const c=rowBase+ii,t0=top[c]
          if(!(t0>bottom[c]) || !(t0>best))continue
          const wxOff=originX+(ii+0.5)*fc-ax
          if(wxOff*wxOff+wyOff*wyOff<=r2)best=t0
        }
      }
      if(best!==Number.NEGATIVE_INFINITY)out[j*nx+i]=best
    }
    return out
  },
  // Board #32: the finish ride's part proof reads the Surface seam's triangle index.
  partTriangles: part => partTriangleIndex(part),
  remove: (stock, move, cutter) => {
    const field=stock as ZDexelField,lazy=deferred.get(field)
    if(cutter.kind==='vbit') {vbitSweep(field,move,cutter,true,maximumTops.get(field));return}
    if(lazy) {lazy.remove(move,cutter);return}
    removeSweep(field,move,cutter)
  },
  machinedSurface: (stock, move, diameter, excludeFinishedMaterial = false) => {
    const field=stock as ZDexelField, originalTop=originalTops.get(field) ?? field.originalBoxTopZ
    // Materialize preceding removal before consulting the immutable raw ceiling.
    const lazy=deferred.get(field)
    lazy?.query(move,{kind:'flat',diameter})
    // WO-7: the same columns and comparison as the former highest-top scan,
    // answered by the first unmachined witness and the replay's top tiles.
    const finished = excludeFinishedMaterial ? finishedFilters.get(field) : undefined
    return !hasStandingTopAtOrAbove(field,move,diameter,originalTop ?? -Infinity,traverseTiles(field),
      finished ? (x,y,top)=>finished(x,y,top,Math.min(move.z0,move.z1)) : undefined)
  },
  // Resolve the registry after manifest composition completes.
  isCutting: role => isStockCuttingRole(role),
  price, floorHop: resolveFloorHopMm,
  get intrusionToleranceMm() { return TRAVERSE_INTRUSION_TOLERANCE_MM },
})
