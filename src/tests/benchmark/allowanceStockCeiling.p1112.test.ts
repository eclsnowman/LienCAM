import {it,expect} from 'vitest'
import {BvhKernel} from '../../cam3d/kernel/bvhKernel'
import {measurePartSafety} from '../../lib/analysis/toolpathPartSafety'
import type {ToolpathMove} from '../../types'

// P4-40 #1482 H-pocket witness: a link at stock top + 0.05 mm cannot
// remove the virtual axial skin above that stock. Actual skin below it stays.
it('bounds axial allowance by existing stock while retaining real skin and part contacts',async()=>{
  const kernel=new BvhKernel()
  const mesh=kernel.uploadMesh({positions:Float32Array.from([0,0,0,10,0,0,10,10,0,0,10,0]),
    indices:Uint32Array.from([0,1,2,0,2,3]),bounds:{min:[0,0,0],max:[10,10,0]},source:'fixture'})
  const moves=(z:number):ToolpathMove[]=>[2,8].map(x=>({type:'feed',role:'link',x,y:5,z,feed:3000}))
  const measure=(z:number,stockTopZ:number)=>measurePartSafety(kernel,mesh,{kind:'flat',diameter:2},moves(z),.1,-10,0,.3,stockTopZ)
  try{
    expect((await measure(.05,0)).allowanceViolationMm).toBe(0)
    expect((await measure(.1,1)).allowanceViolationMm).toBeCloseTo(.2)
    const gouge=await measure(-.5,0)
    expect(gouge.partContactMoves).toBe(1)
    expect(gouge.allowanceViolationMm).toBeCloseTo(.5)
  }finally{kernel.releaseMesh(mesh)}
})
