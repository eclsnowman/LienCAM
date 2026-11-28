import {expect,it} from 'vitest'
import {AUTOMATIC_ENTRY_PATHS,entryFallback,zigzagEntry} from '../../kernel/notices/entryReport'
import {rampTo} from '../../lib/cam/moves'
import type {ToolpathMove} from '../../types'
import {recordEntryCount} from '../helpers/entryFallbackCounts'
import '../../lib/cam/rasterLinkRuntime'
import {planNonCuttingLink} from '../../kernel/linking/nonCuttingLink'
import {ZDexelField,removeSweep} from '../../cam3d/stock'
import type {IrMove} from '../../kernel/linking/ir'
import {linkFinishProgram} from '../../kernel/linking/linkProgram'
import {measure} from '../helpers/corpusEntryCensus'
import type {Tool} from '../../types'
import {linkPocketMoves} from '../../kernel/linking/pocketLinker'

it('tries only proved helix, ramp, side and void candidates in order, with bounded ramp legs',()=>{
  const tried:string[]=[]
  const choice=entryFallback({
    helix:()=>{tried.push('helix');return null},
    ramp:()=>{tried.push('ramp');return null},
    side:()=>{tried.push('side');return 'open'},
    void:()=>{tried.push('void');return 'hole'},
  })
  expect(tried).toEqual(['helix','ramp','side'])
  expect(choice).toEqual({kind:'side',value:'open'})
  expect(entryFallback({})).toBeNull()
  const ramp=zigzagEntry([{x:0,y:0,z:-2},{x:1,y:0,z:-2},{x:1,y:1,z:-2}],1,Math.tan(Math.PI/18))!
  expect(ramp.at(-1)).toEqual({x:0,y:0,z:-2})
  let previous={x:0,y:0,z:1}
  for(const p of ramp){
    const run=Math.hypot(p.x-previous.x,p.y-previous.y)
    expect(run).toBeGreaterThan(0)
    expect((previous.z-p.z)/run).toBeLessThanOrEqual(Math.tan(Math.PI/18)+1e-9)
    previous=p
  }
})

it('keeps descending along the profile after the old 50-lap limit, without a vertical tail',()=>{
  const path=[{x:0,y:0},{x:0.5,y:0},{x:0.5,y:0.5},{x:0,y:0.5}]
  const moves:ToolpathMove[]=[{type:'rapid',x:0,y:0,z:10,role:'rapid'}]
  rampTo(moves,path,0,10,0,0.01,100)
  recordEntryCount('profile-lap-limit',moves,10)
  expect(moves.at(-1)!.z).toBe(0)
  for(let i=1;i<moves.length;i++) {
    const a=moves[i-1],b=moves[i],run=Math.hypot(b.x-a.x,b.y-a.y)
    expect(run).toBeGreaterThan(0)
    expect((a.z-b.z)/run).toBeLessThanOrEqual(0.01+1e-9)
  }
})

it('rejects a cheaper contacting arrival and retains the authored ramp unless Plunge was selected',()=>{
  const stock=ZDexelField.fromBox({minX:0,minY:0,minZ:0,maxX:20,maxY:20,maxZ:5},0.1)
  const cutter={kind:'flat' as const,diameter:2}
  const from={x:5,y:5,z:2},to={x:8,y:5,z:2}
  removeSweep(stock,{x0:5,y0:5,z0:6,x1:5,y1:5,z1:2},cutter)
  const rapid=(p:typeof from):IrMove=>({t:'rapid',role:'rapid',...p})
  const retract:IrMove[]=[rapid({...from,z:6}),rapid({...to,z:6}),rapid({...to,z:5.5}),
    {t:'feed',role:'lead_in',x:18,y:5,z:2},{t:'feed',role:'lead_in',...to}]
  const input={from,to,stock,cutter,clearanceZ:6,materialTopZ:5,proveLandingEnvelope:true,
    retract,retractTravelCount:3,machine:{rapidRate:1000,feedRate:100,plungeRate:100,floorHopMm:0},
    candidates:[{moves:[rapid({...from,z:6}),rapid({...to,z:6}),rapid(to)],resumeEntryAt:retract.length}]}
  const automatic=planNonCuttingLink(input)
  expect(automatic.moves.some(m=>m.entersMaterial)).toBe(false)
  expect(automatic.resumeEntryAt).toBeLessThan(retract.length)
  const chosen=planNonCuttingLink({...input,operatorPlunge:true})
  expect(chosen.moves.some(m=>m.entersMaterial)).toBe(true)
})

