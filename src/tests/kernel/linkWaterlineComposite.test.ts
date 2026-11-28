import { linkFinishProgram } from '../../kernel/linking/linkProgram'
import { planNonCuttingLink } from '../../kernel/linking/nonCuttingLink'
import { expect, it, vi } from 'vitest'
import { linkRuntime } from '../../kernel/linking/runtime'
import * as linkPlanner from '../../kernel/linking/nonCuttingLink'
import { remainingAfterProgram } from '../../lib/cam/operationManifest'
import type { IrMove } from '../../cam3d/ir/types'
import { ZDexelField, maxTraverseIntrusion } from '../../cam3d/stock'
import { linkFaceMoves } from '../../kernel/linking/faceLinker'
import { irToToolpathMoves } from '../../cam3d/ir/toToolpathMoves'

function waterlineWall() {
  // #1468 tray failure, reduced to one three-leg transfer and its cutting entry.
  // Keep the captured tangent column and lattice phase at the arrival. A wall
  // around the shaft clearance prevents an unrelated sideways escape; final
  // replay's smaller removal cutter leaves the tangent column taller.
  const cell=0.2283684102497541
  const bounds={minX:-12,minY:-3.5100562013709293,minZ:-18,maxX:12,maxY:42,maxZ:7}
  const field=ZDexelField.fromBox(bounds,cell)
  for(let j=0;j<field.ny;j++)for(let i=0;i<field.nx;i++) {
    const radius=Math.hypot(bounds.minX+(i+0.5)*cell,bounds.minY+(j+0.5)*cell)
    field.top[j*field.nx+i]=radius>=3.2&&radius<8?2:j===28?-13.696626663208008:-17
  }
  const motion={rapidRate:8000,feedRate:800,plungeRate:200,floorHopMm:0.3}
  const context={stockBounds:bounds,remaining:{bounds,nx:field.nx,ny:field.ny,resolutionMm:cell,topZ:field.top,bottomZ:-18},motion}
  const cutter={kind:'ball' as const,diameter:6}
  const heights={clearanceZ:22,retractZ:12,feedZ:7.5,materialTopZ:7}
  const from={x:0,y:37.69999924302104,z:-16.975},arrival={x:0,y:0,z:-16}
  const program:IrMove[]=[{...from,t:'feed',role:'cut'},
    {...from,z:22,t:'rapid',role:'rapid'},{...arrival,z:22,t:'rapid',role:'rapid'},
    {...arrival,t:'rapid',role:'rapid'},
    {x:0,y:0,z:-16.375,t:'feed',role:'plunge'},
    {x:0.1,y:0,z:-16.375,t:'feed',role:'cut'}]
  return {field,motion,context,cutter,heights,program}
}

it('keeps the proved landing when a retract is priced faster beside a Waterline wall',()=>{
  const {field,context,cutter,heights,program}=waterlineWall()
  const linked=linkFinishProgram(program,heights,cutter,context,undefined,undefined,{
    surface:xy=>new Float64Array(xy.length/2).fill(-17),rampAngleDeg:10,hop:{stepover:0.6},
  })
  const moves=irToToolpathMoves({moves:linked,meta:{strategyId:'waterline_3d',cutterId:'ball'}},
    {feedRate:800,plungeRate:200,rampRate:300,leadInRate:800,leadOutRate:800,finishRate:800})
  const finalTop=field.top.slice()
  for(let i=0;i<field.nx;i++)finalTop[28*field.nx+i]=-8.258771896362305
  const published=linkFaceMoves(moves,{context:{...context,remaining:{...context.remaining,topZ:finalTop}},cutter,removalCutter:cutter,
    clearanceZ:22,retractZ:12,materialTopZ:7,preserveTravel:true,preserveFinishedSurfaceGap:true,
    samples:i=>[moves[i-1],moves[i]],isCut:m=>m.role==='cut'||m.role==='lead_in'||m.role==='plunge'})
  expect(published.at(-1)).toMatchObject({x:0.1,y:0,z:-16.375,role:'cut'})
})

