// UI M3 (lane A1): part links. A part is made once (in Design) and linked into setups; each link
// has its own pose, may be turned over about X or Y (a second side), and may repeat as a grid
// (a sheet of nested parts). The bed and the view never turn and Z is always up: turning a link
// over spins the part 180 degrees about a level axis through its own centre, so it keeps the
// same footprint and the same height range on the bed (src/lib/cam/flipSetup.ts uses the same
// model for the block).
//
// Pure: no store, no React. The setup slice (src/store/slices/setup.ts) writes the results.
import type { Project, Setup, Vec3, WorkholdingPose } from '../../types'
import type { PartLink, PartLinkPattern, PartTurn } from '../../types/beds'
import { IDENTITY_MAT4, multiplyMat4, poseToMat4, transformPoint, translationMat4, type Mat4 } from '../workholding/pose'
import { partLinksOf } from './beds'
import { isFlatLink, laidFlat } from './flatParts'

type LinkProject = Pick<Project, 'geometry' | 'workholding'>

/** How many parts a link puts in its setup: one, or every cell of its grid. */
export function linkQuantity(link: Pick<PartLink, 'pattern'>): number {
  const p = link.pattern
  return p ? Math.max(1, Math.floor(p.columns)) * Math.max(1, Math.floor(p.rows)) : 1
}

/** The offset of each copy from the link's own pose, row by row from the first copy (0, 0, 0).
 *  A link without a pattern has the one copy at no offset. */
export function linkCopyOffsets(link: Pick<PartLink, 'pattern'>): Vec3[] {
  const p = link.pattern
  if (!p) return [{ x: 0, y: 0, z: 0 }]
  const cols = Math.max(1, Math.floor(p.columns))
  const rows = Math.max(1, Math.floor(p.rows))
  const out: Vec3[] = []
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) out.push({ x: c * p.pitchXMm, y: r * p.pitchYMm, z: 0 })
  }
  return out
}

/** A 180-degree turn about a level axis (X or Y) through `pivot`, as a world transform. */
export function turnMat4(turn: PartTurn, pivot: Vec3): Mat4 {
  if (turn === 'none') return IDENTITY_MAT4
  // About X: y and z change sign; about Y: x and z change sign. Column-major.
  const sx = turn === 'y' ? -1 : 1
  const sy = turn === 'x' ? -1 : 1
  return [
    sx, 0, 0, 0,
    0, sy, 0, 0,
    0, 0, -1, 0,
    pivot.x * (1 - sx), pivot.y * (1 - sy), pivot.z * 2, 1,
  ]
}

/** Where the part's own centre sits in the world under the link's pose (before the turn). The
 *  turn spins the part about this point, so it stays where it was on the bed. */
export function linkPivot(pose: WorkholdingPose, localCenter: Vec3): Vec3 {
  return transformPoint(poseToMat4(pose), localCenter)
}

/** The world transform of each copy of a linked part: pose, then the turn about the part's
 *  centre, then the copy's grid offset. `localCenter` is the centre of the part's own bounding
 *  box (ImportedGeometry.boundingBox.center for a geometry row). */
export function linkCopyTransforms(link: Pick<PartLink, 'pose' | 'turn' | 'pattern'>, localCenter: Vec3): Mat4[] {
  const placed = multiplyMat4(turnMat4(link.turn, linkPivot(link.pose, localCenter)), poseToMat4(link.pose))
  return linkCopyOffsets(link).map(o => multiplyMat4(translationMat4(o), placed))
}

/** The next turn in the order the tree's "Turn over" command steps through. */
export function nextTurn(turn: PartTurn): PartTurn {
  return turn === 'none' ? 'x' : turn === 'x' ? 'y' : 'none'
}

// ---------------------------------------------------------------- edits
// Each edit takes a setup and returns the setup's new partLinks. A setup with no saved links
// reads as its derived links (src/lib/project/beds.ts partLinksOf); the first edit saves them,
// so editing one link never drops the others.

function savedOrDerived(project: LinkProject, setup: Setup): PartLink[] {
  return partLinksOf(project, setup)
}

