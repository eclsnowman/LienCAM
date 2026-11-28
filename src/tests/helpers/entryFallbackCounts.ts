import {appendFileSync} from 'node:fs'

/** Requested P1-T evidence on forced fresh-stock entry fixtures. These fixtures
 * declare the material top; ordinary cleared-shaft links are not counted here.
 * This is a move census, independent of the emitter's plunge/ramp role label. */
export function recordEntryCount(site:string,moves:readonly {type?:string;t?:string;x:number;y:number;z:number;role?:string}[],
  stockTopZ:number,initialOnly=true):void {
  if(!process.env.P1T_ENTRY_COUNTS)return
  let count=0
  for(let i=1;i<moves.length;i++) {
    const a=moves[i-1],b=moves[i]
    if(initialOnly && (b.role==='cut'||b.role==='finish'||b.role==='wall_follow'))break
    if((b.type??b.t)==='feed' && Math.hypot(b.x-a.x,b.y-a.y)<1e-8 && b.z<a.z-1e-8 && b.z<stockTopZ-1e-8)count++
  }
  appendFileSync(process.env.P1T_ENTRY_COUNTS,JSON.stringify({site,plungesIntoMaterial:count})+'\n')
}
