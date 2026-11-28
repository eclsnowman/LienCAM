// WO-3388 follow-up slice 4: Section at Z on the card, as the New Operation window's "From 3D model"
// block takes it: a closed cross-section of a STEP solid or a modelled part at one Z, landed by the
// store's deriveBrepLayer('section'), whose loops become the operation's boundary or profile. The Z
// range is the window's: a STEP solid's own bounds; a modelled part's bounds placed in the world
// (its placement's Z, or the tilted body's world range), the range the derive accepts.
import type { ImportedGeometry as Geometry } from '../../types'
import { useCamStore } from '../../store'
export { sectionZRange, takeSection } from '../../store/slices/toolpaths'

/** The types the window offers Section at Z to (profile families on a solid). */
export const SECTION_TYPES: ReadonlySet<string> = new Set(['face', 'contour_2d', 'pocket_2d', 'adaptive_clearing_2d'])

export const sectionSolids = (geometry: readonly Geometry[]): Geometry[] => geometry.filter(g => g.type === 'brep' || g.type === 'model')


/** Shop QA 11-27: whether a section's landed loops hold an opening (a pocket or a hole), the part a
 *  Pocket or Adaptive clears; the rest of a section is the part's own material. */
export function sectionHasOpening(geoId: string, loopIds: readonly string[]): boolean {
  const ids = new Set(loopIds)
  return (useCamStore.getState().project.geometry.find(g => g.id === geoId)?.loops ?? []).some(l => ids.has(l.id) && l.type === 'hole')
}