let linkSeq = 0
/** A new link id, unique within the project. */
export function newLinkId(setupId: string, partId: string): string {
  linkSeq += 1
  return `link-${setupId}-${partId}-${Date.now().toString(36)}${linkSeq.toString(36)}`
}

/** Link a part into a setup. Without a pose it sits where the part sits in the scene; a part
 *  that is already linked into another setup starts at that link's pose, so a part shared by two
 *  setups lines up. */
export function withPartLinked(
  project: LinkProject & Pick<Project, 'setups'>, setup: Setup,
  part: { partId: string; partKind: PartLink['partKind'] },
  options: { id?: string; pose?: WorkholdingPose; turn?: PartTurn; pattern?: PartLinkPattern } = {},
): PartLink[] {
  const links = savedOrDerived(project, setup)
  const shared = sharedLink(project, setup.id, part.partId)
  const found = options.pose ?? shared?.pose ?? scenePose(project, part.partId)
  // A 2D part is laid flat when it is placed (a sketch drawn on another plane lies down), and a
  // part shared with another setup sits at the same Z anchor there.
  const flat = isFlatLink(project, part)
  const pose = flat ? laidFlat(found) : found
  const link: PartLink = {
    id: options.id ?? newLinkId(setup.id, part.partId),
    partId: part.partId,
    partKind: part.partKind,
    ...(flat && shared?.zAnchor ? { zAnchor: { ...shared.zAnchor } } : {}),
    pose: clonePose(pose),
    turn: options.turn ?? setup.flipOf?.axis ?? 'none',
    ...(options.pattern ? { pattern: { ...options.pattern } } : {}),
  }
  return [...links, link]
}

/** Remove one link from a setup (the part itself stays in the project). */
export function withPartUnlinked(project: LinkProject, setup: Setup, linkId: string): PartLink[] {
  return savedOrDerived(project, setup).filter(l => l.id !== linkId)
}

export type PartLinkPatch = Partial<Pick<PartLink, 'pose' | 'turn' | 'hidden' | 'zAnchor'>> & {
  pattern?: PartLinkPattern | null
  /** B-05: the configuration this copy uses; null goes back to the part's default (no key). */
  configurationId?: string | null
}

/** Change one link: its pose, turn, eye, grid (null removes the grid), or where a 2D part sits in
 *  Z (zAnchor). */
export function withPartLinkPatched(project: LinkProject, setup: Setup, linkId: string, patch: PartLinkPatch): PartLink[] {
  return savedOrDerived(project, setup).map(l => {
    if (l.id !== linkId) return l
    const next: PartLink = { ...l }
    if (patch.pose) next.pose = clonePose(patch.pose)
    if (patch.turn) next.turn = patch.turn
    if (patch.hidden !== undefined) {
      if (patch.hidden) next.hidden = true
      else delete next.hidden
    }
    if (patch.zAnchor) {
      next.zAnchor = patch.zAnchor.at === 'height'
        ? { at: 'height', heightMm: Number.isFinite(patch.zAnchor.heightMm) ? patch.zAnchor.heightMm : l.zAnchor?.heightMm ?? 0 }
        : { at: patch.zAnchor.at }
    }
    if (patch.pattern === null) delete next.pattern
    else if (patch.pattern) next.pattern = { ...patch.pattern }
    if (patch.configurationId === null) delete next.configurationId
    else if (patch.configurationId !== undefined) next.configurationId = patch.configurationId
    return next
  })
}

/** The link a part has in another setup (the first one found), if any: its pose and Z anchor. */
function sharedLink(project: LinkProject & Pick<Project, 'setups'>, setupId: string, partId: string): PartLink | null {
  for (const s of project.setups) {
    if (s.id === setupId || !Array.isArray(s.partLinks)) continue
    const l = s.partLinks.find(x => x.partId === partId)
    if (l) return l
  }
  return null
}

function scenePose(project: LinkProject, partId: string): WorkholdingPose {
  const g = project.geometry.find(x => x.id === partId)
  return g ? { position: g.position, rotation: g.rotation } : { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } }
}

function clonePose(p: WorkholdingPose): WorkholdingPose {
  return { position: { ...p.position }, rotation: { ...p.rotation } }
}
