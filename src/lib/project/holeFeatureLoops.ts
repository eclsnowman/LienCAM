// Beta QA 11-27: Find holes lands each hole as a lone circle typed 'contour' (the house convention for
// a standalone closed loop, which a Pocket or a Drill needs). A Chamfer reads its side from the loop
// type (a hole is chamfered from inside), so on those circles it cut a 1.9 mm groove OUTSIDE every
// hole and the tip warning named holes a Drill had already drilled. A circle a hole scan proved is a
// hole: the Chamfer takes it as one. The stored loop is not changed, so no other operation moves.
import type { ImportedGeometry, Loop2D } from '../../types'

/** The loop ids a hole scan (Find holes / Detect holes) linked to a proven hole on this geometry. */
export function holeFeatureLoopIds(geometry: Pick<ImportedGeometry, 'layers2d'> | undefined): Set<string> {
  const ids = new Set<string>()
  for (const layer of geometry?.layers2d ?? []) {
    for (const hole of layer.holes ?? []) if (hole.loopId) ids.add(hole.loopId)
  }
  return ids
}

/** The loop type a Chamfer cuts by: a scanned hole is a 'hole' (chamfered from inside). */
export function chamferLoopType(loop: Pick<Loop2D, 'id' | 'type' | 'closed'>, holeIds: ReadonlySet<string>): Loop2D['type'] {
  return loop.closed && loop.type === 'contour' && holeIds.has(loop.id) ? 'hole' : loop.type
}
