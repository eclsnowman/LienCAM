// P1-H3 (TOOLPATH-SPEC H3): shared harness for the settings-have-effect guard. The guard is
// sharded over several test files (settingsHaveEffect.p1h3*.test.ts) so the heavy 3D cases
// run in parallel workers; each shard declares the same module mocks (see the shards).
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { buildOperationFromDraft, editStoredOperation } from '../../store/slices/toolpaths'
import { allSchemas } from '../../lib/opschema/schemas'
import { applyEdit, readValues, choicesOf, rangeFor, type OpSchema, type ParamDecl, type ParamValue } from '../../lib/opschema'
import { resolveMessage } from '../../notices'
import { parameterDefaults, defaultHeights, defaultPasses, defaultLinking } from '../../kernel/parameterDefaults'
import { buildDrillBoreSmartHeightIntent } from '../../lib/cam/smartHeights'
import { legacyHeightIntentForOperation } from '../../lib/cam/heightIntent'
import { preclearThreadStock } from '../helpers/preclearedThreadStock'
import { smartHeightAuthorityFixture } from '../helpers/smartHeightAuthorityFixture'
import { chainScene } from '../benchmark/chainRunner'
import { CHAINS } from '../benchmark/registry'
import { BvhKernel } from '../../cam3d/kernel/bvhKernel'
import { Cam3dClient, type WorkerLike } from '../../cam3d/worker/client'
import { Cam3dDispatcher } from '../../cam3d/worker/dispatcher'
import type { Cam3dRequest } from '../../cam3d/worker/protocol'
import type { WorkerRequestMsg, WorkerResponseMsg } from '../../lib/cam/types'
import type { Operation, OperationType, Loop2D, ToolpathMove, Tool, ImportedGeometry } from '../../types'
import { useCamStore } from '../../store'

import { transport } from './settingsHaveEffect.p1h3.transport'

const ROOT = '.test-scratch/src/tests/evidence/P1-H3'
const audit = process.env.P1H3_AUDIT === '1'
const schemas = [...allSchemas().values()].filter(s => s.opType in parameterDefaults)
let scene: Awaited<ReturnType<typeof chainScene>>
let client: Cam3dClient
let active: { onmessage: ((e: { data: WorkerResponseMsg }) => void) | null } | null = null
let workerSelf: { onmessage: (e: { data: WorkerRequestMsg }) => Promise<void> }
beforeAll(async () => {
  const storage={getItem:()=>null,setItem:()=>{},removeItem:()=>{}}
  vi.stubGlobal('localStorage',storage)
  vi.stubGlobal('window',{localStorage:storage})
  // Keep native drop contact in process; the Worker shim transports 2D planning only.
  vi.stubGlobal('navigator',{hardwareConcurrency:2})
  scene = await chainScene(CHAINS[0])
  // Compact version of the established feature-block case: same sloped walls,
  // multiple holes, pocket and boss, half size to keep the setting guard cheap.
  for(let i=0;i<scene.mesh.positions.length;i++) scene.mesh.positions[i]*=0.5
  scene.mesh.bounds={min:scene.mesh.bounds.min.map(v=>v*0.5) as [number,number,number],max:scene.mesh.bounds.max.map(v=>v*0.5) as [number,number,number]}
  for(const box of [scene.geometry.boundingBox,scene.physicalStock.bounds]) {
    for(const v of [box.min,box.max,box.size,box.center]) { v.x*=0.5;v.y*=0.5;v.z*=0.5 }
  }
  scene.sceneStock.fixedStocks=scene.sceneStock.fixedStocks.map(s=>({...s,width:s.width*0.5,height:s.height*0.5,depth:s.depth*0.5}))
  transport.mesh = scene.mesh
  const channel: WorkerLike = { onmessage: null, onerror: null, postMessage: message => dispatcher.handle(message as Cam3dRequest), terminate() {} }
  const dispatcher = new Cam3dDispatcher(new BvhKernel(), message => channel.onmessage?.({ data: message } as MessageEvent))
  client = new Cam3dClient(channel)
  transport.client = client
  vi.stubGlobal('self', { postMessage: (m: WorkerResponseMsg) => active?.onmessage?.({ data: m }), onmessage: null })
  await import('../../lib/cam/toolpathWorker')
  workerSelf = globalThis.self as unknown as typeof workerSelf
  vi.stubGlobal('Worker', class {
    onmessage: ((e: { data: WorkerResponseMsg }) => void) | null = null
    postMessage(data: WorkerRequestMsg) { active = this; void workerSelf.onmessage({ data }) }
    terminate() { active = null }
  })
}, 60000)
afterAll(async () => { await client?.dispose(); vi.unstubAllGlobals() })

