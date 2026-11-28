import { ZDexelField, removeSweep } from '../../../cam3d/stock'
import { beforeAll, expect, it } from 'vitest'
import { ensureEngineClipperReady, offsetOpenRound, difference, totalArea, offsetClosedTree } from '../../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import { planKeepDownRoute, type AdaptivePass, type FeatureResult } from '../../../lib/cam/adaptiveClearing2d/engine/processFeature'
import type { ToolpathMove } from '../../../types'
import { emitFeature } from '../../../lib/cam/adaptiveClearing2d/engine/emit'
import { estimatePassesMs, estimateRepositionMs, ridePasses, type RepositionTimeModel } from '../../../lib/cam/adaptiveClearing2d/engine/repositionTime'

beforeAll(ensureEngineClipperReady)

it('emits and prices approved cutting wall rides at feed while retaining protected transfer rapids', async () => {
  const { emitLevelPasses } = await import('../../../cam3d/rough/emit')
  const stock = ZDexelField.fromBox({minX:-4,minY:-4,maxX:24,maxY:4,minZ:-5,maxZ:2},0.1)
  const cutter = {kind:'flat' as const,diameter:1}
  const points = [{x:0,y:0},{x:20,y:0}]
  removeSweep(stock,{x0:0,y0:0,z0:0.1,x1:20,y1:0,z1:0.1},{...cutter,diameter:6.2})
  const wall = {kind:'wallfollow' as const,points}
  const transfer = {...wall,connectionReturn:true as const}
  const heights = {clearanceZ:10,retractZ:5,feedZ:4}
  const emitRide = (ride: typeof wall) => emitLevelPasses(ridePasses(ride),0.1,heights,{
    cursor:{...points[0],z:0.1},stock:stock.clone(),cutter,stockProven:true,toolRadius:0.5,floorHopMm:2.3,
  })
  const cutting = emitRide(wall)
  expect(cutting.length).toBeGreaterThan(0)
  expect(cutting.every(move=>move.t==='feed' && move.role==='cut' && move.z===0.1)).toBe(true)
  expect(emitRide(transfer).some(move=>move.t==='rapid')).toBe(true)
  const timing: RepositionTimeModel = {...model,ctx:{...model.ctx,floorHopMm:2.3},
    rough3d:{z:0.1,toolRadius:0.5,cutter,stockProven:true,materialTopZ:2,
      stock:{nx:stock.nx,ny:stock.ny,originX:stock.originX,originY:stock.originY,cell:stock.cell,tops:Array.from(stock.top),bottom:-5}}}
  expect(estimateRepositionMs(wall,timing)).toBeCloseTo(1200,6)
  expect(estimateRepositionMs(transfer,timing)).toBeLessThan(600)
})

it('plans a clear boundary route through a winding corridor instead of conceding a lift', () => {
  const track = [{x:0,y:0},{x:0,y:10},{x:10,y:10},{x:10,y:0},{x:20,y:0},{x:20,y:10}]
  const cleared = offsetOpenRound(track, 0.8, 0.01)
  const region = [[{x:-2,y:-2},{x:22,y:-2},{x:22,y:12},{x:-2,y:12}]]
  const standing = (route: typeof track) => totalArea(difference(offsetOpenRound(route, 0.5, 0.01), cleared)) > 0.001 ? route[0] : null
  const route = planKeepDownRoute(track[0], track[5], null, [], null, cleared,
    offsetClosedTree(region, 0), 0.5, 0.25, 0.01, 0.01, 70, null, undefined, standing)
  expect(route, 'a connected clear winding corridor needs a planned route, not a default lift').not.toBeNull()
  expect(standing(route!.points)).toBeNull()
  expect(route!.length).toBeLessThan(55)
})

const model: RepositionTimeModel = {
  rapidRate: 6000,
  ctx: {
    heights: {topZ:0,bottomZ:-10,feedZ:1,retractZ:5,clearanceZ:10}, stepdown:10, helixAngleDeg:10,
    feeds: {feedRate:1000,plungeRate:500,rampRate:500,leadInRate:1000,leadOutRate:1000,fastTraverseRate:6000,finishRate:1000},
  },
}

