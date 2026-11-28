// M3 B11: the Operation card picks a floor on the part itself, as M1's Regions chip shows ("Pocket
// floor"). One click on a flat face of an imported solid lands that face's outline as a derived
// layer on the solid (the store's deriveBrepLayer, the call the full editor's face pick makes) and
// picks its loops, so the solid becomes the operation's source and the face its floor. The viewport
// is reached through the handle it publishes (window.__cncViewport), as the full editor reaches it.
import { useCamStore } from '../../store'
import { markCardPickArmed } from './cardPickArmed'
import { readableInternalIds } from '../../lib/operatorLabels'
import type { FacePickViewportHandle } from '../../store'
import type { ImportedGeometry as Geometry } from '../../types'
import { resolveMessage, type MessageKey } from '../../notices'
import { pickModelFace, picksModelFace } from '../../store/slices/cardModelReferences'
import type { ModelReference } from '../../store/slices/cardModelReferences'
import { datumOfFace, type PickedDatum } from '../../store/slices/cardDatumPick'

interface FacePick { geoId: string; index: number; surfaceType?: number; isModelFace?: boolean }

interface PickViewport extends FacePickViewportHandle {
  setBrepPickMode?(kind: 'face' | null, callback?: ((sel: FacePick, nowSelected: boolean) => void) | null, allowedGeoId?: string | null): void
  setPickedBrepSelections?(sels: unknown[]): void
  setBrepPickPrefersRecessedFloor?(on: boolean): void
  setPickedLoops?(loopIds: string[]): void
}

const viewport = (): PickViewport | null => ((window as unknown as Record<string, unknown>).__cncViewport as PickViewport | undefined) ?? null

/** The solids a floor can be picked on: imported B-rep bodies. */
export const pickableSolids = (geometry: readonly Geometry[]): Geometry[] => geometry.filter(g => g.type === 'brep')

/** WO-3388 slice 3: the parts a face is picked on for `opType`: imported solids, and modelled parts
 *  for the types whose window picks a machining-boundary face on one. */
/** The face-pick types that take the picked face's edges as their loops (a Chamfer along the top
 *  face's outline and holes), not the face as their floor. */
export const FACE_EDGE_TYPES: ReadonlySet<string> = new Set(['chamfer'])

export const faceSolids = (geometry: readonly Geometry[], opType: string): Geometry[] =>
  geometry.filter(g => g.type === 'brep' || (picksModelFace(opType) && g.type === 'model' && g.modelBody !== undefined))

/** The picked loops are one face's outline: all on one derived face layer of a solid. */
export function isFloorPick(geometry: Geometry | undefined, loopIds: readonly string[]): boolean {
  if (geometry?.type !== 'brep' || loopIds.length === 0) return false
  const layerOf = new Map((geometry.loops ?? []).map(l => [l.id, l.layerId]))
  const layers = new Set(loopIds.map(id => layerOf.get(id)))
  if (layers.size !== 1) return false
  const layer = (geometry.layers2d ?? []).find(l => l.id === [...layers][0])
  if (layer?.projectionPlane === undefined) return false
  // A face pick lands ALL of the face's loops (its outline and holes). A subset of one layer's loops is
  // the person unticking loops of a whole-part source, which stays a loop list, not a "picked face".
  const picked = new Set(loopIds)
  return (geometry.loops ?? []).every(l => l.layerId !== layer.id || picked.has(l.id))
}

/** M3 B11: the picked face's height on the solid (geometry-local), and whether it is the solid's top,
 *  for a floor pick; undefined otherwise. */
export function floorFace(geometry: Geometry | undefined, loopIds: readonly string[]): { readonly z: number; readonly top: boolean } | undefined {
  if (!geometry || !isFloorPick(geometry, loopIds)) return undefined
  const layerId = (geometry.loops ?? []).find(l => l.id === loopIds[0])?.layerId
  const z = (geometry.layers2d ?? []).find(l => l.id === layerId)?.projectionPlane?.origin.z
  if (z === undefined) return undefined
  const topZ = geometry.boundingBox?.max.z
  return { z, top: topZ !== undefined && Math.abs(z - topZ) < 1e-3 }
}

/** M3 B11 (audit A5): the picked outline lies inside the part's own outline (a compartment floor,
 *  not the part's outside): cutting outside it cuts into the part. */
export function floorInsidePart(geometry: Geometry | undefined, loopIds: readonly string[]): boolean {
  const box = geometry?.boundingBox
  if (!geometry || !box || !isFloorPick(geometry, loopIds)) return false
  const ids = new Set(loopIds)
  const points = (geometry.loops ?? []).filter(l => ids.has(l.id) && l.type !== 'hole').flatMap(l => l.points ?? [])
  if (points.length === 0) return false
  const xs = points.map(p => p.x)
  const ys = points.map(p => p.y)
  const MARGIN = 0.5
  return Math.min(...xs) > box.min.x + MARGIN && Math.max(...xs) < box.max.x - MARGIN &&
    Math.min(...ys) > box.min.y + MARGIN && Math.max(...ys) < box.max.y - MARGIN
}

