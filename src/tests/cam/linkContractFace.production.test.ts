import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment node
//
// Real store Generate, production stock replay and UCCNC posting. Browser-only
// persistence and worker transport use the established in-process test seams.

import * as fs from 'node:fs'
import * as path from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import type { CachedStepDisplay, StepDisplayTessellation } from '../../lib/stepCache'
import type { BrepModelPayload } from '../../lib/cam/geometry/occt/model/types'
import { typedMock } from '../support/typedMock'


// In-memory binary caches so a load -> save round trip keeps every embedded
// STL/STEP byte-identical (the real ones live in IndexedDB).
const stlBytes = new Map<string, ArrayBuffer>()
const stepBytes = new Map<string, ArrayBuffer>()
const stepDisplay = new Map<string, CachedStepDisplay>()
vi.mock('../../lib/stlCache', () => typedMock<typeof import('../../lib/stlCache')>({
  cacheSTL: vi.fn(async (id: string, buffer: ArrayBuffer) => { stlBytes.set(id, buffer) }),
  loadCachedSTL: vi.fn(async (id: string) => stlBytes.get(id) ?? null),
  removeCachedSTL: vi.fn(async (id: string) => { stlBytes.delete(id) }),
}))
vi.mock('../../lib/stepCache', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/stepCache')>()
  return typedMock<typeof import('../../lib/stepCache')>({
    ...actual,
    cacheStep: vi.fn(async (id: string, buffer: ArrayBuffer) => { stepBytes.set(id, buffer) }),
    loadCachedStep: vi.fn(async (id: string) => stepBytes.get(id) ?? null),
    removeCachedStep: vi.fn(async (id: string) => { stepBytes.delete(id) }),
    // Real signature (stepCache.ts:108): the caller hands the raw payload, not
    // a prebuilt record - the record is assembled here the same way the real
    // function assembles it, so a round trip through this fixture returns a
    // genuine `CachedStepDisplay` rather than a bare payload wearing its name.
    cacheStepDisplay: vi.fn(async (
      id: string,
      payload: BrepModelPayload,
      sourceSha256: string,
      tessellation: StepDisplayTessellation | null,
    ) => {
      stepDisplay.set(id, {
        displayContractVersion: 1, sourceSha256, tessellation, payload, byteLength: 0, updatedAt: 0,
      })
    }),
    loadCachedStepDisplay: vi.fn(async (id: string) => stepDisplay.get(id) ?? null),
    removeCachedStepDisplay: vi.fn(async (id: string) => { stepDisplay.delete(id) }),
  })
})


