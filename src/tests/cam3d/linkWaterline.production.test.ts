import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment jsdom
//
// Real store Generate, production stock replay and UCCNC posting. Browser-only
// persistence and worker transport use the established in-process test seams.

import * as fs from 'node:fs'
import * as path from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CachedStepDisplay, StepDisplayTessellation } from '../../lib/stepCache'
import type { BrepModelPayload } from '../../lib/cam/geometry/occt/model/types'
import { typedMock } from '../support/typedMock'


// In-memory binary caches so a load -> save round trip keeps every embedded
// STL/STEP byte-identical (the real ones live in IndexedDB).
const linkInputMesh = vi.hoisted(() => ({value:null as {positions:number[];indices:number[]} | null}))
const linkProofs = vi.hoisted(() => [] as unknown[])
const finishPartProof = vi.hoisted(() => ({ attempts: 0, missing: 0 }))
vi.mock('../../kernel/linking/finishHop', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../kernel/linking/finishHop')>()
  const record = (input: import('../../kernel/linking/finishHop').FinishHopInput) => {
    finishPartProof.attempts++
    if (!input.part) finishPartProof.missing++
  }
  return typedMock<typeof actual>({ ...actual,
    finishFloorHop: (input, sampler) => { record(input); return actual.finishFloorHop(input, sampler) },
    finishHopQueries: (input, initial) => { record(input); return actual.finishHopQueries(input, initial) },
  })
})
vi.mock('../../kernel/linking/nonCuttingLink', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../kernel/linking/nonCuttingLink')>()
  const { linkRuntime } = await import('../../kernel/linking/runtime')
  return typedMock<typeof actual>({ ...actual, planNonCuttingLink: (input: Parameters<typeof actual.planNonCuttingLink>[0]) => {
    // Desk-only negative control: isolate the added floor policy from #638's
    // wall routing, entry selection and stock proof without mutating source.
    if(process.env.CONTOUR_FLOOR_CONTROL) {
      const runtime=linkRuntime(),original=runtime.machinedSurface
      runtime.machinedSurface=()=>true
      try { return actual.planNonCuttingLink(input) }
      finally { runtime.machinedSurface=original }
    }
    if (!process.env.LINK_PROOF_TRACE) return actual.planNonCuttingLink(input)
    const runtime = linkRuntime(), rejected: unknown[] = []
    const proposals=input.candidates?.map(candidate=>'moves' in candidate ? candidate : {moves:candidate,resumeEntryAt:input.retract.length})
    const familyProofs=(proposals?.length ? proposals : [{moves:[{...input.to,t:'rapid' as const}]}]).flatMap(candidate => {
      let a=input.from
      return candidate.moves.map(b => {
        const move={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
        const lift=a.x===b.x && a.y===b.y && b.z>=a.z
        const lateral=a.x!==b.x || a.y!==b.y
        a=b
        return {move,lift,toolHit:input.stock&&!lift?runtime.intrusion(input.stock,move,input.cutter):null,
          gapHit:input.stock&&lateral?(runtime.gapIntrusion ?? runtime.intrusion)(input.stock,move,{kind:'flat',diameter:input.cutter.diameter+2}):null}
      })
    })
    const original = runtime.clear
    runtime.clear = (stock, move, cutter) => {
      const clear = original(stock, move, cutter)
      if (!clear && rejected.length < 16) rejected.push({move,cutter,hit:runtime.intrusion(stock,move,cutter)})
      return clear
    }
    try {
      const result = actual.planNonCuttingLink(input)
      linkProofs.push({ordinal:linkProofs.length,from:input.from,to:input.to,cutter:input.cutter,
        minimumTravelZ:input.minimumTravelZ,familyProofs,candidates:input.candidates,retract:input.retract,chosen:result,rejected})
      return result
    } finally { runtime.clear = original }
  } })
})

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

