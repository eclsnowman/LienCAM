import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment jsdom
//
// Real store Generate, production stock replay and UCCNC posting. Browser-only
// persistence and worker transport use the established in-process test seams.

import * as fs from 'node:fs'
import * as path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createLocalGeomService } from '../../geom'
import type { CachedStepDisplay, StepDisplayTessellation } from '../../lib/stepCache'
import type { BrepModelPayload } from '../../lib/cam/geometry/occt/model/types'
import { typedMock } from '../support/typedMock'
import {auditUnmachinedTravel} from '../helpers/unmachinedTravelReplay'
import {profileCutDigest} from '../helpers/profileLinkReplay'
import {gzipSync} from 'node:zlib'

const EXAMPLES_DIR = path.resolve(__dirname, '../../../Example Projects')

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
      postMessage(message: unknown): void { dispatcher.handle(message as never) },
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
const { __setModelBodyHeadlessClientFactoryForTests } = await import('../../lib/cam/modelBodyHoleRecognition')

beforeEach(() => {
  stlBytes.clear(); stepBytes.clear(); stepDisplay.clear(); mem.clear()
  resetDocumentHolder()
  setDocumentStorage(new InMemoryDocumentStorage())
  useCamStore.getState().newProject()
  // P1-97: modeled Scallop now reads its B-rep. Supply the same model kernel
  // through the established Node transport, alongside the CAM transport above.
  __setModelBodyHeadlessClientFactoryForTests(createLocalGeomService)
})

afterEach(() => __setModelBodyHeadlessClientFactoryForTests(null))


import { ZDexelField, maxTraverseIntrusion, removeSweep } from '../../cam3d/stock'
import { effectiveMoveRole, isStockCuttingRole } from '../../lib/heights/moveRoles'
import { toolpathPostCheck, stockCheckCutters } from '../helpers/toolpathPostCheck'
import { toWork } from '../../lib/program/coords'
import type { GcodeWcs } from '../../lib/gcode/reader'

const evidence = process.env.LINK_EVIDENCE_DIR ?? path.resolve(__dirname, '../../../.test-scratch/src/tests/evidence/link-contract-raster')
const bounds = {minX:-65,minY:-45,minZ:0,maxX:125,maxY:85,maxZ:25}

