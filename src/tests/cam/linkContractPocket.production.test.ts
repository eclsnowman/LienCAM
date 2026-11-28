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
import { expectT2Feeds, feedBlindCuts } from '../helpers/profileLinkReplay'
import {resolveFeedrates} from '../../lib/cam/feedrates'
import {auditUnmachinedTravel} from '../helpers/unmachinedTravelReplay'


vi.mock('../../kernel/linking/nonCuttingLink',async(importOriginal)=>{
  const actual=await importOriginal<typeof import('../../kernel/linking/nonCuttingLink')>()
  const {maxTraverseIntrusion}=await import('../../cam3d/stock')
  return typedMock<typeof import('../../kernel/linking/nonCuttingLink')>({...actual,planNonCuttingLink:(input:Parameters<typeof actual.planNonCuttingLink>[0])=>{
    try{return actual.planNonCuttingLink(input)}catch(error){
      if(process.env.POCKET_PROFILE)console.log('POCKET REJECT',JSON.stringify({actual:input.stock&&maxTraverseIntrusion(input.stock as ZDexelField,{x0:input.to.x,y0:input.to.y,z0:input.to.z,x1:input.to.x,y1:input.to.y,z1:input.to.z},input.cutter),from:input.from,to:input.to,retract:input.retract,clearedArrival:input.clearedArrival,cell:input.stock?.cell,materialTopZ:input.materialTopZ}))
      throw error
    }
  }})
})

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
// The worker runs in-process: the store posts to a Worker shim that hands the
// request straight to toolpathWorker's onmessage, exactly as the browser would.
type Handler = ((event: { data: unknown }) => void) | null
const g = globalThis as unknown as {
  window?: Record<string, unknown>
  self: { postMessage: (m: unknown) => void; onmessage: ((e: { data: unknown }) => unknown) | null }
  Worker: unknown
}
let activeShim: { onmessage: Handler } | null = null
if (g.window === undefined) g.window = {}
g.self = { postMessage: (m: unknown) => { activeShim?.onmessage?.({ data: m }) }, onmessage: null }
await import('../../lib/cam/toolpathWorker')
const workerSelf = g.self
g.Worker = class {
  onmessage: Handler = null
  onerror: Handler = null
  postMessage(data: unknown) { activeShim = this; void workerSelf.onmessage?.({ data }) }
  terminate() { activeShim = null }
}

await import('../../lib/cam/face2d/clipperOffset').then(m=>m.ensureClipperReady())


const evidence=process.env.POCKET_EVIDENCE_DIR??path.resolve('src/tests/fixtures/link-pocket')
const cases=['nema17','fixture','islands','multi-region','deep'].flatMap(name=>[true,false].map(minimize=>({name,minimize})))
beforeEach(()=>useCamStore.getState().newProject())


