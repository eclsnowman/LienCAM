import type { ToolpathMove } from '../../types'
import type { IrMove } from './ir'

/** Publish exactly the non-cutting motion that the shared planner priced and proved. */
export function nonCuttingToolpathMove(m: IrMove,from?:{x:number;y:number}): ToolpathMove {
  if(m.t==='arc'&&(!from||m.i===undefined||m.j===undefined))throw new Error('link publication: arc start and center required')
  return { x:m.x,y:m.y,z:m.z,type:m.t==='rapid'?'rapid':m.t==='arc'?(m.cw?'arc_cw':'arc_ccw'):'feed',role:m.t==='rapid'?'rapid':'link',
    ...(m.t==='arc'?{cx:from!.x+m.i!,cy:from!.y+m.j!}:{}),
    ...(m.f===undefined?{}:{feed:m.f}),...(m.linkPhase?{linkPhase:m.linkPhase}:{}),
    ...(m.preserveLinkGeometry?{preserveLinkGeometry:true}: {}),...(m.floorStayDown?{floorStayDown:true}:{}) }
}