it('posts the proved lower route when the optional raised route refuses its stock proof',()=>{
  const {context,cutter,heights,program}=waterlineWall()
  const plan=linkPlanner.planNonCuttingLink
  // Fault-inject only the optional request's refusal. The lower route still
  // runs the production stock proof, feed conversion and final posting proof.
  const raised=vi.spyOn(linkPlanner,'planNonCuttingLink').mockImplementation(request=>{
    if(request.preserveRetract) throw new Error('link contract: the retract entry crosses remaining stock')
    return plan(request)
  })
  let linked:IrMove[]
  try {
    linked=linkFinishProgram(program,heights,cutter,context,undefined,undefined,{
      surface:xy=>new Float64Array(xy.length/2).fill(-17),rampAngleDeg:10,hop:{stepover:0.6},
    })
    expect(raised.mock.calls.some(([request])=>request.preserveRetract)).toBe(true)
  } finally { raised.mockRestore() }
  expect(Math.max(...linked.map(m=>m.z))).toBeLessThan(heights.clearanceZ)
  expect(linked.filter(m=>m.liftReason).map(m=>[m.liftReason,m.liftReasonDetail])).toEqual([
    ['no-proved-stay-down','floor hop: no stay-down route was proved'],
  ])
  const moves=irToToolpathMoves({moves:linked,meta:{strategyId:'waterline_3d',cutterId:'ball'}},
    {feedRate:800,plungeRate:200,rampRate:300,leadInRate:800,leadOutRate:800,finishRate:800})
  const posted=linkFaceMoves(moves,{context,cutter,removalCutter:cutter,
    clearanceZ:22,retractZ:12,materialTopZ:7,preserveTravel:true,preserveFinishedSurfaceGap:true,
    samples:i=>[moves[i-1],moves[i]],isCut:m=>m.role==='cut'||m.role==='lead_in'||m.role==='plunge'})
  expect(posted.at(-1)).toMatchObject({x:0.1,y:0,z:-16.375,role:'cut'})
})

it('keeps the proved lower route when it is five percent slower than the complete raised route',()=>{
  const {context,cutter,heights,program}=waterlineWall()
  // Known complete prices isolate L1's band at the shared seam. Stock proofs
  // still run normally; only the time service supplies the controlled prices.
  const price=vi.spyOn(linkRuntime(),'price').mockImplementation((_from,moves)=>
    moves.some(m=>m.z>=heights.clearanceZ)?1000:1050)
  let linked:IrMove[]
  try {
    linked=linkFinishProgram(program,heights,cutter,context,undefined,undefined,{
      surface:xy=>new Float64Array(xy.length/2).fill(-17),rampAngleDeg:10,hop:{stepover:0.6},
    })
  } finally { price.mockRestore() }
  expect(Math.max(...linked.map(m=>m.z))).toBeLessThan(heights.clearanceZ)
  expect(linked.some(m=>m.liftReason==='retract-faster')).toBe(false)
  expect(linked.at(-1)).toMatchObject({x:0.1,y:0,z:-16.375,role:'cut'})
})

const firstApproachProgram=():IrMove[]=>[
  {x:20,y:0,z:15,t:'rapid',role:'rapid'},
  {x:20,y:0,z:6,t:'rapid',role:'rapid'},
  {x:10,y:0,z:4,t:'feed',role:'lead_in'},
  {x:-3,y:0,z:2,t:'feed',role:'lead_in'},
  {x:20,y:0,z:2,t:'feed',role:'cut'},
  {x:20,y:0,z:15,t:'rapid',role:'rapid'},
]

it('approaches a finish pass vertically through proved open air instead of reversing an overhead ramp (E2, F2)',()=>{
  const bounds={minX:0,minY:-5,minZ:0,maxX:30,maxY:5,maxZ:5}
  const cutter={kind:'flat' as const,diameter:2}
  const program=firstApproachProgram()
  const result=linkFinishProgram(program,{clearanceZ:15,retractZ:10,feedZ:6,materialTopZ:5},cutter,
    {stockBounds:bounds,proofResolutionMm:.1,motion:{rapidRate:6000,feedRate:800,plungeRate:200,floorHopMm:.3}})
  const approach=result.slice(0,result.findIndex(m=>m.role==='cut'))
  expect(approach[0]).toMatchObject({x:-3,y:0,z:15})
  expect(approach.at(-1)).toMatchObject({x:-3,y:0,z:2})
  expect(approach.every(m=>m.x===-3&&m.y===0&&m.t==='rapid')).toBe(true)
  const stock=ZDexelField.fromBox(bounds,.1)
  for(let i=1;i<approach.length;i++) {
    const a=approach[i-1],b=approach[i]
    expect(maxTraverseIntrusion(stock,{x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z},
      {...cutter,diameter:4}).intrusionMm).toBeLessThanOrEqual(0)
  }
  expect(result.filter(m=>m.role==='cut')).toEqual(program.filter(m=>m.role==='cut'))
})