const digest=(segments:unknown[],exact=false)=>createHash('sha256').update(JSON.stringify(segments,(_key,value)=>!exact&&typeof value==='number'?Number(value.toFixed(9)):value)).digest('hex')
function replay(moves:ToolpathMove[],bounds:{minX:number;minY:number;minZ:number;maxX:number;maxY:number;maxZ:number},diameter:number,cell:number,exact=false) {
  const field=ZDexelField.fromBox(bounds,cell,8_000_000),cutter={kind:'flat' as const,diameter}
  expect(field.cell).toBe(cell)
  const sampled=sampleArcMovesForLinearConsumers(moves,{maxChordMm:0.1,maxAngleDeg:1,maxSegmentsPerArc:65536})
  let links=0,contacting=0,gapViolations=0,retracts=0
  const cuts:{from:{x:number;y:number;z:number};move:ToolpathMove}[]=[],witnesses:unknown[]=[]
  for(let i=1;i<sampled.length;i++) {
    const a=sampled[i-1],b=sampled[i],seg={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
    const link=b.type==='rapid'||b.role==='link'&&!b.motionRole||b.role==='fast_traverse'
    const lateral=a.x!==b.x||a.y!==b.y, lift=!lateral&&b.z>=a.z
    if(link) {
      links++
      if(!lift&&maxTraverseIntrusion(field,seg,{...cutter,diameter:diameter-2*cell*Math.SQRT1_2}).intrusionMm>0.05){contacting++;if(witnesses.length<5)witnesses.push({i,a,b})}
      if(lateral&&maxTraverseIntrusion(field,seg,{...cutter,diameter:diameter+2*(1-cell*Math.SQRT1_2)}).intrusionMm>0.05)gapViolations++
    }
    if(b.type==='rapid'&&!lateral&&b.z>a.z+0.5)retracts++
    if(isStockCuttingRole(motionRoleClass(effectiveMoveRole(b),b.motionRole)))removeSweep(field,seg,cutter)
  }
  // TOOLPATH-SPEC v2 L1/L2: entry air and empty advances may change. Ring
  // geometry is outside this order, so pin its complete original start poses.
  // The Chromium comparison below also retains the family stepover records.
  for(let i=1;i<moves.length;i++){
    const a=moves[i-1],b=moves[i]
    if(b.role!=='cut'&&b.role!=='finish')continue
    if(a.x===b.x&&a.y===b.y&&b.z>a.z)continue
    cuts.push({from:{x:a.x,y:a.y,z:a.z},move:b})
  }
  // Architect 11-12 (P1-T2): XYZ and every field but feed hash exactly; feeds are checked by expectT2Feeds.
  const blind=feedBlindCuts(cuts)
  return {links,contacting,unphasedGapContacts:gapViolations,retracts,cutSha256:digest(blind.records,exact),cutRecords:blind.records.length,feeds:blind.feeds,witnesses}
}

it.each(cases)('$name minimize=$minimize: production Pocket keeps cuts and proves every travel before removal',{timeout:600000},async ({name,minimize})=>{
  const project=JSON.parse(fs.readFileSync(fixturePath(path.join(evidence,name+'.camproject')),'utf8'))
  project.setups[0].operations[0].heights.minimizeZTravel=minimize
  await useCamStore.getState().loadProjectFromFile(JSON.stringify(project))
  const setup=useCamStore.getState().project.setups[0],id=setup.operations[0].id
  const {linkRuntime}=await import('../../kernel/linking/runtime')
  const runtime=linkRuntime(),profile:Record<string,{calls:number;ms:number}>={}
  const saved={...runtime}
  if(process.env.POCKET_PROFILE)for(const method of ['stock','remove','intrusion','price'] as const){
    const fn=runtime[method]
    ;(runtime as unknown as Record<string,unknown>)[method]=(...args:unknown[])=>{const t=performance.now();try{return (fn as (...a:unknown[])=>unknown)(...args)}finally{const row=profile[method]??={calls:0,ms:0};row.calls++;row.ms+=performance.now()-t}}
  }
  await useCamStore.getState().computeOperationToolpath(setup.id,id)
  if(process.env.POCKET_PROFILE){Object.assign(runtime,saved);console.log('POCKET PROFILE',name,minimize,JSON.stringify(profile))}
  const state=useCamStore.getState(),op=state.project.setups[0].operations[0]
  expect(op.status,op.errorMessage).toBe('ready')
  const moves=op.toolpathMoves!,stock=state.project.stocks!.find(s=>s.id===setup.wcs.stockId)!
  const b=stock.bounds,p=stock.position
  // Stock bounds are the authored local box placed by stock.position.
  const bounds={minX:p.x,minY:p.y,minZ:p.z,maxX:p.x+b.size.x,maxY:p.y+b.size.y,maxZ:p.z+b.size.z}
  const tool=state.toolLibrary.find(t=>t.id===op.toolId)!
  fs.writeFileSync(path.join(evidence,'current-'+name+'-moves.json.gz'),gzipSync(JSON.stringify(moves)))
  const before=JSON.parse(gunzipSync(fs.readFileSync(fixturePath(path.join(evidence,'before-'+name+'-moves.json.gz')))).toString())
  const rows=[0.1,0.05].map(cell=>({cell,before:replay(before,bounds,tool.diameter,cell),after:replay(moves,bounds,tool.diameter,cell),
    surface:auditUnmachinedTravel(moves,bounds,tool,cell,op.resolvedHeights!.machine.retract)}))
  fs.writeFileSync(path.join(evidence,name+(minimize?'':'-fixed-height')+'-proof.json'),JSON.stringify(rows,null,2)+'\n')
  for(const row of rows){
    expect(row.after.contacting,JSON.stringify(row.after.witnesses)).toBe(0)
    expect(row.surface.unmachinedCrossings,JSON.stringify(row.surface.witnesses)).toBe(0)
    expect(row.surface.contacting).toBe(0);expect(row.surface.gapViolations).toBe(0)
    if(name==='islands'){
      const cuttingFeed=resolveFeedrates(tool,op.feedrateOverride).feedRate
      for(const f of row.after.feeds.flat())if(f!==undefined){expect(f).toBeLessThanOrEqual(cuttingFeed+1e-9);expect(f).toBeGreaterThanOrEqual(0.5*cuttingFeed-1e-9)}
      continue
    }
    expectT2Feeds(row.after.feeds,row.before.feeds,resolveFeedrates(tool,op.feedrateOverride).feedRate)
  }
})


it('keeps both shipped Gear Pair pockets generatable after their existing bores',{timeout:600000},async()=>{
  await useCamStore.getState().loadProjectFromFile(fs.readFileSync(fixturePath('examples/08-gear-pair/gear-pair.camproject'),'utf8'))
  for(const setup of useCamStore.getState().project.setups){
    const op=setup.operations.find(o=>o.type==='pocket_2d')!
    await useCamStore.getState().computeOperationToolpath(setup.id,op.id)
    const actual=useCamStore.getState().project.setups.find(s=>s.id===setup.id)!.operations.find(o=>o.id===op.id)!
    expect(actual.status,actual.errorMessage).toBe('ready')
  }
})

it.each([true,false])('deep Pocket posted UCCNC travel is stock-clear (Minimize=%s)',{timeout:120000},async minimize=>{
  const project=JSON.parse(fs.readFileSync(fixturePath(path.join(evidence,'deep.camproject')),'utf8'))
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
    {mode:'separate',pauseBetweenSetups:false,baseName:'pocket-proof',ext:'nc',selectedOpIds:{[setup.id]:[op.id]}})
  expect(posted.ok,JSON.stringify(posted.diagnostics)).toBe(true)
  const result=posted.files![0].result
  expect(result.ok).toBe(true)
  if(!result.ok)return
  const tool=state.toolLibrary.find(t=>t.id===op.toolId)!,moves=op.toolpathMoves!
  const transform=(m:ToolpathMove)=>({...m,...toWork(m,setup.wcs)})
  const issues=toolpathPostCheck({moves,bottomZ:-3,
    stock:{field:ZDexelField.fromBox({minX:-33,minY:-33,minZ:-5,maxX:33,maxY:33,maxZ:5},0.1),...stockCheckCutters(tool),intrusionToleranceMm:0.05},
    posted:{gcode:result.gcode,sourceToWork:transform,lineRange:result.operationSpans?.[0],readerOptions:{
      dialect:'uccnc',sessionWcs:'G54',initialPosition:transform(moves[0]),machineDefinition:state.project.machine,
      machineUnits:'mm',macroMCodes:'report',workOffsets:{G54:setup.wcs.origin},
    }}})
  expect(issues.filter(i=>i.check==='rapid'||i.check==='post')).toEqual([])
})

