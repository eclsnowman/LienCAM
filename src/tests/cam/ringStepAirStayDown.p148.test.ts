// @vitest-environment node
// P1-48: with Minimize Z travel off, a G22 ring-step air middle (proved open air between two
// stepover pieces) stays at its level. Before, the fixed heights lifted it to Retract and
// rapided straight back down: islands Pocket, six middles at Z3, 9 lifts -> 3. (The boss Pocket
// first showed it; since MD-71 corrected the Pocket hand it has no partly-air ring step.)
import {readFileSync} from 'node:fs'
import path from 'node:path'
import {expect,it,vi} from 'vitest'
import {typedMock} from '../support/typedMock'
import type {ToolpathMove} from '../../types'

const bytes=new Map<string,ArrayBuffer>()
vi.mock('../../lib/stlCache',()=>typedMock<typeof import('../../lib/stlCache')>({cacheSTL:async(id:string,b:ArrayBuffer)=>{bytes.set(id,b)},loadCachedSTL:async(id:string)=>bytes.get(id)??null,removeCachedSTL:async(id:string)=>{bytes.delete(id)}}))
vi.mock('../../lib/stepCache',async original=>typedMock<typeof import('../../lib/stepCache')>({...await original<typeof import('../../lib/stepCache')>(),cacheStep:async()=>{},loadCachedStep:async()=>null,removeCachedStep:async()=>{}}))
import {useCamStore} from '../../store'

type Handler=((e:{data:unknown})=>void)|null
const global=globalThis as unknown as {window?:Record<string,unknown>;self:{postMessage(m:unknown):void;onmessage:((e:{data:unknown})=>unknown)|null};Worker:unknown}
let active:{onmessage:Handler}|null=null
if(global.window===undefined)global.window={}
global.self={postMessage:m=>active?.onmessage?.({data:m}),onmessage:null}
await import('../../lib/cam/toolpathWorker')
const worker=global.self
global.Worker=class{onmessage:Handler=null;onerror:Handler=null;postMessage(data:unknown){active=this;void worker.onmessage?.({data})}terminate(){active=null}}

async function islandsPocket(minimize:boolean):Promise<ToolpathMove[]> {
  useCamStore.getState().newProject()
  const input=JSON.parse(readFileSync(path.resolve('src/tests/fixtures/link-pocket/islands.camproject'),'utf8'))
  for(const op of input.setups[0].operations)op.heights.minimizeZTravel=minimize
  await useCamStore.getState().loadProjectFromFile(JSON.stringify(input))
  const setup=useCamStore.getState().project.setups[0]
  const pocket=setup.operations.find(o=>o.type==='pocket_2d')!
  await useCamStore.getState().computeOperationToolpath(setup.id,pocket.id)
  const op=useCamStore.getState().project.setups[0].operations.find(o=>o.id===pocket.id)!
  expect(op.status,op.errorMessage).toBe('ready')
  return op.toolpathMoves!
}
const middles=(moves:ToolpathMove[])=>moves.flatMap((m,i)=>m.role==='fast_traverse'&&m.type!=='rapid'?[i]:[])
const lifts=(moves:ToolpathMove[])=>moves.filter((m,i)=>i>0&&m.type==='rapid'&&m.x===moves[i-1].x&&m.y===moves[i-1].y&&m.z>moves[i-1].z+0.5).length

it('Minimize Z travel off: each ring-step air middle stays at its level between its stepover pieces',{timeout:300000},async ()=>{
  const off=await islandsPocket(false),on=await islandsPocket(true)
  const at=middles(off)
  // C10a / P1-95: the allowance guard may retain a native step. Judge every
  // emitted air middle at its commanded level, rather than pinning six leads.
  expect(at.length).toBeGreaterThan(0)
  expect(at.every(i=>off[i].z===3)).toBe(true)
  for(const i of at){
    expect(['stepover','fast_traverse']).toContain(off[i-1].role);expect(['stepover','fast_traverse']).toContain(off[i+1].role)
    expect(off[i-1].z).toBe(off[i].z);expect(off[i].floorStayDown).toBe(true)
  }
  // Each of the six pieces had its own lift and drop: 9 lifts -> 3. Minimize on lifts as before.
  expect(lifts(off)).toBe(3)
  expect(lifts(on)).toBe(3)
  // Minimize on never carries the stay-down mark (its moves stay byte for byte).
  expect(on.some(m=>m.floorStayDown)).toBe(false)
})
