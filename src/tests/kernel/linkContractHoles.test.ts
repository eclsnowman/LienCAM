import '../../lib/cam/operationManifest'
import {expect,it} from 'vitest'
import {linkHoleMoves} from '../../kernel/registry'
import {planNonCuttingLink} from '../../kernel/linking/nonCuttingLink'
import type {ToolpathMove} from '../../types'
import {ZDexelField,maxTraverseIntrusion} from '../../cam3d/stock'
const motion={rapidRate:5000,feedRate:500,plungeRate:150,floorHopMm:0.3}
const bounds={minX:-20,minY:-10,minZ:-5,maxX:20,maxY:10,maxZ:0}
const cutter={kind:'flat' as const,diameter:3}
const rapid=(x:number,y:number,z:number):ToolpathMove=>({type:'rapid',role:'rapid',x,y,z})
const cut=(x:number,y:number,z:number,role:ToolpathMove['role']='plunge'):ToolpathMove=>({type:'feed',role,x,y,z,feed:150})
// Spec L6: lifts carry a reason tag; motion records are compared without it.
const motionOf=(ms:ToolpathMove[])=>ms.map(({liftReason:_r,liftReasonDetail:_d,...m})=>m)

it('proves constant pecks and chip breaks without changing any cycle record',()=>{
 const moves:ToolpathMove[]=[rapid(-10,0,10),rapid(-10,0,1),cut(-10,0,-2),rapid(-10,0,5),rapid(-10,0,-1.5),cut(-10,0,-4),rapid(-10,0,-3.5),cut(-10,0,-5),rapid(-10,0,5),rapid(10,0,5),rapid(10,0,1),cut(10,0,-5),rapid(10,0,10)]
 const out=linkHoleMoves(moves,{context:{stockBounds:bounds,motion},cutter,clearanceZ:10,retractZ:5,materialTopZ:0,cycle:true,linearSweeps:()=>[]})
 // TEST-WRONG re-pin (11-13): e7affdd1f6 (spec L2/L6, drill corpus needless lifts 43 -> 0) hops
 // to the next hole across its R plane when proved; the post reads its G98 return from the
 // stream. Every peck, chip break and cut record stays exactly as authored.
 expect(motionOf(out)).toEqual([...moves.slice(0,8),rapid(-10,0,1),rapid(10,0,1),...moves.slice(11)])
 expect(out.filter((m,i)=>i&&m.z>out[i-1].z).every(m=>m.liftReason)).toBe(true)
})

it('repairs a cutting between-hole hop while retaining R-plane, pecks and all cuts',()=>{
 const moves:ToolpathMove[]=[rapid(-10,0,10),rapid(-10,0,1),cut(-10,0,-4),rapid(-10,0,-2),rapid(10,0,-2),{...rapid(10,0,1),type:'feed',feed:350},cut(10,0,-4),rapid(10,0,10)]
 const out=linkHoleMoves(moves,{context:{stockBounds:bounds,motion},cutter,clearanceZ:10,retractZ:5,materialTopZ:0,cycle:true,linearSweeps:()=>[]})
 expect(out.filter(m=>m.role==='plunge')).toEqual(moves.filter(m=>m.role==='plunge'))
 expect(out.find(m=>m.x===10&&m.z===1)).toEqual(moves[5])
 const stock=ZDexelField.fromBox(bounds,0.1)
 for(let i=1;i<out.length;i++)if(out[i].type==='rapid'&&(out[i].x!==out[i-1].x||out[i].y!==out[i-1].y)){
  const a=out[i-1],b=out[i]
  expect(maxTraverseIntrusion(stock,{x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z},{...cutter,diameter:5}).intrusionMm).toBeLessThanOrEqual(0)
 }
})

it('never gives a prior-pose certificate permission for lateral travel through stock',()=>{
 const from={x:-10,y:0,z:-2},to={x:10,y:0,z:-2}
 const retract=[{...from,z:5,t:'rapid' as const,role:'rapid' as const},{...to,z:5,t:'rapid' as const,role:'rapid' as const},{...to,t:'rapid' as const,role:'rapid' as const}]
 const result=planNonCuttingLink({from,to,cutter,stock:ZDexelField.fromBox(bounds,0.1),retract,retractTravelCount:3,clearanceZ:10,machine:motion,clearedArrival:to,candidates:[[{...to,t:'rapid',role:'rapid'}]]})
 expect(result.moves.some(m=>m.z>=0)).toBe(true)
})

it('preserves radial cuts, helix records and engagement start poses exactly',()=>{
 const moves:ToolpathMove[]=[rapid(-10,0,10),rapid(-10,0,1),cut(-10,0,-2),cut(-8,0,-2,'cut'),cut(-7,0,-2,'lead_in'),cut(-7,1,-3,'helix'),cut(-10,0,-3,'lead_out'),rapid(-10,0,5),rapid(10,0,5),rapid(10,0,1),cut(10,0,-3),rapid(10,0,10)]
 const out=linkHoleMoves(moves,{context:{stockBounds:bounds,motion},cutter,clearanceZ:10,retractZ:5,materialTopZ:0,cycle:false,linearSweeps:()=>[]})
 const records=(ms:ToolpathMove[])=>ms.flatMap((m,i)=>m.type==='feed'?[{from:{x:ms[i-1].x,y:ms[i-1].y,z:ms[i-1].z},move:m}]:[])
 expect(records(out)).toEqual(records(moves))
})