it.skipIf(!process.env.POCKET_BENCHMARK_PHASE)('NEMA17 production generation benchmark, median of three',{timeout:120000},async()=>{
  await useCamStore.getState().loadProjectFromFile(fs.readFileSync(fixturePath(path.join(evidence,'nema17.camproject')),'utf8'))
  const setup=useCamStore.getState().project.setups[0],id=setup.operations[0].id
  const runs=[]
  for(let i=0;i<3;i++){
    const t=performance.now()
    await useCamStore.getState().computeOperationToolpath(setup.id,id)
    const op=useCamStore.getState().project.setups[0].operations[0]
    expect(op.status,op.errorMessage).toBe('ready')
    runs.push({wallMs:performance.now()-t,workerMs:op.computeTimeMs,moves:op.toolpathMoves!.length})
  }
  const {execFileSync}=await import('node:child_process')
  fs.writeFileSync(path.join(evidence,process.env.POCKET_BENCHMARK_PHASE+'-benchmark.json'),JSON.stringify({
    source:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),platform:process.platform,arch:process.arch,node:process.version,runs,
    workerMedianMs:runs.map(r=>r.workerMs!).sort((a,b)=>a-b)[1],wallMedianMs:runs.map(r=>r.wallMs).sort((a,b)=>a-b)[1],
  },null,2)+'\n')
})
