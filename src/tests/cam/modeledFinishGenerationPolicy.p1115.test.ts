import { expect, it } from 'vitest'
import {generationFingerprint, withGeneratorRevision, type GenerationFingerprintInput} from '../../lib/cam/generationFingerprint'
import {makeMachine,makeOp,makeTool,makeWcs} from '../post/helpers'
import type {Operation} from '../../types'
function claim(format: 'model' | 'step', type: Operation['type']): string {
  const zero={x:0,y:0,z:0}
  const geometry={id:'part',format,type:format==='model'?'model':'brep',name:'Cube',filename:'cube',loaded:true,
    position:zero,rotation:zero,boundingBox:{min:zero,max:{x:10,y:10,z:10},size:{x:10,y:10,z:10},center:{x:5,y:5,z:5}},
    ...(format==='model'?{modelBody:{ref:{bodyId:'cube',stableIds:[],version:1}}}:{}),
  }
  return generationFingerprint({operation:makeOp({type,geometrySelections:['part']}),
    setup:{id:'setup',wcs:makeWcs(),stock:null},tool:makeTool(),geometry:[geometry],stocks:[],machine:makeMachine(),
  } as unknown as GenerationFingerprintInput)
}

// P1-115 / ADR-0040: legacy metadata claims captured at 0bbc40a33a before
// adding the modeled acquisition policy. These are saved-input claims,
// not toolpath move pins. Preserve the rough acquisition policy at its captured
// revision 8; ADR-0040 / P1-117 independently renews current rough output.
it('renews modeled finish claims while retaining imported and rough claims', () => {
  // P4-164 / ADR-0040: isolate acquisition compatibility from later planner revisions.
  expect(withGeneratorRevision('parallel_3d',10,()=>claim('model','parallel_3d'))).not.toBe('camgen-v4-006633c783d138e3')
  expect(withGeneratorRevision('parallel_3d',10,()=>claim('step','parallel_3d'))).toBe('camgen-v4-bf2d359e12d8648a')
  expect(withGeneratorRevision('adaptive_3d',8,()=>claim('model','adaptive_3d'))).toBe('camgen-v4-6ec1266b3279db1f')
  expect(claim('model','adaptive_3d')).not.toBe('camgen-v4-6ec1266b3279db1f')
})
