/** Recheck interpolated finish chords against the physical cutter's contact
 * surface. A drop miss is a break, never a fabricated floor-height vertex.
 * Owner 2026-11-08: promote good toolpaths; cutting into the part is a bug.
 * This is sampled protection, not a continuous swept-solid certificate.
 */
export async function protectFinishPasses(
  passes: readonly Float64Array[],
  sample: (xy: Float64Array) => Promise<Float64Array>,
): Promise<Float64Array[]> {
  const result: Float64Array[] = []
  for (const pass of passes) {
    const count=pass.length/3, xy=new Float64Array((count*4-3)*2)
    for(let i=0;i<count;i++) {
      xy.set(pass.subarray(3*i,3*i+2),8*i)
      if(i+1<count)for(let j=1;j<4;j++) {
        const t=j/4
        xy[8*i+2*j]=pass[3*i]+(pass[3*i+3]-pass[3*i])*t
        xy[8*i+2*j+1]=pass[3*i+1]+(pass[3*i+4]-pass[3*i+1])*t
      }
    }
    const z=await sample(xy)
    let piece:number[]=[]
    const end=()=>{if(piece.length>=6)result.push(Float64Array.from(piece));piece=[]}
    const append=(x:number,y:number,height:number)=>{
      if(!Number.isFinite(height)){end();return}
      piece.push(x,y,height)
    }
    for(let i=0;i<count;i++) {
      const height=Number.isFinite(z[4*i])?Math.max(pass[3*i+2],z[4*i]):NaN
      if(i) {
        const previous=piece.length?piece[piece.length-1]:NaN
        let refine=false
        for(let j=1;j<4;j++)if(!Number.isFinite(z[4*(i-1)+j])||z[4*(i-1)+j]>previous+(height-previous)*j/4+.005)refine=true
        if(refine)for(let j=1;j<4;j++) {
          const at=4*(i-1)+j
          append(xy[2*at],xy[2*at+1],Number.isFinite(z[at])?Math.max(z[at],pass[3*(i-1)+2]+(pass[3*i+2]-pass[3*(i-1)+2])*j/4):NaN)
        }
      }
      append(pass[3*i],pass[3*i+1],height)
    }
    end()
  }
  return result
}
