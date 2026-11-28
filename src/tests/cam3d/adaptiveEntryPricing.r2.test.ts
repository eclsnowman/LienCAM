// Captured from the actual default Tray Generate failure. This control isolates
// its pricing-prefix bug; trayDefaultRough.wo3333 retains the application oracle.
import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { processFeature, type ProcessParams } from '../../lib/cam/adaptiveClearing2d/engine/processFeature'
import { ensureEngineClipperReady } from '../../lib/cam/adaptiveClearing2d/engine/clipperEngine'
import { emitLevelPasses } from '../../cam3d/rough/emit'
import { prepareReturnLandingProof, prepareRepositionStock, estimatePassesMs, snapshotReturnStock } from '../../lib/cam/adaptiveClearing2d/engine/repositionTime'
import { NonCuttingReturnRefusal } from '../../cam3d/rough/entryRefusal'
import { ZDexelField, removeSweep } from '../../cam3d/stock'
import { getEngagePoint } from '../../lib/cam/adaptiveClearing2d/engine/engagePoint'
import { createToolGeometry } from '../../lib/cam/adaptiveClearing2d/engine/toolGeometry'
// TO-REMOVE (11-14): 'pricing preserves the whole-visit skip without permitting an unproved descent'.
// Its tray fixture no longer has an entry without helix room: #1073 P1-T (Owner 11-13, no automatic
// plunge) gives those entries a ramp along the region edge (processFeature findRampEntry), so the
// whole-visit skip it guarded cannot arise here. The no-plunge refusal itself is covered by
// src/tests/kernel/entryFallback.p1t.test.ts.

it('continues along a side-entry frontier after the first descent point is refused',async()=>{
  await ensureEngineClipperReady()
  const tool=createToolGeometry(3,0.4,0.0125)
  const cleared=[[{x:-20,y:-20},{x:60,y:-20},{x:60,y:15},{x:-20,y:15}]]
  const bounds=[[{x:0,y:0},{x:40,y:0},{x:40,y:40},{x:0,y:40}]]
  const find=(acceptClear?: (p:{x:number;y:number})=>boolean)=>getEngagePoint(cleared,tool,3,
    tool.optimalCutAreaPerDist,0.1,0.4,bounds,0.0125,'climb',undefined,acceptClear)
  const first=find()!
  expect(first).not.toBeNull()
  expect(find(()=>true)).toEqual(first)
  const next=find(p=>Math.hypot(p.x-first.clearPoint.x,p.y-first.clearPoint.y)>0.3)!
  expect(next).not.toBeNull()
  expect(Math.hypot(next.clearPoint.x-first.clearPoint.x,next.clearPoint.y-first.clearPoint.y)).toBeGreaterThan(0.3)
})

it('rejects a contacting return during pricing while retaining the final emission refusal', () => {
  const data=JSON.parse(readFileSync('test_fixtures/adaptive-clearing/entry/tray-narrow-return.json', 'utf8'))
  const original=(data.params as ProcessParams).repositionTime!
  const stock=ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:40,maxY:40,maxZ:16},0.1)
  const cutter={kind:'flat' as const,diameter:4}
  const from={x:5,y:8,z:12},to={x:20,y:20}
  removeSweep(stock,{x0:5,y0:8,z0:12,x1:8,y1:8,z1:12},cutter)
  const passes=[{type:'loopback' as const,points:[from,to]}]
  const model={...original,ctx:{...original.ctx,floorHopMm:0.3},rough3d:{
    ...original.rough3d!,z:12,toolRadius:2,cutter,stockProven:true,materialTopZ:16,stock:snapshotReturnStock(stock),
  }}
  expect(estimatePassesMs(passes,from,model)).toBe(Infinity)
  expect(()=>emitLevelPasses(passes,12,model.ctx.heights,{
    cursor:{...from},stock,cutter,toolRadius:2,stockProven:true,floorHopMm:0.3,
    linkMotion:{rapidRate:model.rapidRate,feedRate:900,plungeRate:300},
  })).toThrow(NonCuttingReturnRefusal)
  for(const floorHopMm of [0,0.3])expect(()=>emitLevelPasses(passes,12,model.ctx.heights,{
    cursor:{...from},stock,cutter,toolRadius:2,stockProven:true,floorHopMm,
  })).toThrow(NonCuttingReturnRefusal)
})

