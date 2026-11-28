import { describe, expect, it } from 'vitest'
import { generationFingerprint, generatorRevision, withGeneratorRevision, type GenerationFingerprintInput } from '../../lib/cam/generationFingerprint'
import { stampSmartHeightAuthority } from '../helpers/smartHeightAuthorityFixture'
import { makeMachine, makeOp, makeWcs } from '../post/helpers'

describe('finish link contract saved-output invalidation',()=>{
  it.each([['parallel_3d',5],['scallop_3d',4],['pencil_3d',4],['engrave',3],['parallel_3d',2],['scallop_3d',1],['pencil_3d',1],['steep_shallow_3d',1],['steep_shallow_3d',2],['waterline_3d',1],['waterline_3d',2],['contour_2d',3],['chamfer',2],['parallel_3d',4],['scallop_3d',3],['pencil_3d',3],['steep_shallow_3d',3],['steep_shallow_3d',4],['waterline_3d',3],['face',2],['pocket_2d',2],['drill',2],['bore',2],['thread_mill',2],['engrave',2],['vcarve',2],['pattern',2]] as const)(
    '%s cannot reuse output from generator revision %s', (type,oldRevision)=>{
      const operation=stampSmartHeightAuthority({...makeOp(),type,params:{},geometrySelections:['mesh']},
        {setupId:'setup',geometryIds:['mesh']})
      const input={operation,setup:{id:'setup',wcs:makeWcs(),stock:{}},geometry:[],stocks:[],machine:makeMachine()} as unknown as GenerationFingerprintInput
      const old=withGeneratorRevision(type,oldRevision,()=>generationFingerprint(input))
      expect(generationFingerprint(input)).not.toBe(old)
    },
  )
  it.each([
    // Re-pin: shared entry repair after #2242 (715aa14c52), Fable 7195388568 / ADR-0040.
    ['face',4], // PR #641 moves Face links onto the shared contract.
    ['contour_2d',7], // LATER-23 / ruling 7153615810: certified departure over main's shared entry repair.
    ['pocket_2d',6], // Same complete departure certificate; old-output rejection checks remain.
    ['adaptive_clearing_2d',31], // P1-146 merge after P1-131 (both 30 streams renewed, 31). P1-131 merge after LATER-71 (30). P1-146 merge after LATER-71 (30). LATER-71 wall-line step-off (29). P1-146 departure gap proof (29). P1-131 + P1-143 tangent/recovery (28). ADR-0040 / C10a: combine main's P1-132 phase preservation (25) with P1-107 recovery admission, floor hops and bounded departures (26); renew both streams.
    ['drill',4],
    ['bore',6], // Spec E2: stay-down helical descent replaces level ramps.
    ['thread_mill',4],
    ['engrave',5],
    ['vcarve',4],
    ['chamfer',4],
    ['pattern',4],
    // Owner 2026-11-10: keep pins current with #1425's continuous part-proof revision bump.
    ['waterline_3d',6],
    ['steep_shallow_3d',10], // Owner 2026-11-12 T5: shallow direction and zigzag default.
    ['parallel_3d',11],['scallop_3d',7],['pencil_3d',7],
    ['adaptive_3d',10], // ADR-0040 / C10a, P1-117: renew requested taper skin through dense planning and publication.
  ] as const)('%s keeps its expected generator revision',(type,expectedRevision)=>{
    expect(generatorRevision(type)).toBe(expectedRevision)
  })
})