it('keeps the fed first entry when its start is in stock or an authored travel floor applies',()=>{
  const program=firstApproachProgram()
  const bounds={minX:0,minY:-5,minZ:0,maxX:30,maxY:5,maxZ:5}
  const heights={clearanceZ:15,retractZ:10,feedZ:6,materialTopZ:5}
  const cutter={kind:'flat' as const,diameter:2}
  const context={stockBounds:bounds,proofResolutionMm:.1,
    motion:{rapidRate:6000,feedRate:800,plungeRate:200,floorHopMm:.3}}

  const covered=linkFinishProgram(program,heights,cutter,{...context,stockBounds:{...bounds,minX:-10}})
  const approach=covered.slice(0,covered.findIndex(m=>m.role==='cut'))
  expect(approach.filter(m=>m.role==='lead_in')).toEqual(program.filter(m=>m.role==='lead_in'))
  expect(approach.some(m=>m.t==='rapid'&&m.x===-3&&m.y===0&&m.z<heights.clearanceZ)).toBe(false)

  // Main keeps this authored entry, including its feed vertices and final lift metadata.
  const unchanged=[...program.slice(0,-1),{...program.at(-1)!,
    liftReason:'end-of-op',liftReasonDetail:'final lift',liftProofCellMm:.1}]
  expect(covered).toEqual(unchanged)
  expect(linkFinishProgram(program,heights,cutter,{...context,minimumTravelZ:10})).toEqual(unchanged)
})

it('replays steep cutting entries and passes into shallow stock without crediting travel as removal',()=>{
  const bounds={minX:0,minY:0,minZ:0,maxX:30,maxY:20,maxZ:10}
  const initial=ZDexelField.fromBox(bounds,0.1)
  const context={remaining:{bounds,nx:initial.nx,ny:initial.ny,resolutionMm:initial.cell,topZ:initial.top,bottomZ:0},
    stockBounds:bounds,motion:{rapidRate:6000,feedRate:800,plungeRate:200,floorHopMm:0.3}}
  const cutter={kind:'flat' as const,diameter:4}
  const program:IrMove[]=[{x:5,y:5,z:15,t:'rapid',role:'rapid'},
    {x:5,y:5,z:2,t:'feed',role:'plunge'},{x:20,y:5,z:2,t:'feed',role:'cut'},
    {x:20,y:15,z:2,t:'feed',role:'link'}]
  const after=remainingAfterProgram(context,program,cutter)!
  expect(initial.top.every(z=>z===10)).toBe(true)
  const field=ZDexelField.fromColumnTops({originX:0,originY:0,nx:after.remaining!.nx,ny:after.remaining!.ny,cell:0.1},after.remaining!.topZ,0)
  const at=(x:number,y:number)=>maxTraverseIntrusion(field,{x0:x,y0:y,z0:3,x1:x,y1:y,z1:3},{kind:'flat',diameter:0.2}).intrusionMm
  expect(at(10,5)).toBeLessThanOrEqual(0)
  expect(at(20,12)).toBeGreaterThan(0) // link never removed stock
  const join=linkFinishProgram([{x:20,y:5,z:15,t:'feed',role:'cut'},
    {x:5,y:15,z:15,t:'rapid',role:'rapid'},{x:6,y:15,z:15,t:'feed',role:'cut'}],
    {clearanceZ:15,retractZ:15,feedZ:15},cutter,after)
  let a={x:20,y:5,z:15}
  for(const b of join) {
    expect(maxTraverseIntrusion(field,{x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z},{kind:'flat',diameter:6}).intrusionMm).toBeLessThanOrEqual(0)
    a=b
  }
  expect(a).toMatchObject({x:6,y:15,z:15})
})