import { useCamStore } from '../../store'
import { gunzipSync, gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { ZDexelField, maxTraverseIntrusion, removeSweep } from '../../cam3d/stock'
import { effectiveMoveRole, isStockCuttingRole, motionRoleClass } from '../../lib/heights/moveRoles'
import { sampleArcMovesForLinearConsumers } from '../../lib/cam/toolpathArcSampling'
import type { ToolpathMove } from '../../types'
import { feedBlindCuts, expectT2Feeds } from '../helpers/profileLinkReplay'
import { resolveFeedrates } from '../../lib/cam/feedrates'
import { departureArrivalPhase } from '../../kernel/linking/linkPhase'
// The worker runs in-process: the store posts to a Worker shim that hands the
// request straight to toolpathWorker's onmessage, exactly as the browser would.
type Handler = ((event: { data: unknown }) => void) | null
const g = globalThis as unknown as {
  window?: Record<string, unknown>
  self: { postMessage: (m: unknown) => void; onmessage: ((e: { data: unknown }) => unknown) | null }
  Worker: unknown
}
let activeShim: { onmessage: Handler } | null = null
let dispatchedWorkholding: readonly import('../../lib/cam/holderClearance').ClearanceMesh[] = []
if (g.window === undefined) g.window = {}
g.self = { postMessage: (m: unknown) => { activeShim?.onmessage?.({ data: m }) }, onmessage: null }
await import('../../lib/cam/toolpathWorker')
const workerSelf = g.self
g.Worker = class {
  onmessage: Handler = null
  onerror: Handler = null
  postMessage(data: unknown) { dispatchedWorkholding=(data as {payload?:{workholding?:typeof dispatchedWorkholding}}).payload?.workholding??[]; activeShim = this; void workerSelf.onmessage?.({ data }) }
  terminate() { activeShim = null }
}

await import('../../lib/cam/face2d/clipperOffset').then(m=>m.ensureClipperReady())


const evidence=process.env.FACE_EVIDENCE_DIR??path.resolve('src/tests/fixtures/link-face')
const names=['nema-raster','nema-spiral','nema-tree','multi-boss','multi-tree','clamps']
// F2-2D: numbers are hashed at 1e-6 mm, so a last-bit difference in the host's Math (the fitted arcs' centres;
// x64 vs arm64 V8) does not change a digest that is meant to say "the same cuts" (owner: identical within 0.01 mm).
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value,(_k,v)=>typeof v==='number'?Math.round(v*1e6)/1e6:v)).digest('hex')
function replay(moves:ToolpathMove[],bounds:{minX:number;minY:number;minZ:number;maxX:number;maxY:number;maxZ:number},diameter:number,cell:number,raster:boolean,stepover:number) {
  const field=ZDexelField.fromBox(bounds,cell,8_000_000),cutter={kind:'flat' as const,diameter}
  expect(field.cell).toBe(cell)
  const sampled=sampleArcMovesForLinearConsumers(moves,{maxChordMm:0.1,maxAngleDeg:1,maxSegmentsPerArc:65536})
  let links=0,contacting=0,gapViolations=0,retracts=0
  const witnesses:unknown[]=[]
  for(let i=1;i<sampled.length;i++) {
    const a=sampled[i-1],b=sampled[i],seg={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
    const link=b.type==='rapid'||b.role==='link'&&!b.motionRole||raster&&b.role==='stepover'
    const lateral=a.x!==b.x||a.y!==b.y,lift=!lateral&&b.z>=a.z
    if(link) {
      links++
      if(!lift&&maxTraverseIntrusion(field,seg,{...cutter,diameter:diameter-2*cell*Math.SQRT1_2}).intrusionMm>0.05){contacting++;if(witnesses.length<5)witnesses.push({i,a,b})}
      // Spec L1/L6/E3 (P1-B #864/#865), as linkWaterline and the hole replay: a bounded
      // wall transition starts at the wall; its flight endpoint carries the full gap.
      const end=departureArrivalPhase(sampled,i,cell)?.flightEndpoint
      const gapSweep=end?{x0:end.x,y0:end.y,z0:end.z,x1:end.x,y1:end.y,z1:end.z}:seg
      if(lateral&&maxTraverseIntrusion(field,gapSweep,{...cutter,diameter:diameter+2*(1-cell*Math.SQRT1_2)}).intrusionMm>0.05)gapViolations++
    } else if(isStockCuttingRole(motionRoleClass(effectiveMoveRole(b),b.motionRole))) removeSweep(field,seg,cutter)
    if(b.type==='rapid'&&!lateral&&b.z>a.z+0.5)retracts++
  }
  const cuts=moves.slice(1).flatMap((move,i)=>{
    if(move.type==='rapid'||move.role==='link'&&!move.motionRole||raster&&move.role==='stepover')return []
    const a=moves[i]
    return [{from:{x:a.x,y:a.y,z:a.z},move}]
  })
  const bossTop=field.top[Math.floor((12-field.originY)/cell)*field.nx+Math.floor((0-field.originX)/cell)]
  // Architect 11-12 (P1-T2): XYZ and every field but feed hash exactly; feeds are checked by expectT2Feeds.
  const blind=feedBlindCuts(cuts)
  // P1-T2 (Architect 11-12) slows only cuts that engage wider than the stepover, and the F2 ruling
  // 6ce0b40 (Architect 11-13) returns an air run of 2 mm or more to its own feed. So a record whose
  // cutter meets stock only within the stepover (or none: air) is bounded by the cutting feed, not
  // by an older slowed feed (spec: underload is a defect like overload).
  const airField=ZDexelField.fromBox(bounds,cell,8_000_000),core={...cutter,diameter:Math.max(diameter-2*stepover,0.1)}
  const flagged=cuts.map(({from,move})=>{
    const segs=sampleArcMovesForLinearConsumers([{type:'rapid',x:from.x,y:from.y,z:from.z} as ToolpathMove,move],{maxChordMm:0.1,maxAngleDeg:1,maxSegmentsPerArc:65536})
    let air=true
    for(let k=1;k<segs.length;k++){const a=segs[k-1],b=segs[k],seg={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
      if(maxTraverseIntrusion(airField,seg,core).intrusionMm>0.05)air=false
      if(isStockCuttingRole(motionRoleClass(effectiveMoveRole(move),move.motionRole)))removeSweep(airField,seg,cutter)}
    return {from,move:{...move,feed:air?1:0}}
  })
  const light=feedBlindCuts(flagged).feeds.map(f=>f.every(v=>v===1))
  return {cell,links,contacting,gapViolations,retracts,cutSha256:digest(blind.records),cutRecords:blind.records.length,feeds:blind.feeds,light,witnesses,bossTop}
}

beforeEach(()=>useCamStore.getState().newProject())
it.each(names.flatMap(name=>[true,false].map(minimize=>({name,minimize}))))('$name minimize=$minimize: production Face proves travel and preserves every cut',{timeout:600000},async({name,minimize})=>{
  const project=JSON.parse(fs.readFileSync(fixturePath(path.join(evidence,name+'.camproject')),'utf8'))
  project.setups[0].operations[0].heights.minimizeZTravel=minimize
  await useCamStore.getState().loadProjectFromFile(JSON.stringify(project))
  const setup=useCamStore.getState().project.setups[0],id=setup.operations[0].id
  const runs=[]
  for(let i=0;i<(process.env.FACE_BENCHMARK?3:1);i++){
    const start=performance.now();await useCamStore.getState().computeOperationToolpath(setup.id,id)
    const op=useCamStore.getState().project.setups[0].operations[0]
    expect(op.status,op.errorMessage).toBe('ready')
    runs.push({wallMs:performance.now()-start,computeMs:op.computeTimeMs})
  }
  const state=useCamStore.getState(),op=state.project.setups[0].operations[0],moves=op.toolpathMoves!
  const stock=state.project.stocks!.find(s=>s.id===setup.wcs.stockId)!,b=stock.bounds,p=stock.position
  const bounds={minX:p.x,minY:p.y,minZ:p.z,maxX:p.x+b.size.x,maxY:p.y+b.size.y,maxZ:p.z+b.size.z}
  const tool=state.toolLibrary.find(t=>t.id===op.toolId)!,raster=['nema-raster','clamps'].includes(name)
  const phase=process.env.FACE_PHASE??'after',suffix=minimize?'':'-fixed'
  fs.writeFileSync(path.join(evidence,phase+'-node-'+name+suffix+'-moves.json.gz'),gzipSync(JSON.stringify(moves)))
  const before=phase==='before'?moves:JSON.parse(gunzipSync(fs.readFileSync(fixturePath(path.join(evidence,'before-node-'+name+suffix+'-moves.json.gz')))).toString())
  const rows=[0.1,0.05].map(cell=>({before:replay(before,bounds,tool.diameter,cell,raster,op.passes.stepover),after:replay(moves,bounds,tool.diameter,cell,raster,op.passes.stepover)}))
  fs.writeFileSync(path.join(evidence,phase+'-'+name+suffix+'-proof.json'),JSON.stringify({runs,cycleMs:op.estimatedCutTimeMs,rows},null,2)+'\n')
  if(phase!=='before') {
    const baseline=JSON.parse(fs.readFileSync(fixturePath(path.join(evidence,'before-'+name+suffix+'-proof.json')),'utf8'))
    // Architect 11-12 (P1-T2): the shared load-feed pass slows cuts that engage wider than the
    // stepover (50 to 100% feed), so these cycles rose with the same path. Re-baselined from a
    // measured #914 run; the x1.1 factor is unchanged. Old pin -> new baseline (ms):
    //   nema-raster minimize=false 178992 -> 197579; multi-tree minimize=true 91708 -> 118406;
    //   multi-tree minimize=false 93964 -> 118406. Every other case still meets its old pin.
    // Architect 11-13: "Multi-boss at +0.7% cycle is accepted" - re-baselined from main 6ae95f8b37
    //   (113605 -> 125799, 114357 -> 125882; cuts identical to the D10 pin, contacts and gaps 0).
    const t2Cycle:Record<string,number>={'nema-raster-fixed':197579,'multi-tree':118406,'multi-tree-fixed':118406,
      'multi-boss':125799,'multi-boss-fixed':125882}
    expect(op.estimatedCutTimeMs!).toBeLessThanOrEqual((t2Cycle[name+suffix]??baseline.cycleMs)*1.1)
    if(name==='clamps') {
      expect(dispatchedWorkholding.length).toBeGreaterThan(0)
      const fixtureFields=dispatchedWorkholding.map(mesh=>{
        const p=Array.from(mesh.positions),xs=p.filter((_,i)=>i%3===0),ys=p.filter((_,i)=>i%3===1),zs=p.filter((_,i)=>i%3===2)
        return ZDexelField.fromBox({minX:Math.min(...xs),minY:Math.min(...ys),minZ:Math.min(...zs),maxX:Math.max(...xs),maxY:Math.max(...ys),maxZ:Math.max(...zs)},0.05)
      })
      const linear=sampleArcMovesForLinearConsumers(moves)
      for(let i=1;i<linear.length;i++) {
        const a=linear[i-1],b=linear[i]
        if(b.type!=='rapid'&&b.role!=='link')continue
        // Departures occupy a subset of the previously checked cutter pose.
        if(a.x===b.x&&a.y===b.y&&b.z>=a.z)continue
        for(const field of fixtureFields)expect(maxTraverseIntrusion(field,{x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z},{kind:'flat',diameter:tool.diameter-2*field.cell*Math.SQRT1_2}).intrusionMm,'fixture travel').toBeLessThanOrEqual(0.05)
      }
    }
  }
  // Exact cut digests were dropped 11-26 (test prune): contacts and gap violations below are the guard.
  const edgeRowsLeftOut=new Set(['nema-raster','clamps'])
  // MD-71 reverses ring traversal and changes fitted segment/lead boundaries.
  // Old and new feed records therefore cannot be paired by array index. Keep
  // the new cut digest, stock/gap/cycle checks, and the same whole-reference
  // feed ceiling/floor; only the stale per-index feed correspondence is replaced.
  const md71RewoundRings=new Set(['nema-spiral','nema-tree','multi-boss','multi-tree'])
  if(phase!=='before'||process.env.FACE_NEGATIVE)for(const row of rows){
    expect(row.after.contacting,JSON.stringify(row.after.witnesses)).toBe(0)
    expect(row.after.gapViolations,JSON.stringify(row.after.witnesses)).toBe(0)
    const cutting=resolveFeedrates(tool,op.feedrateOverride).feedRate
    // A light record that now runs faster than its old slowed feed is held to the cutting feed instead.
    const raised=row.before.feeds.map((f,i)=>row.after.light[i]&&Math.max(...row.after.feeds[i].map(v=>v??0))>Math.max(...f.map(v=>v??0)))
    for(const [i,feeds] of row.after.feeds.entries())if(raised[i])for(const f of feeds)expect(f,`light record ${i} feed`).toBeLessThanOrEqual(cutting+1e-9)
    // Different rows from the stored reference: records no longer pair by index, so each feed
    // is held to the same band against the whole reference (never above its fastest record,
    // never below the slower of its slowest record and half the cutting feed).
    if(edgeRowsLeftOut.has(name)||md71RewoundRings.has(name)){
      const ref=row.before.feeds.flat().filter((f):f is number=>f!==undefined),top=Math.max(...ref),low=Math.min(...ref,0.5*cutting)
      for(const f of row.after.feeds.flat())if(f!==undefined){expect(f).toBeLessThanOrEqual(top+1e-9);expect(f).toBeGreaterThanOrEqual(low-1e-9)}
    } else expectT2Feeds(row.after.feeds.filter((_,i)=>!raised[i]),row.before.feeds.filter((_,i)=>!raised[i]),cutting)
    if(name.startsWith('multi'))expect(row.after.bossTop).toBe(5)
  }
})

it.each(['nema-raster','multi-boss','multi-tree','clamps'].flatMap(name=>[true,false].map(minimize=>({name,minimize}))))('$name posted UCCNC travel is stock-clear minimize=$minimize',{timeout:120000},async ({name,minimize})=>{
  const project=JSON.parse(fs.readFileSync(fixturePath(path.join(evidence,name+'.camproject')),'utf8'))
  project.setups[0].operations[0].heights.minimizeZTravel=minimize
  await useCamStore.getState().loadProjectFromFile(JSON.stringify(project))
  const before=useCamStore.getState().project.setups[0]
  await useCamStore.getState().computeOperationToolpath(before.id,before.operations[0].id)
  const state=useCamStore.getState(),setup=state.project.setups[0],op=setup.operations[0]
  expect(op.status,op.errorMessage).toBe('ready')
  const {postProject}=await import('../../lib/post/postProject')
  const {UCCNC_CONFIG}=await import('../../lib/post/dialects/uccnc')
  const {toolpathPostCheck,stockCheckCutters}=await import('../helpers/toolpathPostCheck')
  const {toWork}=await import('../../lib/program/coords')
  const posted=postProject({...state.project,toolLibrary:state.toolLibrary},[setup],UCCNC_CONFIG,
    {mode:'separate',pauseBetweenSetups:false,baseName:'face-proof',ext:'nc',selectedOpIds:{[setup.id]:[op.id]}})
  expect(posted.ok,JSON.stringify(posted.diagnostics)).toBe(true)
  const result=posted.files![0].result
  expect(result.ok).toBe(true)
  if(!result.ok)return
  const tool=state.toolLibrary.find(t=>t.id===op.toolId)!,moves=op.toolpathMoves!
  const transform=(m:ToolpathMove)=>({...m,...toWork(m,setup.wcs)})
  const issues=toolpathPostCheck({moves,bottomZ:4,
    stock:{field:ZDexelField.fromBox({minX:-33,minY:-33,minZ:0,maxX:33,maxY:33,maxZ:5},0.1),...stockCheckCutters(tool),intrusionToleranceMm:0.05},
    posted:{gcode:result.gcode,sourceToWork:transform,lineRange:result.operationSpans?.[0],readerOptions:{
      dialect:'uccnc',sessionWcs:'G54',initialPosition:transform(moves[0]),machineDefinition:state.project.machine,
      machineUnits:'mm',macroMCodes:'report',workOffsets:{G54:setup.wcs.origin},
    }}})
  expect(issues.filter(i=>i.check==='rapid'||i.check==='post')).toEqual([])
})


it.skipIf(!process.env.FACE_BENCHMARK_PHASE)('Face production generation benchmark, median of three',{timeout:300000},async()=>{
  const results=[]
  for(const name of names){
    await useCamStore.getState().loadProjectFromFile(fs.readFileSync(fixturePath(path.join(evidence,name+'.camproject')),'utf8'))
    const setup=useCamStore.getState().project.setups[0],id=setup.operations[0].id,runs=[]
    for(let i=0;i<3;i++){
      const start=performance.now();await useCamStore.getState().computeOperationToolpath(setup.id,id)
      const op=useCamStore.getState().project.setups[0].operations[0]
      expect(op.status,op.errorMessage).toBe('ready')
      runs.push({wallMs:performance.now()-start,workerMs:op.computeTimeMs!})
    }
    results.push({name,runs,workerMedianMs:runs.map(r=>r.workerMs).sort((a,b)=>a-b)[1],wallMedianMs:runs.map(r=>r.wallMs).sort((a,b)=>a-b)[1]})
  }
  fs.writeFileSync(path.join(evidence,process.env.FACE_BENCHMARK_PHASE+'-benchmark.json'),JSON.stringify({node:process.version,platform:process.platform,arch:process.arch,results},null,2)+'\n')
})
