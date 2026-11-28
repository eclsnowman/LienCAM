// WO-3294: what the Selection card says about each picked face and edge (surface kind, area, normal,
// length), read from the model payload the way the shipped Properties panel does.
import { getBrepPayload } from '../../store/slices/setup'
import { computeBrepEdgeLength, computeBrepFaceArea, computeBrepFaceNormal } from '../../components/panels/PropertiesPanel'
import type { BrepSelection, ImportedGeometry, Vec3 } from '../../types'

/** GeomAbs_SurfaceType order (BrepModelPayload.faceTypes). */
export const SURFACE_KINDS = ['plane', 'cylinder', 'cone', 'sphere', 'torus', 'bezier', 'bspline', 'revolution', 'extrusion', 'offset', 'other'] as const
export type SurfaceKind = (typeof SURFACE_KINDS)[number]

export interface SelectionRow {
  readonly key: string
  readonly geoName: string
  readonly kind: 'face' | 'edge'
  readonly index: number
  readonly surface?: SurfaceKind
  readonly areaMm2?: number
  readonly normal?: Vec3
  readonly lengthMm?: number
}

/** The picked faces and edges with what the model says about each (area, normal, length). */
export function buildSelectionRows(selections: readonly BrepSelection[], geometry: readonly ImportedGeometry[]): SelectionRow[] {
  return selections.map(sel => {
    const geoName = geometry.find(g => g.id === sel.geoId)?.name ?? sel.geoId
    const key = `${sel.geoId}|${sel.kind}|${sel.index}`
    const payload = getBrepPayload(sel.geoId)
    if (sel.kind === 'face') {
      const typeIdx = payload?.faceTypes?.[sel.index] ?? 10
      const area = payload ? computeBrepFaceArea(payload, sel.index) : undefined
      const normal = typeIdx === 0 && payload ? computeBrepFaceNormal(payload, sel.index) : undefined
      return { key, geoName, kind: 'face' as const, index: sel.index, surface: SURFACE_KINDS[typeIdx] ?? 'other', areaMm2: area, normal: normal ?? undefined }
    }
    const length = payload ? computeBrepEdgeLength(payload, sel.index) : undefined
    return { key, geoName, kind: 'edge' as const, index: sel.index, lengthMm: length }
  })
}
