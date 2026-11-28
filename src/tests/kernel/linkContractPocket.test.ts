import '../../lib/cam/operationManifest'
import { describe, expect, it, vi } from 'vitest'
import { linkPocketMoves } from '../../kernel/registry'
import { planNonCuttingLink } from '../../kernel/linking/nonCuttingLink'
import { linkRuntime } from '../../kernel/linking/runtime'
import { ZDexelField } from '../../cam3d/stock'
import type { ToolpathMove } from '../../types'

const machine={rapidRate:6000,feedRate:1000,plungeRate:300,floorHopMm:0.3}
const cutter={kind:'flat' as const,diameter:2}
const bounds={minX:-5,minY:-5,minZ:-3,maxX:15,maxY:5,maxZ:3}
const move=(x:number,y:number,z:number,type:ToolpathMove['type'],role:ToolpathMove['role']):ToolpathMove=>({x,y,z,type,role,...(type==='feed'?{feed:1000}:{})})
function run(moves:ToolpathMove[]){
  return linkPocketMoves(moves,{context:{stockBounds:bounds,motion:machine},cutter,clearanceZ:10,retractZ:6,materialTopZ:3,
    cutSweeps:i=>{const a=moves[i-1],b=moves[i];return b.type==='feed'?[{x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}]:[]}})
}

describe('Pocket registry adapter',()=>{
  it('keeps an intentional biting stepover and every cutting record exactly',()=>{
    const moves=[move(0,0,6,'rapid','rapid'),move(0,0,0,'feed','plunge'),move(6,0,0,'feed','cut'),
      move(6,0.7,0,'feed','stepover'),move(0,0.7,0,'feed','cut'),move(0,0.7,10,'rapid','rapid')]
    const out=run(moves)
    expect(out.filter(m=>m.type==='feed')).toEqual(moves.filter(m=>m.type==='feed'))
  })
  it('keeps every piece of a cutting transition when its first piece is already empty',()=>{
    const moves=[move(0,-1,6,'rapid','rapid'),move(0,-1,0,'feed','plunge'),move(6,-1,0,'feed','cut'),
      move(6,1,0,'feed','cut'),move(0,1,0,'feed','cut'),move(0,0,0,'feed','cut'),move(5,0,0,'feed','cut'),
      move(4,0,0,'feed','stepover'),move(4,3,0,'feed','stepover'),move(4,3,6,'rapid','rapid')]
    expect(run(moves).filter(m=>m.type==='feed')).toEqual(moves.filter(m=>m.type==='feed'))
  })
  it('cannot credit a future pass as removal for an island/region transfer',()=>{
    const moves=[move(0,0,6,'rapid','rapid'),move(0,0,0,'feed','plunge'),move(2,0,0,'feed','cut'),
      move(8,0,4,'rapid','rapid'),move(8,0,0,'feed','plunge'),move(10,0,0,'feed','cut')]
    const out=run(moves),start=out.findIndex(m=>m.role==='cut')
    const crossing=out.slice(start+1).find(m=>m.x===8&&m.type==='rapid')!
    expect(crossing.z).toBeGreaterThanOrEqual(4)
    expect(out.filter(m=>m.role==='cut')).toEqual(moves.filter(m=>m.role==='cut'))
    // No auto-plunge: the blocked descent at (8,0) is re-entered by a ramp, and the
    // ramp's closing vertex is labelled ramp (it once copied the authored plunge's role).
    const arrival=out.findIndex(m=>m.x===8&&m.y===0&&m.z===0)
    expect(out[arrival].role).toBe('ramp')
    expect(out.filter(m=>m.role==='plunge')).toEqual(moves.filter(m=>m.role==='plunge').slice(0,1))
  })
  it('never replays a bull nose as a full flat cutter and skips cuts above all stock',()=>{
    const moves=[move(0,0,6,'rapid','rapid'),move(1,0,5,'feed','cut'),move(1,0,0,'feed','plunge'),move(3,0,0,'feed','cut'),move(8,0,4,'rapid','rapid'),move(8,0,0,'feed','plunge'),move(8,0,6,'rapid','rapid')]
    const runtime=linkRuntime(),remove=vi.spyOn(runtime,'remove')
    try {
      linkPocketMoves(moves,{context:{stockBounds:bounds,motion:machine},cutter,removalCutter:{...cutter,kind:'ball'},clearanceZ:10,retractZ:6,materialTopZ:3,
        cutSweeps:i=>{const a=moves[i-1],b=moves[i];return [{x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}]}})
      expect(remove.mock.calls.length).toBeGreaterThan(0)
      for(const [,s,profile] of remove.mock.calls){expect(profile.kind).toBe('ball');expect(Math.min(s.z0,s.z1)).toBeLessThan(3)}
    } finally {remove.mockRestore()}
  })
  it('keeps fresh-region cutting entry separate from its proved travel',()=>{
    const moves=[move(0,0,6,'rapid','rapid'),move(0,0,0,'feed','plunge'),move(2,0,0,'feed','cut'),
      move(8,0,0,'feed','link'),move(10,0,0,'feed','cut')]
    const base={context:{stockBounds:bounds,motion:machine},cutter,clearanceZ:10,retractZ:6,materialTopZ:3,
      cutSweeps:(i:number)=>{const a=moves[i-1],b=moves[i];return b.role==='cut'||b.role==='plunge'?[{x0:a.x,y0:a.y,z0:a.z,x1:b.x,y1:b.y,z1:b.z}]:[]}}
    expect(()=>linkPocketMoves(moves,base)).toThrow(/remaining stock/)
    expect(()=>linkPocketMoves(moves,{...base,isCuttingAdvance:()=>true})).toThrow(/remaining stock/)
    const out=linkPocketMoves(moves,{...base,entryContinuation:arrival=>[move(arrival.x,arrival.y,arrival.z,'feed','plunge')]})
    const arrival=out.findIndex(m=>m.x===8&&m.role==='plunge')
    expect(arrival).toBeGreaterThan(0)
    expect(out[arrival-1].type).toBe('rapid')
    expect(out[arrival-1].z).toBeGreaterThanOrEqual(4)
    expect(out.filter(m=>m.role==='cut')).toEqual(moves.filter(m=>m.role==='cut'))
  })
  it('uses an exact preceding cutter pose only for vertical subset arrival',()=>{
    const from={x:0,y:0,z:0},to={x:10,y:0,z:0}
    const stock=ZDexelField.fromBox(bounds,0.1)
    const retract=[{...from,z:6,t:'rapid' as const},{...to,z:6,t:'rapid' as const},{...to,t:'rapid' as const}]
    const result=planNonCuttingLink({from,to,clearedArrival:to,cutter,stock,retract,retractTravelCount:3,clearanceZ:6,machine})
    // A previously cut endpoint never licenses the lateral chord through stock.
    expect(result.moves.filter(m=>m.x!==from.x).some(m=>m.z>=3)).toBe(true)
    expect(()=>planNonCuttingLink({from,to,cutter,stock,retract,retractTravelCount:3,clearanceZ:6,machine})).toThrow(/remaining stock/)
  })
})
