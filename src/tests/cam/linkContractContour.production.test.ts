import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment node
//
// Real store Generate and production stock replay. Browser-only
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


import { useCamStore } from '../../store'
import {auditUnmachinedTravel} from '../helpers/unmachinedTravelReplay'
import { gunzipSync, gzipSync } from 'node:zlib'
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


const evidence=process.env.CONTOUR_EVIDENCE_DIR??path.resolve('src/tests/fixtures/link-contour')
const names=['nema-tabs','multi-depth','inside-boss','nema-chamfer','clear-contour','clear-chamfer']
import { replayProfileTravel as replay } from '../helpers/profileLinkReplay'
beforeEach(()=>useCamStore.getState().newProject())
it.each(names.flatMap(name=>[true,false].map(minimize=>({name,minimize}))))('$name minimize=$minimize production travel, exact cuts and stock replay',{timeout:600000},async({name,minimize})=>{
  const phase=process.env.CONTOUR_PHASE??'after',suffix=minimize?'':'-fixed'
  const project=JSON.parse(fs.readFileSync(fixturePath(path.join(evidence,name+'.camproject')),'utf8'))
  project.setups[0].operations[0].heights.minimizeZTravel=minimize
  await useCamStore.getState().loadProjectFromFile(JSON.stringify(project))
  const setup=useCamStore.getState().project.setups[0],id=setup.operations[0].id,runs=[]
  for(let i=0;i<(process.env.CONTOUR_BENCHMARK?3:1);i++) {
    const start=performance.now();await useCamStore.getState().computeOperationToolpath(setup.id,id)
    const op=useCamStore.getState().project.setups[0].operations[0]
    expect(op.status,op.errorMessage).toBe('ready');runs.push({wallMs:performance.now()-start,computeMs:op.computeTimeMs})
  }
  const state=useCamStore.getState(),op=state.project.setups[0].operations[0],moves=op.toolpathMoves!
  const stock=state.project.stocks!.find(s=>s.id===setup.wcs.stockId)!,b=stock.bounds,p=stock.position
  const bounds={minX:p.x,minY:p.y,minZ:p.z,maxX:p.x+b.size.x,maxY:p.y+b.size.y,maxZ:p.z+b.size.z}
  const tool=state.toolLibrary.find(t=>t.id===op.toolId)!
  const before=phase==='before'?moves:JSON.parse(gunzipSync(fs.readFileSync(fixturePath(path.join(evidence,'before-node-'+name+suffix+'-moves.json.gz')))).toString())
  const rows=[0.1,0.05].map(cell=>({before:replay(before,bounds,tool,cell),after:replay(moves,bounds,tool,cell)}))
  if(process.env.CONTOUR_PHASE) {
    fs.writeFileSync(path.join(evidence,phase+'-node-'+name+suffix+'-moves.json.gz'),gzipSync(JSON.stringify(moves)))
    fs.writeFileSync(path.join(evidence,phase+'-'+name+suffix+'-proof.json'),JSON.stringify({runs,cycleMs:op.estimatedCutTimeMs,bounds,tool,rows},null,2)+'\n')
  }
  if(phase!=='before'||process.env.CONTOUR_NEGATIVE)for(const row of rows) {
    expect(row.after.contacting,JSON.stringify(row.after.witnesses)).toBe(0)
    expect(row.after.gapViolations,JSON.stringify(row.after.witnesses)).toBe(0)
  }
  if(phase!=='before') {
    const retractZ=op.resolvedHeights!.machine.retract
    const surfaceRows=[0.1,0.05].map(cell=>auditUnmachinedTravel(moves,bounds,tool,cell,retractZ))
    for(const row of surfaceRows)expect(row.unmachinedCrossings,JSON.stringify(row.witnesses)).toBe(0)
    if(process.env.CONTOUR_PHASE)fs.writeFileSync(path.join(evidence,phase+'-'+name+suffix+'-surface-proof.json'),JSON.stringify(surfaceRows,null,2)+'\n')
    const baseline=JSON.parse(fs.readFileSync(fixturePath(path.join(evidence,'before-'+name+suffix+'-proof.json')),'utf8'))
    expect(op.estimatedCutTimeMs!).toBeLessThanOrEqual(baseline.cycleMs*1.1)
  }
})



