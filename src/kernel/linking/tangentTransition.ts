import type { IrMove } from './ir'
type Point = { x: number; y: number; z: number }
export type LinkTangent = { x: number; y: number }

export function cutTangent(from: Point, move: Point & { t: string; i?: number; j?: number; cw?: boolean }, atEnd: boolean): LinkTangent {
  if(move.t === 'arc' && move.i !== undefined && move.j !== undefined) {
    const at=atEnd?move:from,x=at.x-from.x-move.i,y=at.y-from.y-move.j,sign=move.cw?-1:1
    return {x:-y*sign,y:x*sign}
  }
  return {x:move.x-from.x,y:move.y-from.y}
}

/** Two circular arcs interpolate the end tangents and meet tangentially.
 * Proof uses enclosing chord sweeps; publication retains real G2/G3 geometry. */
export function tangentTransition(a: Point,b: Point,start: LinkTangent,end: LinkTangent, tangentRatio = 1): IrMove[] {
  const n=Math.hypot(start.x,start.y),m=Math.hypot(end.x,end.y)
  if(!n||!m||a.z!==b.z||!(tangentRatio>0)||!Number.isFinite(tangentRatio))return []
  const u={x:start.x/n,y:start.y/n},v={x:end.x/m,y:end.y/m},dx=b.x-a.x,dy=b.y-a.y
  // Unequal tangent distances move the joint without changing either end tangent.
  // The caller proves each candidate against the same stock and cut envelope.
  const aa=2*tangentRatio*(1-u.x*v.x-u.y*v.y),bb=2*(dx*(u.x+tangentRatio*v.x)+dy*(u.y+tangentRatio*v.y)),cc=-(dx*dx+dy*dy)
  const d=aa>1e-10?(-bb+Math.sqrt(bb*bb-4*aa*cc))/(2*aa):bb>1e-10?-cc/bb:NaN
  if(!(d>0)||!Number.isFinite(d))return []
  const joint=tangentRatio===1
    ? {x:(a.x+b.x+d*(u.x-v.x))/2,y:(a.y+b.y+d*(u.y-v.y))/2,z:a.z}
    : {x:(tangentRatio*a.x+b.x+tangentRatio*d*(u.x-v.x))/(1+tangentRatio),
       y:(tangentRatio*a.y+b.y+tangentRatio*d*(u.y-v.y))/(1+tangentRatio),z:a.z}
  const arc=(p:Point,q:Point,t:LinkTangent):IrMove=>{
    const dx=q.x-p.x,dy=q.y-p.y,cross=t.x*dy-t.y*dx
    if(Math.abs(cross)<1e-10)return {...q,t:'feed',role:'link'}
    const r=(dx*dx+dy*dy)/(2*cross)
    return {...q,t:'arc',role:'link',i:-t.y*r,j:t.x*r,cw:r<0}
  }
  const first=arc(a,joint,u),reverse=arc(b,joint,{x:-v.x,y:-v.y})
  const second:IrMove=reverse.t==='arc'?{...b,t:'arc',role:'link',i:b.x+reverse.i!-joint.x,j:b.y+reverse.j!-joint.y,cw:!reverse.cw}:{...b,t:'feed',role:'link'}
  const result=[first,second].filter((p,i)=>Math.hypot(p.x-(i?joint:a).x,p.y-(i?joint:a).y)>1e-9)
  const aligned=(p:LinkTangent,q:LinkTangent)=>(p.x*q.x+p.y*q.y)/(Math.hypot(p.x,p.y)*Math.hypot(q.x,q.y))>1-1e-6
  let at=a,tangent=u
  for(const move of result) {
    if(!aligned(tangent,cutTangent(at,move,false)))return []
    tangent=cutTangent(at,move,true);at=move
  }
  return aligned(tangent,v)?result:[]
}

export const TRANSITION_SAGITTA_MM=.0001
/** Chords plus this radial sagitta enclose the complete physical arc. */
export function transitionChords(a:Point,b:IrMove):Point[] {
  if(b.t!=='arc')return [b]
  const cx=a.x+b.i!,cy=a.y+b.j!,r=Math.hypot(b.i!,b.j!),sign=b.cw?-1:1
  const start=Math.atan2(a.y-cy,a.x-cx)
  let angle=(Math.atan2(b.y-cy,b.x-cx)-start)*sign
  while(angle<=0)angle+=2*Math.PI
  const step=Math.min(Math.PI/36,2*Math.acos(Math.max(-1,1-TRANSITION_SAGITTA_MM/r)))
  const count=Math.max(1,Math.ceil(angle/Math.max(step,1e-6)))
  if(!Number.isFinite(count)||count>4096)return []
  return Array.from({length:count},(_,i)=>i===count-1?b:{x:cx+r*Math.cos(start+sign*angle*(i+1)/count),y:cy+r*Math.sin(start+sign*angle*(i+1)/count),z:a.z+(b.z-a.z)*(i+1)/count})
}
