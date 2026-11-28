// WO-3388 slice 7: the Operation card's Picked surface. One click on a flat face of an imported
// solid gives the reference plane a Chamfer, Engrave or V-carve measures from, as the New Operation
// window's datum pick stores it (params.referencePlaneGeo): the solid, the face, and the face's
// height on the solid. No layer is landed: only the height is needed. The store seam the card reads
// these engine calls through (uiDebt engineImport).
import { deriveFaceLoops } from '../../lib/cam/geometry/occt/model/modelClient'
import { isModelOriginGeometry } from '../../lib/cam/modelOrigin'
import { textFor } from '../../i18n'
import { resolveGeometryZToFrames } from '../dispatchGeo'
import { useCamStore } from '../index'

const tx = textFor('cam-operations-new-operation')

export interface PickedDatum { readonly geoId: string; readonly faceIndex: number; readonly localZ: number }
export interface DatumFace { readonly geoId?: string; readonly index: number; readonly surfaceType?: number; readonly isModelFace?: boolean }

/** The datum a face click gives, or the window's reason it gives none (a modelled body's face, a
 *  body no longer loaded, a curved face). A modelled body is refused by its origin as well as by
 *  the viewport's model-face flag (INT-17A-R1): its faces are not an imported B-rep's. */
export async function datumOfFace(sel: DatumFace): Promise<PickedDatum | { readonly error: string }> {
  const geo = sel.geoId ? useCamStore.getState().project.geometry.find(g => g.id === sel.geoId) : undefined
  if (sel.isModelFace || (geo && isModelOriginGeometry(geo))) {
    return { error: tx('NewOperationModalBody.Datum_faces_come_from_an_imported_STEP_B_rep') }
  }
  if (!geo) return { error: tx('NewOperationModalBody.The_picked_face_belongs_to_a_body_that_is') }
  if (sel.surfaceType !== 0) return { error: tx('NewOperationModalBody.That_surface_is_curved_pick_a_FLAT_planar_face') }
  try {
    const derived = await deriveFaceLoops(geo.id, sel.index)
    return { geoId: geo.id, faceIndex: sel.index, localZ: derived.z }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

/** The picked surface's WCS Z in the setup, as the window's readout shows it; undefined when the
 *  solid or the setup is gone. */
export function datumWcsZ(setupId: string, datum: PickedDatum): number | undefined {
  const project = useCamStore.getState().project
  const setup = project.setups.find(s => s.id === setupId)
  const geo = project.geometry.find(g => g.id === datum.geoId)
  if (!setup || !geo) return undefined
  return resolveGeometryZToFrames(datum.localZ, geo, setup).wcsZ
}
