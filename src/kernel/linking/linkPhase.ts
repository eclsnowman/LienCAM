import {effectiveMoveRole,isStockCuttingRole,motionRoleClass} from './moveRoles'
type Point = { x: number; y: number; z: number }
type Move = Point & { type?: string; t?: string; role?: string; motionRole?: 'cut' | 'finish'; i?:number; j?:number; cx?:number; cy?:number; cw?:boolean; linkPhase?: 'departure' | 'arrival' }

/** Bound a short wall transition, including its tangent curve's chord length. */
export const wallTransitionLengthMm = (cell: number) => 2 * (2 + 2 * cell * Math.SQRT1_2 + .102)

export function transitionLength(a:Point,b:Move):number {
  const type=b.type??b.t
  if(!['arc','arc_cw','arc_ccw'].includes(type??''))return Math.hypot(b.x-a.x,b.y-a.y)
  const cx=b.cx??a.x+b.i!,cy=b.cy??a.y+b.j!,r=Math.hypot(a.x-cx,a.y-cy)
  const sign=type==='arc_cw'||b.cw?-1:1
  let angle=(Math.atan2(b.y-cy,b.x-cx)-Math.atan2(a.y-cy,a.x-cx))*sign
  while(angle<=0)angle+=2*Math.PI
  return r*angle
}

/** A label alone never exempts travel from the flight gap. Check the complete
 * contiguous phase, its cut boundary, height and length. Callers still prove
 * every physical cutter sweep and the returned flight endpoint independently.
 * Accepts both shared IR and published moves so proof and replay agree. */
export function departureArrivalPhase(moves: readonly Move[], index: number, cell: number): { flightEndpoint: Point } | undefined {
  const phase = moves[index]?.linkPhase
  if (!phase) return
  let first = index, last = index
  while (first > 0 && moves[first - 1].linkPhase === phase) first--
  while (last + 1 < moves.length && moves[last + 1].linkPhase === phase) last++
  if (first === 0) return
  const travel = (m: Move) => (m.type ?? m.t) === 'rapid' || m.role==='link'&&!m.motionRole ||
    !isStockCuttingRole(motionRoleClass(effectiveMoveRole({type:m.type??m.t??'feed',role:m.role}),m.motionRole))
  if (phase === 'departure' ? travel(moves[first - 1]) : !moves[last + 1] || travel(moves[last + 1])) return
  let length = 0
  for (let i = first; i <= last; i++) {
    const a = moves[i - 1], b = moves[i]
    if (!['feed','arc','arc_cw','arc_ccw'].includes(b.type ?? b.t ?? '') || b.role !== 'link' || b.motionRole || a.z !== b.z) return
    length += transitionLength(a,b)
  }
  if (!Number.isFinite(length) || length <= 0 || length > wallTransitionLengthMm(cell)) return
  return { flightEndpoint: phase === 'departure' ? moves[last] : moves[first - 1] }
}
