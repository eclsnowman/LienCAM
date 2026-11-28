import { expect, it } from 'vitest'
import { linkRuntime } from '../../kernel/linking/runtime'
import { standoffMm } from '../../kernel/linking/standoffs'
import { linkFaceMoves } from '../../lib/cam/operationManifest'
import type { ToolpathMove } from '../../types'

const point=(x:number,y:number,z:number,role:ToolpathMove['role']='cut'):ToolpathMove=>({x,y,z,type:'feed',role,feed:600})
const input={context:{stockBounds:{minX:-10,minY:-10,minZ:-2,maxX:10,maxY:10,maxZ:0},
  motion:{rapidRate:5000,feedRate:600,plungeRate:200,floorHopMm:1}},cutter:{kind:'flat' as const,diameter:2},
  removalCutter:{kind:'flat' as const,diameter:2},materialTopZ:0,retractZ:5,clearanceZ:10,
  isCut:(m:ToolpathMove)=>m.role==='cut'||m.role==='stepover',
}
function plan(moves:ToolpathMove[]){return linkFaceMoves(moves,{...input,samples:i=>[moves[i-1],moves[i]]})}
it('recreates a vertical rest entry when deleted cuts no longer certify the old rapid arrival',()=>{
  const rapid=(x:number,y:number,z:number):ToolpathMove=>({type:'rapid',role:'rapid',x,y,z})
  const moves=[rapid(0,0,10),point(0,0,0,'plunge'),point(5,0,0),rapid(5,0,6),rapid(10,4,6),rapid(10,4,0),point(15,4,0),rapid(15,4,10)]
  const options={...input,context:{...input.context,stockBounds:{minX:-10,minY:-10,minZ:-2,maxX:20,maxY:10,maxZ:5}},
    materialTopZ:5,retractZ:10,preserveTravel:true,isCut:(m:ToolpathMove)=>m.role==='cut'||m.role==='plunge',samples:(i:number)=>[moves[i-1],moves[i]]}
  expect(()=>linkFaceMoves(moves,options)).toThrow('the retract entry crosses remaining stock')
  const after=linkFaceMoves(moves,{...options,reentryFeed:200})
  const cuts=(path:ToolpathMove[])=>path.flatMap((m,i)=>m.role==='cut'?[{from:path[i-1],to:m}]:[])
  expect(cuts(after).map(c=>[c.from.x,c.from.y,c.from.z,c.to.x,c.to.y,c.to.z])).toEqual(cuts(moves).map(c=>[c.from.x,c.from.y,c.from.z,c.to.x,c.to.y,c.to.z]))
  expect(after.some(m=>m.role==='plunge'&&m.x===10&&m.y===4&&m.z===0)).toBe(true)
  for(let i=1;i<after.length;i++) {
    const a=after[i-1],b=after[i]
    if(b.role==='plunge')expect([b.x,b.y]).toEqual([a.x,a.y])
    // TEST-WRONG under P1-LINK-LADDER (D13, Architect 11-12): air over the
    // standing box hops link_hop above its top (5), not to the retract plane.
    if(b.type==='rapid'&&(a.x!==b.x||a.y!==b.y))expect(Math.min(a.z,b.z)).toBeGreaterThanOrEqual(5+standoffMm('link_hop'))
  }
})
it('preserves intentional ring advances and their start poses exactly',()=>{
  const moves=[point(-12,-12,-1),point(12,-12,-1),point(9,-9,-1,'stepover'),point(9,9,-1)]
  expect(plan(moves)).toEqual(moves)
})
it('raises a supposed link across standing stock without borrowing the next pass',()=>{
  const moves=[point(-12,0,-1),point(12,0,-1,'link'),point(12,5,-1)]
  const after=plan(moves)
  expect(after.at(-1)).toEqual(moves.at(-1))
  expect(after.at(-2)).toMatchObject({x:12,y:0,z:-1})
  expect(after.slice(1,-1).every(m=>m.type==='rapid'&&m.role==='rapid')).toBe(true)
  for(let i=1;i<after.length-1;i++)if(after[i].x!==after[i-1].x)expect(after[i].z).toBeGreaterThanOrEqual(0)
})
it('never credits a link as stock removal for a later link',()=>{
  const moves=[point(-12,0,-1),point(12,0,-1,'link'),point(12,0.1,-1),point(-12,0.1,-1,'link'),point(-12,5,-1)]
  const after=plan(moves)
  expect(after.filter(m=>m.type==='rapid'&&m.z>=0).length).toBeGreaterThanOrEqual(2)
})
it('retains the final vertical subset departure',()=>{
  const end={...point(0,0,5,'rapid'),type:'rapid' as const}
  expect(plan([point(0,0,-1),end])).toEqual([point(0,0,-1),{...end,liftReason:'end-of-op',liftReasonDetail:'final lift'}])
})

