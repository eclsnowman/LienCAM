import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { expect, it, vi } from 'vitest'
import {typedMock} from '../support/typedMock'
import {profileCutRecords} from '../helpers/profileLinkReplay'
import {auditUnmachinedTravel} from '../helpers/unmachinedTravelReplay'
import {gzipSync,gunzipSync} from 'node:zlib'
import type { WorkerRequestMsg, WorkerResponseMsg, ToolpathMove } from '../../lib/cam/types'

const ROOT = path.resolve(__dirname, '../../..')
const EVIDENCE=process.env.ENGRAVE_EVIDENCE_DIR||path.join(ROOT,'src/tests/fixtures/link-engrave')
const phase=process.env.ENGRAVE_PHASE||'after-node'
const stlBytes=new Map<string,ArrayBuffer>()
vi.mock('../../lib/stlCache',()=>typedMock<typeof import('../../lib/stlCache')>({cacheSTL:vi.fn(async(id:string,b:ArrayBuffer)=>{stlBytes.set(id,b)}),loadCachedSTL:vi.fn(async(id:string)=>stlBytes.get(id)??null),removeCachedSTL:vi.fn(async(id:string)=>{stlBytes.delete(id)})}))

const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  value: {
    get length() { return mem.size },
    clear: () => mem.clear(),
    getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
    key: (i: number) => Array.from(mem.keys())[i] ?? null,
    removeItem: (k: string) => { mem.delete(k) },
    setItem: (k: string, v: string) => { mem.set(k, String(v)) },
  } satisfies Storage,
  configurable: true,
})

const { useCamStore, smartHeightStockBounds } = await import('../../store')

// The real toolpathWorker behind a Worker shim (spindleStopsRaised.wo2693's harness).
type Vec3 = { x: number; y: number; z: number }
const g = globalThis as unknown as {
  window?: Record<string, unknown>
  self: { postMessage: (m: WorkerResponseMsg) => void; onmessage: ((e: { data: WorkerRequestMsg }) => Promise<void>) | null }
  Worker: unknown
}
let activeShim: { onmessage: ((e: { data: WorkerResponseMsg }) => void) | null } | null = null
const posted: WorkerRequestMsg[] = []
g.window ??= {}
g.window.__cncViewport = {
  getStockBounds: (stockId?: string) => {
    const project = useCamStore.getState().project
    const ids = stockId !== undefined ? [stockId] : (project.stocks ?? []).map(s => s.id)
    const boxes = ids.map(id => smartHeightStockBounds(project, id)).filter((b): b is { min: Vec3; max: Vec3 } => b !== null)
    if (boxes.length === 0) return null
    return {
      min: { x: Math.min(...boxes.map(b => b.min.x)), y: Math.min(...boxes.map(b => b.min.y)), z: Math.min(...boxes.map(b => b.min.z)) },
      max: { x: Math.max(...boxes.map(b => b.max.x)), y: Math.max(...boxes.map(b => b.max.y)), z: Math.max(...boxes.map(b => b.max.z)) },
    }
  },
}
const workerScope = {
  postMessage: (m: WorkerResponseMsg) => { activeShim?.onmessage?.({ data: structuredClone(m) }) },
  onmessage: null as ((e: { data: WorkerRequestMsg }) => Promise<void>) | null,
}
g.self = workerScope
await import('../../lib/cam/toolpathWorker')
if (typeof workerScope.onmessage !== 'function') throw new Error('the real toolpathWorker did not install its handler')
g.Worker = class {
  onmessage: ((e: { data: WorkerResponseMsg }) => void) | null = null
  onerror: ((e: unknown) => void) | null = null
  postMessage(data: WorkerRequestMsg): void {
    activeShim = this
    posted.push(structuredClone(data))
    void workerScope.onmessage!({ data: structuredClone(data) })
  }
  terminate(): void { if (activeShim === this) activeShim = null }
}