it('prices a return with the target machine slower Z rapid and acceleration', () => {
  // Since #1073 (no auto-plunge) a lift landing with no proof is unenterable and has no
  // finite price. This return lands back in its own cleared pocket: say so, as the planner
  // does, so the comparison is between two finite prices (Architect 11-14: no Infinity ties).
  const passes: AdaptivePass[] = [{type:'link' as const,jumpType:2 as const,clearAirLanding:true,points:[{x:0,y:0},{x:10,y:0}]}]
  const nominal = estimatePassesMs(passes, {x:0,y:0}, model)
  expect(Number.isFinite(nominal), 'a lift landing in cleared air has a finite price').toBe(true)
  const limited = estimatePassesMs(passes, {x:0,y:0}, {
    ...model,
    motion: {axisAccelerations:{x:100,y:100,z:10},maxVelocityMmMin:{x:6000,y:6000,z:120}},
  } as RepositionTimeModel)
  expect(limited, 'slow Z limits must change the lift price').toBeGreaterThan(nominal * 2)
})



it('prices the stock-proven low 3D flight instead of a nominal full-height retract', () => {
  const stock=ZDexelField.fromBox({minX:-2,minY:-2,maxX:12,maxY:2,minZ:-5,maxZ:2},0.1)
  for(const x of [0,10]) removeSweep(stock,{x0:x,y0:0,z0:0,x1:x,y1:0,z1:0},{kind:'flat',diameter:1.2})
  // Landing proved clear (see above): both prices finite, so the 0.75 ratio is a real comparison.
  const passes: AdaptivePass[]=[{type:'link',jumpType:2,clearAirLanding:true,points:[{x:0,y:0},{x:10,y:0}]}]
  const ctx={...model.ctx,heights:{topZ:2,bottomZ:0,feedZ:4,retractZ:5,clearanceZ:10}}
  const nominal=estimatePassesMs(passes,{x:0,y:0},{...model,ctx})
  expect(Number.isFinite(nominal),'the nominal full-height return has a finite price').toBe(true)
  const live=estimatePassesMs(passes,{x:0,y:0},{
    ...model,ctx,
    rough3d:{z:0,toolRadius:0.5,cutter:{kind:'flat',diameter:1},stockProven:true,materialTopZ:2,
      stock:{nx:stock.nx,ny:stock.ny,originX:stock.originX,originY:stock.originY,cell:stock.cell,tops:Array.from(stock.top),bottom:-5}},
  } as RepositionTimeModel)
  expect(live,'a proven low flight must be timed at its actual stock-dependent height').toBeLessThan(nominal*0.75)
})


it('emits and prices a proven 3D return as a rapid using the existing floor hop setting', async () => {
  const { emitLevelPasses } = await import('../../../cam3d/rough/emit')
  const stock = ZDexelField.fromBox({minX:-2,minY:-2,maxX:22,maxY:12,minZ:-5,maxZ:2},0.1)
  const cutter = {kind:'flat' as const,diameter:1}
  const route = [{x:0,y:0},{x:0,y:10},{x:20,y:10}]
  for(let i=1;i<route.length;i++) removeSweep(stock,{x0:route[i-1].x,y0:route[i-1].y,z0:0.1,x1:route[i].x,y1:route[i].y,z1:0.1},{...cutter,diameter:6.2})
  const passes: AdaptivePass[] = [{type:'loopback',points:route}]
  const heights = {clearanceZ:10,retractZ:5,feedZ:4}
  const moves = emitLevelPasses(passes,0.1,heights,{cursor:{x:0,y:0,z:0.1},stock,cutter,stockProven:true,toolRadius:0.5,floorHopMm:2.3})
  expect(moves.every(move=>move.t==='rapid'),'full-width clear returns use rapid, not cutting feed').toBe(true)
  expect(moves.length).toBeGreaterThan(2)
  expect(Math.max(...moves.map(move=>move.z))).toBeCloseTo(2.4)
  expect(moves.at(-1)!.z).toBe(0.1)
  const timing: RepositionTimeModel = {...model,ctx:{...model.ctx,floorHopMm:2.3},rough3d:{z:0.1,toolRadius:0.5,cutter,stockProven:true,materialTopZ:2,
    stock:{nx:stock.nx,ny:stock.ny,originX:stock.originX,originY:stock.originY,cell:stock.cell,tops:Array.from(stock.top),bottom:-5}}}
  expect(estimatePassesMs(passes,route[0],timing)).toBeLessThan(500)
})