// 3D families preview through the cam3d client; jsdom has no Worker, so the
// real BvhKernel + dispatcher run in-process (the pattern
// modelBodyStockBinding.wo305 and adaptive3dHeightTruth.cam16 use).
vi.mock('../../cam3d/integration/appClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../cam3d/integration/appClient')>()
  const { BvhKernel } = await import('../../cam3d/kernel/bvhKernel')
  const { Cam3dClient } = await import('../../cam3d/worker/client')
  const { Cam3dDispatcher } = await import('../../cam3d/worker/dispatcher')
  let client: InstanceType<typeof Cam3dClient> | null = null
  const make = () => {
    const kernel = new BvhKernel()
    const fakeWorker = {
      onmessage: null as ((event: MessageEvent) => void) | null,
      onerror: null,
      postMessage(message: unknown): void {
        const input=message as {mesh?:{positions:ArrayLike<number>;indices:ArrayLike<number>}}
        if(input.mesh?.positions && input.mesh.indices) {
          linkInputMesh.value={positions:Array.from(input.mesh.positions),indices:Array.from(input.mesh.indices)}
        }
        dispatcher.handle(message as never)
      },
      terminate(): void {},
    }
    const dispatcher = new Cam3dDispatcher(kernel, (message: unknown) => {
      fakeWorker.onmessage?.({ data: message } as MessageEvent)
    })
    return new Cam3dClient(fakeWorker as never)
  }
  return typedMock<typeof import('../../cam3d/integration/appClient')>({
    ...actual,
    getCam3dClient: () => (client ??= make()),
    disposeCam3dClient: () => { client = null },
  })
})

// STEP parts tessellate through the browser model worker by default; hand the
// default tessellator the in-process OCCT core instead (the cam3d gate tests'
// pattern), so a STEP-based 3D operation can preview here.
vi.mock('../../cam3d/input/stepTessellatorWorker', async () => {
  const { readFileSync } = await import('node:fs')
  const nodePath = await import('node:path')
  const { loadOcctModel } = await import('../../lib/cam/geometry/occt/model/loader')
  const { makeOcctCoreTessellator } = await import('../../cam3d/input/occtCoreTessellator')
  const wasmPath = nodePath.resolve(__dirname, '../../lib/cam/geometry/occt/model/vendor/occt-model.wasm')
  let tessellator: import('../../cam3d/input/types').StepTessellator | null = null
  const workerStepTessellator: import('../../cam3d/input/types').StepTessellator = async (bytes, params) => {
    tessellator ??= makeOcctCoreTessellator(await loadOcctModel({ wasmBinary: readFileSync(fixturePath(wasmPath)) }))
    return tessellator(bytes, params)
  }
  return typedMock<typeof import('../../cam3d/input/stepTessellatorWorker')>({ workerStepTessellator })
})

// EXAMPLE_PROBE_PLAN_DUMP=<path.json>: record every 2D level-plan request the 3D rougher
// makes (feature AND params, byte-faithful) so a level can be replayed in 2D in seconds
// (WO-409's repro loop). The engine is untouched; this wraps processFeature at the test seam.
const planRequests: unknown[] = []
vi.mock('../../lib/cam/adaptiveClearing2d/engine/processFeature', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/cam/adaptiveClearing2d/engine/processFeature')>()
  if (!process.env.EXAMPLE_PROBE_PLAN_DUMP) {
    return typedMock<typeof import('../../lib/cam/adaptiveClearing2d/engine/processFeature')>(actual)
  }
  return typedMock<typeof import('../../lib/cam/adaptiveClearing2d/engine/processFeature')>({
    ...actual,
    processFeature: (feature: unknown, params: unknown) => {
      const res = actual.processFeature(feature as never, params as never)
      planRequests.push({ feature, params, passes: res.passes.length, aborted: res.stats.aborted ?? null })
      return res
    },
  })
})

const mem = new Map<string, string>()
const memStorage: Storage = {
  get length() { return mem.size },
  clear: () => mem.clear(),
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  key: (i: number) => Array.from(mem.keys())[i] ?? null,
  removeItem: (k: string) => { mem.delete(k) },
  setItem: (k: string, v: string) => { mem.set(k, String(v)) },
}
Object.defineProperty(globalThis, 'localStorage', { value: memStorage, configurable: true })

const { useCamStore, buildProjectFileSnapshot } = await import('../../store')
const { resetDocumentHolder, setDocumentStorage } = await import('../../doc/documentHolder')
const { InMemoryDocumentStorage } = await import('../../doc/persist')
const { createLocalGeomService } = await import('../../geom')
const { __setModelBodyHeadlessClientFactoryForTests } = await import('../../lib/cam/modelBodyHoleRecognition')

// P4-94: jsdom needs geometry transport as well as CAM transport. Replay the
// held model through the real engine; keep production B-rep acquisition intact.
beforeEach(() => __setModelBodyHeadlessClientFactoryForTests(createLocalGeomService))
afterEach(() => __setModelBodyHeadlessClientFactoryForTests(null))