it.each([true,false])('R1: production Parallel Generate never cuts on a between-pass reposition (Minimize=%s)', {timeout:300_000}, async (minimize) => {
  const project = JSON.parse(fs.readFileSync(fixturePath(path.join(EXAMPLES_DIR, 'Feature Tour v0.31 (2026-07-25).camproject')),'utf8'))
  // The sample keeps its 3D finish in a second setup; this fixture runs it alone in the first, on the stock set below.
  project.setups[0].operations = project.setups.flatMap((s: {operations:{type:string}[]})=>s.operations).filter((o: {type:string})=>o.type==='parallel_3d')
  project.setups.length = 1
  if(!minimize) project.setups[0].operations[0].heights.minimizeZTravel=false
  const stock = project.stocks.find((s: {id:string})=>s.id==='ft-stock')
  stock.bounds = {min:{x:-65,y:-45,z:0},max:{x:125,y:85,z:25},size:{x:190,y:130,z:25},center:{x:30,y:20,z:12.5}}
  stock.position = {x:0,y:0,z:0}
  await useCamStore.getState().loadProjectFromFile(JSON.stringify(project))
  await useCamStore.getState().computeAllToolpaths()
  while(useCamStore.getState().project.setups[0].operations.some(o=>o.status==='computing'||o.status==='pending')) await new Promise(r=>setTimeout(r,50))
  const op = useCamStore.getState().project.setups[0].operations[0]
  expect(op.status, op.errorMessage).toBe('ready')
  const moves = op.toolpathMoves!
  expect(moves.length).toBeGreaterThan(1000)
  const tool = useCamStore.getState().toolLibrary.find(t=>t.id===op.toolId)!
  const field = ZDexelField.fromBox(bounds,0.1)
  let links=0, contacting=0, rapidSegments=0, rapidContacts=0
  for(let i=1;i<moves.length;i++) {
    const a=moves[i-1],b=moves[i],seg={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
    const reposition = b.role==='stepover'||b.role==='link'
    if(reposition) {
      links++
      if(maxTraverseIntrusion(field,seg,{kind:'ball',diameter:6-2*field.cell*Math.SQRT1_2}).intrusionMm>0.05) contacting++
    }
    if(b.type==='rapid'||b.role==='rapid') {
      rapidSegments++
      if(!(a.x===b.x&&a.y===b.y&&b.z>=a.z)&&maxTraverseIntrusion(field,seg,{kind:'ball',diameter:6-2*field.cell*Math.SQRT1_2}).intrusionMm>0.05) rapidContacts++
    }
    if(isStockCuttingRole(effectiveMoveRole(b))) removeSweep(field,seg,{kind:'ball',diameter:6})
  }
  if(process.env.LINK_EVIDENCE_PHASE) {
    fs.mkdirSync(evidence,{recursive:true})
    fs.writeFileSync(path.join(evidence,process.env.LINK_EVIDENCE_PHASE+(minimize?'-r1':'-r1-fixed-height')+'.json'),JSON.stringify({links,contacting,rapidSegments,rapidContacts,moves:moves.length},null,2))
    fs.writeFileSync(path.join(evidence,process.env.LINK_EVIDENCE_PHASE+(minimize?'-r1':'-r1-fixed-height')+'-moves.json'),JSON.stringify(moves))
  }
  expect(contacting,`${contacting} of ${links} raster connections contact remaining stock`).toBe(0)
  expect(links+rapidSegments).toBeGreaterThan(0)
  expect(rapidContacts).toBe(0)
  const state=useCamStore.getState(),setup=state.project.setups[0]
  const posted=postProject(state.project,[setup],UCCNC_CONFIG,{mode:'separate',pauseBetweenSetups:false,baseName:'r1',ext:'nc',selectedOpIds:{[setup.id]:[op.id]}})
  expect(posted.ok,JSON.stringify(posted.diagnostics)).toBe(true)
  const output=posted.files![0].result
  expect(output.ok).toBe(true)
  const transform=(m: import('../../types').ToolpathMove)=>({...m,...toWork(m,setup.wcs)})
  const wcs=`G${setup.wcs.fixtureOffset}` as GcodeWcs
  const issues=toolpathPostCheck({moves,bottomZ:0,isLink:m=>m.role==='stepover',
    stock:{field:ZDexelField.fromBox(bounds,0.1),...stockCheckCutters(tool),intrusionToleranceMm:0.05},
    posted:output.ok ? {gcode:output.gcode,sourceToWork:transform,lineRange:output.operationSpans?.[0],readerOptions:{
      dialect:'uccnc',sessionWcs:wcs,initialPosition:transform(moves[0]),machineDefinition:state.project.machine,
      machineUnits:'mm',macroMCodes:'report',workOffsets:{[wcs]:setup.wcs.origin},
    }} : undefined,
  })
  expect(issues.filter(i=>i.check==='post')).toEqual([])
  expect(issues.filter(i=>i.check==='rapid')).toEqual([])
})

import { DEFAULT_SCALLOP3D_PARAMS, DEFAULT_PENCIL3D_PARAMS } from '../../kernel/parameterDefaults'
import { stampSmartHeightAuthority } from '../helpers/smartHeightAuthorityFixture'
import { estimateRuntimeMs } from '../../lib/cam/runtime'
import { machineCutTimeMotion } from '../../lib/simulation/machineCutTimeMotion'
import { resolveFeedrates } from '../../lib/cam/feedrates'
import { postProject } from '../../lib/post/postProject'
import { UCCNC_CONFIG } from '../../lib/post/dialects/uccnc'
import type { Operation, Project } from '../../types'

const matrix = ['knob','plate'].flatMap(part=>['parallel_3d','scallop_3d','pencil_3d'].map(type=>({part,type})))
it.each(matrix)('$part $type: production Generate links remove no stock', {timeout:600_000}, async ({part,type}) => {
  const file = part==='knob' ? path.resolve(EXAMPLES_DIR,'../examples/06-knob-handwheel/knob-handwheel.camproject') : path.join(EXAMPLES_DIR,'Feature Tour v0.31 (2026-07-25).camproject')
  const project = JSON.parse(fs.readFileSync(fixturePath(file),'utf8'))
  const setup = project.setups[0]
  let op = project.setups.flatMap((s: {operations:Operation[]})=>s.operations).find((o: Operation)=>o.type==='parallel_3d')
  if(part==='plate') project.setups.length = 1
  op = {...op, type, name:part+' '+type, status:'pending', toolpathMoves:undefined}
  if(type==='scallop_3d') op.params={...DEFAULT_SCALLOP3D_PARAMS}
  if(type==='pencil_3d') op.params={...DEFAULT_PENCIL3D_PARAMS}
  if(part==='plate') {
    const id=op.geometrySelections[0]
    const geo=project.geometry.find((g:{id:string})=>g.id===id)
    geo.boundingBox={min:{x:-30,y:-30,z:0},max:{x:30,y:30,z:4},size:{x:60,y:60,z:4},center:{x:0,y:0,z:2}}
    geo.position={x:0,y:0,z:0}
    geo.filename='Plate-NEMA17.stl'
    project.binaries[id]={stl:fs.readFileSync(fixturePath(path.resolve(__dirname,'../fixtures/WO-2935/attempt3/Plate-NEMA17.stl'))).toString('base64')}
    project.geometry=[geo]
    project.modelItems=[]
    project.modelItemDocuments={}
    const stock=project.stocks.find((s:{id:string})=>s.id==='ft-stock')
    stock.bounds={min:{x:-33,y:-33,z:0},max:{x:33,y:33,z:5},size:{x:66,y:66,z:5},center:{x:0,y:0,z:2.5}}
    stock.position={x:-33,y:-33,z:0}
    project.stocks=[stock]
    // The viewport still reads the legacy fixed-stock twin. Keep the fixture's
    // display metadata consistent with the physical stock used by Generate.
    project.sceneStock.fixedStocks=[{id:stock.id,name:stock.name,width:66,height:66,depth:5,position:stock.position}]
    // This is a real, explicitly bound setup, unlike inventory R1's old stock assignment.
    geo.stockId=stock.id
    setup.wcs.stockId=stock.id
    setup.wcs.originBinding={kind:'stock_corner',stockId:stock.id,cornerRow:1,cornerCol:1,cornerFace:'top'}
    op.params.finishDepth=4
  }
  if(!(part==='knob'&&type==='parallel_3d')) op=stampSmartHeightAuthority(op,{setupId:setup.id,geometryIds:op.geometrySelections})
  setup.operations=[op]
  await useCamStore.getState().loadProjectFromFile(JSON.stringify(project))
  await useCamStore.getState().computeAllToolpaths()
  while(useCamStore.getState().project.setups[0].operations.some(o=>o.status==='computing'||o.status==='pending')) await new Promise(r=>setTimeout(r,50))
  const state=useCamStore.getState(), actual=state.project.setups[0].operations[0]
  expect(actual.status,actual.errorMessage).toBe('ready')
  const moves=actual.toolpathMoves!
  expect(moves.length).toBeGreaterThan(1)
  const tool=state.toolLibrary.find(t=>t.id===actual.toolId)!
  const box=part==='plate' ? {minX:-33,minY:-33,minZ:0,maxX:33,maxY:33,maxZ:5} : {minX:-25.71405029296875,minY:-25.71405029296875,minZ:-10,maxX:25.71405029296875,maxY:25.71405029296875,maxZ:22.614086151123047}
  const field=ZDexelField.fromBox(box,0.1), cutter={kind:'ball' as const,diameter:tool.diameter}
  let links=0,contacting=0,retracts=0
  for(let i=1;i<moves.length;i++) {
    const a=moves[i-1],b=moves[i],seg={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
    const link=b.role==='link'||b.role==='stepover'||b.type==='rapid'
    if(link) {
      links++
      if(!(b.x===a.x&&b.y===a.y&&b.z>=a.z) && maxTraverseIntrusion(field,seg,{...cutter,diameter:cutter.diameter-2*field.cell*Math.SQRT1_2}).intrusionMm>0.05) contacting++
    }
    if(b.type==='rapid'&&b.x===a.x&&b.y===a.y&&b.z>a.z+0.5) retracts++
    if(isStockCuttingRole(effectiveMoveRole(b))) removeSweep(field,seg,cutter)
  }
  const feeds=resolveFeedrates(tool,actual.feedrateOverride,state.project.machine.rapidRate)
  const cycleMs=estimateRuntimeMs(moves,state.project.machine.rapidRate,feeds.fastTraverseRate,feeds.finishRate,machineCutTimeMotion(state.project.machine))
  const posted=postProject(state.project as Project,[state.project.setups[0]],UCCNC_CONFIG,{mode:'separate',pauseBetweenSetups:false,baseName:'link-contract',ext:'nc',selectedOpIds:{[setup.id]:[actual.id]}})
  const result=posted.files?.[0]?.result
  const postedLines=result?.ok ? result.gcode.split('\n').length : null
  const row={part,type,links,contacting,retracts,cycleMs,postedLines,moves:moves.length,postOk:posted.ok}
  if(process.env.CONTOUR_RASTER_SURFACE_OUT) {
    const out=process.env.CONTOUR_RASTER_SURFACE_OUT,phase=process.env.CONTOUR_SURFACE_PHASE??'after'
    fs.mkdirSync(out,{recursive:true})
    const retractZ=actual.resolvedHeights!.machine.retract
    const rows=[0.1,0.05].map(cell=>auditUnmachinedTravel(moves,box,tool,cell,retractZ))
    const receipt={bounds:box,tool,retractZ,group:'link-contract-raster',fixture:`${part}-${type}`,id:actual.id,name:actual.name,type,
      cycleMs,moves:moves.length,links:moves.filter(m=>m.type==='rapid'||m.role==='link').length,...profileCutDigest(moves),rows}
    fs.writeFileSync(path.join(out,`${phase}-raster-${part}-${type}.json`),JSON.stringify(receipt,null,2)+'\n')
    fs.writeFileSync(path.join(out,`${phase}-raster-${part}-${type}-moves.json.gz`),gzipSync(JSON.stringify(moves)))
    if(phase==='after')for(const surface of rows) {
      expect(surface.unmachinedCrossings,JSON.stringify(surface.witnesses)).toBe(0)
      expect(surface.contacting).toBe(0);expect(surface.gapViolations).toBe(0)
    }
  }

  console.log('[link-contract]',JSON.stringify(row))
  if(process.env.LINK_EVIDENCE_PHASE) {
    fs.mkdirSync(evidence,{recursive:true})
    const name=process.env.LINK_EVIDENCE_PHASE+'-'+part+'-'+type
    fs.writeFileSync(path.join(evidence,name+'.json'),JSON.stringify(row,null,2))
    fs.writeFileSync(path.join(evidence,name+'-moves.json'),JSON.stringify(moves))
    fs.writeFileSync(path.join(evidence,name+'.camproject'),JSON.stringify({...buildProjectFileSnapshot(state.project,state.toolLibrary,state.toolLibraries,state.holders),binaries:project.binaries,document:project.document,modelItemDocuments:project.modelItemDocuments}))
  }
  expect(posted.ok,JSON.stringify(posted.diagnostics)).toBe(true)
  expect(contacting,JSON.stringify(row)).toBe(0)
})
