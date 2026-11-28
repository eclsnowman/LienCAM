// WO-3294: the Place group's session state (which gizmo the viewport shows, whether Lay on face is
// waiting for a face) and the calls into the viewport that do the placing. The viewport and the
// transform actions are today's; the Place group only presses them from the ribbon.
import { useSyncExternalStore } from 'react'
import { useCamStore } from '../../store'
import { getViewport, updatePartLink } from '../../store/slices/setup'
import { partLinksOf } from '../../lib/project/beds'
import { isFlatRow, laidFlat, zAnchorOf } from '../../lib/project/flatParts'
import type { PartZAnchor } from '../../types/beds'

export type PlaceMode = 'translate' | 'rotate'
interface PlaceState { mode: PlaceMode; layOnFace: boolean }

let state: PlaceState = { mode: 'translate', layOnFace: false }
const listeners = new Set<() => void>()
const set = (next: PlaceState): void => { state = next; for (const l of [...listeners]) l() }

export const placement = {
  get: (): PlaceState => state,
  subscribe(l: () => void): () => void { listeners.add(l); return () => { listeners.delete(l) } },
  setMode(mode: PlaceMode): void {
    getViewport()?.setTransformMode?.(mode)
    set({ ...state, mode })
  },
  dropToFloor(id: string): void { getViewport()?.dropPartToFloor?.(id) },
  settle(id: string): void { getViewport()?.settleToFloor?.(id) },
  /** Lay on face: the next face the operator clicks becomes the part's bottom. A second press, or
   *  the viewport finishing the pick, ends it. */
  toggleLayOnFace(): void {
    const vp = getViewport()
    if (state.layOnFace) {
      vp?.exitLayOnFaceMode?.()
      set({ ...state, layOnFace: false })
      return
    }
    vp?.enterLayOnFaceMode?.(() => set({ ...state, layOnFace: false }))
    set({ ...state, layOnFace: true })
  },
  reset(): void { set({ mode: 'translate', layOnFace: false }) },
}

export function usePlacement(): PlaceState {
  return useSyncExternalStore(placement.subscribe, placement.get, placement.get)
}

const FLAT_FORMATS: ReadonlySet<string> = new Set(['svg', 'dxf'])

/** The geometry the Place group acts on: whatever is selected, as the viewport toolbar of the classic
 *  screen offers Move and Rotate for any selected geometry. */
export function placeablePartId(): string | null {
  return useCamStore.getState().viewer.selectedGeometryId
}

/** The 3D part Drop to floor, Lay on face and Settle act on: the selected geometry unless it is a flat
 *  drawing (DXF, SVG), the same split the classic toolbar draws. */
export function solidPartId(): string | null {
  const s = useCamStore.getState()
  const id = s.viewer.selectedGeometryId
  const geo = id === null ? undefined : s.project.geometry.find(g => g.id === id)
  return geo === undefined || FLAT_FORMATS.has(geo.format) ? null : geo.id
}

/** Design parts D3: Drop to floor, Lay on face and Settle on a 2D part. Its outline is its one
 *  face, so each lays it flat (outline up); in the active setup it then sits on the stock's top
 *  or bottom (`at`). A drawing not in the active setup is only laid flat. False when the selection
 *  is not a 2D part (the 3D actions run instead). */
export function layFlatSelected(at: Exclude<PartZAnchor['at'], 'height'>): boolean {
  const s = useCamStore.getState()
  const id = s.viewer.selectedGeometryId
  const geo = id === null ? undefined : s.project.geometry.find(g => g.id === id)
  if (geo === undefined || geo.workholding === true || !isFlatRow(s.project, geo)) return false
  const setup = s.project.setups.find(x => x.id === s.project.activeSetupId)
  const link = setup && partLinksOf(s.project, setup).find(l => l.partKind === 'geometry' ? l.partId === geo.id : l.partId === geo.modelItemId)
  if (setup && link) {
    updatePartLink(setup.id, link.id, { pose: laidFlat(link.pose), zAnchor: { at } })
    return true
  }
  if (geo.modelItemId === undefined) {
    const flat = laidFlat(geo)
    s.updateGeometryTransform(geo.id, flat.position, flat.rotation)
  }
  return true
}

/** Review A-17: where the selected 2D part already lies, when pressing Drop to floor (`stock-bottom`),
 *  Lay on face or Settle (`stock-top`) would change nothing: it is laid flat and, in the active
 *  setup, already sits at that anchor. Null when the press would move it (or it is not a 2D part). */
export function flatAlreadyAt(at: Exclude<PartZAnchor['at'], 'height'>): 'stock-top' | 'stock-bottom' | 'flat' | null {
  const s = useCamStore.getState()
  const id = s.viewer.selectedGeometryId
  const geo = id === null ? undefined : s.project.geometry.find(g => g.id === id)
  if (geo === undefined || geo.workholding === true || !isFlatRow(s.project, geo)) return null
  const setup = s.project.setups.find(x => x.id === s.project.activeSetupId)
  const link = setup && partLinksOf(s.project, setup).find(l => l.partKind === 'geometry' ? l.partId === geo.id : l.partId === geo.modelItemId)
  const flat = (r: { x: number; y: number }) => r.x === 0 && r.y === 0
  if (setup && link) return flat(link.pose.rotation) && zAnchorOf(link).at === at ? at : null
  if (geo.modelItemId !== undefined) return 'flat'
  return flat(geo.rotation) ? 'flat' : null
}
