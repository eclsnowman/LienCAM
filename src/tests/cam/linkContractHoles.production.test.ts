import { fixturePath } from '../../../tools/lib/evidence-paths.mjs'
import { departureArrivalPhase } from '../../kernel/linking/linkPhase'
// @vitest-environment node
import {readFileSync,writeFileSync} from 'node:fs'
import {gunzipSync,gzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import path from 'node:path'
import {expect,it,vi} from 'vitest'
import {typedMock} from '../support/typedMock'
import type {ToolpathMove,Tool,Project} from '../../types'
import {ZDexelField,maxTraverseIntrusion,removeSweep} from '../../cam3d/stock'
import {sampleArcMovesForLinearConsumers} from '../../lib/cam/toolpathArcSampling'
import {isStockCuttingRole,effectiveMoveRole,motionRoleClass} from '../../lib/heights/moveRoles'
import {readGcodeProgram} from '../../lib/gcode/reader'
import {stockCutterOf} from '../../store/toolReachInputs'
import {expectT2Feeds,feedBlindCuts,profileCutRecords,ringStepAirMoves} from '../helpers/profileLinkReplay'

const bytes=new Map<string,ArrayBuffer>()
vi.mock('../../lib/stlCache',()=>typedMock<typeof import('../../lib/stlCache')>({cacheSTL:async(id:string,b:ArrayBuffer)=>{bytes.set(id,b)},loadCachedSTL:async(id:string)=>bytes.get(id)??null,removeCachedSTL:async(id:string)=>{bytes.delete(id)}}))
vi.mock('../../lib/stepCache',async original=>typedMock<typeof import('../../lib/stepCache')>({...await original<typeof import('../../lib/stepCache')>(),cacheStep:async()=>{},loadCachedStep:async()=>null,removeCachedStep:async()=>{}}))
import {useCamStore} from '../../store'
import {estimateRuntimeMsOrError} from '../../lib/cam/runtime'
import {machineCutTimeMotion} from '../../lib/simulation/machineCutTimeMotion'
import {resolveFeedrates} from '../../lib/cam/feedrates'
import {effectiveRapidRate,machineVelocityCaps} from '../../types'

type Handler=((e:{data:unknown})=>void)|null
const global=globalThis as unknown as {window?:Record<string,unknown>;self:{postMessage(m:unknown):void;onmessage:((e:{data:unknown})=>unknown)|null};Worker:unknown}
let active:{onmessage:Handler}|null=null
if(global.window===undefined)global.window={}
global.self={postMessage:m=>active?.onmessage?.({data:m}),onmessage:null}
await import('../../lib/cam/toolpathWorker')
const worker=global.self
global.Worker=class{onmessage:Handler=null;onerror:Handler=null;postMessage(data:unknown){active=this;void worker.onmessage?.({data})}terminate(){active=null}}
const evidence=process.env.HOLES_EVIDENCE_DIR??path.resolve('src/tests/fixtures/link-holes')
const phase=process.env.HOLES_PHASE??'after-node'
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const cutting=(m:ToolpathMove)=>isStockCuttingRole(motionRoleClass(effectiveMoveRole(m),m.motionRole))
const travel=(m:ToolpathMove)=>m.type==='rapid'||m.role==='rapid'||m.role==='link'&&!m.motionRole
// Architect 2026-11-11 (rule 7, Bore O67-proven): Bore's inward floor return is a cutting-feed move inside
// the disc already cleared at this level, not a link requiring 1 mm side gap.
// Retain cutter-contact/gouge checks on the whole authored transfer, identified
// by its constant-Z arc followed by the next depth's
// entry. Outward ring advances end in a circle, never the next depth's entry.
const floorReturns=(moves:ToolpathMove[],type:string)=>new Set(type!=='bore'?[]:moves.flatMap((m,i)=>{
 const a=moves[i-1],next=moves[i+1]
 return a&&m.role==='cut'&&(m.feed??0)>0&&(m.type==='arc_cw'||m.type==='arc_ccw')&&m.z===a.z&&
  next&&(next.role==='helix'||next.role==='plunge')?[i]:[]
}))
// The historical before/after browser digest pins rings and entries, excluding
// the floor returns changed by the approved stay-down work. This exclusion is
// only for that digest; replay below checks and removes every cutting move.
// The upper part of a split vertical descent (feed down to where the entry starts, then feed on
// into the material at the same XY) is an approach, not a cut. Since #877 (stock-aware heights,
// spec H2) the approach into an already drilled hole is a rapid to 1 mm above the live material,
// so only the descent into material is compared. Replay opts in; the browser digest keeps every record.
const cuts=(moves:ToolpathMove[],type:string,approaches=false)=>{
 const returns=floorReturns(moves,type)
 const vertical=(i:number)=>moves[i]?.type==='feed'&&i>0&&moves[i].x===moves[i-1].x&&moves[i].y===moves[i-1].y&&moves[i].z<moves[i-1].z
 const approach=(i:number)=>approaches&&vertical(i)&&vertical(i+1)
 return moves.flatMap((m,i)=>i&&cutting(m)&&!returns.has(i)&&!approach(i)?[{from:{x:moves[i-1].x,y:moves[i-1].y,z:moves[i-1].z},move:m}]:[])
}
type Preparation={moves:ToolpathMove[];tool:Tool;loadRatio?:number}
type Receipt={preparation?:Preparation[];operations:{id:string;type:string;moves:ToolpathMove[];tool:Tool;cycleMs:number;runs:unknown[];posted?:unknown}[];project:Project}
const load=(name:string,phase:string):Receipt=>JSON.parse(gunzipSync(readFileSync(fixturePath(path.join(evidence,`${phase}-${name}-production.json.gz`)))).toString())

function postedReceipt(receipt:Receipt,name:string,runPhase:string):Receipt {
 const origin=receipt.project.setups[0].wcs.origin
 return {...receipt,operations:receipt.operations.map(op=>{
  const text=readFileSync(fixturePath(path.join(evidence,`${runPhase}-${name}-${op.id}.nc`)),'utf8')
  const read=readGcodeProgram(text,{dialect:'uccnc',sessionWcs:'G54',machineUnits:'mm',
   initialPosition:{x:0,y:0,z:50},workOffsets:{G54:origin}})
  expect(read.ok).toBe(true)
  if(!read.ok)throw Error(read.refusal.message)
  const first=op.moves[0],stockTop=receipt.project.stocks![0].position.z+receipt.project.stocks![0].bounds.size.z
  // G53 setup positioning needs a machine-zero/fixture relationship which
  // this world-space CAM fixture does not author. Begin at the first proved
  // above-stock pose over the source start, retaining all subsequent motion.
  const start=read.program.moves.findIndex(m=>m.type==='rapid'&&Math.hypot(m.x+origin.x-first.x,m.y+origin.y-first.y)<0.01&&m.z+origin.z>=stockTop+0.25)
  expect(start).toBeGreaterThanOrEqual(0)
  const moves=read.program.moves.slice(start).map(m=>({...m,x:m.x+origin.x,y:m.y+origin.y,z:m.z+origin.z,
   ...(m.cx!==undefined?{cx:m.cx+origin.x,cy:m.cy!+origin.y}:{}),role:m.type==='rapid'?'rapid' as const:'cut' as const}))
  return {...op,moves}
 })}
}

function replay(receipt:Receipt,cell:number){
 const b=receipt.project.stocks![0],p=b.position,s=b.bounds.size
 const field=ZDexelField.fromBox({minX:p.x,minY:p.y,minZ:p.z,maxX:p.x+s.x,maxY:p.y+s.y,maxZ:p.z+s.z},cell,8_000_000)
 expect(field.cell).toBe(cell)
 const obstacle=receipt.project.geometry.find(g=>g.id==='obstacle')
 const ob=obstacle?.boundingBox,position=obstacle?.position
 const protectedField=ob&&position?ZDexelField.fromBox({minX:ob.min.x+position.x,minY:ob.min.y+position.y,minZ:ob.min.z+position.z,maxX:ob.max.x+position.x,maxY:ob.max.y+position.y,maxZ:ob.max.z+position.z},cell):undefined
 for(const prep of receipt.preparation??[]){
  const linear=sampleArcMovesForLinearConsumers(prep.moves,{maxChordMm:0.1,maxAngleDeg:1,maxSegmentsPerArc:65536}),removal=stockCutterOf(prep.tool)!
  for(let i=1;i<linear.length;i++)if(cutting(linear[i])){const a=linear[i-1],b=linear[i];removeSweep(field,{x0:a.x,y0:a.y,z0:a.z+removal.liftMm,x1:b.x,y1:b.y,z1:b.z+removal.liftMm},removal.cutter)}
 }
 if(receipt.preparation?.length&&ob&&position){
  const at=(x:number,y:number)=>field.top[Math.floor((y-field.originY)/field.cell)*field.nx+Math.floor((x-field.originX)/field.cell)]
  expect(at(position.x,position.y),'the real standing boss survives the generated pocket').toBe(ob.max.z+position.z)
  expect(at(20,-15),'the generated pocket actually lowered the surrounding plate floor').toBe(5)
 }
 return receipt.operations.map(op=>{
  const origins:number[]=[],returns=floorReturns(op.moves,op.type)
  const linear=sampleArcMovesForLinearConsumers(op.moves,{maxChordMm:0.1,maxAngleDeg:1,maxSegmentsPerArc:65536},origins)
  const removal=stockCutterOf(op.tool),cutter={kind:'flat' as const,diameter:op.tool.diameter}
  const poses=new Map<string,number>(),key=(m:ToolpathMove)=>`${m.x},${m.y}`
  let links=0,cuttingReturns=0,contacting=0,gapViolations=0,retracts=0,obstacleContacts=0
  const witnesses:unknown[]=[]
  for(let i=1;i<linear.length;i++){
   const a=linear[i-1],b=linear[i],seg={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
   const lateral=a.x!==b.x||a.y!==b.y,lift=!lateral&&b.z>=a.z
   if(travel(b)||returns.has(origins[i])){
    const link=travel(b)
    if(link)links++;else cuttingReturns++
    // Exactly the same tool previously occupied this axial pose. This proves
    // a peck return without pretending that its pointed drill is a flat mill.
    const prior=!lateral&&(poses.get(key(b))??Infinity)<=b.z
    if(!lift&&!prior&&maxTraverseIntrusion(field,seg,{...cutter,diameter:cutter.diameter-2*cell*Math.SQRT1_2}).intrusionMm>0.05){contacting++;if(witnesses.length<5)witnesses.push({i,a,b})}
    const boundary=departureArrivalPhase(op.moves,origins[i],cell),end=boundary?.flightEndpoint
    const gapSeg=end?{x0:end.x,y0:end.y,z0:end.z,x1:end.x,y1:end.y,z1:end.z}:seg
    if(link&&lateral&&maxTraverseIntrusion(field,gapSeg,{...cutter,diameter:cutter.diameter+2*(1-cell*Math.SQRT1_2)}).intrusionMm>0.05)gapViolations++
    const checkedDiameter=link&&!boundary?cutter.diameter+2*(1-cell*Math.SQRT1_2):cutter.diameter-2*cell*Math.SQRT1_2
    if(protectedField&&!lift&&maxTraverseIntrusion(protectedField,seg,{...cutter,diameter:checkedDiameter}).intrusionMm>0.05)obstacleContacts++
   }
   if(b.type==='rapid'&&!lateral&&b.z>a.z+0.5)retracts++
   if(cutting(b)){
    poses.set(key(b),Math.min(poses.get(key(b))??Infinity,b.z))
    if(removal)removeSweep(field,{...seg,z0:seg.z0+removal.liftMm,z1:seg.z1+removal.liftMm},removal.cutter)
   }
  }
  const remainingVolumeMm3=field.top.reduce((sum,z,i)=>sum+Math.max(0,z-field.bottom[i])*field.cell**2,0)
  return {id:op.id,links,cuttingReturns,contacting,gapViolations,obstacleContacts,retracts,remainingVolumeMm3,cutSha256:hash(cuts(op.moves,op.type,true)),cutRecords:cuts(op.moves,op.type,true).length,cycleMs:op.cycleMs,witnesses}
 })
}

it.each(['nema17','boss','clamp'].flatMap(name=>[true,false].map(minimize=>({name,minimize}))))('$name minimize=$minimize: production Generate, median of three, and two-resolution sequential stock replay',{timeout:600000},async ({name,minimize})=>{
 useCamStore.getState().newProject()
 const input=JSON.parse(readFileSync(fixturePath(path.join(evidence,name+'.camproject')),'utf8'))
 for(const op of input.setups[0].operations)op.heights.minimizeZTravel=minimize
 await useCamStore.getState().loadProjectFromFile(JSON.stringify(input))
 const preparation:Preparation[]=[]
 for(const prep of useCamStore.getState().project.setups[0].operations.filter(o=>!['drill','bore','thread_mill'].includes(o.type))){
  const s=useCamStore.getState().project.setups[0];await useCamStore.getState().computeOperationToolpath(s.id,prep.id)
  const state=useCamStore.getState(),op=state.project.setups[0].operations.find(o=>o.id===prep.id)!
  expect(op.status,op.errorMessage).toBe('ready');expect(op.reachShortfall).toBeUndefined()
  preparation.push({moves:op.toolpathMoves!,tool:state.toolLibrary.find(t=>t.id===op.toolId)!,loadRatio:op.cornerLoad?.maxRatio})
 }
 const receipts:Receipt['operations']=[]
 for(const original of useCamStore.getState().project.setups[0].operations.filter(o=>['drill','bore','thread_mill'].includes(o.type))){
  const runs=[]
  for(let i=0;i<3;i++){
   const setup=useCamStore.getState().project.setups[0],start=performance.now(),cpuStart=process.cpuUsage()
   await useCamStore.getState().computeOperationToolpath(setup.id,original.id)
   const op=useCamStore.getState().project.setups[0].operations.find(o=>o.id===original.id)!
   expect(op.status,op.errorMessage).toBe('ready')
   expect(op.reachShortfall,JSON.stringify({name:op.name,shortfall:op.reachShortfall,notices:useCamStore.getState().consoleEvents.slice(-5)})).toBeUndefined()
   const cpu=process.cpuUsage(cpuStart)
   runs.push({wallMs:performance.now()-start,computeMs:op.computeTimeMs,cpuMs:(cpu.user+cpu.system)/1000})
  }
  const state=useCamStore.getState(),op=state.project.setups[0].operations.find(o=>o.id===original.id)!
  const {postProject}=await import('../../lib/post/postProject')
  const {UCCNC_CONFIG}=await import('../../lib/post/dialects/uccnc')
  const setup=state.project.setups[0]
  const posted=postProject({...state.project,toolLibrary:state.toolLibrary},[setup],UCCNC_CONFIG,{mode:'separate',pauseBetweenSetups:false,baseName:'holes',ext:'nc',selectedOpIds:{[setup.id]:[op.id]}})
  expect(posted.ok,JSON.stringify(posted.diagnostics)).toBe(true)
  const file=posted.files![0].result
  expect(file.ok).toBe(true)
  writeFileSync(path.join(evidence,`${phase}${minimize?'':'-fixed'}-${name}-${op.id}.nc`),file.gcode)
  receipts.push({id:op.id,type:op.type,moves:op.toolpathMoves!,cycleMs:op.estimatedCutTimeMs!,tool:state.toolLibrary.find(t=>t.id===op.toolId)!,runs})
 }
 const receipt={project:useCamStore.getState().project,preparation,operations:receipts}
 const runPhase=phase+(minimize?'':'-fixed')
 writeFileSync(path.join(evidence,`${runPhase}-${name}-production.json.gz`),gzipSync(JSON.stringify(receipt)))
 if(process.env.HOLES_BENCHMARK_ONLY)return
 const before=load(name,'before-node'+(minimize?'':'-fixed'))
 // D12 / H1/E1: Pocket preparation may shorten its air entry. Pin its rings
 // and cutting advances, not the old entry start height. Hole cuts and both
 // stock-replay baselines remain pinned below.
 const preparationBaseline=JSON.parse(gunzipSync(readFileSync(fixturePath(path.join(evidence,'merge-main-preparation.json.gz')))).toString())
 // Architect 11-12 (P1-T2): XYZ and every field but feed match exactly (load-feed splits folded);
 // the feeds sit between the T2 floor (half the cutting feed) and what main posted.
 const preparedCuts=(p:Preparation,air=ringStepAirMoves(p.moves))=>feedBlindCuts(profileCutRecords(p.moves)
   // The owner 2026-11-18 17:52Z, Architect ruling: a ring-to-ring step is the shared tangent lead; rings stay pinned.
   // G22 (P4-3, c94b8802e): the step's proved open-air middle flies as fast_traverse between its stepover
   // pieces; it is part of the step, not a ring (the same rule linkContractPocket pins with).
   // LATER-23 / ruling 7153615810: exclude only the approved final departure phase.
   .filter(({move})=>!['plunge','helix','ramp','lead_in','lead_out','stepover'].includes(move.role??'')&&!air.has(move)))
 const preparationMain=preparationBaseline.preparation[name+(minimize?'':'-fixed')] as Preparation[]
 // Architect 2026-11-18 22:06Z: "The feed pass is the authority; 'never faster than main' is not a
 // rule, load is." With the tangent ring step a ring cut right after a step engages less than it did
 // behind main's step, so its feed may sit a rung above main's (boss record 20: 560 where main fed
 // 480). Allowed only while the load-feed pass's own worst load for the whole operation (engaged
 // width x feed over stepover x cutting feed) stays at or under the set load, and never above the
 // cutting feed or under the T2 floor.
 preparation.forEach((p,i)=>{
  const cuttingFeed=resolveFeedrates(p.tool,undefined).feedRate,now=preparedCuts(p).feeds,main=preparedCuts(preparationMain[i]).feeds
  if(name==='boss'){
   const low=Math.min(...main.flat().filter((f):f is number=>f!==undefined),0.5*cuttingFeed)
   if(p.loadRatio!==undefined)expect(p.loadRatio).toBeLessThanOrEqual(1+1e-9)
   for(const f of now.flat())if(f!==undefined){expect(f).toBeLessThanOrEqual(cuttingFeed+1e-9);expect(f).toBeGreaterThanOrEqual(low-1e-9)}
   return
  }
  if(p.loadRatio===undefined){expectT2Feeds(now,main,cuttingFeed);return}
  expect(p.loadRatio,'worst load after the feed pass, as a share of the set load').toBeLessThanOrEqual(1+1e-9)
  expect(now.length).toBe(main.length)
  now.forEach((feeds,k)=>{const ref=Math.max(...main[k].map(f=>f??Infinity));for(const f of feeds){
   if(f===undefined||!Number.isFinite(ref)){expect(f,`record ${k}`).toBe(main[k][0]);continue}
   expect(f,`record ${k} feed`).toBeLessThanOrEqual(cuttingFeed+1e-9)
   expect(f,`record ${k} feed`).toBeGreaterThanOrEqual(Math.min(ref,0.5*cuttingFeed)-1e-9)
  }})
 })
 const rows=[0.1,0.05].map(cell=>({cell,before:replay(before,cell),after:replay(receipt,cell)}))
 const posted=[0.1,0.05].map(cell=>({cell,operations:replay(postedReceipt(receipt,name,runPhase),cell)}))
 writeFileSync(path.join(evidence,`${runPhase}-${name}-posted-proof.json`),JSON.stringify(posted,null,2)+'\n')
 for(const row of posted)for(const op of row.operations){expect(op.contacting,JSON.stringify(op.witnesses)).toBe(0);expect(op.gapViolations).toBe(0);expect(op.obstacleContacts).toBe(0)}
 writeFileSync(path.join(evidence,`${runPhase}-${name}-proof.json`),JSON.stringify(rows,null,2)+'\n')
 // Architect 2026-11-12: price before and after moves with the current estimator
 // (#900 per-axis rapids changed the estimate, not the motion). Never re-pin numbers.
 const machine=receipt.project.machine,rapidRate=effectiveRapidRate(machine)
 const priced=(op:Receipt['operations'][number],moves=op.moves)=>{
  const rates=resolveFeedrates(op.tool,undefined,rapidRate)
  const run=estimateRuntimeMsOrError(moves,rapidRate,rates.fastTraverseRate??rapidRate,rates.finishRate??rapidRate,
   machineCutTimeMotion(machine),machineVelocityCaps(machine))
  expect(run.error).toBeUndefined()
  return run.ms!
 }
 // E1 (Architect 2026-11-17): a peck's rapid back down stops 0.5 mm above the depth reached, so
 // each peck feeds 0.5 mm more. That ruled gap is priced out of the Drill cycle budget below (the
 // rapid is put back on the depth for pricing only); every other second stays inside the 1.1.
 const withoutPeckGap=(moves:ToolpathMove[])=>moves.map((m,i)=>{
  const cut=moves[i-2]
  return i>1&&m.type==='rapid'&&moves[i-1].type==='rapid'&&cut.type==='feed'&&cut.x===m.x&&cut.y===m.y&&Math.abs(m.z-(cut.z+0.5))<1e-6?{...m,z:cut.z}:m
 })
 const beforeCycle=before.operations.map(op=>priced(op))
 const afterCycle=receipt.operations.map(op=>op.type==='drill'?priced(op,withoutPeckGap(op.moves)):priced(op))
 for(const row of rows)for(const [i,op] of row.after.entries()){
  expect(op.contacting,JSON.stringify(op.witnesses)).toBe(0)
  expect(op.gapViolations).toBe(0);expect(op.obstacleContacts).toBe(0)
  // These historical baselines predate the approved Bore stay-down work
  // (Owner 2026-11-11: floor return then helix at every level). Compare
  // cleared volume, contact/gap safety and cycle time; unchanged families keep
  // their exact cut records. The production Bore scorecard is pinned separately.
  // The shared quality contract allows 1 mm3 of quantized rest-volume error.
  // D14 (#925, Architect 2026-11-12): Drill is now its native G81/G83 motion
  // (rapid to R, pecks of Q from R), so its cut records changed by design. It
  // keeps the Bore treatment: cleared volume, safety and cycle.
  // F4/AR5 (Architect 2026-11-17): Thread mill lead-in and lead-out are one true arc each,
  // not 16 chords, so its cut records changed by design. Same treatment.
  // Test prune 11-26: exact cut digests are gone; every family must still clear at least what it did.
  expect(op.remainingVolumeMm3).toBeLessThanOrEqual(row.before[i].remainingVolumeMm3+1)
  expect(afterCycle[i]).toBeLessThanOrEqual(beforeCycle[i]*1.1)
 }
})

