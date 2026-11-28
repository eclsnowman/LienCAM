import {expect,it} from 'vitest'
import {linkProfileMoves} from '../../lib/cam/operationManifest'
import type {ToolpathMove} from '../../types'
import {standoffMm} from '../../kernel/linking/standoffs'
const p=(x:number,y:number,z:number,role:ToolpathMove['role']='cut'):ToolpathMove=>({x,y,z,type:role==='rapid'?'rapid':'feed',role,...(role==='rapid'?{}:{feed:600})})
const bounds={minX:-10,minY:-10,minZ:-5,maxX:10,maxY:10,maxZ:0}
const input={context:{stockBounds:bounds,motion:{rapidRate:5000,feedRate:600,plungeRate:200,floorHopMm:1}},
 cutter:{kind:'flat' as const,diameter:2},removalCutter:{kind:'flat' as const,diameter:2},
 materialTopZ:0,retractZ:5,clearanceZ:10,preserveAxialTravel:true,isCut:(m:ToolpathMove)=>m.type!=='rapid'}
const run=(moves:ToolpathMove[])=>linkProfileMoves(moves,{...input,samples:i=>[moves[i-1],moves[i]]})
it('raises travel across stock without borrowing the destination cut',()=>{
 const moves=[p(-12,0,-2),p(-12,0,-1,'rapid'),p(12,0,-1,'rapid'),p(12,0,1,'rapid'),p(0,0,-2)]
 const after=run(moves)
 expect(after.at(-1)).toEqual(moves.at(-1));expect(after.at(-2)).toMatchObject({x:12,y:0,z:1})
 // P1-LINK-LADDER (D13): a short step-off wholly outside the stock is not travel across it.
 for(let i=1;i<after.length-1;i++)if(after[i].x!==after[i-1].x&&Math.min(after[i].x,after[i-1].x)<11&&Math.max(after[i].x,after[i-1].x)>-11)
  expect(Math.min(after[i].z,after[i-1].z)).toBeGreaterThanOrEqual(1)
})
it('preserves tabs, ramps, lead arcs, overlap and intentional bridges with their start poses',()=>{
 const moves=[p(0,0,1,'rapid'),p(0,0,-1,'plunge'),p(3,0,-1),p(4,0,0),p(6,0,0),p(7,0,-1),p(8,1,-2,'ramp'),
 {...p(6,3,-2,'lead_out'),type:'arc_ccw' as const,i:-2,j:0},p(4,3,-2,'lead_in'),p(0,0,-2,'finish'),p(0,0,10,'rapid')]
 // Spec L6: geometry is unchanged; the final lift only gains its reason tag.
 expect(run(moves)).toEqual([...moves.slice(0,-1),{...moves.at(-1)!,liftReason:'end-of-op',liftReasonDetail:'final lift'}])
})
it('retains authored axial entry stops and proves every descent',()=>{
 const moves=[p(0,0,10,'rapid'),p(0,0,5,'rapid'),p(0,0,1,'rapid'),p(0,0,-2,'plunge')]
 expect(run(moves)).toEqual(moves)
 expect(()=>run([p(0,0,10,'rapid'),p(0,0,-1,'rapid'),p(0,0,-2,'plunge')])).toThrow(/remaining stock/)
})
it('enforces side gap on a nominally clear exterior transfer',()=>{
 const moves=[p(-11,0,-2),p(-11,4,-2,'rapid'),p(-5,4,-2)]
 const after=run(moves)
 expect(after.at(-1)).toEqual(moves.at(-1));expect(after.at(-2)).toMatchObject({x:-11,y:4,z:-2})
 for(let i=1;i<after.length-1;i++)if(after[i].y!==after[i-1].y)expect(after[i].z).toBeGreaterThanOrEqual(0)
})
it('does not credit a chamfer cone as a full cylindrical removal',()=>{
 const moves=[p(0,0,10,'rapid'),p(0,0,-2,'rapid'),p(0,0,-3,'plunge')]
 expect(()=>linkProfileMoves(moves,{...input,cutter:{kind:'vbit',diameter:6,angleFromAxisDeg:45},removalCutter:null,samples:i=>[moves[i-1],moves[i]]})).toThrow(/remaining stock/)
})
it('rejects a stock-clear shortcut when the production assembly gate rejects it',()=>{
 const moves=[p(-20,0,-2),p(-20,0,5,'rapid'),p(-20,12,5,'rapid'),p(-20,12,1,'rapid'),p(-20,12,-2)]
 const proposals:number[]=[]
 const after=linkProfileMoves(moves,{...input,samples:i=>[moves[i-1],moves[i]],acceptsCandidate:(from,route)=>{
   let a=from
   for(const b of route){if(a.x!==b.x||a.y!==b.y){proposals.push(Math.min(a.z,b.z));if(Math.min(a.z,b.z)<3)return false}a=b}
   return true
 }})
 expect(proposals.some(z=>z<3)).toBe(true)
 for(let i=1;i<after.length;i++)if(after[i].x!==after[i-1].x||after[i].y!==after[i-1].y)
   expect(Math.min(after[i].z,after[i-1].z)).toBeGreaterThanOrEqual(3)
 expect(after.at(-1)).toEqual(moves.at(-1));expect(after.at(-2)).toMatchObject({x:-20,y:12,z:1})
})
it('never prices an assembly-rejected direct fallback ahead of the authored winding route',()=>{
 const moves=[p(-12,0,-2),p(-12,0,5,'rapid'),p(-12,20,5,'rapid'),p(12,20,5,'rapid'),p(12,0,5,'rapid'),p(12,0,1,'rapid'),p(12,0,-2)]
 // A tall protected obstacle spans the direct corridor at every permitted Z.
 // Loaded stock is below Z0; clearing stock alone cannot clear this obstacle.
 const clear=(from:{x:number;y:number},route:readonly {x:number;y:number}[])=>{
   let a=from
   for(const b of route){if(a.x*b.x<0&&Math.max(a.y,b.y)<15)return false;a=b}
   return true
 }
 const after=linkProfileMoves(moves,{...input,samples:i=>[moves[i-1],moves[i]],acceptsCandidate:clear})
 expect(clear(after[0],after.slice(1,-1))).toBe(true)
 expect(after.at(-1)).toEqual(moves.at(-1));expect(after.at(-2)).toMatchObject({x:12,y:0,z:1})
})

