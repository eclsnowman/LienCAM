// UI M3 lane A2: seat the STOCK against table gear - "Seat in vise" turned around.
//
// Plan page section 03: the vise is fixed to the table, so seating moves the stock (and the parts
// on it) to the vise, never the vise to the part. Today's Seat in vise (lib/cam/workholdingSeat.ts,
// the old UI's strip) moves the vise and stays as it is for the old UI.
//
// The stock is a box square to the machine axes, so a seat is one slide: the stock moves along the
// picked gear face's normal until its facing side lies on that face. Nothing turns, and nothing
// moves sideways. Seating twice - the floor (or parallels), then the fixed jaw - locates it the way
// a machinist does; each seat keeps the other's position because each moves along one axis only.
//
// Gear faces come from each component's box at the opening it has in this setup (./scope.ts), so
// "the moving jaw's clamping face" is where the jaw is drawn in this setup. A face picked in the
// 3D view (a world point and normal, CNCViewport's face pick) seats the same way.
//
// Nothing here refuses what it can do. It cannot sit the stock under gear (a face looking down) or
// against a face that is not square to the machine axes; those say so in one line and move nothing.

import type { PhysicalStock, Project, Vec3, WorkholdingInstance } from '../../types'
import type { StockMate } from '../../types/beds'
import { BOX_FACE_KEYS, localBoxFace, type BoxFaceKey, type FacePick } from '../cam/workholdingSeat'
import { poseToMat4, transformDirection, transformPoint } from './pose'
import { resolveInstancePlacements, resolveJointValue } from './resolveWorkholding'
import { displayBoundingBox } from './shapes'
import { gearInSetup, type ScopeProject } from './scope'

type SeatProject = ScopeProject & Pick<Project, 'geometry' | 'setups'> & Partial<Pick<Project, 'stocks'>>

export type StockFace = StockMate['stockFace']

/** One flat face of a placed gear component, in the world, at this setup's opening. */
export interface GearFace {
  /** `<componentId>:<box face>`, stable across poses and openings (StockMate.equipmentFace). */
  readonly id: string
  readonly componentId: string
  /** e.g. "Moving jaw, facing -Y". */
  readonly name: string
  readonly face: FacePick
}

const AXIS_WORDS: Array<[keyof Vec3, string]> = [['x', 'X'], ['y', 'Y'], ['z', 'Z']]

/** "+Y" when a unit normal lies along a machine axis, else null. */
function axisName(n: Vec3): string | null {
  for (const [k, word] of AXIS_WORDS) if (Math.abs(n[k]) > 0.999) return `${n[k] > 0 ? '+' : '-'}${word}`
  return null
}

/** Every box face of each component of `instance`, placed where it is in `setupId`. */
export function gearFaces(project: SeatProject, instance: WorkholdingInstance, setupId: string | null): GearFace[] {
  const one: SeatProject = {
    ...project,
    workholding: { definitions: project.workholding?.definitions ?? [], instances: [instance] },
  }
  const rows = new Map(project.geometry.map((g) => [g.id, g]))
  const out: GearFace[] = []
  for (const placement of resolveInstancePlacements(one, setupId).placements) {
    const row = rows.get(placement.geometryId)
    const box = row ? displayBoundingBox(row) : null
    if (!box) continue
    const component = placement.name.split(' - ').slice(1).join(' - ') || placement.componentId
    for (const key of BOX_FACE_KEYS) {
      const local = localBoxFace(box, key)
      const normal = transformDirection(placement.worldFromComponent, local.normal)
      const facing = axisName(normal)
      out.push({
        id: `${placement.componentId}:${key}`,
        componentId: placement.componentId,
        name: facing ? `${component}, facing ${facing}` : `${component}, ${key} side`,
        face: { point: transformPoint(placement.worldFromComponent, local.point), normal },
      })
    }
  }
  return out
}

/** The face a StockMate names, where it is in `setupId`; null when that component is gone. */
export function gearFaceById(project: SeatProject, instance: WorkholdingInstance, setupId: string | null, faceId: string): GearFace | null {
  const [componentId, key] = faceId.split(':')
  if (!(BOX_FACE_KEYS as readonly string[]).includes(key)) return null
  return gearFaces(project, instance, setupId).find((f) => f.componentId === componentId && f.id.endsWith(`:${key as BoxFaceKey}`)) ?? null
}

/** The stock a setup cuts, independently of origin tracking (lib/post/workOffsets.ts
 *  wcsBoundStockId, kept here so this file does not pull in the post). */
export function setupStock(project: Pick<Project, 'setups'> & Partial<Pick<Project, 'stocks'>>, setupId: string): PhysicalStock | null {
  const wcs = project.setups.find((s) => s.id === setupId)?.wcs
  const binding = wcs?.originBinding
  const id = binding !== undefined
    ? (binding.kind === 'stock_corner' || binding.kind === 'part_feature' ? binding.stockId ?? wcs?.stockId : wcs?.stockId)
    : wcs?.stockId
  return (id && project.stocks?.find((s) => s.id === id)) || null
}