it('extends a finish entry along its proved path instead of plunging to an uncleared arrival',()=>{
  const program:IrMove[]=[{t:'rapid',role:'rapid',x:5,y:5,z:6},{t:'feed',role:'stepover',x:8,y:5,z:2},
    {t:'feed',role:'lead_in',x:9,y:5,z:1.5},{t:'feed',role:'lead_in',x:8,y:5,z:1},
    {t:'feed',role:'cut',x:9,y:5,z:1},{t:'feed',role:'cut',x:8,y:5,z:1},{t:'rapid',role:'rapid',x:8,y:5,z:6}]
  AUTOMATIC_ENTRY_PATHS.set(program[1],{points:[{x:8,y:5,z:2},{x:9,y:5,z:2},{x:9,y:6,z:2},{x:8,y:6,z:2},{x:8,y:5,z:2}],tanAngle:Math.tan(3*Math.PI/180)})
  const bounds={minX:0,minY:0,minZ:0,maxX:20,maxY:20,maxZ:5},notices:string[]=[]
  const moves=linkFinishProgram(program,{clearanceZ:6,retractZ:6,feedZ:5.5,materialTopZ:5},{kind:'flat',diameter:2},
    {stockBounds:bounds,proofResolutionMm:0.1,motion:{rapidRate:1000,feedRate:100,plungeRate:100}},undefined,m=>notices.push(m))
  const replay=measure({moves:moves.map(m=>({type:m.t==='rapid'?'rapid':'feed',x:m.x,y:m.y,z:m.z,role:m.role})),
    tool:{type:'flat_end_mill',diameter:2} as Tool,entryType:'ramp_linear',family:'waterline_3d',cellMm:.1,bounds,prior:[]})
  expect(replay.automaticPlungesIntoMaterial).toBe(0)
  expect(moves.some(m=>m.role==='cut'&&m.z===1)).toBe(true)
  expect(notices.join('\n')).toContain('Straight descent chosen; used Ramp')
})

it('ramps a generated pocket ring return while preserving an explicitly selected Plunge',()=>{
  const bounds={minX:0,minY:0,minZ:0,maxX:20,maxY:20,maxZ:5}
  const program:ToolpathMove[]=[{type:'rapid',role:'rapid',x:1,y:5,z:6},
    {type:'feed',role:'ramp',x:5,y:5,z:2},{type:'feed',role:'cut',x:6,y:5,z:2},
    {type:'rapid',role:'rapid',x:6,y:5,z:6},{type:'rapid',role:'rapid',x:12,y:5,z:6},
    {type:'feed',role:'plunge',x:12,y:5,z:2},{type:'feed',role:'cut',x:14,y:5,z:2},
    {type:'feed',role:'cut',x:12,y:5,z:2},{type:'rapid',role:'rapid',x:12,y:5,z:6}]
  const input={stockBounds:bounds,proofResolutionMm:.1,motion:{rapidRate:1000,feedRate:100,plungeRate:100}}
  const build=(operatorPlunge:boolean)=>linkPocketMoves(program,{context:{...input,operatorPlunge},
    cutter:{kind:'flat',diameter:2},clearanceZ:6,retractZ:6,materialTopZ:5,onEntryNotice:()=>{},
    cutSweeps:(i:number)=>{const a=program[i-1],b=program[i];return [{x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}]}})
  const automatic=build(false)
  const replay=measure({moves:automatic,tool:{type:'flat_end_mill',diameter:2} as Tool,
    entryType:'ramp_helical',family:'pocket_2d',cellMm:.1,bounds,prior:[]})
  expect(replay.automaticPlungesIntoMaterial).toBe(0)
  expect(automatic.some(m=>m.role==='cut'&&m.x===14)).toBe(true)
  expect(build(true).some(m=>m.role==='plunge'&&m.x===12&&m.z===2)).toBe(true)
})