it('proves an exact exterior arrival at the physical box edge without weakening lateral gap',()=>{
  const moves=[point(-12,0,-1),point(-11,2,-1,'link'),point(-5,2,-1)]
  const after=plan(moves)
  expect(after.at(-2)).toMatchObject({x:-11,y:2,z:-1,type:'feed',role:'link',linkPhase:'arrival'})
  expect(after.at(-1)).toEqual(moves.at(-1))
  // Architect 2026-11-11 P1-B (owner: lifts are defects): a fed exterior transition may stay below stock
  // top; every physical sweep and the flight's full side gap still prove clear.
  const stock=linkRuntime().stock(input.context)!
  for(let i=1;i<after.length-1;i++) {
    const a=after[i-1],b=after[i]
    const seg={x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}
    expect(linkRuntime().intrusion(stock,seg,input.cutter).intrusionMm).toBeLessThanOrEqual(.001)
    if((a.x!==b.x||a.y!==b.y)&&!b.linkPhase)
      expect(linkRuntime().intrusion(stock,seg,{kind:'flat',diameter:4}).intrusionMm).toBeLessThanOrEqual(.001)
  }
})

it('publication proof keeps a chosen winding route and raises newly converted air entries',()=>{
  const winding=[point(-14,0,-1),point(-14,20,-1,'link'),point(14,20,-1,'link'),point(14,0,-1,'link'),point(14,1,-1)]
  const prove=(moves:ToolpathMove[])=>linkFaceMoves(moves,{...input,preserveTravel:true,samples:i=>[moves[i-1],moves[i]]})
  // P1 L1: the winding flight keeps its proved legs and runs them as G0 (rapid is
  // faster here); the arrival leg into the cut stays fed.
  expect(prove(winding)).toEqual(winding.map((m,i)=>i===1||i===2?{type:'rapid',role:'rapid',x:m.x,y:m.y,z:m.z}:m))
  const moves=[{...point(-14,0,10,'rapid'),type:'rapid' as const},
    {...point(-14,0,1,'rapid'),type:'rapid' as const},{...point(2,0,0.5,'rapid'),type:'rapid' as const},point(4,0,-1)]
  const out=prove(moves)
  for(let i=1;i<out.length;i++)if(out[i].type==='rapid'&&out[i].x!==out[i-1].x)
    // D13: the converted air entry hops link_hop above the box top (0).
    expect(Math.min(out[i].z,out[i-1].z)).toBeGreaterThanOrEqual(standoffMm('link_hop'))
  expect(out.at(-2)).toMatchObject({x:2,y:0,z:0.5,type:'rapid',role:'rapid'})
  expect(out.at(-1)).toEqual(moves.at(-1))
})

// A raised flight must retain its arc at the roof and descend vertically.
it('never reuses a raised arc center for the final vertical descent',()=>{
 const moves:ToolpathMove[]=[point(-14,0,-1),{type:'arc_ccw',role:'link',x:14,y:0,z:-1,cx:0,cy:0,feed:600},point(15,0,-1)]
 const after=linkFaceMoves(moves,{...input,preserveTravel:true,samples:i=>[moves[i-1],moves[i]]})
 // D13: the raised flight sits link_hop above the box top (0), not at retract.
 expect(after.some(m=>m.type==='arc_ccw'&&m.z>=standoffMm('link_hop'))).toBe(true)
 const descents=after.slice(1).flatMap((b,i)=>b.z<after[i].z?[{a:after[i],b}]:[])
 expect(descents.length).toBeGreaterThan(0)
 for(const {a,b} of descents){expect(b.type).toBe('rapid');expect([b.x,b.y]).toEqual([a.x,a.y])}
 expect(after.at(-1)).toEqual(moves.at(-1))
})