/** A stock's world box (store/stockAssignment.ts stockWorldBounds: explicit = position + size;
 *  derived = its stored bounds). */
export function stockBox(stock: PhysicalStock): { min: Vec3; max: Vec3 } {
  if (stock.mode === 'explicit') {
    const p = stock.position
    const s = stock.bounds.size
    return { min: { ...p }, max: { x: p.x + s.x, y: p.y + s.y, z: p.z + s.z } }
  }
  return { min: { ...stock.bounds.min }, max: { ...stock.bounds.max } }
}

const STOCK_FACE_OF: Record<string, StockFace | undefined> = {
  // The stock side that faces a gear face looking along +X is the stock's X-min side, and so on.
  '+X': 'x-min', '-X': 'x-max', '+Y': 'y-min', '-Y': 'y-max', '+Z': 'z-min',
}

export type StockSeatResult =
  | { readonly ok: true; readonly delta: Vec3; readonly stockFace: StockFace; readonly message: string }
  | { readonly ok: false; readonly message: string }

/**
 * How far the stock box `bounds` moves to sit against `face` (a gear face in the world): along the
 * face's normal only, until the stock side looking at it lies on it.
 */
export function seatStockBox(bounds: { min: Vec3; max: Vec3 }, face: FacePick, faceName = 'that face'): StockSeatResult {
  const facing = axisName(face.normal)
  if (!facing) return { ok: false, message: `The stock is square to the machine, and ${faceName} is not, so the stock cannot sit flat against it.` }
  const stockFace = STOCK_FACE_OF[facing]
  if (!stockFace) return { ok: false, message: `${faceName} looks down; the stock cannot sit under it.` }
  const axis = facing[1].toLowerCase() as keyof Vec3
  const side = stockFace.endsWith('min') ? bounds.min[axis] : bounds.max[axis]
  const move = face.point[axis] - side
  const delta = { x: 0, y: 0, z: 0, [axis]: Object.is(move, -0) ? 0 : move }
  const word = stockFace === 'z-min' ? 'bottom' : `${stockFace.endsWith('min') ? '-' : '+'}${axis.toUpperCase()} side`
  return { ok: true, delta, stockFace, message: `The stock's ${word} now sits on ${faceName}; it moved ${Math.abs(move).toFixed(3)} mm along ${axis.toUpperCase()}.` }
}

/** Seat a setup's stock against a gear face (by StockMate id, or a face picked in the view). */
export function seatSetupStock(
  project: SeatProject,
  setupId: string,
  instance: WorkholdingInstance,
  face: { id: string } | { pick: FacePick },
): StockSeatResult {
  const stock = setupStock(project, setupId)
  if (!stock) return { ok: false, message: 'This setup has no stock to seat yet.' }
  const found = 'id' in face ? gearFaceById(project, instance, setupId, face.id) : null
  const pick = 'pick' in face ? face.pick : found?.face
  if (!pick) return { ok: false, message: 'That face is no longer on the gear.' }
  return seatStockBox(stockBox(stock), pick, found ? found.name : 'the picked face')
}

/**
 * Close a vise on the setup's stock: the opening that puts the moving jaw on the stock, kept within
 * the travel, and the stock's width across the jaw. Null when the gear has no moving jaw or the
 * setup has no stock.
 */
export function closeJawsOnStock(
  project: SeatProject,
  setupId: string,
  instance: WorkholdingInstance,
  clearanceMm = 0,
): { componentId: string; openingMm: number; widthMm: number; atTravelEnd: boolean } | null {
  const stock = setupStock(project, setupId)
  const definition = project.workholding?.definitions.find((d) => d.id === instance.definitionId)
  const moving = definition?.components.find((c) => c.joint)
  if (!stock || !moving?.joint) return null
  const current = gearInSetup(project, instance, setupId).jointValuesMm[moving.id]
  const joint = resolveJointValue(moving.joint, current)
  if (!joint.axis) return null
  const a = transformDirection(poseToMat4(instance.worldPose), joint.axis)
  const b = stockBox(stock)
  const widthMm = Math.abs(a.x) * (b.max.x - b.min.x) + Math.abs(a.y) * (b.max.y - b.min.y) + Math.abs(a.z) * (b.max.z - b.min.z)
  const wanted = widthMm + (Number.isFinite(clearanceMm) ? clearanceMm : 0)
  const openingMm = resolveJointValue(moving.joint, wanted).valueMm
  return { componentId: moving.id, openingMm, widthMm, atTravelEnd: openingMm !== wanted }
}
