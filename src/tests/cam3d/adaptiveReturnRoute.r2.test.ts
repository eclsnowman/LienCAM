// A controlled stock field isolates the adaptive-emitter / shared-link handoff.
// Application coverage remains WO-3037 / WO-3471's real Generate fixtures.
import { expect, it } from 'vitest'
import { emitLevelPasses } from '../../cam3d/rough/emit'
import { maxTraverseIntrusion, removeSweep, ZDexelField } from '../../cam3d/stock'
import type { IrMove } from '../../cam3d/ir/types'
import { TRAVERSE_INTRUSION_TOLERANCE_MM } from '../../cam3d/rough/traverseSafety'
import { smoothAdaptiveIr } from '../../cam3d/rough/smoothPath'
import { irToToolpathMoves } from '../../cam3d/ir/toToolpathMoves'
import { NonCuttingReturnRefusal } from '../../cam3d/rough/entryRefusal'
import { collapsePolyline } from '../../lib/post/arcfit'
import { estimatePassesMs, snapshotReturnStock } from '../../lib/cam/adaptiveClearing2d/engine/repositionTime'

it('routes a raised adaptive return beside standing stock through the shared contract', () => {
  const stock=ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:40,maxY:40,maxZ:16},0.1)
  const cutter={kind:'flat' as const,diameter:4}
  for(const [x0,y0,x1,y1] of [[5,5,30,5],[30,5,30,30]]) {
    removeSweep(stock,{x0,y0,z0:12,x1,y1,z1:12},{kind:'flat',diameter:10})
  }
  const from={x:5,y:8,z:12},to={x:28,y:30}
  const moves=emitLevelPasses([{type:'loopback',points:[from,{x:28,y:8},to]}],12,
    {clearanceZ:25,retractZ:20,feedZ:17},{
      cursor:{...from},stock,cutter,toolRadius:2,stockProven:true,floorHopMm:0.3,
      linkMotion:{rapidRate:5000,feedRate:900,plungeRate:300,floorHopMm:0.3,maxVelocityMmMin:{z:120}},
    })
  expect(moves.some(m=>m.t==='rapid'&&m.x!==from.x)).toBe(true)
  expect(Math.max(...moves.map(m=>m.z))).toBeLessThanOrEqual(13)
  expect(moves.at(-1)).toMatchObject({...to,z:12})
  let previous: {x:number;y:number;z:number}=from
  for(const move of moves) {
    const lateral=move.t==='rapid'&&(move.x!==previous.x||move.y!==previous.y)
    const envelope=lateral?{...cutter,diameter:cutter.diameter+2*(1+stock.cell*Math.SQRT1_2)}:cutter
    expect(maxTraverseIntrusion(stock,{x0:previous.x,y0:previous.y,z0:previous.z,
      x1:move.x,y1:move.y,z1:move.z},envelope).intrusionMm).toBeLessThanOrEqual(TRAVERSE_INTRUSION_TOLERANCE_MM)
    previous=move
  }
  // Every move was proved before any removal. Replaying travel cannot create
  // the clearance it was supposed to have at its departure.
  expect(moves.every((m: IrMove)=>m.role==='rapid'||m.role==='link')).toBe(true)
  for(const move of moves.filter(m=>m.t==='feed')){expect(move.f).toBe(5000);expect(move.z).toBe(13)}
  const emitted: IrMove[]=[{...from,t:'feed',role:'cut',f:900},...moves]
  expect(smoothAdaptiveIr(emitted,0.05).moves).toEqual(emitted)
  const posted=irToToolpathMoves({moves:emitted,meta:{strategyId:'adaptive',cutterId:'controlled-stock'}})
  expect(collapsePolyline(posted,{arcTolerance:0.05,minArcRadius:0.2,maxArcRadius:100_000,minSweepDeg:3})).toEqual(posted)
  // Pricing reconstructs a value-only stock snapshot. It must retain the same
  // actual-machining witness and price the same low return, not a full retract.
  const feeds={feedRate:900,plungeRate:300,rampRate:300,leadInRate:900,leadOutRate:900,fastTraverseRate:5000,finishRate:900}
  const snapshot=structuredClone(snapshotReturnStock(stock))
  expect(snapshot.originalBoxTopZ).toBe(16)
  const ms=estimatePassesMs([{type:'loopback',points:[from,{x:28,y:8},to]}],from,{
    rapidRate:5000,maxVelocityMmMin:{z:120},
    ctx:{heights:{topZ:16,bottomZ:12,clearanceZ:25,retractZ:20,feedZ:17},stepdown:4,helixAngleDeg:10,feeds,floorHopMm:0.3},
    rough3d:{z:12,toolRadius:2,cutter,stockProven:true,materialTopZ:16,stock:snapshot},
  })
  let at=from,expectedMs=0
  for(const move of moves) {
    const length=Math.hypot(move.x-at.x,move.y-at.y,move.z-at.z)
    expectedMs+=Math.max(length/(move.t==='rapid'?5000:move.f!),Math.abs(move.z-at.z)/120)*60000
    at=move
  }
  expect(ms).toBeCloseTo(expectedMs,6)
})

