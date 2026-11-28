// Simulate audit (restore lane): the section plane starts inside the stock and its slider spans
// the stock, so turning Section on cuts the part where the operator can see it. A plane left at
// world 0 sat on the stock's corner and showed no cut, and a fixed -200..200 slider was too coarse
// for a small part and too short for a big one (adaptive-sizing rule: size from the work).
import { activeStockBox } from '../context-menu/closeJaws'
import type { Project, SectionAxis, Vec3, ViewerState } from '../../types'

export const SECTION_FALLBACK = { min: -200, max: 200 } as const

export interface SectionRange { readonly min: number; readonly max: number; readonly mid: number }

/** The slider's range along `axis`: the active stock with a margin either side, else the fallback. */
export function sectionRangeFor(project: Project, axis: SectionAxis): SectionRange {
  return sectionRangeOf(activeStockBox(project), axis)
}

type Box = { readonly min: Vec3; readonly max: Vec3 }

export function sectionRangeOf(box: Box | null, axis: SectionAxis): SectionRange {
  if (!box) return { ...SECTION_FALLBACK, mid: 0 }
  const lo = box.min[axis]
  const hi = box.max[axis]
  const margin = Math.max(5, (hi - lo) * 0.1)
  return { min: Math.floor(lo - margin), max: Math.ceil(hi + margin), mid: Math.round(((lo + hi) / 2) * 10) / 10 }
}

/** The store patch that turns Section on (or off) for `axis`: on, a plane outside the stock moves
 *  to the stock's middle; one the operator already placed inside it stays. */
export function sectionOnPatch(project: Project, viewer: Pick<ViewerState, 'sectionAxis' | 'sectionPosition'>, on: boolean, axis: SectionAxis = viewer.sectionAxis): SectionPatch {
  return sectionOnPatchFor(activeStockBox(project), viewer, on, axis)
}

type SectionPatch = Partial<Pick<ViewerState, 'sectionEnabled' | 'sectionAxis' | 'sectionPosition' | 'sectionDragEnabled'>>

export function sectionOnPatchFor(box: Box | null, viewer: Pick<ViewerState, 'sectionAxis' | 'sectionPosition'>, on: boolean, axis: SectionAxis = viewer.sectionAxis): SectionPatch {
  if (!on) return { sectionEnabled: false, sectionDragEnabled: false }
  const inside = box !== null && viewer.sectionPosition > box.min[axis] && viewer.sectionPosition < box.max[axis]
  return { sectionEnabled: true, sectionAxis: axis, ...(inside || !box ? {} : { sectionPosition: sectionRangeOf(box, axis).mid }) }
}