beforeEach(() => {
  finishPartProof.attempts = 0
  finishPartProof.missing = 0
  linkProofs.length=0
  linkInputMesh.value=null
  stlBytes.clear(); stepBytes.clear(); stepDisplay.clear(); mem.clear()
  resetDocumentHolder()
  setDocumentStorage(new InMemoryDocumentStorage())
  useCamStore.getState().newProject()
})



import { createHash } from 'node:crypto'
import { toolToCutterSpec } from '../../cam3d/integration/cutterSpec'
import { ZDexelField, maxTraverseIntrusion, removeSweep } from '../../cam3d/stock'
import { effectiveMoveRole, isStockCuttingRole } from '../../lib/heights/moveRoles'
import { stampSmartHeightAuthority } from '../helpers/smartHeightAuthorityFixture'
import { DEFAULT_WATERLINE_PARAMS, DEFAULT_STEEP_SHALLOW3D_PARAMS } from '../../kernel/parameterDefaults'
import { resolveFeedrates } from '../../lib/cam/feedrates'
import { estimateRuntimeMs } from '../../lib/cam/runtime'
import { machineCutTimeMotion } from '../../lib/simulation/machineCutTimeMotion'
import type { Operation } from '../../types'
import {auditUnmachinedTravel} from '../helpers/unmachinedTravelReplay'
import {departureArrivalPhase} from '../../kernel/linking/linkPhase'
import {sampleArcMovesForLinearConsumers} from '../../lib/cam/toolpathArcSampling'
import {finishedMaterialFilter} from '../../lib/cam/finishedMaterial'