it('preserves every certified return vertex through fitting', () => {
  const moves: IrMove[]=Array.from({length:13},(_,i)=>({
    t:'feed',x:10+2*Math.cos(i*Math.PI/24),y:10+2*Math.sin(i*Math.PI/24),z:12,
    role:'link',f:5000,preserveLinkGeometry:true,
  }))
  expect(smoothAdaptiveIr(moves,0.05).moves).toEqual(moves)
  const posted=irToToolpathMoves({moves,meta:{strategyId:'adaptive',cutterId:'certified-vertices'}})
  expect(collapsePolyline(posted,{arcTolerance:0.05,minArcRadius:0.2,maxArcRadius:100_000,minSweepDeg:3})).toEqual(posted)
})

it('does not replace a rejected low route with an unpriced floor-feed split', () => {
  const stock=ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:40,maxY:40,maxZ:16},0.1)
  const cutter={kind:'flat' as const,diameter:4}
  for(const [x0,y0,x1,y1]of [[5,5,30,5],[30,5,30,30]])
    removeSweep(stock,{x0,y0,z0:12,x1,y1,z1:12},{kind:'flat',diameter:10})
  const from={x:5,y:8,z:12},to={x:28,y:30}
  const moves=emitLevelPasses([{type:'loopback',points:[from,{x:28,y:8},to]}],12,
    {clearanceZ:25,retractZ:20,feedZ:17},{
      cursor:{...from},stock,cutter,toolRadius:2,stockProven:true,floorHopMm:0.3,
      linkMotion:{rapidRate:5000,feedRate:900,plungeRate:300,floorHopMm:0.3},
    })
  expect(Math.max(...moves.map(m=>m.z))).toBeGreaterThan(13)
  expect(moves.filter(m=>m.t==='feed'&&m.z<13)).toEqual([])
  expect(moves.at(-1)).toMatchObject({...to,z:12})
})

it('does not emit a misaligned marked wall return as a stock-cutting wall pass', () => {
  const stock=ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:40,maxY:40,maxZ:16},0.1)
  const cutter={kind:'flat' as const,diameter:4},from={x:5,y:8,z:12}
  removeSweep(stock,{x0:5,y0:8,z0:12,x1:8,y1:8,z1:12},cutter)
  expect(()=>emitLevelPasses([{type:'wallfollow',connectionReturn:true,points:[{x:6,y:8},{x:20,y:20}]}],12,
    {clearanceZ:25,retractZ:20,feedZ:17},{
      cursor:{...from},stock,cutter,toolRadius:2,stockProven:true,floorHopMm:0.3,
      linkMotion:{rapidRate:5000,feedRate:900,plungeRate:300},
    })).toThrow(NonCuttingReturnRefusal)
})

it('keeps a zero-hop clear feed only when its complete emitted time meets the flight bound', () => {
  const stock=ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:40,maxY:40,maxZ:16},0.1)
  const cutter={kind:'flat' as const,diameter:4}
  for(const [x0,y0,x1,y1]of [[5,5,30,5],[30,5,30,30]])
    removeSweep(stock,{x0,y0,z0:12,x1,y1,z1:12},{kind:'flat',diameter:10})
  const from={x:5,y:8,z:12},to={x:28,y:30}
  const passes=[{type:'loopback' as const,points:[from,{x:28,y:8},to]}]
  const run=(zRate:number)=>emitLevelPasses(passes,12,{clearanceZ:25,retractZ:20,feedZ:17},{
    cursor:{...from},stock,cutter,toolRadius:2,stockProven:true,floorHopMm:0,
    linkMotion:{rapidRate:5000,feedRate:900,plungeRate:300,floorHopMm:0,maxVelocityMmMin:{z:zRate}},
  })
  const fed=run(120)
  expect(fed.map(p=>[p.x,p.y,p.z])).toEqual([[28,8,12],[28,30,12]])
  expect(fed.every(p=>p.t==='feed'&&p.role==='link'&&p.preserveLinkGeometry)).toBe(true)
  expect(Math.max(...run(6000).map(p=>p.z))).toBeGreaterThan(12)
  // Below the unchanged .001 mm traverse tolerance is still a real bite.
  // Exact Link classification cannot grant stock-removal credit for it.
  for(let i=0;i<stock.top.length;i++)if(stock.top[i]===12)stock.top[i]=12.0005
  expect(Math.max(...run(120).map(p=>p.z))).toBeGreaterThan(12)
})
