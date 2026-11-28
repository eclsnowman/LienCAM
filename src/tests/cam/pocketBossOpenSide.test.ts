import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
// @vitest-environment node
// BOSS-OPEN-SIDE (11-17). The boss plate: 60 x 50 pocket, 12 x 8 boss, 6 mm flat, 3 mm stepover,
// outside-in, operator-chosen Plunge. The ring at +-12 / +-7 runs exactly along the boss keep-out.
//
// 1. FD12 / DI1: #1024's open-side rule read a bridge midpoint lying ON the ring as inside or
//    outside by rounding accident and sent the bridge the long way, a 10.5 mm full-width cut beside
//    the boss at every level. On the ring is "no side known": the shorter way goes.
// 2. E2: the ring at +-9 / +-4 cannot be reached staying down, and its start is half in stock. The
//    lift now lands on the ring cut just before it (air) and steps across sideways, instead of
//    plunging a quarter of the cutter face into 4 mm of stock.
//
// Judged on the replayed stock of the production Generate, never on stored moves.
import {readFileSync} from 'node:fs'
import path from 'node:path'
import {expect,it,vi} from 'vitest'
import {typedMock} from '../support/typedMock'
import type {ToolpathMove} from '../../types'
import {ZDexelField,removeSweep} from '../../cam3d/stock'
import {sampleArcMovesForLinearConsumers} from '../../lib/cam/toolpathArcSampling'
import {isStockCuttingRole,effectiveMoveRole,motionRoleClass} from '../../lib/heights/moveRoles'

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

const cutting=(m:ToolpathMove)=>isStockCuttingRole(motionRoleClass(effectiveMoveRole(m),m.motionRole))
const LEVEL_MM=4,CELL=0.1

it.each([true,false])('boss plate Pocket, minimize Z travel %s: no full-width cut beside the boss, and only each level\'s first plunge meets stock',{timeout:600000},async minimize=>{
 useCamStore.getState().newProject()
 const input=JSON.parse(readFileSync(fixturePath(path.resolve('src/tests/fixtures/link-holes/boss.camproject')),'utf8'))
 for(const op of input.setups[0].operations)op.heights.minimizeZTravel=minimize
 await useCamStore.getState().loadProjectFromFile(JSON.stringify(input))
 const setup=useCamStore.getState().project.setups[0]
 await useCamStore.getState().computeOperationToolpath(setup.id,'boss-preparation')
 const state=useCamStore.getState(),op=state.project.setups[0].operations.find(o=>o.id==='boss-preparation')!
 expect(op.status,op.errorMessage).toBe('ready')
 const tool=state.toolLibrary.find(t=>t.id===op.toolId)!,D=tool.diameter
 // Owner 2026-10-31 / rule 7: replay the production arcs, not endpoint chords through the boss.
 const moves=sampleArcMovesForLinearConsumers(op.toolpathMoves!,{maxChordMm:CELL/2,maxAngleDeg:2})
 const b=state.project.stocks![0],p=b.position,s=b.bounds.size
 const field=ZDexelField.fromBox({minX:p.x,minY:p.y,minZ:p.z,maxX:p.x+s.x,maxY:p.y+s.y,maxZ:p.z+s.z},CELL,8_000_000)
 const flat={kind:'flat' as const,diameter:D}
 const plungesIntoStock:{x:number;y:number;z:number;mm3:number}[]=[]
 let slotBesideBossMm=0,firstRingSlotMm=0
 for(let i=1;i<moves.length;i++){
  const a=moves[i-1],m=moves[i]
  if(!cutting(m))continue
  const lateral=Math.hypot(m.x-a.x,m.y-a.y)
  const volume=removeSweep(field,{x0:a.x,y0:a.y,z0:a.z,x1:m.x,y1:m.y,z1:m.z},flat).removedVolumeMm3
  if(lateral===0){if(m.z<a.z&&volume>0.5)plungesIntoStock.push({x:m.x,y:m.y,z:m.z,mm3:volume});continue}
  // Engaged width = removed volume / (length x level depth). 0.9 D and up is a slot.
  if(volume/(lateral*LEVEL_MM)<0.9*D)continue
  // The first outside ring (tool centre at +-27 / +-22) is a slot by nature; anything nearer the boss is not.
  if(Math.max(Math.abs(a.x),Math.abs(m.x))>20||Math.max(Math.abs(a.y),Math.abs(m.y))>15)firstRingSlotMm+=lateral
  else slotBesideBossMm+=lateral
 }
 expect(firstRingSlotMm,'the probe sees the first ring as the slot it is').toBeGreaterThan(500)
 expect(slotBesideBossMm,'FD12: full-width cutting beside the boss').toBeLessThan(0.5)
 // One plunge per level meets stock: the operator's Plunge entry at the first ring start (27, -22).
 expect(plungesIntoStock.map(q=>[q.x,q.y,q.z])).toEqual([[27,-22,13],[27,-22,9],[27,-22,5]])
 // The part: the boss stands to the stock top, the floor is at Z5 and no lower.
 let bossCut=0,floorLow=0
 for(let j=0;j<field.ny;j++)for(let i=0;i<field.nx;i++){
  const x=field.originX+(i+0.5)*CELL,y=field.originY+(j+0.5)*CELL,top=field.top[j*field.nx+i]
  if(Math.abs(x)<6-CELL&&Math.abs(y)<4-CELL){if(top<17-1e-4)bossCut++}
  else if(Math.abs(x)<30-CELL&&Math.abs(y)<25-CELL&&top<5-1e-4)floorLow++
 }
 expect(bossCut,'T1: boss cells cut').toBe(0)
 expect(floorLow,'T1: floor cells below Z5').toBe(0)
})
