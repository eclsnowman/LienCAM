// SPDX-License-Identifier: LGPL-2.1-or-later
// Extracted from the adaptive engine boundaryReturn helper; license preserved.
// Pure geometry; the shared link contract owns stock proof and emitted-time choice.
type Pt = { x: number; y: number }
const distance = (a: Pt, b: Pt): number => Math.hypot(b.x-a.x,b.y-a.y)

/** Tangent circular fillets, emitted as G0 chords (at most 5 degrees per chord).
 * Each corner owns at most half either neighboring leg, so adjacent fillets
 * cannot overlap. Maximize that corner's radius inside the independently proved
 * corridor; prove the chords themselves, not just the ideal circular arc. */
export function smoothReturnPath(points: Pt[], arcTol: number, proves: (route: Pt[], corner: number) => boolean): Pt[] {
  if(points.length<3) return points
  const out: Pt[]=[points[0]]
  for(let i=1;i<points.length-1;i++) {
    const a=points[i-1],p=points[i],b=points[i+1]
    const before=distance(a,p),after=distance(p,b)
    if(Math.min(before,after)<1e-8) continue
    const u={x:(p.x-a.x)/before,y:(p.y-a.y)/before}
    const v={x:(b.x-p.x)/after,y:(b.y-p.y)/after}
    const turn=Math.atan2(u.x*v.y-u.y*v.x,u.x*v.x+u.y*v.y)
    if(Math.abs(turn)<1e-5 || Math.abs(turn)>Math.PI-1e-5) {out.push(p);continue}
    const arc=(trim:number): Pt[] => {
      const radius=trim/Math.tan(Math.abs(turn)/2),sign=Math.sign(turn)
      const start={x:p.x-u.x*trim,y:p.y-u.y*trim}
      const center={x:start.x-u.y*radius*sign,y:start.y+u.x*radius*sign}
      const angle=Math.atan2(start.y-center.y,start.x-center.x)
      const step=Math.min(Math.PI/36,2*Math.acos(Math.max(-1,1-Math.min(arcTol/2,0.002)/radius)))
      const count=Math.max(1,Math.ceil(Math.abs(turn)/Math.max(step,1e-4)))
      return [start,...Array.from({length:count},(_,k)=>k===count-1
        ? {x:p.x+v.x*trim,y:p.y+v.y*trim}
        : {x:center.x+radius*Math.cos(angle+turn*(k+1)/count),y:center.y+radius*Math.sin(angle+turn*(k+1)/count)})]
    }
    let lo=0,hi=Math.min(before,after)/2
    let best: Pt[] | null=null
    const largest=arc(hi)
    if(proves(largest,i)) best=largest
    else for(let n=0;n<16;n++) {
      const mid=(lo+hi)/2,candidate=arc(mid)
      if(proves(candidate,i)) {lo=mid;best=candidate} else hi=mid
    }
    if(best) out.push(...best)
    else out.push(p) // no safe radius: preserve the already proved route
  }
  out.push(points[points.length-1])
  return out.filter((p,i)=>i===0 || distance(p,out[i-1])>1e-8)
}