it.each((process.env.ENGRAVE_CASES||'sign,nema-text,plain-slot,surface-slot,trochoidal-slot,pattern').split(','))('%s: production Generate benchmark, median of three',{timeout:180000},async name=>{
  const input=fs.readFileSync(fixturePath(path.join(EVIDENCE,name+'.camproject')),'utf8')
  await useCamStore.getState().loadProjectFromFile(input)
  const profile:Record<string,{calls:number;ms:number}>={}
  if(process.env.ENGRAVE_PROFILE){
    const {linkRuntime}=await import('../../kernel/linking/runtime')
    const runtime=linkRuntime()
    for(const key of ['intrusion','remove','price'] as const){
      const fn=runtime[key].bind(runtime);profile[key]={calls:0,ms:0}
      Object.assign(runtime,{[key]:(...args:unknown[])=>{const t=performance.now();try{return (fn as (...args:unknown[])=>unknown)(...args)}finally{profile[key].calls++;profile[key].ms+=performance.now()-t}}})
    }
  }
  const runs=[]
  if(process.env.ENGRAVE_WARMUP){
    const state=useCamStore.getState(),setup=state.project.setups[0]
    await state.computeOperationToolpath(setup.id,setup.operations[0].id)
    expect(useCamStore.getState().project.setups[0].operations[0].status).toBe('ready')
  }
  for(let i=0;i<3;i++){
    const state=useCamStore.getState(),setup=state.project.setups[0],op=setup.operations[0]
    const t=performance.now(),cpuStart=process.cpuUsage()
    await state.computeOperationToolpath(setup.id,op.id)
    const actual=useCamStore.getState().project.setups[0].operations[0]
    expect(actual.status,actual.errorMessage).toBe('ready')
    const cpu=process.cpuUsage(cpuStart)
    runs.push({wallMs:performance.now()-t,computeMs:actual.computeTimeMs,cpuMs:(cpu.user+cpu.system)/1000})
  }
  const state=useCamStore.getState(),actual=state.project.setups[0].operations[0]
  const tool=state.toolLibrary.find(t=>t.id===actual.toolId)!
  if(process.env.ENGRAVE_PHASE){
  fs.writeFileSync(path.join(EVIDENCE,phase+'-'+name+'-moves.json.gz'),gzipSync(JSON.stringify(actual.toolpathMoves)))
  fs.writeFileSync(path.join(EVIDENCE,phase+'-'+name+'-metrics.json'),JSON.stringify({warmup:!!process.env.ENGRAVE_WARMUP,runs,profile,cycleMs:actual.estimatedCutTimeMs,tool,moves:actual.toolpathMoves?.length,requests:posted.slice(-1)},null,2))
  }else{
    const expected=JSON.parse(gunzipSync(fs.readFileSync(fixturePath(path.join(EVIDENCE,'after-'+name+'-moves.json.gz')))).toString()) as ToolpathMove[]
    // P1-PACKV4-RAMPS, Owner 2026-11-17: entry starts/loops deliberately
    // change. Preserve the machining body's extent, depth and cutting length,
    // then independently replay the travels below; old entry bytes are no grade.
    const body=(moves:ToolpathMove[])=>{
      const records=profileCutRecords(moves).filter(({move})=>
        !['plunge','helix','ramp','lead_in','lead_out'].includes(move.role??''))
      expect(records.length).toBeGreaterThan(0)
      const points=records.flatMap(r=>[r.from,r.move])
      return {extent:['x','y','z'].flatMap(axis=>{
        const values=points.map(p=>p[axis as 'x'|'y'|'z'])
        return [Math.min(...values),Math.max(...values)]
      }),length:records.reduce((sum,{from,move})=>sum+Math.hypot(move.x-from.x,move.y-from.y,move.z-from.z),0)}
    }
    const beforeBody=body(expected),afterBody=body(actual.toolpathMoves!)
    afterBody.extent.forEach((v,i)=>expect(Math.abs(v-beforeBody.extent[i]),`${name} body extent ${i}`).toBeLessThanOrEqual(0.01))
    expect(Math.abs(afterBody.length-beforeBody.length),`${name} body cutting length`)
      .toBeLessThanOrEqual(0.01+beforeBody.length*0.0001)
    const setup=state.project.setups[0],stock=state.project.stocks!.find(stock=>stock.id===setup.wcs.stockId)!,p=stock.position,size=stock.bounds.size
    const bounds={minX:p.x,minY:p.y,minZ:p.z,maxX:p.x+size.x,maxY:p.y+size.y,maxZ:p.z+size.z}
    for(const cell of [0.1,0.05]) {
      const surface=auditUnmachinedTravel(actual.toolpathMoves!,bounds,tool,cell,actual.resolvedHeights!.machine.retract)
      expect(surface.unmachinedCrossings,JSON.stringify(surface.witnesses)).toBe(0)
    }
  }
  if(process.env.ENGRAVE_POST_PROOF){
    const {postProject}=await import('../../lib/post/postProject')
    const {UCCNC_CONFIG}=await import('../../lib/post/dialects/uccnc')
    const {readGcodeProgram}=await import('../../lib/gcode/reader')
    const {toWork,toWorld}=await import('../../lib/program/coords')
    const {sampleArcMovesForLinearConsumers}=await import('../../lib/cam/toolpathArcSampling')
    const {ZDexelField,maxTraverseIntrusion,removeSweep}=await import('../../cam3d/stock')
    const {vbitSweep}=await import('../../cam3d/stock/vbitSweep')
    const setup=state.project.setups[0],project={...state.project,toolLibrary:state.toolLibrary}
    const output=postProject(project,[setup],UCCNC_CONFIG,{mode:'separate',pauseBetweenSetups:false,baseName:'engrave-links',ext:'nc',selectedOpIds:{[setup.id]:[actual.id]}})
    expect(output.ok,JSON.stringify(output.diagnostics)).toBe(true)
    const result=output.files?.[0]?.result
    if(!result?.ok)throw Error('Post did not produce a program')
    // These measured programs have no fed non-cutting travel. This assertion
    // prevents a future fed link being silently credited as cutting by G-code.
    expect(actual.toolpathMoves!.filter(m=>m.type==='feed'&&(m.role==='link'||m.role==='loop_back'||m.role==='rapid'))).toHaveLength(0)
    const wcs=`G${setup.wcs.fixtureOffset}` as import('../../lib/gcode/reader').GcodeWcs
    const read=readGcodeProgram(result.gcode,{dialect:'uccnc',sessionWcs:wcs,initialPosition:toWork(actual.toolpathMoves![0],setup.wcs),machineDefinition:state.project.machine,machineUnits:'mm',macroMCodes:'report',workOffsets:{[wcs]:setup.wcs.origin}})
    if(!read.ok)throw Error(JSON.stringify(read.refusal))
    const span=result.operationSpans?.[0]
    const operation=read.program.moves.filter((_,i)=>!span||(read.program.moveLines[i]>=span.startLine&&read.program.moveLines[i]<=span.endLine))
    let linear=sampleArcMovesForLinearConsumers(operation,{maxChordMm:0.05,maxAngleDeg:1,maxSegmentsPerArc:7200}).map(m=>({...m,...toWorld(m,setup.wcs)}))
    // Match toolpathPostCheck's established scope: the post owns the
    // leading/trailing machine-frame approach, while this proof owns the CAM
    // operation body. Strip only rapids up to the rounded source endpoints.
    const distance=(a:{x:number;y:number;z:number},b:{x:number;y:number;z:number})=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)
    const first=actual.toolpathMoves![0],last=actual.toolpathMoves!.at(-1)!
    while(linear.length&&distance(linear[0],first)>0.002&&linear[0].type==='rapid')linear=linear.slice(1)
    while(linear.length&&distance(linear.at(-1)!,last)>0.002&&linear.at(-1)!.type==='rapid')linear=linear.slice(0,-1)
    expect(linear.length).toBeGreaterThan(0)
    expect(distance(linear[0],first)).toBeLessThanOrEqual(0.002)
    expect(distance(linear.at(-1)!,last)).toBeLessThanOrEqual(0.002)
    const stock=(state.project.stocks??[]).find(s=>s.mode==='explicit')!
    const box={minX:stock.bounds.min.x+stock.position.x,minY:stock.bounds.min.y+stock.position.y,minZ:stock.bounds.min.z+stock.position.z,maxX:stock.bounds.max.x+stock.position.x,maxY:stock.bounds.max.y+stock.position.y,maxZ:stock.bounds.max.z+stock.position.z}
    const cutter=tool.type==='v_bit'?{kind:'vbit' as const,diameter:tool.diameter,angleFromAxisDeg:tool.angleFromAxisDeg!,tipDiameter:tool.tipDiameter??0}:{kind:'flat' as const,diameter:tool.diameter}
    const rows=[]
    for(const cell of [0.1,0.05]){
      const field=ZDexelField.fromBox(box,cell,8_000_000)
      let contacts=0,rapids=0
      const witnesses:unknown[]=[]
      for(let i=1;i<linear.length;i++){
        const a=linear[i-1],b=linear[i],move={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
        if(b.type==='rapid'){
          rapids++
          if(!(a.x===b.x&&a.y===b.y&&b.z>=a.z)){
            const hit=cutter.kind==='vbit'?vbitSweep(field,move,cutter,false,box.maxZ):maxTraverseIntrusion(field,move,cutter)
            if(hit.intrusionMm>0.05){contacts++;witnesses.push({i,a,b,hit})}
          }
        }else if(cutter.kind==='vbit')vbitSweep(field,move,cutter,true,box.maxZ)
        else removeSweep(field,move,cutter)
      }
      rows.push({cell,rapids,contacts,witnesses})
    }
    fs.writeFileSync(path.join(EVIDENCE,name+'-posted-replay.json'),JSON.stringify({dialect:'UCCNC',rows},null,2))
    fs.writeFileSync(path.join(EVIDENCE,name+'-posted.nc.gz'),gzipSync(result.gcode))
    for(const row of rows)expect(row.contacts,JSON.stringify({name,rows})).toBe(0)
  }

})
