// P10-7: which curves still have freedom left. Reads the solver's own per-entity verdict
// (SolveStatus.fullyDefinedEntities); never recomputes it. Construction geometry and projected
// references are not curves the shop cuts, so they are not listed.
import { entityLabels } from '../../lib/sketch/browserModel'
import type { Sketch, SolveStatus } from '../../lib/sketch/types'

export interface FreeCurve { id: string; label: string }

export function freeCurves(sketch: Sketch | null, status: SolveStatus | null): FreeCurve[] {
  if (sketch === null || status === null || status.solveFailed || status.dof === 0) return []
  const defined = status.fullyDefinedEntities
  if (defined === undefined) return []
  const done = new Set(defined)
  const labels = entityLabels(sketch.entities)
  return sketch.entities
    .filter(e => !e.construction && e.provenance !== 'projected' && !done.has(e.id))
    .map(e => ({ id: e.id, label: labels.get(e.id) ?? '?' }))
}