/** M3 B11 (audit A4): why a clicked face gave no floor, in the card's words. The derive refuses a
 *  planar face that is not level (a chamfer, a sloped wall) in its own words; the card says it is
 *  tilted. Any other reason is shown as it is. */
export function plainFaceError(message: string): string {
  return /is planar but its normal .* is not parallel to \+\/-Z/.test(message)
    ? resolveMessage('ui2-operation-card.wo3295:card.faceTilted' as MessageKey)
    : readableInternalIds(message)
}

export interface FloorPicked {
  readonly geometryId: string
  readonly loopIds: string[]
  /** The face's height on the solid (geometry-local), as the full editor's face pick reads it. */
  readonly faceZ: number | undefined
}

/** WO-3388 slice 3: a face picked on a modelled part: the part, and the machining-boundary reference
 *  the window's Save writes for the same click. */
export interface ModelFacePicked {
  readonly geometryId: string
  readonly reference: ModelReference
}

export type FloorPickEvent =
  | { readonly kind: 'picked'; readonly floor: FloorPicked }
  | { readonly kind: 'model'; readonly face: ModelFacePicked }
  | { readonly kind: 'curved' }
  | { readonly kind: 'failed'; readonly message: string }

/** Arms a one-face pick. `onEvent` hears the floor, or why the click gave none; a face that gives
 *  none (curved, or one the derive refuses, such as a wall) keeps the pick armed for another
 *  click. `opType` is set only where a modelled part's face may be picked; `cardOp` is the card's
 *  operation, which decides whether a click prefers a cavity floor. Returns the call that disarms
 *  it, or null when no viewport can pick. */
export function startFloorPick(solidId: string | null, onEvent: (event: FloorPickEvent) => void, opType?: string, cardOp?: string): (() => void) | null {
  const vp = viewport()
  if (!vp?.setBrepPickMode) return null
  const store = useCamStore.getState()
  vp.setPickedBrepSelections?.([])
  const token = store.beginFacePickBodySelection(vp)
  const unmark = markCardPickArmed()
  let live = true
  let busy = false
  const stop = () => {
    if (!live) return
    live = false
    unmark()
    viewport()?.setBrepPickMode?.(null)
    useCamStore.getState().endFacePickBodySelection(token, viewport())
  }
  const pickFloor = (sel: FacePick, nowSelected: boolean) => {
    if (!live || busy || !nowSelected) return
    const solid = useCamStore.getState().project.geometry.find(g => g.id === sel.geoId)
    // WO-3388 slice 3: a face on a modelled part, read as the window's boundary face pick reads it;
    // a face it refuses keeps the pick armed, with the window's reason
    if (sel.isModelFace && opType !== undefined && picksModelFace(opType)) {
      const picked = pickModelFace(opType, sel)
      if ('error' in picked) {
        viewport()?.setPickedBrepSelections?.([])
        onEvent({ kind: 'failed', message: picked.error })
        return
      }
      stop()
      useCamStore.getState().retargetFacePickBodySelection(picked.geoId)
      onEvent({ kind: 'model', face: { geometryId: picked.geoId, reference: picked.reference } })
      return
    }
    if (sel.isModelFace || solid?.type !== 'brep') {
      viewport()?.setPickedBrepSelections?.([])
      return
    }
    if (sel.surfaceType !== undefined && sel.surfaceType !== 0) {
      viewport()?.setPickedBrepSelections?.([])
      onEvent({ kind: 'curved' })
      return
    }
    busy = true
    void landFloor(sel.geoId, sel.index).then(
      floor => {
        busy = false
        if (!live) return
        stop()
        viewport()?.setPickedLoops?.(floor.loopIds)
        onEvent({ kind: 'picked', floor })
      },
      (err: unknown) => {
        busy = false
        if (!live) return
        viewport()?.setPickedBrepSelections?.([])
        onEvent({ kind: 'failed', message: err instanceof Error ? err.message : String(err) })
      },
    )
  }
  vp.setBrepPickMode('face', pickFloor, solidId)
  // a Pocket or Adaptive wants the floor of the cavity, so a click on the floor seen through the
  // rim does not take the top face the ray meets first
  vp.setBrepPickPrefersRecessedFloor?.(cardOp !== undefined && FLOOR_OPS.has(cardOp))
  return stop
}

/** The operations whose Pick on part takes a pocket floor. */
const FLOOR_OPS: ReadonlySet<string> = new Set(['pocket_2d', 'adaptive_clearing_2d'])