it('keeps a real side gap around remaining stock and refuses a narrow corridor', async () => {
  const { planBoundaryReturn } = await import('../../../lib/cam/adaptiveClearing2d/engine/boundaryReturn')
  const { difference, intersection, offsetOpenRound, totalArea } = await import('../../../lib/cam/adaptiveClearing2d/engine/clipperEngine')
  const domain = [[{x:0,y:0},{x:30,y:0},{x:30,y:20},{x:0,y:20}]]
  const block = [[{x:12,y:0},{x:18,y:0},{x:18,y:13},{x:12,y:13}]]
  const cleared = difference(domain,block)
  const route = planBoundaryReturn({x:5,y:5},{x:25,y:5},cleared,domain,1,0.001,60,()=>true,1)
  expect(route).not.toBeNull()
  expect(totalArea(intersection(offsetOpenRound(route!.points,1.999,0.0001),block)),
    'the full tool plus the 1 mm side gap never enters remaining stock').toBe(0)
  const turns=route!.points.slice(1,-1).map((p,i)=>{
    const a=route!.points[i],b=route!.points[i+2]
    return Math.acos(Math.max(-1,Math.min(1,((p.x-a.x)*(b.x-p.x)+(p.y-a.y)*(b.y-p.y))
      /(Math.hypot(p.x-a.x,p.y-a.y)*Math.hypot(b.x-p.x,b.y-p.y)))))*180/Math.PI
  })
  expect(Math.max(...turns),'tangent lines and finely sampled arcs avoid sharp return vertices').toBeLessThan(10)
  const narrow = [[{x:12,y:0},{x:18,y:0},{x:18,y:17},{x:12,y:17}]]
  expect(planBoundaryReturn({x:5,y:5},{x:25,y:5},difference(domain,narrow),domain,1,0.001,60,()=>true,1),
    'a corridor narrower than tool plus side gaps is not a stay-down candidate').toBeNull()
})


it('retracts rather than squeezing a rapid through a channel without the side gap', async () => {
  const { emitLevelPasses } = await import('../../../cam3d/rough/emit')
  const stock=ZDexelField.fromBox({minX:-4,minY:-4,maxX:14,maxY:4,minZ:-5,maxZ:2},0.1)
  const route=[{x:0,y:0},{x:10,y:0}]
  const cutter={kind:'flat' as const,diameter:1}
  removeSweep(stock,{x0:0,y0:0,z0:0.1,x1:10,y1:0,z1:0.1},{...cutter,diameter:1.4})
  const moves=emitLevelPasses([{type:'loopback',points:route}],0.1,{clearanceZ:10,retractZ:5,feedZ:4},
    {cursor:{...route[0],z:0.1},stock,cutter,stockProven:true,toolRadius:0.5,floorHopMm:0.3})
  let previous={...route[0],z:0.1}
  const lateralHeights: number[]=[]
  for(const move of moves) {
    if(move.t==='rapid' && Math.hypot(move.x-previous.x,move.y-previous.y)>1e-6) lateralHeights.push(Math.min(move.z,previous.z))
    previous=move
  }
  expect(lateralHeights.length).toBeGreaterThan(0)
  expect(Math.min(...lateralHeights),'no low rapid squeezes between standing channel walls').toBeGreaterThan(2)
})