const evidence=process.env.LINK_EVIDENCE_DIR ?? path.resolve(__dirname,'../fixtures/link-waterline')
const phase=process.env.LINK_EVIDENCE_PHASE ?? 'after'
// Owner 2026-10-31 / spec Q1,Q5,E2: renew the old time oracle, not its band.
// 74961505f3 replaced automatic material plunges with complete entry ramps;
// 22cb5ea0d5 / 0940d75d58 changed the time model. Even #645's after paths
// contain 8/7/16/21/8 unchosen material plunges (named parts below), so their
// scalar times cannot price current entries. Production captures on 5ff43be14d,
// rounded to milliseconds; see docs/planning/evidence/main-reds-finish-links.
// Live cutter/contact/gap checks remain the safety authority, not these pins.
const waterlineCyclePinsMs:Record<string,number>={
  knob:422983,plate:122388,fixture:280261,storage:406327,'tall-wall':772249,
}
const parts=['knob','plate','fixture','storage','tall-wall']
const matrix=parts.flatMap(part=>['waterline_3d','steep_shallow_3d'].map(type=>({part,type})))
it.each(matrix)('$part $type production replay', {timeout:900_000}, async ({part,type})=>{
  const file=part==='fixture' ? 'examples/01-fixture-plate/fixture-plate.camproject'
    : part==='storage' ? 'examples/04-tool-storage-bar/tool-storage-bar.camproject'
    : part==='knob' ? 'examples/06-knob-handwheel/knob-handwheel.camproject'
    : 'Example Projects/Feature Tour v0.31 (2026-07-25).camproject'
  const project=JSON.parse(fs.readFileSync(fixturePath(path.resolve(file)),'utf8'))
  const template=JSON.parse(fs.readFileSync(fixturePath(path.resolve('Example Projects/Feature Tour v0.31 (2026-07-25).camproject')),'utf8'))
  const setup=project.setups[0]
  const source=part==='knob' ? setup.operations.find((o:Operation)=>o.type==='waterline_3d')
    : template.setups.flatMap((s:{operations:Operation[]})=>s.operations).find((o:Operation)=>o.type==='parallel_3d')
  // The sample keeps its 3D finish in a second setup; a fixture built on it runs its one operation in the first.
  if(part==='plate'||part==='tall-wall') project.setups.length=1
  const geo=project.geometry.find((g:{format:string})=>g.format==='stl')
  let op={...source,id:'link-order3',type,name:part+' '+type,status:'pending',toolpathMoves:undefined,
    params:{...(type==='waterline_3d'?DEFAULT_WATERLINE_PARAMS:DEFAULT_STEEP_SHALLOW3D_PARAMS)}}
  if(part!=='knob') {
    project.toolLibrary=template.toolLibrary
    project.toolLibraries=template.toolLibraries
    op.geometrySelections=[geo.id]
    project.geometry=[geo];project.modelItems=[];project.modelItemDocuments={}
  }
  if(part==='plate'||part==='tall-wall') {
    geo.boundingBox={min:{x:-30,y:-30,z:0},max:{x:30,y:30,z:4},size:{x:60,y:60,z:4},center:{x:0,y:0,z:2}}
    geo.position={x:0,y:0,z:0};geo.rotation={x:0,y:0,z:0};geo.filename='Plate-NEMA17.stl'
    project.binaries[geo.id]={stl:fs.readFileSync(fixturePath(path.resolve('src/tests/fixtures/WO-2935/attempt3/Plate-NEMA17.stl'))).toString('base64')}
    if(part==='tall-wall') {
      // Same production STL scaled in Z at the binary input, not an engine payload.
      const bytes=Buffer.from(project.binaries[geo.id].stl,'base64')
      const count=bytes.readUInt32LE(80)
      for(let t=0;t<count;t++) for(let v=0;v<3;v++) {const at=84+t*50+12+v*12+8;bytes.writeFloatLE(bytes.readFloatLE(at)*10,at)}
      project.binaries[geo.id].stl=bytes.toString('base64')
      geo.boundingBox.max.z=40;geo.boundingBox.size.z=40;geo.boundingBox.center.z=20
    }
  }
  if(part==='tall-wall') {
    const longReach=project.toolLibrary.find((t:{id:string})=>t.id===op.toolId)
    longReach.fluteLength=50
    longReach.overallLength=80
  }
  const selected=part==='knob'?project.geometry.find((g:{id:string})=>g.id===op.geometrySelections[0]):geo
  const b=selected.boundingBox
  const box={minX:b.min.x-3,minY:b.min.y-3,minZ:b.min.z,maxX:b.max.x+3,maxY:b.max.y+3,maxZ:b.max.z+1}
  selected.position={x:0,y:0,z:0}; selected.rotation={x:0,y:0,z:0}
  const stock=project.stocks.find((s:{id:string})=>s.id===setup.wcs.stockId) ?? project.stocks[0]
  stock.bounds={min:{x:box.minX,y:box.minY,z:box.minZ},max:{x:box.maxX,y:box.maxY,z:box.maxZ},
    size:{x:box.maxX-box.minX,y:box.maxY-box.minY,z:box.maxZ-box.minZ},
    center:{x:(box.minX+box.maxX)/2,y:(box.minY+box.maxY)/2,z:(box.minZ+box.maxZ)/2}}
  stock.position={x:box.minX,y:box.minY,z:box.minZ}
  project.stocks=[stock]
  project.sceneStock.fixedStocks=[{id:stock.id,name:stock.name,width:box.maxX-box.minX,height:box.maxY-box.minY,depth:box.maxZ-box.minZ,position:stock.position}]
  selected.stockId=stock.id;setup.wcs.stockId=stock.id
  setup.wcs.originBinding={kind:'stock_corner',stockId:stock.id,cornerRow:1,cornerCol:1,cornerFace:'top'}
  op.params.finishDepth=b.max.z-b.min.z
  op=stampSmartHeightAuthority(op,{setupId:setup.id,geometryIds:op.geometrySelections})
  setup.operations=[op]
  const timings:number[]=[]
  for(let run=0;run<Number(process.env.LINK_MEDIAN_RUNS ?? 1);run++) {
    await useCamStore.getState().loadProjectFromFile(JSON.stringify(project))
    const start=performance.now()
    await useCamStore.getState().computeAllToolpaths()
    while(useCamStore.getState().project.setups[0].operations.some(o=>o.status==='computing'||o.status==='pending')) await new Promise(r=>setTimeout(r,50))
    timings.push(performance.now()-start)
  }
  const state=useCamStore.getState(), actual=state.project.setups[0].operations[0]
  expect(actual.status,actual.errorMessage).toBe('ready')
  // The real dispatcher supplies the immutable mesh. Guard the final handoff to
  // both finish linkers so an omitted part cannot silently replace rides by lifts.
  expect(finishPartProof.missing, 'production finish transitions require their part mesh').toBe(0)
  if (part === 'knob' && type === 'waterline_3d') expect(finishPartProof.attempts).toBeGreaterThan(0)
  const moves=actual.toolpathMoves!
  const tool=state.toolLibrary.find(t=>t.id===actual.toolId)!
  const cutter=toolToCutterSpec(tool)
  expect(linkInputMesh.value,'production worker supplied the immutable finished part').not.toBeNull()
  const finishedPart={positions:Float32Array.from(linkInputMesh.value!.positions),indices:Uint32Array.from(linkInputMesh.value!.indices)}
  // Replay native G2/G3 sweeps, not their endpoint chords. Keep the original
  // index for the complete wall-phase classification and failure witness.
  const moveIndices:number[]=[]
  const replayMoves=sampleArcMovesForLinearConsumers(moves,{maxChordMm:0.1,maxAngleDeg:1,maxSegmentsPerArc:65536},moveIndices)
  const replays=[]
  for(const resolution of [0.1,0.05]) {
    const field=ZDexelField.fromBox(box,resolution,32_000_000)
    // L3 grades standing uncut stock. Finished solid is exempt from the side
    // gap, as in the production quality scorer; actual cutter contact is not.
    const finished=finishedMaterialFilter(field,finishedPart)
    expect(field.cell).toBe(resolution)
    let links=0,contacts=0,rapids=0,rapidContacts=0,sideGapViolations=0,retracts=0
    const gapWitnesses: unknown[]=[]
    for(let i=1;i<replayMoves.length;i++) {
      const a=replayMoves[i-1],b=replayMoves[i],seg={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
      // WO-3472: a Link with motionRole cut/finish is an engaged arrival.
      // It removes stock and is not a flight requiring the travel side gap.
      const link=(b.role==='link'||b.role==='stepover')&&!b.motionRole,rapid=b.type==='rapid'
      const lift=b.x===a.x&&b.y===a.y&&b.z>=a.z
      if(link||rapid) {
        const hit=!lift&&maxTraverseIntrusion(field,seg,{...cutter,diameter:cutter.diameter-2*field.cell*Math.SQRT1_2}).intrusionMm>0.05
        if(link) {links++;if(hit) contacts++}
        if(rapid) {rapids++;if(hit) rapidContacts++}
        // Spec L1/L6/E3, P1-B #864/#865: a bounded wall transition has a
        // full-gap flight endpoint. Every physical cutter sweep is still
        // checked above; a phase label alone never exempts a move.
        const boundary=departureArrivalPhase(moves,moveIndices[i],field.cell),end=boundary?.flightEndpoint
        const gapSweep=end ? {x0:end.x,y0:end.y,z0:end.z,x1:end.x,y1:end.y,z1:end.z} : seg
        if((a.x!==b.x||a.y!==b.y)&&maxTraverseIntrusion(field,gapSweep,{kind:'flat',diameter:cutter.diameter+2-2*field.cell*Math.SQRT1_2},finished).intrusionMm>0.05) {
          sideGapViolations++
          if(gapWitnesses.length<4) gapWitnesses.push({index:moveIndices[i],from:a,to:b})
        }
      }
      if(rapid&&b.x===a.x&&b.y===a.y&&b.z>a.z+0.5) retracts++
      if(!rapid&&(b.role==='link'?!!b.motionRole:isStockCuttingRole(effectiveMoveRole(b)))) removeSweep(field,seg,cutter)
    }
    replays.push({resolution,links,contacts,rapids,rapidContacts,sideGapViolations,retracts,gapWitnesses})
  }
  const cutSegments=moves.flatMap((m,i)=>i&&m.role==='cut' ? [[moves[i-1].x,moves[i-1].y,moves[i-1].z,m.x,m.y,m.z]]:[])
  const cutHash=createHash('sha256').update(JSON.stringify(cutSegments)).digest('hex')
  const feeds=resolveFeedrates(tool,actual.feedrateOverride,state.project.machine.rapidRate)
  const cycleMs=estimateRuntimeMs(moves,state.project.machine.rapidRate,feeds.fastTraverseRate,feeds.finishRate,machineCutTimeMotion(state.project.machine))
  const surfaceRows=process.env.CONTOUR_WATERLINE_SURFACE_OUT
    ? [0.1,0.05].map(cell=>auditUnmachinedTravel(moves,box,tool,cell,actual.resolvedHeights!.machine.retract)) : undefined
  if(surfaceRows) {
    const out=process.env.CONTOUR_WATERLINE_SURFACE_OUT!
    fs.mkdirSync(out,{recursive:true})
    fs.writeFileSync(path.join(out,`${phase}-${part}-${type}-surface.json`),JSON.stringify({part,type,cutHash,cutSegments:cutSegments.length,cycleMs,rows:surfaceRows},null,2)+'\n')
    if(phase==='after')for(const row of surfaceRows) {
      expect(row.unmachinedCrossings,JSON.stringify(row.witnesses)).toBe(0)
      expect(row.contacting).toBe(0)
      expect(row.gapViolations).toBe(0)
    }
  }
  const row={part,type,box,cutter,cutHash,cutSegments:cutSegments.length,cycleMs,timings,medianMs:[...timings].sort((a,b)=>a-b)[Math.floor(timings.length/2)],replays,moves:moves.length}
  if(process.env.LINK_EVIDENCE_PHASE) {
    fs.mkdirSync(evidence,{recursive:true})
    const name=phase+'-'+part+'-'+type
    if(process.env.LINK_PROOF_TRACE) {
      if(linkInputMesh.value) fs.writeFileSync(path.join(evidence,name+'-input-mesh.json.gz'),gzipSync(JSON.stringify(linkInputMesh.value)))
      const beforeMovesFile=path.join(evidence,'before-'+part+'-'+type+'-moves.json')
      const beforeMoves: typeof moves = JSON.parse(fs.existsSync(beforeMovesFile)
        ? fs.readFileSync(fixturePath(beforeMovesFile),'utf8') : gunzipSync(fs.readFileSync(fixturePath(beforeMovesFile+'.gz'))).toString('utf8'))
      const proofs=linkProofs.map(proof=>{
        const record=proof as {from:{x:number;y:number;z:number};chosen:{alternativeTimeMs:number}}
        const a=record.from
        const index=beforeMoves.findIndex((m,i)=>m.role==='cut' && m.x===a.x && m.y===a.y && m.z===a.z
          && beforeMoves[i+1]?.role!=='cut')
        if(index<0) return proof
        let end=index+1
        while(end<beforeMoves.length && beforeMoves[end].role!=='cut') end++
        const mainConnection=beforeMoves.slice(index,end)
        const mainEntryMs=estimateRuntimeMs(mainConnection,state.project.machine.rapidRate,feeds.fastTraverseRate,feeds.finishRate,machineCutTimeMotion(state.project.machine))
        return {...record,mainConnection,mainEntryMs,additionalMs:record.chosen.alternativeTimeMs-mainEntryMs}
      })
      fs.writeFileSync(path.join(evidence,name+'-proofs.json'),JSON.stringify(proofs))
    }
    fs.writeFileSync(path.join(evidence,name+'.json'),JSON.stringify(row,null,2))
    fs.writeFileSync(path.join(evidence,name+'-moves.json'),JSON.stringify(moves))
    fs.writeFileSync(path.join(evidence,name+'.camproject'),JSON.stringify({...buildProjectFileSnapshot(state.project,state.toolLibrary,state.toolLibraries,state.holders),binaries:project.binaries,document:project.document,modelItemDocuments:project.modelItemDocuments}))
  }
  console.log('[link-waterline]',JSON.stringify(row))
  // The frozen current-main controls supersede #638's older pre-migration cuts.
  const baselineDirectory=process.env.LINK_EVIDENCE_DIR ?? path.resolve(__dirname,'../fixtures/link-contour/round2/merge-main')
  const before=path.join(baselineDirectory,'before-'+part+'-'+type+'.json')
  if(phase!=='before'&&fs.existsSync(before)) {
    const baseline=JSON.parse(fs.readFileSync(fixturePath(before),'utf8'))
    // C10a: hashes identify captured artifacts; they do not judge motion.
    // The live stock/contact/gap replay below is the safety contract.
    if(type==='steep_shallow_3d') {
      // Spec T5 / How this is used 5: #868/#871 replaced the baseline's
      // zigzag shallow passes with one-way climb. Total cycle time includes
      // those mandatory returns, so it cannot judge link regressions across
      // these different cut styles. Keep L6's no-added-retract check and report
      // actual cycle time; all live contact and gap checks remain below.
      for(const replay of replays) {
        const old=baseline.replays.find((r:{resolution:number})=>r.resolution===replay.resolution)
        expect(replay.retracts,'one-way returns must not add retracts').toBeLessThanOrEqual(old.retracts)
      }
    } else {
      const pinMs=waterlineCyclePinsMs[part]
      console.log('[link-waterline-time]',JSON.stringify({part,oldPinMs:baseline.cycleMs,pinMs,cycleMs}))
      expect(cycleMs,'non-cutting links stay within ten percent of current-entry cycle time').toBeLessThanOrEqual(pinMs*1.1)
    }
  }
  expect(replays.every(r=>r.contacts===0&&r.rapidContacts===0&&r.sideGapViolations===0),JSON.stringify(row)).toBe(true)
})