/** Lands the face's outline on the solid and names its loops (the derive appends its layer last). */
export async function landFloor(geoId: string, faceIndex: number): Promise<FloorPicked> {
  await useCamStore.getState().deriveBrepLayer(geoId, 'face', { faceIndex })
  const geo = useCamStore.getState().project.geometry.find(g => g.id === geoId)
  const layer = geo?.layers2d?.[geo.layers2d.length - 1]
  const loopIds = layer ? (geo?.loops ?? []).filter(l => l.layerId === layer.id).map(l => l.id) : []
  return { geometryId: geoId, loopIds, faceZ: layer?.projectionPlane?.origin.z }
}

export type DatumPickEvent =
  | { readonly kind: 'picked'; readonly datum: PickedDatum }
  | { readonly kind: 'failed'; readonly message: string }

/** WO-3388 slice 7: arms a one-face pick of a Picked surface reference, on any loaded solid (the
 *  window's datum pick: the datum carries its own solid). A face that gives no datum keeps the pick
 *  armed, with the window's reason. Returns the call that disarms it, or null when no viewport can
 *  pick. */
export function startDatumPick(onEvent: (event: DatumPickEvent) => void): (() => void) | null {
  const vp = viewport()
  if (!vp?.setBrepPickMode) return null
  vp.setPickedBrepSelections?.([])
  const token = useCamStore.getState().beginFacePickBodySelection(vp)
  const unmark = markCardPickArmed()
  let live = true
  let busy = false
  const stop = () => {
    if (!live) return
    live = false
    unmark()
    viewport()?.setBrepPickMode?.(null)
    useCamStore.getState().endFacePickBodySelection(token, viewport())
  }
  vp.setBrepPickMode('face', (sel, nowSelected) => {
    if (!live || busy || !nowSelected) return
    busy = true
    void datumOfFace(sel).then(found => {
      busy = false
      if (!live) return
      if ('error' in found) {
        viewport()?.setPickedBrepSelections?.([])
        onEvent({ kind: 'failed', message: found.error })
        return
      }
      stop()
      onEvent({ kind: 'picked', datum: found })
    })
  }, null)
  return stop
}

/** Architect ruling (11-13, T3 ledge depth): a Pocket never cuts below the part surface anywhere
 *  inside its region, so its default bottom is the first part floor under the picked opening: the
 *  highest closed outline of the part below the opening's level that lies inside it. Deeper areas
 *  are cut to their own floor by their own operation. Geometry-local Z; undefined when the opening
 *  has no floor below it (a through opening) or the picks carry no levels. */
export function firstFloorUnderOpening(geometry: Geometry | undefined, loopIds: readonly string[]): number | undefined {
  if (!geometry || loopIds.length === 0) return undefined
  const layerZ = new Map((geometry.layers2d ?? []).map(l => [l.id, l.projectionPlane?.origin.z]))
  const zOf = (l: { z?: number; layerId?: string }): number | undefined => typeof l.z === 'number' ? l.z : layerZ.get(l.layerId ?? '')
  const ids = new Set(loopIds)
  const loops = (geometry.loops ?? []).filter(l => l.closed !== false && (l.points?.length ?? 0) >= 3)
  const inside = (p: { x: number; y: number }, ring: readonly { x: number; y: number }[]): boolean => {
    let hit = false
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j]
      if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit
    }
    return hit
  }
  const centre = (pts: readonly { x: number; y: number }[]) => ({ x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length })
  const picked = loops.filter(l => ids.has(l.id))
  // The openings: picked outlines inside no other pick (a pick inside one is its island).
  const openings = picked.filter(l => !picked.some(o => o !== l && inside(centre(l.points), o.points) && Math.abs(signedArea(o.points)) > Math.abs(signedArea(l.points))))
  let floor: number | undefined
  for (const opening of openings) {
    const top = zOf(opening)
    if (top === undefined) return undefined
    // An outline that is not an opening (a face's own outer edge, such as a slot or step floor
    // picked directly) is that floor itself.
    if (opening.type !== 'hole') { floor = floor === undefined ? top : Math.max(floor, top); continue }
    let first: number | undefined
    for (const l of loops) {
      const z = zOf(l)
      if (z === undefined || z >= top - 1e-3) continue
      // Lies inside the opening: its centre, or for a ring the same size, any vertex nudged inward.
      if (!inside(centre(l.points), opening.points) && !l.points.some(p => inside(p, opening.points))) continue
      first = first === undefined ? z : Math.max(first, z)
    }
    if (first !== undefined) floor = floor === undefined ? first : Math.max(floor, first)
  }
  return floor
}

function signedArea(pts: readonly { x: number; y: number }[]): number {
  let a = 0
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j].x - pts[i].x) * (pts[j].y + pts[i].y)
  return a / 2
}
