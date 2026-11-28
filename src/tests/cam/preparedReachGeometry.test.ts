import {describe,it,expect} from 'vitest'
import {readFileSync} from 'node:fs'
import {prepareReachGeometry,trimToolpathToToolReachFor3d} from '../../lib/cam/holderClearanceGate'
import type {Tool} from '../../types'

const cube=()=>({positions:[-2,-2,0,2,-2,0,2,2,0,-2,2,0,-2,-2,4,2,-2,4,2,2,4,-2,2,4],
  indices:[0,2,1,0,3,2,4,5,6,4,6,7,0,1,5,0,5,4,1,2,6,1,6,5,2,3,7,2,7,6,3,0,4,3,4,7]})
const donor=JSON.parse(readFileSync('examples/01-fixture-plate/fixture-plate.camproject','utf8'))
const tool:Tool={...donor.toolLibrary[0],type:'flat_end_mill',diameter:2,fluteLength:1,shankDiameter:6,lengthBelowHolder:30}
const input=()=>({operation:'prepared reach control',tool,partToleranceMm:.1,clearancePart:cube(),workholding:[cube()],
  clearanceAllowanceMm:0,noEarlierOperations:true,
  stockBounds:{minX:-10,minY:-10,minZ:0,maxX:10,maxY:10,maxZ:4},
  moves:[{type:'feed' as const,role:'cut' as const,x:-8,y:0,z:0,feed:100},{type:'feed' as const,role:'cut' as const,x:8,y:0,z:0,feed:100}]})
describe('request-local reach preparation',()=>{
  it('preserves complete moves, stops, shortfalls, notices and limits',()=>{
    const source=input(),prepared=prepareReachGeometry(source)
    expect(prepared.part?.spanZ.length).toBeGreaterThan(0)
    expect(trimToolpathToToolReachFor3d(source,prepared)).toEqual(trimToolpathToToolReachFor3d(source))
    const current={...source,tool:{...tool,fluteLength:20},moves:source.moves.map(m=>({...m,z:6}))}
    expect(trimToolpathToToolReachFor3d(current,prepared)).toEqual(trimToolpathToToolReachFor3d(current))
  })
  it('rebuilds for changed geometry, triangle order, tolerance and workholding',()=>{
    const source=input(),prepared=prepareReachGeometry(source)
    for(const mutate of [
      (x:ReturnType<typeof input>)=>{x.clearancePart.positions[2]=-1},
      (x:ReturnType<typeof input>)=>{x.clearancePart.indices.reverse()},
      (x:ReturnType<typeof input>)=>{x.partToleranceMm=.4},
      (x:ReturnType<typeof input>)=>{x.workholding[0].positions[14]=8},
      (x:ReturnType<typeof input>)=>{x.workholding=[]},
    ]) {
      const current=structuredClone(source);mutate(current)
      expect(trimToolpathToToolReachFor3d(current,prepared)).toEqual(trimToolpathToToolReachFor3d(current))
    }
    // The certificate owns its source snapshot on workerless hosts too.
    source.clearancePart.positions[2]=-3
    expect(prepared.source.clearancePart?.positions[2]).toBe(0)
    expect(trimToolpathToToolReachFor3d(source,prepared)).toEqual(trimToolpathToToolReachFor3d(source))
  })
})