const circle = (id: string, x: number, y: number, r: number): Loop2D => ({ id, closed: true, type: 'contour', layerId: 'L', area: Math.PI*r*r,
  points: Array.from({ length: 64 }, (_, i) => ({ x: x+r*Math.cos(i*Math.PI/32), y: y+r*Math.sin(i*Math.PI/32) })) })
function loopsFor(type: string): Loop2D[] {
  if (['drill', 'bore', 'thread_mill'].includes(type)) return [circle('hole-a', 6, 6, 4), circle('hole-b', 16, 9, 4.5), circle('hole-c', 24, 5, 4)]
  const rect = (id: string, x: number, y: number): Loop2D => ({ id, closed: true, type: 'contour', layerId: 'L', area: 80,
    points: [{x,y}, {x:x+10,y}, {x:x+10,y:y+8}, {x,y:y+8}] })
  const loops = [rect('loop-1', 2, 2), rect('loop-2', 17, 3)]
  if (type === 'engrave') loops.push({ id: 'open', closed: false, type: 'contour', layerId:'L', area:0, points:[{x:4,y:15},{x:12,y:18},{x:20,y:15}] })
  return loops
}
function edit(schema: OpSchema, op: Operation, key: string, value: ParamValue): Operation {
  const context={creating:schema.opType==='vcarve',setupId:scene.setups[0].id,setup:scene.setups[0]}
  return { ...op, ...applyEdit(schema, op as unknown as Record<string, unknown>, key, value, context) } as Operation
}
function fixture(schema: OpSchema): Operation {
  const type = schema.opType as OperationType
  let op = { ...scene.setups[0].operations[0], id:'h3', type, status:'pending', toolpathMoves:undefined,
    params: structuredClone(parameterDefaults[type]), heights: { ...defaultHeights, clearanceHeight:40, retractHeight:30, feedHeight:25, topHeight:scene.physicalStock.bounds.max.z, bottomHeight:scene.physicalStock.bounds.max.z-4 },
    passes:structuredClone(defaultPasses), linking:structuredClone(defaultLinking), geometrySelections:[scene.geometryId], toolId:'h3-tool' } as unknown as Operation
  for (const p of schema.params) {
    if (p.type === 'geometry' || p.type === 'tool' || p.key.startsWith('heightPlan.') || p.default === null) continue
    if(p.visible && !p.visible(readValues(schema,op as unknown as Record<string,unknown>))) continue
    op = edit(schema, op, p.key, p.default)
  }
  op.params = { ...op.params, geometryId: scene.geometryId, loopIds: loopsFor(type).map(l=>l.id) }
  op.smartHeight = smartHeightAuthorityFixture(type, { setupId:scene.setups[0].id, heights:op.heights,
    params:op.params as Record<string, unknown>, geometryIds:[scene.geometryId], stockId:scene.physicalStock.id, explicitDepthMm:['pocket_2d','adaptive_clearing_2d','face'].includes(type)?-(scene.physicalStock.bounds.max.z-4):4 })
  if(type==='drill'||type==='bore') op.smartHeight={kind:'smart_v2',intent:buildDrillBoreSmartHeightIntent({operationType:type,setupId:scene.setups[0].id,
    safetyIntent:legacyHeightIntentForOperation(op),mode:'explicit_depth',geometryIds:[scene.geometryId],explicitStartWcsMm:scene.physicalStock.bounds.max.z,explicitEndWcsMm:scene.physicalStock.bounds.max.z-4})}
  return op
}
function prerequisites(schema: OpSchema, p: ParamDecl, op: Operation): [Operation, Record<string, ParamValue>] {
  const initial = readValues(schema, op as unknown as Record<string, unknown>)
  if (!p.visible || p.visible(initial)) return [op, {}]
  const toggles: [string, ParamValue][] = schema.params.flatMap(d => d.key === p.key ? [] : d.type === 'choice'
    ? (d.choices ?? []).map(c => [d.key,c.value] as [string,ParamValue]) : d.type === 'boolean' ? [[d.key,!initial[d.key]] as [string,ParamValue]] : [])
  let states: { op:Operation; changes:Record<string,ParamValue> }[] = [{op,changes:{}}]
  for (let depth=0; depth<3; depth++) {
    const next: typeof states = []
    for (const state of states) for (const [key,value] of toggles) {
      if (key in state.changes) continue
      const changes = {...state.changes,[key]:value}, candidate = edit(schema,state.op,key,value)
      if (p.visible(readValues(schema,candidate as unknown as Record<string,unknown>))) return [candidate,changes]
      if (depth<2) next.push({op:candidate,changes})
    }
    states=next
  }
  throw new Error('No visible case for '+schema.opType+'/'+p.key)
}
function changedValue(schema:OpSchema,p:ParamDecl,op:Operation): ParamValue {
  const values=readValues(schema,op as unknown as Record<string,unknown>), value=values[p.key]
  if(p.key==='params.sortStrategy') return 'by_y'
  if(p.key==='params.targetDiameter') return 7.5
  if(p.key==='params.majorDiameter') return 9.5
  if(p.key==='heightPlan.topWcsMm') return scene.physicalStock.bounds.max.z+0.5
  if(p.key==='heightPlan.explicitStartWcsMm') return scene.physicalStock.bounds.max.z+0.5
  if (p.type==='boolean') return !value
  if (p.type==='choice') return choicesOf(schema,p,values).find(c=>c.value!==value)?.value ?? value
  if (p.type==='tool') return 'h3-tool-small'
  if (p.key==='thread.preset') return '3/8-16-UNC'
  if (p.type==='geometry') return p.key==='params.faceScope' ? [0] as never : 'alternate'
  const n=typeof value==='number'?value:0
  let changed=n===0 ? Math.max(p.step??0.5,0.5) : n*0.6
  if (p.type==='integer') changed=n+1
  const limits=rangeFor(schema,p,{toolDiameter:op.type==='vcarve'?8:3})
  if (limits?.min!==undefined) changed=Math.max(changed,limits.min+(limits.minExclusive?0.1:0))
  if (limits?.max!==undefined) changed=Math.min(changed,limits.max)
  return changed===n ? n+(p.step??0.5) : changed
}
const generated = new Map<string, Awaited<ReturnType<typeof generateUncached>>>()
async function generate(op:Operation, changes:Record<string,ParamValue> = {}) {
  const key=JSON.stringify([op.type,changes])
  const existing=generated.get(key)
  if(existing) return existing
  const result=await generateUncached(op,changes)
  generated.set(key,result)
  return result
}
async function generateUncached(op:Operation, changes:Record<string,ParamValue>) {
  if(changes['heightPlan.mode']==='bounded_band') {
    const heights={...op.heights,heightIntent:undefined}
    op={...op,heights:{...heights,heightIntent:legacyHeightIntentForOperation({...op,heights})}}
  }
  const is3d=op.type.endsWith('_3d'), external=op.type==='thread_mill'&&(changes['params.threadKind']??op.params.threadKind)==='external'
  const loops=external?[circle('hole-a',15,10,5)]:loopsFor(op.type)
  const geometry:ImportedGeometry={...scene.geometry,...(!is3d?{type:'curves_2d' as const, format:'dxf' as const, loops, layers2d:[{id:'L',name:'L',color:'#ffffff',visible:true,frame:'geometry_local' as const,projectionPlane:{origin:{x:0,y:0,z:scene.physicalStock.bounds.max.z},normal:{x:0,y:0,z:1},xAxis:{x:1,y:0,z:0},yAxis:{x:0,y:1,z:0}}}]}:{})}
  const type = ['chamfer','vcarve','engrave'].includes(op.type)?'v_bit':op.type==='drill'?'drill':is3d&&op.type!=='adaptive_3d'?'ball_end_mill':op.type==='thread_mill'?'thread_mill':'flat_end_mill'
  const tool:Tool={...scene.tools[0], id:'h3-tool',type,diameter:3,shankDiameter:3,fluteLength:60,overallLength:80,angleFromAxisDeg:45,tipDiameter:0.1,threadPitch:1.5,threadFormAngleDeg:60}
  if(op.type==='vcarve') {tool.diameter=8;tool.shankDiameter=8}
  const tools=[tool,{...tool,id:'h3-tool-small',diameter:op.type==='vcarve'?6:2,shankDiameter:op.type==='vcarve'?6:2}]
  useCamStore.setState(s=>({toolLibrary:tools,project:{...s.project,geometry:[geometry,{...geometry,id:'alternate',loops:loops.slice(0,1)}],
    setups:[{...scene.setups[0],operations:[op]}], stocks:[scene.physicalStock],sceneStock:scene.sceneStock,toolLibrary:tools,activeSetupId:scene.setups[0].id},toolpathBatch:null}))
  if(['chamfer','vcarve','pattern'].includes(op.type)) {
    const built=buildOperationFromDraft(scene.setups[0].id,op as unknown as Record<string,unknown>,op.id)
    useCamStore.setState(s=>({project:{...s.project,setups:[{...s.project.setups[0],operations:[built.op]}]}}))
  }
  await useCamStore.getState().loadProjectFromFile(JSON.stringify(useCamStore.getState().project))
  for(const [key,value] of Object.entries(changes)) {
    const refused=editStoredOperation(scene.setups[0].id,op.id,key,value)
    if(refused) return {status:'refused',error:refused,count:0,hash:hash([]),stats:stats([])}
  }
  if(op.type==='thread_mill') {
    const current=useCamStore.getState().project.setups[0].operations.find(o=>o.id===op.id)!
    await preclearThreadStock({setupId:scene.setups[0].id,stockId:scene.physicalStock.id,bounds:scene.physicalStock.bounds,
      cylinders:external?[{x:15,y:10,radius:5}]:[{x:6,y:6,radius:4},{x:16,y:9,radius:4.5},{x:24,y:5,radius:4}],kind:current.params.threadKind==='external'?'external':'internal',floorZ:scene.physicalStock.bounds.max.z-11})
  }
  await useCamStore.getState().computeOperationToolpath(scene.setups[0].id,op.id)
  const result=useCamStore.getState().project.setups[0].operations.find(o=>o.id===op.id)!, moves=result.toolpathMoves??[]
  return {status:result.status,error:result.errorMessage,count:moves.length,hash:hash(moves),stats:stats(moves)}
}
function hash(moves:ToolpathMove[]) { return createHash('sha256').update(JSON.stringify(moves)).digest('hex').slice(0,12) }
function stats(moves:ToolpathMove[]) {
  const z=moves.map(m=>m.z)
  return { minZ:z.length?z.reduce((a,b)=>Math.min(a,b),Infinity):null,maxZ:z.length?z.reduce((a,b)=>Math.max(a,b),-Infinity):null,arcs:moves.filter(m=>m.type==='arc_cw'||m.type==='arc_ccw').length }
}

