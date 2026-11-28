import type { PartMesh } from '../../cam3d/kernel/types'
import type { ZDexelField } from '../../cam3d/stock'

/** Read-only finished-solid intervals, separate from remaining-stock removal.
 * Only a whole standing interval inside the finished solid is exempt from
 * the side gap. A bridge's top cannot hide excess stock in the void below it.
 * Open/ambiguous rays fail closed; actual cutter contact never uses this filter.
 */
export function finishedMaterialFilter(field: ZDexelField, mesh: Pick<PartMesh,'positions'|'indices'>) {
  const p=mesh.positions,indices=mesh.indices
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity
  for(let i=0;i<p.length;i+=3) {minX=Math.min(minX,p[i]);maxX=Math.max(maxX,p[i]);minY=Math.min(minY,p[i+1]);maxY=Math.max(maxY,p[i+1]);maxZ=Math.max(maxZ,p[i+2])}
  const nx=maxX>minX?32:1,ny=maxY>minY?32:1,dx=(maxX-minX)/nx||1,dy=(maxY-minY)/ny||1
  const bins:Array<number[]|undefined>=new Array(nx*ny)
  const ix=(x:number)=>Math.max(0,Math.min(nx-1,Math.floor((x-minX)/dx)))
  const iy=(y:number)=>Math.max(0,Math.min(ny-1,Math.floor((y-minY)/dy)))
  for(let t=0;t<indices.length;t+=3) {
    const a=3*indices[t],b=3*indices[t+1],c=3*indices[t+2]
    if((p[b]-p[a])*(p[c+1]-p[a+1])-(p[b+1]-p[a+1])*(p[c]-p[a])===0) continue
    const x0=ix(Math.min(p[a],p[b],p[c])),x1=ix(Math.max(p[a],p[b],p[c]))
    const y0=iy(Math.min(p[a+1],p[b+1],p[c+1])),y1=iy(Math.max(p[a+1],p[b+1],p[c+1]))
    for(let y=y0;y<=y1;y++) for(let x=x0;x<=x1;x++) (bins[y*nx+x]??=[]).push(t)
  }
  let closed:boolean|undefined
  const isClosed=()=>{
    const vertices=new Map<string,number>(),ids=new Map<number,number>(),edges=new Map<string,number>()
    const id=(index:number)=>{
      const old=ids.get(index);if(old!==undefined)return old
      const key=`${p[3*index]},${p[3*index+1]},${p[3*index+2]}`
      let value=vertices.get(key);if(value===undefined) {value=vertices.size;vertices.set(key,value)}
      ids.set(index,value);return value
    }
    for(let t=0;t<indices.length;t+=3) {
      const tri=[id(indices[t]),id(indices[t+1]),id(indices[t+2])]
      for(let k=0;k<3;k++) {const a=tri[k],b=tri[(k+1)%3],key=a<b?`${a}:${b}`:`${b}:${a}`;edges.set(key,(edges.get(key)??0)+1)}
    }
    return edges.size>0 && [...edges.values()].every(n=>n===2)
  }
  const cache=new Map<number,number[]>()
  return (x:number,y:number,top:number,tip:number):boolean => {
    if(top>maxZ+0.001 || x<minX || x>maxX || y<minY || y>maxY) return false
    if(closed===undefined) closed=isClosed()
    if(!closed) return false
    const key=Math.round((y-field.originY)/field.cell-0.5)*field.nx+Math.round((x-field.originX)/field.cell-0.5)
    let zs=cache.get(key)
    if(!zs) {
      const hits:number[]=[]
      for(const t of bins[iy(y)*nx+ix(x)]??[]) {
        const a=3*indices[t],b=3*indices[t+1],c=3*indices[t+2]
        const ux=p[b]-p[a],uy=p[b+1]-p[a+1],vx=p[c]-p[a],vy=p[c+1]-p[a+1],det=ux*vy-uy*vx
        const qx=x-p[a],qy=y-p[a+1],u=(qx*vy-qy*vx)/det,v=(ux*qy-uy*qx)/det
        if(u>=0 && v>=0 && u+v<=1) hits.push(p[a+2]+u*(p[b+2]-p[a+2])+v*(p[c+2]-p[a+2]))
      }
      hits.sort((a,b)=>a-b);zs=[]
      for(const z of hits) if(!zs.length || Math.abs(z-zs[zs.length-1])>16*Number.EPSILON*(Math.abs(z)+1)) zs.push(z)
      cache.set(key,zs)
    }
    if(zs.length%2) return false
    const floor=Math.max(tip,field.bottom[0])
    for(let i=0;i<zs.length;i+=2) if(floor>=zs[i]-0.001 && top<=zs[i+1]+0.001) return true
    return false
  }
}