it('P1-F2b: a rejected low link is raised to a proved plane; it refuses only under setup heights below the stock',()=>{
  // A low link through standing stock (box top 5) to a clear arrival over the box.
  const rapid=(x:number,y:number,z:number):ToolpathMove=>({type:'rapid',role:'rapid',x,y,z})
  // As on the knob: fed link legs at the arrival height, proved earlier on another stock replay.
  const moves=[rapid(-14,0,10),point(-14,0,-1,'plunge'),point(-12,0,-1),rapid(-12,0,3),point(0,4,3,'link'),point(14,0,3,'link'),point(16,0,-1),rapid(16,0,10)]
  const options={...input,context:{...input.context,stockBounds:{minX:-10,minY:-10,minZ:-2,maxX:10,maxY:10,maxZ:5}},
    materialTopZ:5,retractZ:8,clearanceZ:10,preserveTravel:true,isCut:(m:ToolpathMove)=>m.role==='cut'||m.role==='plunge',
    samples:(i:number)=>[moves[i-1],moves[i]]}
  const after=linkFaceMoves(moves,options)
  for(let i=1;i<after.length;i++) {
    const a=after[i-1],b=after[i]
    if(b.type==='rapid'&&(a.x!==b.x||a.y!==b.y))expect(Math.min(a.z,b.z)).toBeGreaterThanOrEqual(8)
  }
  expect(after.at(-3)).toMatchObject({x:14,y:0,z:3})
  expect(after.at(-2)).toEqual(moves.at(-2))
  // The same link with retract and clearance under the stock top refuses plainly.
  const low={...options,context:{...options.context,stockBounds:{...options.context.stockBounds,maxZ:12}},materialTopZ:12}
  expect(()=>linkFaceMoves(moves,low)).toThrow('setup heights are below the stock')
})
it('P1 L1: a kept fed flight through cleared air runs as G0 only when that is faster; the arrival stays fed',()=>{
  const moves=[point(-14,0,-1),point(-12,0,-1),point(-12,0,6,'link'),point(12,0,6,'link'),point(12,0,-1,'link'),point(14,0,-1)]
  const run=(rapidRate:number)=>linkFaceMoves(moves,{...input,context:{...input.context,motion:{...input.context.motion,rapidRate}},
    preserveTravel:true,samples:i=>[moves[i-1],moves[i]]}).map(m=>[m.type,m.x,m.y,m.z])
  expect(run(5000)).toEqual([['feed',-14,0,-1],['feed',-12,0,-1],['rapid',-12,0,6],['rapid',12,0,6],['feed',12,0,-1],['feed',14,0,-1]])
  // Owner 11-07: the proved fed flight stays when it is strictly faster.
  expect(run(100)).toEqual(moves.map(m=>[m.type,m.x,m.y,m.z]))
})
it('D13 follow-up: a kept step-off route that fails the final proof hops link_hop over the stock, not to clearance',()=>{
  // A step-off (fed wall-transition legs) proved on another replay dips into the box (top 0).
  const leg=(x:number,y:number,z:number,linkPhase:'departure'|'arrival'):ToolpathMove=>({...point(x,y,z,'link'),linkPhase})
  const moves=[point(-8,0,0),point(-5,0,0),leg(-5,3,-1,'departure'),leg(5,3,-1,'arrival'),leg(5,0,0,'arrival'),point(8,0,0)]
  const after=linkFaceMoves(moves,{...input,preserveTravel:true,samples:i=>[moves[i-1],moves[i]]})
  const peak=Math.max(...after.map(m=>m.z))
  expect(peak).toBeGreaterThanOrEqual(standoffMm('link_hop'))
  expect(peak).toBeLessThan(input.retractZ)
  expect(after.at(-1)).toEqual(moves.at(-1))
})
it('#1410 medallion: a kept fed descent onto a pass start on the finished surface enters as the pass, not a refusal',()=>{
  // Board #3: the final re-proof's stock field puts material a hair above a finish pass start (the medallion Scallop
  // lead-in: 0.003 mm in a 0.2 mm field). Within the finish microhop band the kept descent is the pass's own fed
  // entry, stopped where the column above it is proved clear; deeper stock keeps the refusal.
  const rapid=(x:number,y:number,z:number):ToolpathMove=>({type:'rapid',role:'rapid',x,y,z})
  const run=(depth:number)=>{
    const moves=[rapid(-15,0,10),point(-15,0,0.5,'plunge'),point(-12,0,0.5),rapid(-12,0,3),rapid(5,0,3),
      point(5,0,1,'link'),point(5,0,-depth,'link'),point(8,0,-depth,'lead_in'),point(9,0,-depth),rapid(9,0,10)]
    return linkFaceMoves(moves,{...input,preserveTravel:true,isCut:(m:ToolpathMove)=>m.role==='cut'||m.role==='plunge'||m.role==='lead_in',
      samples:i=>[moves[i-1],moves[i]]})
  }
  const after=run(0.05)
  const at=after.findIndex(m=>m.x===5&&m.y===0&&m.z===-0.05)
  expect(after[at]).toMatchObject({type:'feed',role:'plunge'})
  // Everything before the entry is travel over proved air: no rapid reaches the stock top.
  for(const m of after.slice(0,at))if(m.type==='rapid'&&m.x>=-10)expect(m.z).toBeGreaterThan(0)
  expect(after.slice(at+1).map(m=>[m.x,m.y,m.z,m.role])).toEqual([[8,0,-0.05,'lead_in'],[9,0,-0.05,'cut'],[9,0,10,'rapid']])
  // LATER-5 (E2, owner 11-13): real stock under the whole face, up to the cutter's radius, is not
  // plunged: the pass is entered by a ramp along its own start. Deeper keeps the refusal.
  const buried=run(0.5)
  expect(buried.some(m=>m.x===5&&m.y===0&&m.z===-0.5&&m.role==='plunge')).toBe(false)
  expect(buried.filter(m=>m.role==='ramp').at(-1)).toMatchObject({type:'feed',x:5,y:0,z:-0.5})
  expect(()=>run(1.5)).toThrow('the retract entry crosses remaining stock')
})
it('#1410 medallion band edge: stock 0.12 mm above the pass start enters as the pass; 0.14 mm is ramped into',()=>{
  const rapid=(x:number,y:number,z:number):ToolpathMove=>({type:'rapid',role:'rapid',x,y,z})
  const run=(depth:number)=>{
    const moves=[rapid(-15,0,10),point(-15,0,0.5,'plunge'),point(-12,0,0.5),rapid(-12,0,3),rapid(5,0,3),
      point(5,0,1,'link'),point(5,0,-depth,'link'),point(8,0,-depth,'lead_in'),point(9,0,-depth),rapid(9,0,10)]
    return linkFaceMoves(moves,{...input,preserveTravel:true,isCut:(m:ToolpathMove)=>m.role==='cut'||m.role==='plunge'||m.role==='lead_in',
      samples:i=>[moves[i-1],moves[i]]})
  }
  const after=run(0.12)
  expect(after.some(m=>m.x===5&&m.y===0&&m.z===-0.12&&m.type==='feed'&&m.role==='plunge')).toBe(true)
  // LATER-5: above the band, with stock under the whole face, the start is ramped into, never plunged.
  const deeper=run(0.14)
  expect(deeper.some(m=>m.x===5&&m.y===0&&m.z===-0.14&&m.role==='plunge')).toBe(false)
  expect(deeper.filter(m=>m.role==='ramp').at(-1)).toMatchObject({x:5,y:0,z:-0.14})
})
