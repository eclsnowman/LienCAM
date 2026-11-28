// Owner 11-05: "trying to move the model by selecting it and choosing the gizmo moves the gizmo but
// not the model, and not the auto stock tied to it." A setup that keeps its own part list draws a
// part file at its link's pose, so a drop that wrote only the part's row was drawn back where it
// was. A drop (a gizmo drag's release, Rotate, or a position typed beside the gizmo) now writes the
// row and that link together, as one undo step: the part is drawn where it was dropped, and its row
// (what the auto stock wraps and the toolpaths cut) moves with it.
import { activeSetupPartTurn, partBasePlacement, storedPoseForActiveSetupDrop, useCamStore } from '../../store'
import { isModelOriginGeometry, updatePartLink } from '../../store/slices/setup'
import { partLinksOf } from '../../lib/project/beds'
import { LEGACY_MODEL_ITEM_ID } from '../../doc/documentHolder'
import { partWorldTransformAsSetupHoldsIt, type PartWorldTransform } from '../../store/partTransform'
import { activeLinkOfRow, linkPoseAfterDrop, planBedScene } from '../view/bedScene'
import { asOneUndoStep } from './setupWorkflow'
import { refuseAnchoredPartMove } from '../../store/slices/workholding'
import type { ImportedGeometry, Project, Vec3 } from '../../types'
import type { PartLink } from '../../types/beds'

const add = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z })
const sub = (a: Vec3, b: Vec3): Vec3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z })

/** The Design part row a link places (its first body), or undefined for a part file. */
function designRowOf(project: Project, link: PartLink): ImportedGeometry | undefined {
  const row = link.partKind === 'geometry'
    ? project.geometry.find(g => g.id === link.partId)
    : project.geometry.find(g => g.modelItemId === link.partId)
  return row && isModelOriginGeometry(row) ? row : undefined
}

/** A-15: where the part card says a linked part sits. A part file sits at its link's pose; a
 *  Design part at its own placement plus the link's offset, which is where the view draws it. */
export function shownLinkPose(project: Project, link: PartLink): PartWorldTransform {
  const row = designRowOf(project, link)
  const own = row ? partBasePlacement(project, row) : null
  return own
    ? { position: add(own.position, link.pose.position), rotation: add(own.rotation, link.pose.rotation) }
    : { position: { ...link.pose.position }, rotation: { ...link.pose.rotation } }
}

/** Store a part dropped at `drop` (where the active setup now draws it). A second side stores the
 *  pose drawn turned where it was dropped (WO-3196). A Design part's link rides on its item's
 *  placement, which the drop moves; a part file's link moves by what the drop added. */
export function commitPartDrop(id: string, drop: PartWorldTransform): boolean {
  const store = useCamStore.getState()
  const project = store.project
  const geo = project.geometry.find(g => g.id === id)
  const stored = geo ? storedPoseForActiveSetupDrop(project, geo, drop) : drop
  const linked = geo ? activeLinkOfRow(project, geo) : null
  // Owner 11-14: a part in vise-seated stock is anchored by the vise; say so and move nothing.
  const now = geo ? drawnPartPose(project, geo.id) : null
  if (now && samePose(now, drop)) return true
  if (geo && refuseAnchoredPartMove(linked?.setup.id ?? project.activeSetupId, geo.id)) return false
  asOneUndoStep(() => {
    // WO INT-17C Stage C2: a model-origin row is moved through its own ModelItemPlacement, never
    // updateGeometryTransform (which refuses it by name).
    if (geo && isModelOriginGeometry(geo)) {
      store.updateModelItemPlacement(geo.modelItemId ?? LEGACY_MODEL_ITEM_ID, geo.modelBody?.ref.bodyId, stored.position, stored.rotation)
    } else {
      store.updateGeometryTransform(id, stored.position, stored.rotation)
    }
    if (geo && linked && linked.link.partKind === 'geometry') {
      updatePartLink(linked.setup.id, linked.link.id, { pose: linkPoseAfterDrop(project, linked.setup, linked.link, geo, drop) })
    }
  })
  return true
}

const samePose = (a: PartWorldTransform, b: PartWorldTransform): boolean =>
  (['position', 'rotation'] as const).every(k => (['x', 'y', 'z'] as const).every(c => Math.abs(a[k][c] - b[k][c]) < 1e-9))

/** Where the view draws a part now (its setup link's pose, else its own placement as the setup holds it). */
export function drawnPartPose(project: Project, id: string): PartWorldTransform | null {
  const pose = planBedScene(project).poses.find(p => p.id === id)
  if (pose) return { position: { ...pose.position }, rotation: { ...pose.rotation } }
  const geo = project.geometry.find(g => g.id === id)
  const base = geo ? partBasePlacement(project, geo) : null
  return geo && base ? partWorldTransformAsSetupHoldsIt(base, activeSetupPartTurn(project, geo)) : null
}

/** The part card's X / Y / Z and Turn (owner 11-05: "X/Y/Z fields update" the same way a drag does):
 *  a part file's link goes to `pose` and its row moves by the same amount, as one undo step, so the
 *  auto stock and the toolpaths follow what the card shows. A Design part's link is an offset on its
 *  part's own placement and is written as before. */
export function placeLinkedPart(setupId: string, linkId: string, pose: PartWorldTransform): boolean {
  const store = useCamStore.getState()
  const setup = store.project.setups.find(s => s.id === setupId)
  // A-15: a setup with no saved part list draws (and the card shows) its derived links; the card's
  // X / Y / Z must move those too, not return as if nothing was asked.
  const link = setup ? partLinksOf(store.project, setup).find(l => l.id === linkId) : undefined
  if (!setup || !link) return false
  const next = { position: { ...pose.position }, rotation: { ...pose.rotation } }
  // A-15: a Design part moves by its own placement, as a drag moves it. The auto stock and the
  // toolpaths read that placement; an offset written only on the link moved the drawing alone and
  // left the part hanging out of its stock.
  const design = designRowOf(store.project, link)
  const own = design ? partBasePlacement(store.project, design) : null
  const row = link.partKind === 'geometry' ? store.project.geometry.find(g => g.id === link.partId) : undefined
  const by = (k: 'position' | 'rotation') => ({
    x: row![k].x + pose[k].x - link.pose[k].x, y: row![k].y + pose[k].y - link.pose[k].y, z: row![k].z + pose[k].z - link.pose[k].z,
  })
  // Owner 11-14: a part in vise-seated stock is anchored by the vise; say so and move nothing.
  const anchorRow = design ?? row
  if (samePose(shownLinkPose(store.project, link), pose)) return true
  if (anchorRow && refuseAnchoredPartMove(setupId, anchorRow.id)) return false
  asOneUndoStep(() => {
    if (design && own) {
      const shown = shownLinkPose(store.project, link)
      store.updateModelItemPlacement(design.modelItemId ?? LEGACY_MODEL_ITEM_ID, link.partKind === 'geometry' ? design.modelBody?.ref.bodyId : undefined,
        add(own.position, sub(pose.position, shown.position)), add(own.rotation, sub(pose.rotation, shown.rotation)))
      return
    }
    if (!row || isModelOriginGeometry(row)) { updatePartLink(setupId, linkId, { pose: next }); return }
    store.updateGeometryTransform(row.id, by('position'), by('rotation'))
    updatePartLink(setupId, linkId, { pose: next })
  })
  return true
}