it('family candidates obey the authored arrival floor and cannot introduce non-finite travel',()=>{
  const from={x:0,y:0,z:0},to={x:10,y:0,z:0}
  const stock=ZDexelField.fromBox({minX:-5,minY:-5,minZ:-2,maxX:15,maxY:5,maxZ:-1},0.1)
  const retract:IrMove[]=[{...from,z:10,t:'rapid',role:'rapid'},
    {...to,z:10,t:'rapid',role:'rapid'},{...to,z:6,t:'rapid',role:'rapid'},
    {...to,t:'feed',role:'plunge'}]
  const result=planNonCuttingLink({from,to,stock,cutter:{kind:'flat',diameter:2},retract,
    retractTravelCount:3,clearanceZ:10,minimumArrivalZ:5,
    machine:{rapidRate:6000,feedRate:1000,plungeRate:300,floorHopMm:0},
    candidates:[{moves:[{...to,t:'rapid',role:'rapid'}],resumeEntryAt:4},
      {moves:[{...from,x:NaN,t:'rapid',role:'rapid'},retract[2]],resumeEntryAt:3}]})
  expect(result.moves.at(-1)!.z).toBeGreaterThanOrEqual(5)
  expect(result.moves.every(m=>[m.x,m.y,m.z].every(Number.isFinite))).toBe(true)
})

it('uses a proved Feed-height arrival rather than feeding air down from Clearance on a rejected wall chord',()=>{
  const program:IrMove[]=[{x:0,y:0,z:15,t:'rapid',role:'rapid'},
    {x:0,y:0,z:10,t:'rapid',role:'rapid'},{x:0,y:0,z:2,t:'feed',role:'plunge'},
    {x:5,y:0,z:2,t:'feed',role:'cut'},{x:5.5,y:0,z:2,t:'feed',role:'stepover'},
    {x:10,y:0,z:2,t:'feed',role:'cut'},{x:10,y:0,z:15,t:'rapid',role:'rapid'}]
  const result=linkFinishProgram(program,{clearanceZ:15,retractZ:10,feedZ:10,materialTopZ:5},
    {kind:'flat',diameter:2},{stockBounds:{minX:-5,minY:-5,minZ:0,maxX:15,maxY:5,maxZ:5},
      minimumTravelZ:10,motion:{rapidRate:6000,feedRate:800,plungeRate:200,floorHopMm:0.3}})
  const cutIndices=result.flatMap((m,i)=>m.role==='cut'?[i]:[])
  const between=result.slice(cutIndices[0]+1,cutIndices[1])
  expect(Math.max(...between.map(m=>m.z))).toBeLessThanOrEqual(10.3)
  expect(result[cutIndices[1]-1]).toMatchObject({x:5.5,y:0,z:2})
  expect(result[cutIndices[1]]).toMatchObject({x:10,y:0,z:2,role:'cut'})
})

// P1-70: a bull replays its cuts like flat and ball (bullStayDownLinking.p170.test.ts).
it.each([{kind:'vbit' as const,diameter:4,angleFromAxisDeg:30}])('keeps unsupported detailed replay profiles on the conservative stock envelope: $kind',cutter=>{
  const context={stockBounds:{minX:-5,minY:-5,minZ:0,maxX:15,maxY:5,maxZ:5},
    motion:{rapidRate:6000,feedRate:800,plungeRate:200,floorHopMm:0.3}}
  const program:IrMove[]=[{x:0,y:0,z:15,t:'rapid',role:'rapid'},
    {x:0,y:0,z:10,t:'rapid',role:'rapid'},{x:0,y:0,z:2,t:'feed',role:'plunge'},
    {x:5,y:0,z:2,t:'feed',role:'cut'},{x:5.5,y:0,z:2,t:'feed',role:'stepover'},
    {x:10,y:0,z:2,t:'feed',role:'cut'},{x:10,y:0,z:15,t:'rapid',role:'rapid'}]
  const result=linkFinishProgram(program,{clearanceZ:15,retractZ:10,feedZ:10,materialTopZ:5},cutter,context)
  expect(result.some(m=>m.role==='stepover')).toBe(false)
  expect(result.filter(m=>m.role==='cut')).toHaveLength(2)
  expect(remainingAfterProgram(context,result,cutter)).toBe(context)
})
