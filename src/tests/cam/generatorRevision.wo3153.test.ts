// WO-3153 round 4: every operation family's stamp carries its planner's
// revision. A path its planner saved before a bump reads not-current; a path
// the unchanged planner saved stays current.
import { describe, expect, it } from 'vitest'
import { createOperation } from '../../kernel/headless'
import { OPERATION_REGISTRY } from '../../kernel/registry'
import {
  generatorRevision,
  projectOperationFingerprint,
  projectOperationFingerprintMatches,
  withGeneratorRevision,
} from '../../lib/cam/generationFingerprint'
import { defaultHeightIntent } from '../../lib/cam/heightIntent'
import { useCamStore } from '../../store'
import type { OperationType, ResolvedHeightSnapshotV1, Setup, Tool } from '../../types'

const TOOL = { id: 'tool-wo3153', name: 'WO-3153 cutter', type: 'flat_end_mill', diameter: 6 } as Tool
const HEIGHTS: ResolvedHeightSnapshotV1 = {
  version: 1,
  wcs: { clearance: 10, retract: 8, feed: 6, top: 5, bottom: 0 },
  machine: { clearance: 10, retract: 8, feed: 6, top: 5, bottom: 0 },
  intent: defaultHeightIntent(),
  dependencyIds: [TOOL.id],
}
const FAMILIES = Object.keys(OPERATION_REGISTRY) as OperationType[]

describe('WO-3153: every planner family stamps its generator revision', () => {
  it('covers every operation type', () => {
    expect(FAMILIES).toHaveLength(17) // 11 2.5D, 6 3D; the revision table is a complete Record
  })

  it.each(FAMILIES)('%s: an older revision reads not-current, the unchanged one stays current', (type) => {
    useCamStore.getState().newProject()
    const op = createOperation(type, { id: `op-${type}`, name: type, toolId: TOOL.id })
    const setup = {
      id: 'setup-wo3153', name: 'WO-3153 setup', operationFolders: [], operations: [op], notes: '',
      wcs: { id: 'wcs-wo3153', label: 'G54', fixtureOffset: 54, origin: { x: 0, y: 0, z: 0 },
        xAxis: { x: 1, y: 0, z: 0 }, yAxis: { x: 0, y: 1, z: 0 }, zAxis: { x: 0, y: 0, z: 1 } },
      stock: { type: 'rectangular', width: 40, height: 20, depth: 5, offsetX: 0, offsetY: 0,
        offsetZTop: 0, offsetZBottom: 0, material: 'aluminum' },
    } as unknown as Setup
    const project = { ...useCamStore.getState().project, toolLibrary: [TOOL], setups: [setup] }
    const stamp = () => projectOperationFingerprint(project, setup, op, HEIGHTS)
    const matches = (saved: string) => projectOperationFingerprintMatches(saved, project, setup, op, HEIGHTS)
    const revision = generatorRevision(type) ?? 1

    const saved = stamp()
    expect(matches(saved), 'the unchanged planner').toBe(true)
    if (type === 'adaptive_clearing_2d') {
      const beforeFedTailRepair = withGeneratorRevision(type, 2, stamp)
      expect(matches(beforeFedTailRepair), 'saved revision-2 return program must renew').toBe(false)
    }
    expect(withGeneratorRevision(type, revision, stamp)).toBe(saved)
    // The next bump renews every path this planner saved.
    expect(withGeneratorRevision(type, revision + 1, () => matches(saved)), 'after a bump').toBe(false)
    if (revision > 1) {
      const older = withGeneratorRevision(type, revision - 1, stamp)
      expect(matches(older), `saved by revision ${revision - 1}`).toBe(false)
    }
  })

  it('renews the decorative planners after adopting the non-cutting link contract',()=>{
    // Re-pin: #2242 (715aa14c52), shared entry renewal per Fable 7195388568 / ADR-0040.
    expect(['engrave','vcarve','pattern'].map(type=>generatorRevision(type as OperationType))).toEqual([5,4,4])
  })

  // PR #612 bumps Parallel 2 -> 3; hole linking bumps Drill 2 -> 3.
  it('bumps the planners whose Full Suite paths moved under an unchanged stamp', () => {
    expect(Object.fromEntries((['face', 'pocket_2d', 'adaptive_clearing_2d', 'contour_2d', 'drill', 'adaptive_3d', 'parallel_3d'] as const)
      .map(type => [type, generatorRevision(type)]))).toEqual({
      // Architect 2026-11-11 P1-B (owner: lifts are defects) round 2 renews tangent wall transitions.
      // Spec T5/F2: Parallel now renews the old raster as one-way climb (7), then cuts
      // one-way passes climb with the uncut side on the cutter's right (8, 46686924b).
      // Owner 2026-11-12 T5: default zigzag renews old one-way rasters (9).
      // Owner 2026-11-10 / C10a: re-pin changed motion; P1-C1 renews sampled-only finish rides (10).
      // Owner C10a / P1-ADP2D: renew cached paths for planner-time shared linking.
      // Owner 2026-11-10 / C10a: changed motion renews cached paths; A3D-STEERING cleanup seams advance 6 -> 7.
      // P1-94: old any-empty-region result markers must regenerate once.
      // Owner C10a / P1-104: renew the narrow repair and superseded flight output. P1-107 then renews allowance geometry.
      // P1-117 / ADR-0040 / C10a: renew paths after retaining axial taper skin and proving fitted skin.
      // P1-109 / ADR-0040 (#2242, 03d4dac060): unfinished-skin flights renewed 2D 22 -> 23.
      // P1-107 / ADR-0040: renew output after the recovery admission repair.
      // P1-133 / C10a: renew either revision-24 stream after combining detached stay-down and recovery admission.
      // P1-107 fix round / L4 / G21 / C10a: renew proved floor hops and bounded recovery departures.
      // Re-pin: #2242 (715aa14c52) renewed 22 -> 23; P1-132 repairs renew 23 -> 24.
      // Fable 7195388568 / ADR-0040 renews every consumer of the shared kept-landing repair.
      // LATER-23 / ruling 7153615810: renew certified departures over main's shared entry repair.
      // P1-107 merge / ADR-0040: combined phase preservation and recovery renews main 25 and lane 26.
      // P1-131 / ADR-0040 / C10a: renew gap-qualified planner floor-hop output.
      // Owner C10a / P1-143: renew main's revision 27 for proved tangent returns beside unfinished skin.
      // Owner C10a / P1-131 + P1-143: combined motion renews either revision-28 stream.
      // LATER-71: wall-line stay-downs step off the finished wall (29).
      // P1-131 merge after LATER-71: combined recovery and wall step-off renews either revision-29 stream (30).
      // Re-pin: P1-146 / Owner 11-25, L3-LK6, ADR-0040/C10a renews main 27 for complete departure gap proof.
      // P1-146 merge after LATER-71: combined departure proof and wall step-off renews either revision-29 stream (30).
      // P1-146 merge after P1-131: combined departure proof and gap-qualified recovery renews either revision-30 stream (31).
      face: 4, pocket_2d: 6, adaptive_clearing_2d: 31, contour_2d: 7, drill: 4, adaptive_3d: 10, parallel_3d: 11,
    })
  })
})
