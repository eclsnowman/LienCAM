// WO-3399 (review A-01): a drawing's first open in the sketch editor fits its traced polylines
// back into the arcs and circles they were sampled from, so a DXF hole is one circle Dimension
// sizes with one click and one number. The fit is ui/m2's part editor first-open fit
// (partEditor.liftLayer, FIRST_OPEN_FIT_MM), applied here to one layer's lift. Pure.
import { createBlankSketch } from '../blankSketch'
import type { SketchConstraint, SketchEntity } from '../types'
import { fitSketchLinesAndArcs } from './fitSketch'

/** Fit tolerance for a drawing's first open: a polyline traced from arcs becomes arcs again. */
export const FIRST_OPEN_FIT_MM = 0.05

/** One layer's lift with its plain lines and arcs refitted, kept only when the fit has fewer pieces. */
export function fitFirstOpenLift(
  lifted: { entities: SketchEntity[]; constraints: SketchConstraint[] }, layerId: string, layerName: string,
): { entities: SketchEntity[]; constraints: SketchConstraint[] } {
  if (lifted.entities.length === 0) return lifted
  const plain = { ...createBlankSketch(layerId, undefined, layerName), entities: lifted.entities, constraints: lifted.constraints }
  const fit = fitSketchLinesAndArcs(plain, FIRST_OPEN_FIT_MM)
  if (fit === null) return lifted
  const applied = fit.apply()
  return applied.entities.length < lifted.entities.length ? { entities: applied.entities, constraints: applied.constraints } : lifted
}