it('bounds stock-offset work to the route budget without changing the proved route', async () => {
  const {planBoundaryReturn}=await import('../../lib/cam/adaptiveClearing2d/engine/boundaryReturn')
  const {capsulePath,difference,totalArea}=await import('../../lib/cam/adaptiveClearing2d/engine/clipperEngine')
  await ensureEngineClipperReady()
  const cleared=[[{x:0,y:0},{x:35,y:0},{x:35,y:35},{x:25,y:35},{x:25,y:10},{x:0,y:10}]]
  const domain=[[{x:-2000,y:-2000},{x:2000,y:-2000},{x:2000,y:2000},{x:-2000,y:2000}]]
  const a={x:10,y:5},b={x:30,y:25}
  const proves=(route:{x:number;y:number}[])=>route.every((p,i)=>i===0||totalArea(difference(capsulePath(route[i-1],p,2,0.01),cleared))<=1e-6)
  const bounded=planBoundaryReturn(a,b,cleared,domain,2,0.01,60,proves,1)
  const whole=planBoundaryReturn(a,b,cleared,domain,2,0.01,Infinity,proves,1)
  expect(bounded).not.toBeNull()
  expect(bounded).toEqual(whole)
  expect(proves(bounded!.points)).toBe(true)
})

it('uses a fitting minimum helix when the capacity bracket lands just below it', async () => {
  await ensureEngineClipperReady()
  for(const width of [6.411,6.414]) {
    const result=processFeature({boundary:[{x:0,y:0},{x:12,y:0},{x:12,y:width},{x:0,y:width}],holes:[]},{
      toolRadius:3,stepOver:0.4,tolerance:0.01,helixDiameter:3,stockToLeave:0,
      wallFinish:false,integralWallFollow:false,
    })
    const entry=result.passes.find(p=>p.type==='entry')
    expect(entry,`channel width ${width}`).toBeDefined()
    if(entry?.type==='entry') {
      expect(entry.mode,`channel width ${width}, radius ${entry.radius}`).toBe('helix')
      expect(entry.radius).toBeGreaterThanOrEqual(0.2)
    }
  }
})

it('keeps landing proof on its own physical prefix and includes an emitted exit ride', () => {
  const data=JSON.parse(readFileSync('test_fixtures/adaptive-clearing/entry/tray-narrow-return.json', 'utf8'))
  const original=(data.params as ProcessParams).repositionTime!
  const stock=ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:40,maxY:40,maxZ:16},0.1)
  const model={...original,ctx:{...original.ctx,heights:{...original.ctx.heights,clearanceZ:25,retractZ:20,feedZ:17,topZ:16,bottomZ:12}},rough3d:{
    ...original.rough3d!,z:12,toolRadius:2,cutter:{kind:'flat' as const,diameter:4},stockProven:true,
    materialTopZ:16,stock:snapshotReturnStock(stock),
  }}
  const passes=[{type:'entry' as const,mode:'helix' as const,point:{x:5,y:5},radius:1}]
  const domain=[[{x:0,y:0},{x:40,y:0},{x:40,y:40},{x:0,y:40}]]
  const beside={x:7,y:5}
  const before=prepareReturnLandingProof(model,passes,domain)!
  expect(before(beside)).toBe(false)
  const geometryOnly={rough3d:{...model.rough3d},ctx:{heights:model.ctx.heights,
    helixAngleDeg:model.ctx.helixAngleDeg,millingDirection:model.ctx.millingDirection}}
  const beforeWithoutRates=prepareReturnLandingProof(geometryOnly,passes,domain)!
  expect(beforeWithoutRates(beside)).toBe(false)
  // A small adjacent cutting wall lap opens this shaft before the return;
  // it cannot disappear from pricing or leak backward into an older proof.
  const exit={type:'wallfollow' as const,points:Array.from({length:33},(_,i)=>({
    x:7+Math.cos(i*Math.PI/16),y:5+Math.sin(i*Math.PI/16),
  }))}
  const afterExit=prepareReturnLandingProof(model,passes,domain,exit)!
  expect(afterExit(beside)).toBe(true)
  expect(prepareReturnLandingProof(geometryOnly,passes,domain,exit)!(beside)).toBe(true)
  expect(beforeWithoutRates(beside)).toBe(false)
  expect(before(beside)).toBe(false)
  prepareRepositionStock(model,passes,undefined,domain)
  expect(afterExit(beside)).toBe(true)
  prepareRepositionStock(model,[...passes,{type:'entry',mode:'helix',point:beside,radius:1}],undefined,domain)
  expect(before(beside)).toBe(false)
})