export interface GuardShard {
  name: string
  /** Picks this shard's WORKS cases; `i` counts the case within its operation type. */
  select: (row: { op: string; key: string }, i: number) => boolean
  /** Also check the inventory rows (one shard does). */
  inventory?: boolean
  /** Runs the P1H3_AUDIT=1 table audit (one shard does). */
  audit?: boolean
}

/** Every WORKS setting this shard selects changes production moves through Open/Generate. */
export function settingsGuard(shard: GuardShard): void {
  it('every audited WORKS setting changes production moves through Open/Generate ('+shard.name+')', async () => {
    if (audit) {
      if (!shard.audit) return
      mkdirSync(ROOT,{recursive:true})
      const rows:unknown[]=[]
      for (const schema of schemas) {
        if(process.env.P1H3_OP && !process.env.P1H3_OP.split(',').includes(schema.opType)) continue
        const base=fixture(schema)
        for (const p of schema.params) {
          if(process.env.P1H3_KEYS && !process.env.P1H3_KEYS.split(',').includes(p.key)) continue
          try {
            const [op,requires]=prerequisites(schema,p,structuredClone(base)), value=changedValue(schema,p,op)
            const before=await generate(base,requires), after=await generate(base,{...requires,[p.key]:value})
            const row={op:schema.opType,key:p.key,shown:readValues(schema,op as unknown as Record<string,unknown>)[p.key],label:resolveMessage(p.labelKey),help:p.helpKey?resolveMessage(p.helpKey):'',default:p.default,value,requires,before,after}
            rows.push(row)
            console.log('H3',row.op,row.key,before.count,after.count,before.hash!==after.hash?'CHANGED':'SAME',before.error??'',after.error??'')
          } catch(error) { rows.push({op:schema.opType,key:p.key,label:resolveMessage(p.labelKey),help:p.helpKey?resolveMessage(p.helpKey):'',default:p.default,error:String(error)}) }
          writeFileSync(ROOT+'/audit'+(process.env.P1H3_OP?'-'+process.env.P1H3_OP:'')+(process.env.P1H3_KEYS?'-targeted':'')+'.json',JSON.stringify(rows,null,2))
        }
      }
      return
    }
    const table=readFileSync('src/tests/fixtures/P1-H3/TABLE.md','utf8').replace(/\r\n/g,'\n')
    const cases=JSON.parse(table.split('<!-- WORKS_CASES\n')[1].split('\nWORKS_CASES -->')[0]) as {op:string;key:string;value:ParamValue;requires:Record<string,ParamValue>}[]
    expect(cases.length).toBe((table.match(/\| WORKS \|/g)??[]).length)
    expect(cases.length).toBeGreaterThan(0)
    if(shard.inventory) for(const schema of schemas) for(const p of schema.params) {
      expect(table,'Missing inventory row '+schema.opType+'/'+p.key).toContain('| '+schema.opType+' | `'+p.key+'` |')
    }
    const refreshed:unknown[]=[]
    const index=new Map<string,number>()
    const mine=cases.filter(row=>{const i=index.get(row.op)??0;index.set(row.op,i+1);return shard.select(row,i)})
    expect(mine.length,shard.name+' selects no cases').toBeGreaterThan(0)
    for(const row of mine) {
      const schema=schemas.find(s=>s.opType===row.op)!
      const before=await generate(fixture(schema),row.requires),after=await generate(fixture(schema),{...row.requires,[row.key]:row.value})
      expect(before.status,row.op+'/'+row.key+' baseline: '+before.error).toBe('ready')
      expect(after.status,row.op+'/'+row.key+' changed: '+after.error).toBe('ready')
      expect(before.count).toBeGreaterThan(0)
      expect(after.count).toBeGreaterThan(0)
      expect(after.hash,row.op+'/'+row.key).not.toBe(before.hash)
      if(process.env.P1H3_REFRESH==='1') {
        const p=schema.params.find(p=>p.key===row.key)!
        let shown=fixture(schema)
        for(const [key,value] of Object.entries(row.requires)) shown=edit(schema,shown,key,value)
        refreshed.push({...row,default:p.default,shown:readValues(schema,shown as unknown as Record<string,unknown>)[p.key],label:resolveMessage(p.labelKey),help:p.helpKey?resolveMessage(p.helpKey):'',before,after})
        writeFileSync(ROOT+'/audit-guard-'+shard.name+'.json',JSON.stringify(refreshed,null,2))
      }
    }
  }, 3600000)
}
