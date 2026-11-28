// Design parts lane D3: a 2D part in a setup. A 2D part (a drawing: DXF, SVG, a sketch, or a
// Design part with no body yet) has no height of its own, so a setup says where it sits in Z:
// on the stock's top (the default), on its bottom, or at a typed height above work zero
// (PartLink.zAnchor). It always lies flat, outline facing up: a sketch drawn on another plane is
// laid down when it is placed. Everything else (move, turn over, copies, riding a stock seated in
// a vise) is the same as for a 3D part.
//
// Pure: no store, no React.
import type { ImportedGeometry, Project, Setup, Vec3, WorkholdingPose } from '../../types'
import type { PartLink, PartZAnchor } from '../../types/beds'
import { setupStock, stockBox } from '../workholding/stockSeat'
import { definitionOfModelItem } from './parts'

type FlatProject = Pick<Project, 'geometry'>
type AnchorProject = Pick<Project, 'geometry' | 'setups'> & Partial<Pick<Project, 'stocks'>>

const FLAT_FORMATS: ReadonlySet<string> = new Set(['dxf', 'svg', 'sketch'])

/** A geometry row is a 2D part when it is a drawing, or a Design part's row with no body. */
export function isFlatRow(project: FlatProject, geo: Pick<ImportedGeometry, 'format' | 'modelItemId' | 'modelBody'>): boolean {
  if (geo.modelBody !== undefined) return false
  if (geo.modelItemId !== undefined) return definitionOfModelItem(project, geo.modelItemId) === '2d'
  return FLAT_FORMATS.has(geo.format)
}

/** Whether a link points at a 2D part. */
export function isFlatLink(project: FlatProject, link: Pick<PartLink, 'partId' | 'partKind'>): boolean {
  if (link.partKind === 'model-item') {
    return project.geometry.some(g => g.modelItemId === link.partId) && definitionOfModelItem(project, link.partId) === '2d'
  }
  const geo = project.geometry.find(g => g.id === link.partId)
  return geo !== undefined && isFlatRow(project, geo)
}

/** Where a link's 2D part sits; absent = on the stock's top. */
export function zAnchorOf(link: Pick<PartLink, 'zAnchor'>): PartZAnchor {
  return link.zAnchor ?? { at: 'stock-top' }
}

/** The world Z a 2D part sits at in a setup. Stock top and bottom read the setup's stock box; a
 *  height is measured from work zero. Null when the anchor needs a stock and the setup has none
 *  (the part then stays at the Z it was placed at). */
export function flatPartWorldZ(project: AnchorProject, setup: Setup, anchor: PartZAnchor): number | null {
  const stock = setupStock(project, setup.id)
  const box = stock ? stockBox(stock) : null
  if (anchor.at === 'height') {
    const h = Number.isFinite(anchor.heightMm) ? anchor.heightMm as number : 0
    return workZeroZ(setup, box) + h
  }
  if (!box) return null
  return anchor.at === 'stock-bottom' ? box.min.z : box.max.z
}

/** Work zero's world Z: a work origin pinned to a stock corner follows the stock's top or bottom
 *  (as the store keeps it), any other origin is where it was put. */
function workZeroZ(setup: Setup, box: { min: Vec3; max: Vec3 } | null): number {
  const wcs = setup.wcs
  const pinned = wcs.cornerRow != null && wcs.cornerCol != null && !wcs.snapGeoId
  if (pinned && box) return wcs.cornerFace === 'bottom' ? box.min.z : box.max.z
  return wcs.origin.z
}

/** A pose laid flat: no tilt about X or Y, the turn about Z kept. A 2D part's outline faces up. */
export function laidFlat(pose: WorkholdingPose): WorkholdingPose {
  return { position: { ...pose.position }, rotation: { x: 0, y: 0, z: pose.rotation.z } }
}

/** The pose a 2D part is drawn at in a setup: laid flat, at its anchor's Z (or its own Z when the
 *  setup has no stock to sit on). */
export function flatPose(project: AnchorProject, setup: Setup, link: Pick<PartLink, 'pose' | 'zAnchor'>): WorkholdingPose {
  const flat = laidFlat(link.pose)
  const z = flatPartWorldZ(project, setup, zAnchorOf(link))
  if (z !== null) flat.position.z = z
  return flat
}