it('a thread tooth pose never certifies an uncleared full-cutter departure column',()=>{
 const moves:ToolpathMove[]=[rapid(0,0,10),cut(0,0,-2,'lead_out'),rapid(0,0,10)]
 expect(()=>linkHoleMoves(moves,{context:{stockBounds:bounds,motion},cutter,
  clearanceZ:10,retractZ:5,materialTopZ:0,cycle:false,requireFullPoseProof:true,
  linearSweeps:()=>[]})).toThrow(/full cutter has no proved clearance/)
})

it('uses a declared pre-drilled interior for thread departure without clearing surrounding stock',()=>{
 const input={context:{stockBounds:bounds,motion},cutter,clearanceZ:10,retractZ:5,materialTopZ:0,
  cycle:false,requireFullPoseProof:true,linearSweeps:()=>[],
  preclearedHoles:[{x:0,y:0,radius:3,bottomZ:-4}]}
 const moves=[rapid(0,0,10),cut(0,0,-2,'lead_out'),rapid(0,0,10)]
 expect(motionOf(linkHoleMoves(moves,input))).toEqual(moves)
 const outside=[rapid(8,0,10),cut(8,0,-2,'lead_out'),rapid(8,0,10)]
 expect(()=>linkHoleMoves(outside,input)).toThrow(/full cutter has no proved clearance/)
 const below=[rapid(0,0,10),cut(0,0,-4.5,'lead_out'),rapid(0,0,10)]
 expect(()=>linkHoleMoves(below,input)).toThrow(/full cutter has no proved clearance/)
})

it('keeps a large selected hole pattern within the ordinary array/stack budget',async()=>{
 const {buildDrillToolpath}=await import('../../lib/cam/drill2d')
 const {makeTool}=await import('../post/helpers')
 const points=Array.from({length:128},(_,i)=>({x:Math.cos(i*Math.PI/64),y:Math.sin(i*Math.PI/64)}))
 const moves=buildDrillToolpath({opId:'large',setupId:'setup',
  params:{geometryId:'pattern',loopIds:[],cycleType:'simple',sortStrategy:'by_x',retractMode:'clearance',peckDepth:1,chipBreakRetract:0.5,dwell:0},
  heights:{clearanceHeight:5,clearanceHeightMode:'absolute',retractHeight:3,feedHeight:1,
   topHeight:0,topHeightMode:'absolute',bottomHeight:-1,bottomHeightMode:'absolute'},
  passes:{stepdown:1,stepover:0.5,stockToLeave:0,finishPasses:0,springPasses:0},
  linking:{entryType:'plunge',rampAngle:3,rampLength:0,leadInRadius:0,leadOutRadius:0,},
  tool:makeTool({id:'large-drill',type:'drill',diameter:1}),
  loops:Array.from({length:1400},(_,i)=>({id:`hole-${i}`,closed:true,type:'contour',points})),wcsOrigin:{x:0,y:0,z:0},
 } as import('../../lib/cam/types').DrillWorkerPayload)
 expect(moves.filter(m=>m.role==='plunge')).toHaveLength(1400)
 expect(moves.every(m=>Number.isFinite(m.x)&&Number.isFinite(m.y)&&Number.isFinite(m.z))).toBe(true)
})


it('never credits a capped arc chord outside the real cutter sweep',async()=>{
 const {proveHoleLinks}=await import('../../lib/cam/holeLinking')
 const {linkRuntime,installLinkRuntime}=await import('../../kernel/linking/runtime')
 const {makeTool}=await import('../post/helpers')
 const radius=10_000_000,angle=2*Math.PI/65536
 // Near the last capped chord, this point is inside its eroded flat sweep
 // but over 1 mm from the actual circle. It must remain standing material.
 const x=radius*(1+Math.cos(angle))/2-0.998,y=-radius*Math.sin(angle)/2
 expect(Math.abs(Math.hypot(x,y)-radius)).toBeGreaterThan(1)
 const moves:ToolpathMove[]=[rapid(radius,0,5),{type:'arc_ccw',role:'cut',x:radius,y:0,z:-1,cx:0,cy:0,feed:500},rapid(radius,0,5),rapid(radius,0,-0.5)]
 const original=linkRuntime(),captured:{field?:ZDexelField}={}
 installLinkRuntime({...original,stock:context=>{captured.field=original.stock(context) as ZDexelField;return captured.field}})
 try{
  proveHoleLinks(moves,{opId:'cap',setupId:'setup',params:{geometryId:'g',loopIds:[],direction:'climb',sortStrategy:'by_x'},
   heights:{clearanceHeight:5,clearanceHeightMode:'absolute',retractHeight:3,feedHeight:1,topHeight:0,topHeightMode:'absolute',bottomHeight:-1,bottomHeightMode:'absolute'},
   passes:{stepdown:1,stepover:1,stockToLeave:0,finishPasses:0,springPasses:0},
   linking:{entryType:'plunge',rampAngle:3,rampLength:0,leadInRadius:0,leadOutRadius:0,},
   tool:makeTool({diameter:2}),loops:[],wcsOrigin:{x:0,y:0,z:0},stockBlock:{min:{x:x-0.05,y:y-0.05,z:-2},max:{x:x+0.05,y:y+0.05,z:0}},
  },{clearanceZ:5,retractZ:3,topZ:0})
  expect(captured.field?.top[0]).toBe(0)
 }finally{installLinkRuntime(original)}
})