it('a raised clear return holds height through its last corner without repeated landings', async () => {
  const { emitLevelPasses }=await import('../../../cam3d/rough/emit')
  const { enforceTraverseSafety }=await import('../../../cam3d/rough/traverseSafety')
  const stock=ZDexelField.fromBox({minX:-4,minY:-4,maxX:14,maxY:8,minZ:-5,maxZ:2},0.1)
  const route=[{x:0,y:0},{x:9.6,y:0},{x:10,y:0.4}]
  const cutter={kind:'flat' as const,diameter:1}
  for(let i=1;i<route.length;i++)removeSweep(stock,{x0:route[i-1].x,y0:route[i-1].y,z0:0.1,x1:route[i].x,y1:route[i].y,z1:0.1},{...cutter,diameter:6.2})
  const initial={...route[0],z:0.1}
  const ir=emitLevelPasses([{type:'loopback',points:route}],0.1,{clearanceZ:10,retractZ:5,feedZ:4},
    {cursor:{...initial},stock,cutter,stockProven:true,toolRadius:0.5,floorHopMm:0.3})
  const safe=enforceTraverseSafety(ir,{stock:stock.clone(),cutter,stockProven:true,clearanceZ:10,materialTopZ:2,initialTip:initial})
  let previous=initial,descending=false,extraRise=false
  for(const m of safe.moves) {
    if(m.z<previous.z-1e-6)descending=true
    if(descending && m.z>previous.z+1e-6)extraRise=true
    previous=m
  }
  expect(extraRise,'a return lands only at its destination, never between boundary facets').toBe(false)
})

// Fable order 11-15 (was: "keeps a proved emitted return within 10% of its zero-removal
// flight"). A link is decided once, while planning. The emitter no longer swaps a proved
// stay-down return for a flight afterwards on a time estimate (the returnTimeMs hook is gone):
// the proved return is written as planned.
it('keeps a proved emitted return as planned; nothing swaps it for a flight after emission', () => {
  const points = [{x:0,y:0}, ...Array.from({length:21}, (_,i)=>{
    const y=-5+i*0.5
    return i%2===0 ? [{x:0,y},{x:20,y}] : [{x:20,y},{x:0,y}]
  }).flat(), {x:20,y:0}]
  const passes: AdaptivePass[] = [
    {type:'cut',points},
    {type:'loopback',points:[{x:20,y:0},{x:0,y:0}]},
    {type:'cut',points:[{x:0,y:0},{x:1,y:0}]},
  ]
  const feature = {startPoint:points[0],entries:[],passes,cleared:[],cutRegion:[],residual:[],
    stats:{passes:0,points:0,cacheHits:0,cacheMisses:0,residualArea:0,residualMaxInscribedR:0}} as FeatureResult
  // Owner 2026-11-20 / C10a: an obsolete after-emission price must not replace
  // a physically proved link. The legacy caller would demand a cheaper flight.
  const context = {...model.ctx,stepdown:2,floorHopMm:1,floorHopToolRadius:2,
    heights:{topZ:0,bottomZ:-2,feedZ:1,retractZ:5,clearanceZ:10},
    returnTimeMs: (route: ToolpathMove[]) => route.some(move=>move.role==='loop_back') ? 200 : 100,
  }
  const moves = emitFeature(feature, context)
  expect(moves.some(m=>m.role==='loop_back')).toBe(true)
  // The return stays below clearance: it was not replaced by a flight.
  const first = moves.findIndex(m=>m.role==='loop_back')
  expect(Math.max(...moves.slice(first-6, first+1).map(m=>m.z))).toBeLessThan(10)
  // Keeping a return cannot erase, add, or relabel the productive cuts.
  expect(moves.filter(m=>m.role==='cut').map(({x,y,z})=>({x,y,z}))).toEqual(
    [...points,{x:0,y:0},{x:1,y:0}].map(p=>({...p,z:-2})))
})