it.each([0,0.3])('uses Smart Heights over raw stock even with hop=%s and clear tip poses',hop=>{
 const moves=[p(-14,0,1),p(-14,0,5,'rapid'),p(14,0,5,'rapid'),p(14,0,1,'rapid'),p(14,1,1)]
 const after=linkProfileMoves(moves,{...input,context:{...input.context,motion:{...input.context.motion,floorHopMm:hop}},samples:i=>[moves[i-1],moves[i]]})
 for(let i=1;i<after.length;i++)if(after[i].x!==after[i-1].x&&after[i].type==='rapid')
  // P1-LINK-LADDER (D13, Architect 11-12): over raw stock the link hops at
  // the stock top + link_hop, never a plane, and never above retract.
  {expect(Math.min(after[i].z,after[i-1].z)).toBeGreaterThanOrEqual(input.materialTopZ+standoffMm('link_hop'));expect(Math.max(after[i].z,after[i-1].z)).toBeLessThanOrEqual(input.retractZ)}
 expect(after.at(-2)).toMatchObject({x:14,y:0,z:1});expect(after.at(-1)).toEqual(moves.at(-1))
})
it('allows a low hop over a previously machined floor but raises over a remaining raw strip',()=>{
 const moves=[p(-6,0,0.2),p(-6,0,5,'rapid'),p(6,0,5,'rapid'),p(6,0,0.2,'rapid'),p(6,1,0.2)]
 const nx=200,ny=200,topZ=new Float32Array(nx*ny).fill(-1)
 const remaining={bounds,nx,ny,resolutionMm:0.1,topZ,bottomZ:bounds.minZ}
 const runPrior=()=>linkProfileMoves(moves,{...input,context:{...input.context,remaining},samples:i=>[moves[i-1],moves[i]]})
 const cleared=runPrior()
 expect(Math.max(...cleared.slice(1,-1).map(m=>m.z))).toBeLessThan(5)
 // A narrow unmachined strip breaks the whole-footprint certificate.
 for(let y=0;y<ny;y++)topZ[y*nx+100]=0
 const raw=runPrior()
 // P1-LINK-LADDER (D13): over the raw strip (top 0) the hop clears top + link_hop.
 for(let i=1;i<raw.length;i++)if(raw[i].x!==raw[i-1].x&&raw[i].type==='rapid')
  expect(Math.min(raw[i].z,raw[i-1].z)).toBeGreaterThanOrEqual(standoffMm('link_hop'))
})
it('repairs and prices a low authored fallback before preserving its return plane',async()=>{
 const {planNonCuttingLink,emittedLinkTimeMs}=await import('../../kernel/linking/nonCuttingLink')
 const {linkRuntime}=await import('../../kernel/linking/runtime')
 // D13: the authored fallback crosses below the ladder roof (top 0 + link_hop) so it needs repair.
 const from={x:-14,y:0,z:0.5},to={x:14,y:0,z:0.5},retract=[{...to,t:'rapid' as const,role:'rapid' as const}]
 const result=planNonCuttingLink({from,to,stock:linkRuntime().stock(input.context),cutter:input.cutter,
  retract,retractTravelCount:1,preserveRetract:true,retractZ:5,clearanceZ:10,machine:input.context.motion})
 expect(result.moves.at(-1)).toMatchObject(to)
 // P1-LINK-LADDER (D13): the repaired raw crossing hops at top + link_hop, not the plane.
 expect(result.moves.filter((m,k)=>m.x!==(k?result.moves[k-1]:from).x).every(m=>m.z>=standoffMm('link_hop'))).toBe(true)
 expect(result.retractTimeMs).toBe(emittedLinkTimeMs(from,result.moves,input.context.motion))
 expect(result.retractTimeMs).toBeGreaterThan(emittedLinkTimeMs(from,retract,input.context.motion))
})
